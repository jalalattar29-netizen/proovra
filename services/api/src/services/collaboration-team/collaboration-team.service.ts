/**
 * PROOVRA Phase 5 — Collaboration Team service.
 *
 * The canonical implementation of the Team Collaboration Platform.
 * All mutations + reads flow through this module. Route handlers
 * are thin wrappers that:
 *
 *   1. Prove the actor may act in the workspace, and that the group belongs
 *      to it, via `collaboration-authorization.ts` (the canonical
 *      `authorizeWorkspaceOrFail` primitive). There is no fallback: a request
 *      that cannot name a workspace it may act in is refused.
 *   2. Call a method here.
 *   3. Return the bounded result + emit canonical audit event.
 *
 * Hard rules (Phase 5 constitution):
 *
 *   - Collaboration Team is NOT a workspace; every team has a
 *     `workspaceId` pointing to the legacy `Team.id` (runtime workspace).
 *   - Personal users CAN create teams without an Organization.
 *   - All mutations emit a `CollaborationTeamActivity` row.
 *   - Token raw values NEVER reach the database; only sha256 hashes.
 *   - Plan limits are enforced before every mutation that grows
 *     team/member/invite counts.
 */

import { createHash, randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  COLLABORATION_TEAM_ASSIGNMENT_PRIORITIES,
  COLLABORATION_TEAM_ASSIGNMENT_STATUSES,
  COLLABORATION_TEAM_ASSIGNMENT_TARGETS,
  COLLABORATION_TEAM_INVITE_TOKEN_PREFIX,
  COLLABORATION_TEAM_INVITE_TOKEN_RANDOM_BYTES,
  COLLABORATION_TEAM_ROLES,
  COLLABORATION_TEAM_TYPES,
  collaborationTeamRoleHasPermission,
  type CollaborationTeamActivityEventType,
  type CollaborationTeamAssignmentPriority,
  type CollaborationTeamAssignmentStatus,
  type CollaborationTeamAssignmentTarget,
  type CollaborationTeamInviteChannel,
  type CollaborationTeamPermission,
  type CollaborationTeamRole,
  type CollaborationTeamType,
} from "@proovra/shared";

import {
  workspaceCaseWhere,
  workspaceEvidenceWhere,
} from "@proovra/shared-runtime";

import { prisma as defaultPrisma } from "../../db.js";
import { evaluateMemberAccess } from "../identity/access-policy.service.js";
import { effectiveGroupMemberWhere } from "./effective-membership.js";
import {
  accessibleWorkspaceIdsFor,
  caseReachWhere,
  evidenceReachWhere,
  hiddenRecordIdsInWorkspace,
  hiddenWorkflowIdsInWorkspace,
} from "../access/record-reach.js";
import { workspaceIncludesReviewCapability } from "../billing-enforcement.service.js";
/**
 * THE reviewer-workload authority, reused rather than reimplemented.
 *
 * `ReviewerWorkloadSnapshot` is written by `snapshotWorkspaceWorkload` on the
 * reviewer-ops reconcile pass and read by `/v1/reviewer-ops/workload`. The
 * group overview below projects the SAME rows for the group's own people; it
 * does not compute review load itself, does not write a snapshot, and does not
 * keep a mirror of one.
 */
import { listLatestWorkloadSnapshots } from "../reviewer-ops/workload.service.js";
// THE notification fan-out. A leaf module precisely so the assignment writers
// below can reach it: `collaboration-completion.service.ts`, where it used to
// live, imports FROM this file. Writing rows the canonical account inbox
// already reads — not a second notification store.
import {
  AssigneeEligibilityError,
  assertWorkAssigneeEligible,
} from "../assignment/assignee-eligibility.js";
import { lockReviewWorkflowsHeldByTx, releaseReviewWorkflowsHeldByTx, releaseTeamTasksTx } from "../assignment/release-held-work.js";
import { withDeadlockRetry } from "../assignment/deadlock-retry.js";
import { reviewAssignmentRequiresPlacement } from "../assignment/placement-policy.js";
import { isPlacedWorkspaceMember } from "./placement.js";
import { revokeGrantsOfCreatorsWithoutReachTx } from "../cases/case-reach-share-revocation.js";
import { readTimeSlaStatusById, SLA_FACT_SELECT } from "../reviewer-ops/review-sla-membership.js";

/**
 * A GROUP'S CASE REACH ENDS FOR WHOEVER LEAVES IT (members re-audit 2, defect 4).
 *
 * A restricted case granted to this Collaboration Team
 * (`case_collaboration_team_access`) is reachable by its effective members.
 * When a member is removed or suspended, or the group is archived, those
 * people may no longer reach the case — and an owner share link or an
 * external-review grant they created for its records must not keep opening
 * them for somebody else. Called INSIDE the write's transaction, after the
 * membership / group status has changed, so the record authority it asks sees
 * the new state. Someone who still reaches the case another way (its own
 * access list, another group) keeps their grants.
 */
async function revokeGrantsLostWithGroupReachTx(
  tx: Prisma.TransactionClient,
  input: { teamId: string; actorUserId: string },
): Promise<void> {
  const granted = await tx.caseCollaborationTeamAccess.findMany({
    where: { collaborationTeamId: input.teamId },
    select: { caseId: true },
  });
  if (granted.length === 0) return;
  await revokeGrantsOfCreatorsWithoutReachTx(tx as unknown as PrismaClient, {
    caseIds: granted.map((g) => g.caseId),
    actorUserId: input.actorUserId,
  });
}
import { emitTeamNotifications } from "./team-notifications.js";
import { organizationLifecycleApplies } from "../identity/workspace-kind.js";
import {
  assertCanCreateCollaborationTeam,
  assertCollaborationTeamMemberLimit,
  assertSubscriptionActiveOrGraceAllowed,
  capacityMemberWhere,
  lockAndAssertCollaborationTeamCapacity,
  lockAndAssertCollaborationTeamMemberCapacity,
  lockCollaborationTeamMembership,
} from "./billing-guards.js";

// =============================================================================
// Errors
// =============================================================================

// =============================================================================
// TEAM TASKS — the plan gate, the reach rule and the state machine
// (members audit CT-01, CT-04, CT-06, CT-07, CT-08, REV-04; 2026-10-25)
// =============================================================================
//
// A Collaboration Team assignment is an internal TASK. It is not the Reviewer
// Workflow assignment (`evidence_review_workflows`) and never becomes one: the
// two keep their own tables and lifecycles, and a REVIEW-target task only
// points at a workflow the way a CASE-target task points at a case.

/**
 * The explicit task state machine. A transition not listed is refused with a
 * typed 409 — "any status to any status" is how a cancelled task came back as
 * in progress and a completed one was quietly re-opened.
 *
 * REASSIGNED is a legacy resting state written by an older client; it is
 * accepted as a source, never as a target (reassignment is an assignee change,
 * recorded as an event, not a status).
 */
export const TEAM_TASK_TRANSITIONS: Readonly<Record<string, ReadonlyArray<string>>> = {
  OPEN: ["IN_PROGRESS", "COMPLETED", "CANCELLED"],
  IN_PROGRESS: ["OPEN", "COMPLETED", "CANCELLED"],
  REASSIGNED: ["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

/** Transitions an ASSIGNEE may make on their own task without supervision. */
const ASSIGNEE_SELF_TRANSITIONS: ReadonlySet<string> = new Set(["IN_PROGRESS", "OPEN", "COMPLETED"]);

/** Group roles that may carry assigned work. VIEWER and EXTERNAL are read-only. */
const TASK_ASSIGNABLE_ROLES: ReadonlySet<string> = new Set(["LEAD", "ADMIN", "MEMBER"]);

export class CollaborationTeamError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  /**
   * Bounded, non-PII structured context for the client.
   *
   * Added for TEAM_NOT_DISPOSABLE, where the refusal is only actionable if the
   * operator learns WHICH history blocks it — "assignments: 3, discussion: 12"
   * turns a dead end into a decision. Optional, so every existing throw site is
   * unchanged.
   */
  readonly details?: Record<string, unknown>;
  constructor(
    code: string,
    message: string,
    httpStatus = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CollaborationTeamError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

/**
 * PHASE 12 POINT 4 STEP 1 — the ONE definition of collaboration-team
 * moderator authority.
 *
 * LEAD and ADMIN are the two roles that may moderate other members' comments,
 * manage guests, and run access reviews. `collaboration-completion.service.ts`
 * imports this for its enforcement gates and
 * `getCollaborationTeamDetail` projects it as `viewerCapabilities`, so the
 * affordance the browser renders and the rule the API enforces cannot drift.
 */
export function isCollaborationTeamModerator(
  role: string | null | undefined,
): boolean {
  return role === "LEAD" || role === "ADMIN";
}

/**
 * THE ONE group-role ceiling.
 *
 * `changeMemberRole` has always enforced "only a LEAD may grant LEAD" — and
 * `createEmailInvite` and `addExistingMember`, which reach the SAME role
 * column by a different door, enforced nothing. A group ADMIN could therefore
 * mint a LEAD by inviting one or by adding an existing workspace member as
 * one, and a LEAD they minted could promote them back. A rule that only one
 * of three writers applies is not a rule.
 *
 * Stated here, once, so every writer asks the same question.
 */
export function assertGroupRoleWithinActorAuthority(
  actorRole: CollaborationTeamRole,
  grantedRole: CollaborationTeamRole,
): void {
  if (grantedRole === "LEAD" && actorRole !== "LEAD") {
    throw new CollaborationTeamError(
      "team_forbidden",
      "Only a team LEAD can grant the LEAD role.",
      403,
    );
  }
}


/**
 * LEAD PROTECTION (members audit CT-18, 2026-10-25).
 *
 * A group ADMIN may manage MEMBERs and VIEWERs, but changing a LEAD's role or
 * membership is a LEAD's decision — or the workspace OWNER's, who may manage
 * every Collaboration Team role. Before this, an ADMIN could suspend or remove
 * a LEAD and, with the last-LEAD guard satisfied by a second LEAD, quietly
 * reshape the group's leadership from below.
 */
async function assertMayActOnLead(
  client: PrismaClient,
  input: {
    workspaceId: string;
    actorUserId: string;
    actorRole: CollaborationTeamRole;
    targetRole: string;
  },
): Promise<void> {
  if (input.targetRole !== "LEAD" || input.actorRole === "LEAD") return;
  const workspace = await client.team.findUnique({
    where: { id: input.workspaceId },
    select: { ownerUserId: true },
  });
  if (workspace?.ownerUserId === input.actorUserId) return;
  throw new CollaborationTeamError(
    "LEAD_PROTECTED",
    "Only a lead of this team or the workspace owner can change a lead's role or membership.",
    403,
  );
}

/**
 * The group's VALID leads: ACTIVE LEAD rows held by effective members (still
 * ACTIVE in the workspace). A lead row whose workspace membership has ended
 * leads nothing, so it never satisfies the last-LEAD guard.
 */
function validLeadWhere(teamId: string, workspaceId: string) {
  return { teamId, role: "LEAD" as const, ...effectiveGroupMemberWhere(workspaceId) };
}

const E = {
  notFound: (what: string) =>
    new CollaborationTeamError("team_not_found", `${what} not found.`, 404),
  forbidden: (perm: string) =>
    new CollaborationTeamError(
      "team_forbidden",
      `Permission required: ${perm}.`,
      403,
    ),
  invalid: (msg: string) =>
    new CollaborationTeamError("team_invalid", msg, 400),
  conflict: (msg: string) =>
    new CollaborationTeamError("team_conflict", msg, 409),
  // Members audit CT-01 — Team tasks are a TEAM / Enterprise capability.
  taskCapabilityNotIncluded: (capability: string) =>
    new CollaborationTeamError(
      "ENTITLEMENT_REQUIRED",
      "Team tasks are available on the Team and Enterprise plans.",
      403,
      { entitlement: capability, reason: "review_capability_not_included" },
    ),
  // Members audit CT-12 — a group takes only ACTIVE members of its workspace;
  // a typed refusal so a bulk add can say why each person was not added.
  notWorkspaceMember: () =>
    new CollaborationTeamError(
      "COLLABORATION_MEMBER_NOT_IN_WORKSPACE",
      "Target user is not an active member of the parent workspace.",
      409,
    ),
  // Members audit CT-06 — who may carry a task, as typed refusals: a VIEWER, a
  // suspended or removed member, or a non-member is not someone work can be
  // handed to; an eligible member who cannot reach the record is a different
  // fact with a different fix (grant access first).
  assigneeNotEligible: () =>
    new CollaborationTeamError(
      "TASK_ASSIGNEE_NOT_ELIGIBLE",
      "Assignee is not an active member of this team who can take on work.",
      409,
    ),
  assigneeCannotReachRecord: () =>
    new CollaborationTeamError(
      "TASK_ASSIGNEE_NO_RECORD_ACCESS",
      "Assignee does not have access to this record.",
      409,
    ),
  // Members audit CT-08 — a transition outside the task state machine.
  taskTransitionInvalid: (from: string, to: string) =>
    new CollaborationTeamError(
      "ASSIGNMENT_TRANSITION_INVALID",
      "This task cannot move to that state from where it is now.",
      409,
      { from, to },
    ),
  // The same code and sentence the route binding sends for an archived group
  // (`authorizeCollaborationTeam` with `requireActiveTeam`).
  archived: () =>
    new CollaborationTeamError(
      "collaboration_team_archived",
      "This Collaboration Team is archived. Restore it before making changes.",
      409,
    ),

  // ---------------------------------------------------------------------------
  // Stable invite-accept codes (Teams Entitlement Alignment, 2026-07-14).
  //
  // Every KNOWN accept failure carries a machine code so the accept page
  // can render a specific state instead of parsing message text. The
  // route serialises these as `{ code, error, message, requestId }`.
  // Capacity / plan-restriction failures are NOT here — they propagate
  // from the canonical billing guards as BillingLimitError with
  // TEAM_MEMBER_LIMIT_REACHED / TEAM_INVITES_NOT_INCLUDED (+ details).
  // ---------------------------------------------------------------------------
  inviteNotFound: () =>
    new CollaborationTeamError(
      "INVITE_NOT_FOUND",
      "This invite does not exist. Ask the team to send a new one.",
      404,
    ),
  inviteExpired: () =>
    new CollaborationTeamError(
      "INVITE_EXPIRED",
      "This invite has expired. Ask the team to send a new one.",
      410,
    ),
  inviteRevoked: () =>
    new CollaborationTeamError(
      "INVITE_REVOKED",
      "This invite has been revoked.",
      410,
    ),
  inviterAuthorityLost: () =>
    new CollaborationTeamError(
      "INVITE_INVITER_AUTHORITY_LOST",
      "The person who sent this invitation can no longer add people to this team. Ask a team lead or administrator to add you.",
      409,
    ),
  inviteAlreadyUsed: () =>
    new CollaborationTeamError(
      "INVITE_ALREADY_USED",
      "This invite has already been used. Ask the team to send a new one.",
      409,
    ),
  workspaceMembershipRequired: () =>
    new CollaborationTeamError(
      "WORKSPACE_MEMBERSHIP_REQUIRED",
      "Join the parent workspace first; the team invite cannot be accepted standalone.",
      403,
    ),
};

// =============================================================================
// Token helpers
// =============================================================================

function generateInviteToken(): { raw: string; hash: string } {
  const buf = randomBytes(COLLABORATION_TEAM_INVITE_TOKEN_RANDOM_BYTES);
  // base32 (RFC 4648, no padding) for URL-safety + SMS-readability.
  const raw =
    COLLABORATION_TEAM_INVITE_TOKEN_PREFIX + base32Encode(buf).replace(/=+$/, "");
  const hash = createHash("sha256").update(raw).digest("hex");
  return { raw, hash };
}

function hashInviteToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function base32Encode(buf: Buffer): string {
  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

// =============================================================================
// Validation helpers
// =============================================================================

/** How many members the detail payload previews before the paginated list. */
const DETAIL_MEMBER_PREVIEW = 25;

const NAME_MAX = 120;
const DESC_MAX = 600;

function validateName(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (trimmed.length === 0) throw E.invalid("Team name is required.");
  if (trimmed.length > NAME_MAX)
    throw E.invalid(`Team name max ${NAME_MAX} chars.`);
  return trimmed;
}

function validateDescription(d: string | null | undefined): string | null {
  if (d === null || d === undefined) return null;
  const t = d.trim();
  if (t.length === 0) return null;
  if (t.length > DESC_MAX)
    throw E.invalid(`Description max ${DESC_MAX} chars.`);
  return t;
}

function validateTeamType(t: string | null | undefined): CollaborationTeamType {
  if (!t) return "GENERAL";
  if (
    (COLLABORATION_TEAM_TYPES as ReadonlyArray<string>).includes(t)
  )
    return t as CollaborationTeamType;
  throw E.invalid(
    `team_type must be one of ${COLLABORATION_TEAM_TYPES.join(", ")}.`,
  );
}

function validateRole(r: string | null | undefined): CollaborationTeamRole {
  if (!r) return "MEMBER";
  if ((COLLABORATION_TEAM_ROLES as ReadonlyArray<string>).includes(r))
    return r as CollaborationTeamRole;
  throw E.invalid(`role must be one of ${COLLABORATION_TEAM_ROLES.join(", ")}.`);
}

function validateAssignmentTarget(
  t: string | null | undefined,
): CollaborationTeamAssignmentTarget {
  if (
    !t ||
    !(COLLABORATION_TEAM_ASSIGNMENT_TARGETS as ReadonlyArray<string>).includes(t)
  )
    throw E.invalid("target_type must be CASE, EVIDENCE, or REVIEW.");
  return t as CollaborationTeamAssignmentTarget;
}

function validatePriority(
  p: string | null | undefined,
): CollaborationTeamAssignmentPriority {
  if (!p) return "NORMAL";
  if (
    (COLLABORATION_TEAM_ASSIGNMENT_PRIORITIES as ReadonlyArray<string>).includes(p)
  )
    return p as CollaborationTeamAssignmentPriority;
  throw E.invalid(
    `priority must be one of ${COLLABORATION_TEAM_ASSIGNMENT_PRIORITIES.join(", ")}.`,
  );
}

function validateAssignmentStatus(
  s: string | null | undefined,
): CollaborationTeamAssignmentStatus {
  if (
    !s ||
    !(COLLABORATION_TEAM_ASSIGNMENT_STATUSES as ReadonlyArray<string>).includes(s)
  )
    throw E.invalid(
      `status must be one of ${COLLABORATION_TEAM_ASSIGNMENT_STATUSES.join(", ")}.`,
    );
  return s as CollaborationTeamAssignmentStatus;
}


// =============================================================================
// Activity emitter
// =============================================================================

async function recordActivity(
  client: PrismaClient | Prisma.TransactionClient,
  args: {
    teamId: string;
    workspaceId: string;
    actorUserId: string | null;
    eventType: CollaborationTeamActivityEventType;
    targetType?: string | null;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await client.collaborationTeamActivity.create({
    data: {
      teamId: args.teamId,
      workspaceId: args.workspaceId,
      actorUserId: args.actorUserId,
      eventType: args.eventType,
      targetType: args.targetType ?? null,
      targetId: args.targetId ?? null,
      metadata: (args.metadata ?? {}) as Prisma.InputJsonValue,
    },
  });
  // The group's activity order is its row's `updatedAt` (members audit
  // CT-13). A group deleted in this same transaction has no row to touch.
  await client.collaborationTeam.updateMany({
    where: { id: args.teamId },
    data: { updatedAt: new Date() },
  });
}

// =============================================================================
// Permission helpers
// =============================================================================

/**
 * READ permissions — the only ones a workspace governor may exercise on a
 * group they are not a member of.
 *
 * Kept as an explicit allow-list rather than a "does the name start with read"
 * heuristic: adding a permission to this set has to be a decision somebody
 * makes on purpose, because everything in it is reachable without group
 * membership.
 */
const GOVERNOR_READABLE_PERMISSIONS: ReadonlySet<CollaborationTeamPermission> =
  new Set<CollaborationTeamPermission>(["team.read", "team.activity.read"]);

async function requireMemberWithPermission(
  client: PrismaClient,
  teamId: string,
  actorUserId: string,
  permission: CollaborationTeamPermission,
  /**
   * The caller has already been proven a WORKSPACE GOVERNOR by
   * `authorizeCollaborationTeam` (`viaWorkspaceGovernance`). It is passed down
   * rather than re-derived so there is exactly one place that decides who
   * qualifies — the route binding — and this function cannot disagree with it.
   *
   * It NEVER confers a group role. A governor gets a bounded read and nothing
   * else: any permission outside `GOVERNOR_READABLE_PERMISSIONS` refuses here
   * exactly as it did before, so every mutation path is untouched.
   */
  viaWorkspaceGovernance = false,
): Promise<{ role: CollaborationTeamRole; team: { id: string; workspaceId: string; status: string } }> {
  const team = await client.collaborationTeam.findUnique({
    where: { id: teamId },
    select: { id: true, workspaceId: true, status: true },
  });
  if (!team) throw E.notFound("Team");
  const member = await client.collaborationTeamMember.findFirst({
    where: { teamId, userId: actorUserId, status: "ACTIVE" },
    select: { role: true },
  });
  if (!member) {
    if (
      viaWorkspaceGovernance &&
      GOVERNOR_READABLE_PERMISSIONS.has(permission)
    ) {
      // VIEWER is the least-privileged role in the vocabulary and carries
      // exactly `team.read` + `team.activity.read`. Returning it keeps every
      // downstream `collaborationTeamRoleHasPermission` check meaningful
      // rather than introducing a null role every caller would have to handle
      // — and it cannot over-grant, because VIEWER can do nothing else.
      return { role: "VIEWER", team };
    }
    throw E.forbidden(permission);
  }
  const role = member.role as CollaborationTeamRole;
  if (!collaborationTeamRoleHasPermission(role, permission))
    throw E.forbidden(permission);
  return { role, team };
}

/** PRO-K2-11 — is this person the owner of record of the group's workspace? */
export async function isCollaborationTeamWorkspaceOwner(
  teamId: string,
  userId: string | null,
  client: PrismaClient = defaultPrisma,
): Promise<boolean> {
  if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(teamId)) return false;
  const row = await client.collaborationTeam.findUnique({
    where: { id: teamId },
    select: { workspace: { select: { ownerUserId: true } } },
  });
  return row?.workspace.ownerUserId === userId;
}

/**
 * PRO-K2-11 / DEC-17 — who may ARCHIVE a group: a member holding the group's
 * `team.archive` (LEAD), OR the workspace OWNER of record, who pays for the
 * plan-capped group slots and must be able to reclaim one a member created.
 * The owner's override confers nothing else (no group role, no assignment
 * authority); archive keeps its exact-name confirmation, step-up and audit.
 */
async function requireArchiveAuthority(
  client: PrismaClient,
  teamId: string,
  actorUserId: string,
): Promise<{ team: { id: string; workspaceId: string; status: string } }> {
  try {
    return await requireMemberWithPermission(client, teamId, actorUserId, "team.archive");
  } catch (err) {
    const row = await client.collaborationTeam.findUnique({
      where: { id: teamId },
      select: { id: true, workspaceId: true, status: true, workspace: { select: { ownerUserId: true } } },
    });
    if (!row || row.workspace.ownerUserId !== actorUserId) throw err;
    const owner = await client.teamMember.findFirst({
      where: { teamId: row.workspaceId, userId: actorUserId, status: "ACTIVE" },
      select: { id: true },
    });
    if (!owner) throw err;
    return { team: { id: row.id, workspaceId: row.workspaceId, status: row.status } };
  }
}
// =============================================================================
// Plan-limit enforcement
// =============================================================================
//
// Teams Entitlement Alignment (2026-07-14): the legacy inline checks
// that read `Team.billingPlan` were DELETED. Every capacity / plan gate
// now goes through the canonical entitlement-based billing guards in
// ./billing-guards.ts (assertCanCreateCollaborationTeam /
// assertCollaborationTeamMemberLimit /
// assertCanInviteCollaborationTeamMember) so the service and the route
// layer can never disagree about the commercial contract.

/**
 * AUDIT COMMITS WITH THE CHANGE (members re-audit, third round, N3;
 * members-and-access-model §6).
 *
 * The caller's tenant-audit row for a mutation. Every mutation below runs it
 * INSIDE its own transaction, after the change and before commit, so a refused
 * audit insert rolls the change back and a committed change always has its row.
 * The routes used to write the row after the service had committed, so a failed
 * insert answered 500 for a change that had already happened, with no record.
 *
 * An idempotent no-op writes nothing and has no transaction to share: the row
 * is written on the plain client, still before the call returns, exactly as the
 * success row always was.
 */
export type CollaborationMutationAudit<R = void> = (db: PrismaClient, result: R) => Promise<void>;

// =============================================================================
// Public API
// =============================================================================

// -----------------------------------------------------------------------------
// Teams CRUD
// -----------------------------------------------------------------------------

export async function createCollaborationTeam(
  input: {
    workspaceId: string;
    actorUserId: string;
    name: string;
    description?: string | null;
    teamType?: string | null;
    auditTx?: CollaborationMutationAudit<{ id: string }>;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{ id: string }> {
  const name = validateName(input.name);
  const description = validateDescription(input.description);
  const teamType = validateTeamType(input.teamType);

  // Plan gate — canonical entitlement-based guard (billing identity is
  // the parent workspace's owner). Throws TEAM_PLAN_REQUIRED (402) on
  // zero-team plans (FREE / PAYG) and TEAM_LIMIT_REACHED (409) at-cap.
  const ws = await client.team.findUnique({
    where: { id: input.workspaceId },
    select: { ownerUserId: true },
  });
  if (!ws) throw E.notFound("Workspace");
  // BILLING COMMERCIAL CORRECTNESS (2026-08-27) — the cap is per WORKSPACE,
  // so the guard takes the workspace, not the owner's account.
  // The cap and the resolved plan come back from the guard so the in-transaction
  // re-check below compares against the SAME numbers, resolved once. Resolving
  // them twice would be two answers to one commercial question.
  const cap = await assertCanCreateCollaborationTeam(
    { workspaceId: input.workspaceId, actorUserId: input.actorUserId },
    client,
  );

  const result = await client.$transaction(async (tx) => {
    // The limit is RE-EVALUATED here, inside the creating transaction and
    // under a per-workspace advisory lock. The guard above is a count followed
    // by an unrelated insert; this is the authority. See
    // `lockAndAssertCollaborationTeamCapacity`.
    await lockAndAssertCollaborationTeamCapacity(tx, {
      workspaceId: input.workspaceId,
      plan: cap.plan,
      maxCollaborationTeamsPerWorkspace: cap.maxCollaborationTeamsPerWorkspace,
    });

    const team = await tx.collaborationTeam.create({
      data: {
        workspaceId: input.workspaceId,
        name,
        description,
        teamType,
        status: "ACTIVE",
        createdByUserId: input.actorUserId,
      },
      select: { id: true },
    });
    // Creator becomes LEAD.
    await tx.collaborationTeamMember.create({
      data: {
        teamId: team.id,
        userId: input.actorUserId,
        role: "LEAD",
        status: "ACTIVE",
        invitedByUserId: null,
      },
    });
    await recordActivity(tx, {
      teamId: team.id,
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "TEAM_CREATED",
      metadata: { name, teamType },
    });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, { id: team.id });
    return team;
  });

  return { id: result.id };
}

export type CollaborationTeamSummaryRow = {
  id: string;
  name: string;
  description: string | null;
  teamType: CollaborationTeamType;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAtUtc: Date | null;
  memberCount: number;
  pendingInviteCount: number;
  openAssignmentCount: number;
  /**
   * The two numbers that tell a supervisor which group needs them. Both were
   * already computed and returned; neither was DECLARED, so every consumer of
   * this type was typed as though the list could not say how a group was
   * doing. Declaring them is not a new read — it is the contract catching up
   * with the query.
   *
   * Scope note: these describe the ROWS ON THIS PAGE. The workspace-wide
   * answer is `rollup` on the list response, which is computed from the
   * workspace and not from the page.
   */
  overdueAssignmentCount: number;
  highPriorityAssignmentCount: number;
  lastActivityAt: Date | null;
  viewerRole: CollaborationTeamRole | null;
};

/**
 * ===========================================================================
 * CROSS-GROUP ROLLUP — the workspace's operational position, not the page's.
 * ===========================================================================
 * An Enterprise operator supervising twenty groups needs to know how much work
 * the WORKSPACE is carrying, how much of it nobody owns, and how much of it is
 * in trouble. Every number here is computed from `workspaceId` on
 * `CollaborationTeamAssignment` — the column the model already indexes as
 * `[workspaceId, status]` — so the answer is identical whether the caller
 * asked for ten rows or a hundred, and does not change as they page.
 *
 * This is a projection over the ONE responsibility authority. It is not a
 * second attention engine and it stores nothing: there is no snapshot table
 * behind it, and the numbers are as fresh as the query.
 */
export type CollaborationWorkspaceRollup = {
  groups: {
    /** ACTIVE groups in the workspace. */
    active: number;
    /** Of those, how many are actually carrying open work. */
    withOpenWork: number;
  };
  work: {
    /** OPEN + IN_PROGRESS across every group. */
    open: number;
    /** Open work with no individual assignee — the group holds it, nobody does. */
    unassigned: number;
    overdue: number;
    highPriority: number;
    /**
     * Open work that is overdue OR high/urgent, counted as DISTINCT rows.
     *
     * Deliberately not `overdue + highPriority`: an urgent item that is also
     * late is one problem, and adding the two columns would report it twice
     * and inflate the only number a supervisor triages on.
     */
    attention: number;
    /** Open work falling due inside the same 72h horizon the group overview uses. */
    dueSoon: number;
  };
  workload: {
    /** Distinct people holding open work anywhere in the workspace. */
    people: number;
    /** The heaviest single load, or null when nothing is assigned to anyone. */
    busiest: { userId: string; open: number; overdue: number } | null;
  };
};

/**
 * The workspace-wide cross-group position.
 *
 * AUTHORIZATION IS THE CALLER'S. This function answers a question about the
 * WHOLE workspace, so it must only ever be reached by an actor who has proven
 * workspace governance — `listCollaborationTeams` calls it only under the
 * granted `ALL` scope, which the route grants only to `canGovernWorkspace`.
 * It takes no `actorUserId` precisely so it cannot be mistaken for a
 * participation-scoped read that filters itself.
 */
async function computeWorkspaceRollup(
  workspaceId: string,
  activeGroupCount: number,
  now: Date,
  client: PrismaClient,
): Promise<CollaborationWorkspaceRollup> {
  const openWork = {
    workspaceId,
    status: { in: [...OPEN_ASSIGNMENT_STATUSES] },
  } satisfies Prisma.CollaborationTeamAssignmentWhereInput;
  const overdueWhere = { dueAtUtc: { lt: now } };
  const urgentWhere = { priority: { in: ["HIGH", "URGENT"] } };

  const [
    open,
    unassigned,
    overdue,
    highPriority,
    attention,
    dueSoon,
    groupsWithWork,
    byAssignee,
    overdueByAssignee,
  ] = await Promise.all([
    client.collaborationTeamAssignment.count({ where: openWork }),
    client.collaborationTeamAssignment.count({
      where: { ...openWork, assigneeUserId: null },
    }),
    client.collaborationTeamAssignment.count({
      where: { ...openWork, ...overdueWhere },
    }),
    client.collaborationTeamAssignment.count({
      where: { ...openWork, ...urgentWhere },
    }),
    // DISTINCT rows in trouble — the OR is what stops an urgent-and-late item
    // being counted twice.
    client.collaborationTeamAssignment.count({
      where: { ...openWork, OR: [overdueWhere, urgentWhere] },
    }),
    client.collaborationTeamAssignment.count({
      where: {
        ...openWork,
        dueAtUtc: {
          gte: now,
          lt: new Date(now.getTime() + DUE_SOON_WINDOW_MS),
        },
      },
    }),
    // Bounded by the workspace's group cap, which the entitlement enforces.
    client.collaborationTeamAssignment.groupBy({
      by: ["teamId"],
      where: openWork,
      _count: { _all: true },
    }),
    // Bounded by workspace headcount, which the seat limit enforces.
    client.collaborationTeamAssignment.groupBy({
      by: ["assigneeUserId"],
      where: { ...openWork, assigneeUserId: { not: null } },
      _count: { _all: true },
    }),
    client.collaborationTeamAssignment.groupBy({
      by: ["assigneeUserId"],
      where: { ...openWork, assigneeUserId: { not: null }, ...overdueWhere },
      _count: { _all: true },
    }),
  ]);

  const overdueByUser = new Map<string, number>();
  for (const row of overdueByAssignee) {
    if (row.assigneeUserId) overdueByUser.set(row.assigneeUserId, row._count._all);
  }
  const loads = byAssignee
    .filter((r): r is typeof r & { assigneeUserId: string } =>
      Boolean(r.assigneeUserId),
    )
    .map((r) => ({
      userId: r.assigneeUserId,
      open: r._count._all,
      overdue: overdueByUser.get(r.assigneeUserId) ?? 0,
    }))
    // Ties broken by id so the "busiest" name is stable between two reads
    // that see the same numbers.
    .sort((a, b) => b.open - a.open || a.userId.localeCompare(b.userId));

  return {
    groups: { active: activeGroupCount, withOpenWork: groupsWithWork.length },
    work: { open, unassigned, overdue, highPriority, attention, dueSoon },
    workload: { people: loads.length, busiest: loads[0] ?? null },
  };
}

/**
 * One page of the groups this actor belongs to in this workspace.
 *
 * SEARCH AND SORT MOVED TO THE DATABASE. The list page filtered and sorted an
 * already-fetched array, and the array was whatever fitted under a hard
 * `take: 100` — so on a workspace with more groups than that, searching could
 * not find one that existed and the truncation was silent.
 *
 * Ordering is `(updatedAt desc, id desc)` and the cursor is the id, so a page
 * boundary is stable even when two groups share a timestamp.
 */
/**
 * The list orders the database can answer honestly. "Activity" is the group
 * row's `updatedAt`, which every recorded activity touches
 * (`recordActivity`), so it is the most recent thing that happened in the
 * group. There is no member-count order: the count shown is EFFECTIVE members
 * (ACTIVE in the group AND in the workspace), which no index can order by, and
 * an order by raw rows would rank removed members.
 */
export type CollaborationTeamListSort = "ACTIVITY_DESC" | "ACTIVITY_ASC" | "NAME_ASC";
const COLLABORATION_TEAM_LIST_ORDER: Record<
  CollaborationTeamListSort,
  Prisma.CollaborationTeamOrderByWithRelationInput[]
> = {
  ACTIVITY_DESC: [{ updatedAt: "desc" }, { id: "desc" }],
  ACTIVITY_ASC: [{ updatedAt: "asc" }, { id: "asc" }],
  NAME_ASC: [{ name: "asc" }, { id: "asc" }],
};

export async function listCollaborationTeams(
  input: {
    workspaceId: string;
    actorUserId: string;
    includeArchived?: boolean;
    search?: string | null;
    limit?: number;
    cursor?: string | null;
    /**
     * WCR-6A — PARTICIPATION or GOVERNANCE.
     *
     * `PARTICIPATING` (the default) answers "which groups am I in?" and is the
     * right view for everyone doing the work. `ALL` answers "what groups exist
     * in this workspace?" and is an ADMINISTRATIVE question — the caller must
     * have proven `identity.member.role.change` before asking it, which is
     * OWNER/ADMIN only.
     *
     * The two are separate parameters rather than one widened query because
     * the alternative on offer was to make every OWNER a member of every
     * group, and group membership carries Discussion and Assignment
     * participation with it. Seeing a group is not being in it.
     */
    scope?: "PARTICIPATING" | "ALL";
    /**
     * May this caller see the WORKSPACE-WIDE rollup?
     *
     * Decided by the route from `canGovernWorkspace` and passed down, never
     * re-derived here. It is deliberately independent of `scope`: which rows
     * you asked for is a view preference, whether you may survey the workspace
     * is an authorization decision.
     */
    canSurveyWorkspace?: boolean;
    /**
     * Members audit CT-13 — the type filter, the status filter and the order
     * are the DATABASE'S. They used to run in the browser over the loaded
     * page, so a workspace with more groups than one page sorted and filtered
     * a fragment and called it the list.
     */
    teamType?: string | null;
    status?: "ACTIVE" | "ARCHIVED" | null;
    sort?: CollaborationTeamListSort | null;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{
  teams: CollaborationTeamSummaryRow[];
  nextCursor: string | null;
  /**
   * ACTIVE groups matching the requested SCOPE — the viewer's memberships
   * under PARTICIPATING, the whole workspace under ALL.
   *
   * NOT a capacity number. Capacity is `collaborationTeams.used` on the
   * entitlement projection, which is always workspace-wide. This counted the
   * viewer's memberships and was read as capacity, so a member of one of a
   * workspace's two groups saw "1 of 2" and an enabled Create button.
   */
  totalActive: number;
  /** ACTIVE groups in the WORKSPACE, whoever is in them. Always authoritative. */
  workspaceTotalActive: number;
  scope: "PARTICIPATING" | "ALL";
  /**
   * The workspace-wide cross-group position, or `null` when the caller is not
   * a workspace governor.
   *
   * It is gated on the GRANTED scope rather than the requested one. A
   * participation-scoped caller sees the groups they are in; telling them how
   * much work exists across groups they cannot see would leak the shape of the
   * workspace to somebody the route already decided may not survey it.
   */
  rollup: CollaborationWorkspaceRollup | null;
}> {
  const take = boundedPage(input.limit);
  const search = (input.search ?? "").trim();
  const scope = input.scope === "ALL" ? "ALL" : "PARTICIPATING";
  const participationFilter =
    scope === "ALL"
      ? {}
      : // PRO-K2-06 — the list agrees with every other read of a group
        // (authorizeCollaborationTeam): only an EFFECTIVE member participates.
        // A removed or suspended member kept receiving the team's row and its
        // live counts, then a 404 on opening it.
        {
          members: {
            some: { userId: input.actorUserId, ...effectiveGroupMemberWhere(input.workspaceId) },
          },
        };
  const where = {
    workspaceId: input.workspaceId,
    ...(input.status
      ? { status: input.status }
      : input.includeArchived
        ? {}
        : { status: "ACTIVE" }),
    ...(input.teamType ? { teamType: input.teamType } : {}),
    ...participationFilter,
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { description: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  } satisfies Prisma.CollaborationTeamWhereInput;

  const [totalActive, workspaceTotalActive] = await Promise.all([
    client.collaborationTeam.count({
      where: {
        workspaceId: input.workspaceId,
        status: "ACTIVE",
        ...participationFilter,
      },
    }),
    client.collaborationTeam.count({
      where: { workspaceId: input.workspaceId, status: "ACTIVE" },
    }),
  ]);

  const teams = await client.collaborationTeam.findMany({
    where,
    orderBy: COLLABORATION_TEAM_LIST_ORDER[input.sort ?? "ACTIVITY_DESC"],
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    take: take + 1,
    include: {
      _count: {
        select: {
          // WCR-11 — effective members only (see `effectiveGroupMemberWhere`).
          members: { where: effectiveGroupMemberWhere(input.workspaceId) },
          invites: { where: { status: "PENDING" } },
          assignments: { where: { status: { in: ["OPEN", "IN_PROGRESS"] } } },
        },
      },
      activity: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true },
      },
      members: {
        where: { userId: input.actorUserId },
        select: { role: true, status: true },
        take: 1,
      },
    },
  });
  const page = teams.slice(0, take);

  /**
   * CROSS-GROUP OPERATIONAL COMPARISON — two grouped queries for the page.
   *
   * The list could say how many groups a workspace had and nothing about how
   * any of them were doing, so an Enterprise operator supervising twenty
   * groups had to open each one to find the one that was drowning. "How is
   * operational responsibility distributed across units?" is the governance
   * question, and it is exactly the question Home does not answer.
   *
   * `groupBy` over the page's ids — NOT one query per row, and NOT a count of
   * anything unbounded. Two queries regardless of page size, and they cost the
   * same whether a group holds ten items or ten thousand.
   */
  const now = new Date();
  const pageIds = page.map((t) => t.id);
  const [overdueRows, urgentRows] = pageIds.length
    ? await Promise.all([
        client.collaborationTeamAssignment.groupBy({
          by: ["teamId"],
          where: {
            teamId: { in: pageIds },
            status: { in: [...OPEN_ASSIGNMENT_STATUSES] },
            dueAtUtc: { lt: now },
          },
          _count: { _all: true },
        }),
        client.collaborationTeamAssignment.groupBy({
          by: ["teamId"],
          where: {
            teamId: { in: pageIds },
            status: { in: [...OPEN_ASSIGNMENT_STATUSES] },
            priority: { in: ["HIGH", "URGENT"] },
          },
          _count: { _all: true },
        }),
      ])
    : [[], []];
  const overdueByTeam = new Map(
    overdueRows.map((r) => [r.teamId, r._count._all]),
  );
  const urgentByTeam = new Map(urgentRows.map((r) => [r.teamId, r._count._all]));

  /*
   * WORKSPACE-WIDE, AND GATED ON GOVERNANCE — NOT ON THE LIST SCOPE.
   *
   * This was gated on the GRANTED list scope, which conflated two different
   * questions. "Which rows do I want to see?" is a view preference; "may I
   * survey this workspace?" is an authorization decision the route has already
   * made as `canGovernWorkspace`. Tying the rollup to the former meant a
   * governor looking at their own teams saw no operational summary at all, and
   * had to switch the list to All Teams to discover that open work,
   * unassigned work and workload figures existed — supervision hidden behind a
   * toggle nobody would think to press.
   *
   * `canSurveyWorkspace` is passed down explicitly rather than re-derived, so
   * there is exactly one place that decides who qualifies — the route binding
   * — and this function cannot disagree with it. A caller without it still
   * gets `null`, and the workspace-wide counts are never computed at all.
   *
   * Still computed from `workspaceId`, never from `pageIds`: the whole point is
   * that it does not move when the operator pages or narrows their search.
   */
  const rollup = input.canSurveyWorkspace
    ? await computeWorkspaceRollup(
        input.workspaceId,
        workspaceTotalActive,
        now,
        client,
      )
    : null;

  return {
    nextCursor: teams.length > take ? page[page.length - 1]?.id ?? null : null,
    totalActive,
    workspaceTotalActive,
    scope,
    rollup,
    teams: page.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    teamType: t.teamType as CollaborationTeamType,
    status: t.status,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    archivedAtUtc: t.archivedAtUtc,
    memberCount: (t._count.members as number) ?? 0,
    pendingInviteCount: (t._count.invites as number) ?? 0,
    openAssignmentCount: (t._count.assignments as number) ?? 0,
    // The two numbers that tell a supervisor which group needs them.
    overdueAssignmentCount: overdueByTeam.get(t.id) ?? 0,
    highPriorityAssignmentCount: urgentByTeam.get(t.id) ?? 0,
    lastActivityAt: t.activity[0]?.createdAt ?? null,
    viewerRole:
      t.members[0] && t.members[0].status === "ACTIVE"
        ? (t.members[0].role as CollaborationTeamRole)
        : null,
    })),
  };
}

export async function getCollaborationTeamDetail(
  /**
   * `workspaceId` is the PROVEN workspace from the route's authorization
   * context, and it is required.
   *
   * This function used to take a team id and an actor and nothing else, so a
   * member of a team could read it while operating in a different workspace —
   * the read was bound to the group, never to the tenant that contains it.
   * Route-level binding now refuses that first; this assertion means the
   * service cannot be reached past it either, and a future caller cannot
   * reintroduce the hole by forgetting.
   */
  input: {
    teamId: string;
    workspaceId: string;
    actorUserId: string;
    /** Proven by the route binding — a bounded READ for a workspace governor. */
    viaWorkspaceGovernance?: boolean;
    /**
     * PRO-K2-09 (WS-ENT) — the WORKSPACE layer of "two layers, both required":
     * the caller holds the workspace collaboration write permission. A
     * workspace VIEWER given a writing group role was offered a composer and
     * Add people, and every write answered the anti-enumeration 404.
     * Undefined keeps the group-only answer (non-route callers).
     */
    workspaceWriteAllowed?: boolean;
  },
  client: PrismaClient = defaultPrisma,
) {
  /**
   * THE MEMBER ARRAY IS A FIRST PAGE, NOT THE POPULATION.
   *
   * This used to `include` every member with no `take` — 1,001 rows and
   * 386 KB against a real database, every address in the payload, rendered as
   * a thousand table rows with a thousand role dropdowns and no search anywhere
   * to escape it. The full membership now has its own paginated, searchable
   * endpoint (`GET .../members`); what the detail carries is the first page
   * plus the counts a header needs.
   */
  const team = await client.collaborationTeam.findUnique({
    where: { id: input.teamId },
    include: {
      members: {
        // WCR-11 — the preview shows EFFECTIVE members, so the first page and
        // the count beside it are counting the same population.
        where: effectiveGroupMemberWhere(input.workspaceId),
        orderBy: { joinedAt: "asc" },
        take: DETAIL_MEMBER_PREVIEW,
        include: {
          user: {
            select: {
              id: true,
              email: true,
              displayName: true,
              firstName: true,
              lastName: true,
              avatarUrl: true,
            },
          },
        },
      },
      invites: {
        where: { status: { in: ["PENDING", "ACCEPTED"] } },
        orderBy: { createdAt: "desc" },
        take: 50,
      },
      _count: {
        select: {
          assignments: true,
        },
      },
      // AUD-0051 — whose seat the workspace owner is (never counted).
      workspace: { select: { ownerUserId: true } },
    },
  });
  if (!team || team.workspaceId !== input.workspaceId) throw E.notFound("Team");
  // The viewer's own membership is proven independently of the page above: on a
  // large team the first page will not contain them.
  const viewerRow = await client.collaborationTeamMember.findFirst({
    where: { teamId: input.teamId, userId: input.actorUserId, status: "ACTIVE" },
    select: { role: true },
  });
  /**
   * A WORKSPACE GOVERNOR IS NOT A MEMBER, AND MUST NOT BE PROJECTED AS ONE.
   *
   * They reach this read through the third authorization state, proven at the
   * route (`viaWorkspaceGovernance`). They get VIEWER — the least-privileged
   * role in the vocabulary, carrying only `team.read` and
   * `team.activity.read` — so every `viewerRole`-driven affordance in the
   * client resolves to "can look, can do nothing", which is exactly true.
   *
   * They are NOT written into `collaboration_team_members`. Auto-joining every
   * owner to every group would grant Discussion participation and assignment
   * authority as a side effect of administration, which is the reason this gap
   * existed rather than an oversight.
   */
  if (!viewerRow && !input.viaWorkspaceGovernance) throw E.notFound("Team");
  const viewer = { role: viewerRow?.role ?? "VIEWER" };
  const [activeMemberCount, capacityMemberCount, pendingInviteCount, validLeadCount, openAssignmentCount] = await Promise.all([
    client.collaborationTeamMember.count({
      // WCR-11 — effective members only.
      where: { teamId: input.teamId, ...effectiveGroupMemberWhere(input.workspaceId) },
    }),
    // AUD-0051 — the members that occupy a capacity place: the SAME predicate
    // the member-limit guard enforces (the workspace owner never consumes
    // one). The console compared `activeMemberCount`, owner included, with the
    // limit: the last paid place could not be filled and a full team read
    // "11 of 10".
    client.collaborationTeamMember.count({
      where: { teamId: input.teamId, ...capacityMemberWhere(input.workspaceId, team.workspace.ownerUserId) },
    }),
    client.collaborationTeamInvite.count({
      where: { teamId: input.teamId, status: "PENDING" },
    }),
    // Members ledger X5 — whether the group still has a valid lead, so the
    // workspace owner is offered Lead recovery only when it is needed.
    client.collaborationTeamMember.count({ where: validLeadWhere(input.teamId, input.workspaceId) }),
    // PRO-K2-18 — the Work badge counts open work, not every task ever.
    client.collaborationTeamAssignment.count({
      where: { teamId: input.teamId, status: { notIn: ["COMPLETED", "CANCELLED"] } },
    }),
  ]);
  /**
   * An address is administrative data. A VIEWER reads the team; an EXTERNAL
   * collaborator holds `team.read` and is not even staff. Neither is a member
   * manager, and neither used to be stopped from receiving every teammate's
   * address in this payload.
   */
  const viewerCanSeeContact = collaborationTeamRoleHasPermission(
    viewer.role as CollaborationTeamRole,
    "team.member.invite",
  );
  return {
    id: team.id,
    workspaceId: team.workspaceId,
    name: team.name,
    description: team.description,
    teamType: team.teamType as CollaborationTeamType,
    status: team.status,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
    archivedAtUtc: team.archivedAtUtc,
    viewerRole: viewer.role as CollaborationTeamRole,
    // PHASE 12 POINT 4 STEP 1 — SERVER-projected viewer authority.
    //
    // The web console used to compute `viewerRole === "LEAD" || "ADMIN"` in
    // three places to decide whether to render comment moderation, guest
    // management and access-review controls. Each flag below is computed by
    // the SAME predicate its gate in `collaboration-completion.service.ts`
    // uses — `isCollaborationTeamModerator` for comment moderation
    // (editComment / deleteComment) and access reviews, and the shared
    // permission catalog for guests (listGuests). Those gates remain the
    // enforcement point on every direct API call. (The access-review writers
    // openAccessReview / decideAccessReviewItem / completeAccessReview and
    // revokeGuest were removed with their retired routes, 2026-09-17.)
    viewerCapabilities: {
      canModerateComments: input.workspaceWriteAllowed !== false && isCollaborationTeamModerator(viewer.role),
      // PRO-096 — the predicate the comment writers enforce.
      canComment:
        input.workspaceWriteAllowed !== false &&
        collaborationTeamRoleHasPermission(viewer.role as CollaborationTeamRole, "team.comment.post"),
      canManageGuests:
        input.workspaceWriteAllowed !== false &&
        collaborationTeamRoleHasPermission(viewer.role as CollaborationTeamRole, "team.member.invite"),
      canManageAccessReviews: input.workspaceWriteAllowed !== false && isCollaborationTeamModerator(viewer.role),
      /** PRO-K2-09 — the workspace layer, so a surface can say why it is read-only. */
      workspaceWriteAllowed: input.workspaceWriteAllowed !== false,
      // PRO-K2-11 — archive/restore: the group's LEAD or the workspace owner.
      canArchive:
        collaborationTeamRoleHasPermission(viewer.role as CollaborationTeamRole, "team.archive") ||
        team.workspace.ownerUserId === input.actorUserId,
    },
    /**
     * PRO-KZ-03 (WS-ENT) — lead recovery (recoverCollaborationTeamLead) is the
     * WORKSPACE OWNER's, whether or not they are in the group. The page keyed
     * its banner on how the detail was read (viaWorkspaceGovernance), so an
     * ADMIN was offered a control the server refuses and an owner who is an
     * ordinary member was not offered one it accepts.
     */
    viewerIsWorkspaceOwner: team.workspace.ownerUserId === input.actorUserId,
    activeMemberCount,
    capacityMemberCount,
    pendingInviteCount,
    validLeadCount,
    memberPreviewLimit: DETAIL_MEMBER_PREVIEW,
    members: team.members.map((m) => ({
      id: m.id,
      userId: m.userId,
      role: m.role as CollaborationTeamRole,
      status: m.status,
      joinedAt: m.joinedAt,
      suspendedAt: m.suspendedAt,
      removedAt: m.removedAt,
      user: {
        id: m.user.id,
        email: viewerCanSeeContact ? m.user.email : null,
        displayName: safeDisplayName(m.user),
        firstName: m.user.firstName,
        lastName: m.user.lastName,
        avatarUrl: m.user.avatarUrl,
      },
    })),
    invites: team.invites.map((inv) => ({
      id: inv.id,
      channel: inv.channel as CollaborationTeamInviteChannel,
      email: viewerCanSeeContact ? inv.email : maskEmail(inv.email ?? ""),
      // WCR-17 — the address was masked for a non-manager and the phone number
      // beside it was not, which makes the masking decorative: the same person
      // is identified either way. The population is finite and shrinking (no
      // SMS invitation can be created any more) but the historical rows are
      // still read by every VIEWER and EXTERNAL member of the group.
      phone: viewerCanSeeContact ? inv.phone : maskPhone(inv.phone),
      role: inv.role as CollaborationTeamRole,
      status: inv.status,
      expiresAtUtc: inv.expiresAtUtc,
      maxUses: inv.maxUses,
      useCount: inv.useCount,
      createdAt: inv.createdAt,
      deliveryStatus: inv.deliveryStatus,
    })),
    assignmentCount: team._count.assignments as number,
    openAssignmentCount,
  };
}

export async function updateCollaborationTeam(
  input: {
    teamId: string;
    actorUserId: string;
    name?: string;
    description?: string | null;
    teamType?: string;
    auditTx?: CollaborationMutationAudit;
  },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  const { team } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.update_settings",
  );
  const data: Prisma.CollaborationTeamUpdateInput = {};
  const meta: Record<string, unknown> = {};
  let renamed = false;
  let descriptionChanged = false;
  let typeChanged = false;

  if (input.name !== undefined) {
    const name = validateName(input.name);
    data.name = name;
    meta.name = name;
    renamed = true;
  }
  if (input.description !== undefined) {
    const description = validateDescription(input.description);
    data.description = description;
    meta.description = description;
    descriptionChanged = true;
  }
  if (input.teamType !== undefined) {
    const teamType = validateTeamType(input.teamType);
    data.teamType = teamType;
    meta.teamType = teamType;
    typeChanged = true;
  }
  if (Object.keys(data).length === 0) {
    if (input.auditTx) await input.auditTx(client, undefined);
    return;
  }

  await client.$transaction(async (tx) => {
    await tx.collaborationTeam.update({
      where: { id: input.teamId },
      data,
    });
    if (renamed)
      await recordActivity(tx, {
        teamId: input.teamId,
        workspaceId: team.workspaceId,
        actorUserId: input.actorUserId,
        eventType: "TEAM_RENAMED",
        metadata: meta,
      });
    if (descriptionChanged)
      await recordActivity(tx, {
        teamId: input.teamId,
        workspaceId: team.workspaceId,
        actorUserId: input.actorUserId,
        eventType: "TEAM_DESCRIPTION_CHANGED",
        metadata: meta,
      });
    if (typeChanged)
      await recordActivity(tx, {
        teamId: input.teamId,
        workspaceId: team.workspaceId,
        actorUserId: input.actorUserId,
        eventType: "TEAM_TYPE_CHANGED",
        metadata: meta,
      });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, undefined);
  });
}

/**
 * ===========================================================================
 * ARCHIVE COLLABORATION TEAM — the one retirement (2026-10-28).
 * ===========================================================================
 *
 * A Collaboration Team is NEVER customer-deleted. It used to have two exits:
 * archive, and a permanent delete for a group with no "operational history" —
 * whose cascade still took its members, invites, activity and notification
 * preferences with it. Responsibility for evidence work is provenance: who was
 * in the group, when, and what they were asked to do stays answerable for as
 * long as the workspace exists. So there is one exit, and it preserves.
 *
 * Archiving:
 *   - keeps the row, its membership rows (as they were), assignments,
 *     discussion, activity and audit history — nothing is deleted;
 *   - ends new activity: every mutation route requires an ACTIVE group, the
 *     invite acceptance path refuses an archived one, and the status write
 *     is what `teamGrantReaches` / placement read, so every Case grant and
 *     every member's reach THROUGH the group ends at the same instant;
 *   - settles live work through the task state machine (CANCELLED, recorded
 *     on the group's timeline) and revokes pending invitations;
 *   - ends shares and external-review grants whose creator reached the
 *     record only through this group (`revokeGrantsLostWithGroupReachTx`);
 *   - frees one active-Team slot (capacity counts ACTIVE groups only).
 *
 * It is one transaction under a row lock: the first archive transitions and
 * writes the ONE success audit row; a concurrent or repeated archive finds
 * the row already ARCHIVED, changes nothing and records nothing as success.
 *
 * Step-up is the ROUTE's job and happens before this is called: nothing here
 * may run for an unverified actor.
 */
export type CollaborationTeamArchiveImpact = {
  teamId: string;
  teamName: string;
  status: string;
  /** Accepted, effective members of the group (owner included). */
  acceptedMembers: number;
  /** Cases this group was granted; that reach ends with the archive. */
  caseGrants: number;
  /** Live tasks (OPEN / IN_PROGRESS / REASSIGNED) — settled as CANCELLED. */
  openAssignments: number;
  /** Pending group invitations — revoked. */
  pendingInvites: number;
  /** What becomes unavailable, as stable keys the surfaces word. */
  unavailable: ReadonlyArray<string>;
  /** What stays, as stable keys. */
  preserved: ReadonlyArray<string>;
  /**
   * Restore can always be REQUESTED by whoever may archive; whether it then
   * succeeds is decided at that moment against these, all re-checked.
   */
  restore: { requestable: true; rechecks: ReadonlyArray<string> };
};

const ARCHIVE_UNAVAILABLE = [
  "case_access_through_team",
  "new_tasks",
  "discussion_posts",
  "new_members_and_invitations",
  "team_settings_changes",
] as const;
const ARCHIVE_PRESERVED = [
  "team_record",
  "membership_history",
  "assignments_history",
  "discussion_history",
  "activity_history",
  "audit_history",
] as const;
const RESTORE_RECHECKS = [
  "plan_entitlement",
  "active_team_count",
  "per_team_member_capacity",
  "workspace_lifecycle",
  "organization_lifecycle",
  "enterprise_contract",
] as const;

/** Every non-terminal state of the Team task machine. */
const LIVE_TEAM_TASK_STATUSES = ["OPEN", "IN_PROGRESS", "REASSIGNED"] as const;

async function countArchiveImpact(
  client: PrismaClient,
  team: { id: string; workspaceId: string },
): Promise<Pick<CollaborationTeamArchiveImpact, "acceptedMembers" | "caseGrants" | "openAssignments" | "pendingInvites">> {
  const [acceptedMembers, caseGrants, openAssignments, pendingInvites] = await Promise.all([
    client.collaborationTeamMember.count({
      where: { ...effectiveGroupMemberWhere(team.workspaceId), teamId: team.id },
    }),
    client.caseCollaborationTeamAccess.count({ where: { collaborationTeamId: team.id } }),
    client.collaborationTeamAssignment.count({
      where: { teamId: team.id, status: { in: [...LIVE_TEAM_TASK_STATUSES] } },
    }),
    client.collaborationTeamInvite.count({ where: { teamId: team.id, status: "PENDING" } }),
  ]);
  return { acceptedMembers, caseGrants, openAssignments, pendingInvites };
}

/**
 * The impact preview the confirmation shows BEFORE step-up. Authorised as the
 * archive itself (`team.archive`): only someone who may archive needs it, and
 * it discloses counts of the group's own records, never their content.
 */
export async function assessCollaborationTeamArchiveImpact(
  input: { teamId: string; actorUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<CollaborationTeamArchiveImpact> {
  // PRO-K2-11 — the same authority as the archive itself (LEAD or owner).
  const { team } = await requireArchiveAuthority(client, input.teamId, input.actorUserId);
  const row = await client.collaborationTeam.findUniqueOrThrow({
    where: { id: input.teamId },
    select: { name: true, status: true },
  });
  const counts = await countArchiveImpact(client, team);
  return {
    teamId: team.id,
    teamName: row.name,
    status: row.status,
    ...counts,
    unavailable: ARCHIVE_UNAVAILABLE,
    preserved: ARCHIVE_PRESERVED,
    restore: { requestable: true, rechecks: RESTORE_RECHECKS },
  };
}

/**
 * The exact-name confirmation, checked server-side too: a client that skipped
 * its own typed confirmation cannot archive by sending the request anyway.
 * Exact means exact — case and spacing included — because the point is that
 * the person read which group they are retiring.
 */
export async function assertArchiveConfirmation(
  input: { teamId: string; actorUserId: string; confirmName: string },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  await requireArchiveAuthority(client, input.teamId, input.actorUserId);
  const row = await client.collaborationTeam.findUniqueOrThrow({
    where: { id: input.teamId },
    select: { name: true },
  });
  if (input.confirmName !== row.name) {
    throw new CollaborationTeamError(
      "ARCHIVE_CONFIRMATION_MISMATCH",
      "Type the Collaboration Team's exact name to archive it.",
      400,
    );
  }
}

export type ArchiveCollaborationTeamResult = {
  /** False when the group was already archived: nothing changed. */
  changed: boolean;
  summary: {
    acceptedMembers: number;
    caseGrants: number;
    cancelledAssignments: number;
    revokedInvites: number;
  } | null;
};

export async function archiveCollaborationTeam(
  input: {
    teamId: string;
    actorUserId: string;
    reason?: string | null;
    auditTx?: CollaborationMutationAudit<NonNullable<ArchiveCollaborationTeamResult["summary"]>>;
  },
  client: PrismaClient = defaultPrisma,
): Promise<ArchiveCollaborationTeamResult> {
  const reason = input.reason?.trim().slice(0, 500) || null;
  return client.$transaction(async (tx) => {
    const db = tx as unknown as PrismaClient;
    // One transition: the row is locked, then re-read. A concurrent archive
    // waits here and then finds ARCHIVED.
    await tx.$queryRaw`SELECT "id" FROM "collaboration_teams" WHERE "id" = ${input.teamId}::uuid FOR UPDATE`;
    // Authority re-checked under the lock: a LEAD demoted meanwhile is refused.
    const { team } = await requireArchiveAuthority(db, input.teamId, input.actorUserId);
    if (team.status === "ARCHIVED") return { changed: false, summary: null };

    const counts = await countArchiveImpact(db, team);
    const moved = await tx.collaborationTeam.updateMany({
      where: { id: input.teamId, status: "ACTIVE" },
      data: {
        status: "ARCHIVED",
        archivedAtUtc: new Date(),
        archivedByUserId: input.actorUserId,
        archiveReason: reason,
      },
    });
    if (moved.count === 0) return { changed: false, summary: null };

    /**
     * AN ARCHIVED GROUP CARRIES NO LIVE WORK (members audit CT-11).
     *
     * Live tasks are settled through the task state machine — CANCELLED, every
     * one recorded on the group's timeline — never deleted, so the history of
     * who was asked to do what survives. REASSIGNED is live too (the release
     * module's own definition); it was left behind before.
     */
    const live = await tx.collaborationTeamAssignment.findMany({
      where: { teamId: input.teamId, status: { in: [...LIVE_TEAM_TASK_STATUSES] } },
      select: { id: true, status: true },
    });
    let cancelledAssignments = 0;
    for (const a of live) {
      const written = await tx.collaborationTeamAssignment.updateMany({
        where: { id: a.id, status: a.status },
        data: { status: "CANCELLED" },
      });
      if (written.count === 0) continue;
      cancelledAssignments += 1;
      await recordActivity(tx, {
        teamId: input.teamId,
        workspaceId: team.workspaceId,
        actorUserId: input.actorUserId,
        eventType: "ASSIGNMENT_CANCELLED",
        targetType: "ASSIGNMENT",
        targetId: a.id,
        metadata: { assignmentId: a.id, reason: "team_archived", previousStatus: a.status },
      });
    }
    // A pending invitation to an archived group can never be honoured.
    const revoked = await tx.collaborationTeamInvite.updateMany({
      where: { teamId: input.teamId, status: "PENDING" },
      data: { status: "REVOKED", revokedAtUtc: new Date() },
    });
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "TEAM_ARCHIVED",
      metadata: {
        ...(reason ? { reason } : {}),
        cancelledAssignments,
        revokedInvites: revoked.count,
      },
    });
    // The group's case reach ends with it: grants its members created on
    // cases granted only to it end too.
    await revokeGrantsLostWithGroupReachTx(tx, { teamId: input.teamId, actorUserId: input.actorUserId });
    const summary = {
      acceptedMembers: counts.acceptedMembers,
      caseGrants: counts.caseGrants,
      cancelledAssignments,
      revokedInvites: revoked.count,
    };
    if (input.auditTx) await input.auditTx(db, summary);
    return { changed: true, summary };
  });
}

/**
 * RESTORE A COLLABORATION TEAM (formerly "reopen", WCR-13).
 *
 * An archived group frees a slot, so restoring one competes with creating
 * one; and the world may have changed since it was archived. Everything that
 * admits a group is RE-CHECKED here, at restore time, inside one transaction
 * under the same locks creation takes:
 *
 *   - the subscription lifecycle (a restricted workspace adds no capacity);
 *   - the workspace is not closed, and a governing Organization is ACTIVE;
 *   - the plan includes Collaboration Teams, and the Enterprise contract is
 *     ACTIVE and grants them (the contract-first resolver fails closed);
 *   - the ACTIVE-group count is below the limit (creation lock, recount);
 *   - the group's accepted, effective non-owner members fit the per-group
 *     limit — a group archived on TEAM with ten cannot return on PRO.
 *
 * Nothing archived is "un-cancelled": settled tasks and revoked invitations
 * stay as the history records them.
 */
export async function unarchiveCollaborationTeam(
  input: { teamId: string; actorUserId: string; auditTx?: CollaborationMutationAudit },
  client: PrismaClient = defaultPrisma,
): Promise<{ changed: boolean }> {
  // Restoring is the inverse of archiving and carries the same authority
  // (PRO-K2-11: the group LEAD or the workspace owner of record).
  const { team } = await requireArchiveAuthority(client, input.teamId, input.actorUserId);
  if (team.status === "ACTIVE") return { changed: false };

  await assertRestoreLifecycleAllows(team.workspaceId, client);
  // Resolved OUTSIDE the transaction, once, so the in-transaction re-check
  // compares against the same numbers rather than resolving a second answer.
  const cap = await assertCanCreateCollaborationTeam(
    { workspaceId: team.workspaceId, actorUserId: input.actorUserId },
    client,
  );

  return client.$transaction(async (tx) => {
    await lockAndAssertCollaborationTeamCapacity(tx, {
      workspaceId: team.workspaceId,
      plan: cap.plan,
      maxCollaborationTeamsPerWorkspace: cap.maxCollaborationTeamsPerWorkspace,
    });
    await lockAndAssertCollaborationTeamMemberCapacity(tx, {
      teamId: input.teamId,
      addingUserIds: [],
      requireWithinCapacity: true,
    });
    const moved = await tx.collaborationTeam.updateMany({
      where: { id: input.teamId, status: "ARCHIVED" },
      data: { status: "ACTIVE", archivedAtUtc: null },
    });
    // A concurrent restore won: nothing to record.
    if (moved.count === 0) return { changed: false };
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "TEAM_REOPENED",
    });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, undefined);
    return { changed: true };
  });
}

/**
 * The lifecycle half of the restore re-check, asked of the canonical
 * authorities: the subscription lifecycle adapter every Collaboration Team
 * mutation uses, and the workspace / Organization state the invitation
 * acceptance reads (`organizationLifecycleApplies`).
 */
async function assertRestoreLifecycleAllows(
  workspaceId: string,
  client: PrismaClient,
): Promise<void> {
  const workspace = await client.team.findUnique({
    where: { id: workspaceId },
    select: {
      closedAtUtc: true,
      workspaceKind: true,
      organization: { select: { status: true } },
    },
  });
  if (!workspace || workspace.closedAtUtc !== null) {
    throw new CollaborationTeamError(
      "WORKSPACE_NOT_ACTIVE",
      "This workspace is closed, so its Collaboration Teams cannot be restored.",
      409,
    );
  }
  if (
    organizationLifecycleApplies(workspace.workspaceKind ?? "UNKNOWN") &&
    workspace.organization?.status !== "ACTIVE"
  ) {
    throw new CollaborationTeamError(
      "ORGANIZATION_NOT_ACTIVE",
      "This organization is not active, so its Collaboration Teams cannot be restored.",
      409,
    );
  }
  await assertSubscriptionActiveOrGraceAllowed({ workspaceId }, client);
}


// -----------------------------------------------------------------------------
// Members
// -----------------------------------------------------------------------------

export async function addExistingMember(
  input: {
    teamId: string;
    actorUserId: string;
    userIdToAdd: string;
    role?: string;
    auditTx?: CollaborationMutationAudit<{ id: string }>;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{ id: string }> {
  const { team, role: actorRole } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.member.invite",
  );
  const role = validateRole(input.role);
  assertGroupRoleWithinActorAuthority(actorRole, role);

  // Confirm the user is a member of the parent workspace (cross-workspace
  // additions are forbidden — collaboration teams never cross workspace lines).
  const ws = await client.teamMember.findFirst({
    where: {
      teamId: team.workspaceId,
      userId: input.userIdToAdd,
      status: "ACTIVE",
    },
    select: { id: true },
  });
  if (!ws) throw E.notWorkspaceMember();

  // An archived group grants no new access (members audit CT-11).
  if (team.status !== "ACTIVE") throw E.archived();

  const result = await client.$transaction(async (tx) => {
    // CT-02 / CT-15 — serialised per group: the capacity count, the existing
    // row and the write are one decision, so two concurrent adds can neither
    // exceed the cap nor race the unique index into a 500.
    await lockAndAssertCollaborationTeamMemberCapacity(tx, {
      teamId: input.teamId,
      addingUserIds: [input.userIdToAdd],
    });
    const existing = await tx.collaborationTeamMember.findUnique({
      where: {
        collaboration_team_member_team_user_uniq: {
          teamId: input.teamId,
          userId: input.userIdToAdd,
        },
      },
      select: { id: true, status: true },
    });
    let row;
    if (existing) {
      // Adding someone who is already a member is idempotent: the answer is
      // the membership they already hold, with nothing written.
      if (existing.status === "ACTIVE") {
        if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, { id: existing.id });
        return { id: existing.id };
      }
      row = await tx.collaborationTeamMember.update({
        where: { id: existing.id },
        data: {
          role,
          status: "ACTIVE",
          invitedByUserId: input.actorUserId,
          joinedAt: new Date(),
          suspendedAt: null,
          removedAt: null,
          statusReason: null,
        },
        select: { id: true },
      });
      await recordActivity(tx, {
        teamId: input.teamId,
        workspaceId: team.workspaceId,
        actorUserId: input.actorUserId,
        eventType: "MEMBER_REINSTATED",
        targetType: "USER",
        targetId: input.userIdToAdd,
        metadata: { role },
      });
    } else {
      row = await tx.collaborationTeamMember.create({
        data: {
          teamId: input.teamId,
          userId: input.userIdToAdd,
          role,
          status: "ACTIVE",
          invitedByUserId: input.actorUserId,
        },
        select: { id: true },
      });
      await recordActivity(tx, {
        teamId: input.teamId,
        workspaceId: team.workspaceId,
        actorUserId: input.actorUserId,
        eventType: "MEMBER_ADDED",
        targetType: "USER",
        targetId: input.userIdToAdd,
        metadata: { role },
      });
    }
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, { id: row.id });
    return row;
  });
  return result;
}

/**
 * LEAD RECOVERY (members ledger X5, 2026-10-28).
 *
 * A group can be left with no valid LEAD: a departing workspace member's
 * group rows end with their membership (`standing-reach.ts`), and nothing
 * names a successor. Every LEAD-gated write — archive, settings, granting
 * LEAD — then refused everyone, and the workspace OWNER, whom
 * `assertMayActOnLead` names as the other authority over leads, had no path:
 * a governor holds no group role.
 *
 * This is that path, and only that path:
 *   - only the workspace OWNER (the same authority `assertMayActOnLead` admits);
 *   - only while the group has NO valid lead (checked under the membership
 *     lock, so it cannot race a LEAD being appointed the ordinary way);
 *   - the new LEAD is an effective member of the group, or the owner
 *     themself (who consumes no group seat);
 *   - recorded on the group's timeline and in the canonical audit, in the
 *     same transaction.
 */
export async function recoverCollaborationTeamLead(
  input: {
    teamId: string;
    actorUserId: string;
    newLeadUserId: string;
    auditTx?: CollaborationMutationAudit<{ memberId: string; previousRole: string | null }>;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{ memberId: string }> {
  const team = await client.collaborationTeam.findUnique({
    where: { id: input.teamId },
    select: { id: true, workspaceId: true, status: true, workspace: { select: { ownerUserId: true } } },
  });
  if (!team) throw E.notFound("Team");
  if (team.workspace.ownerUserId !== input.actorUserId) {
    throw new CollaborationTeamError(
      "LEAD_RECOVERY_OWNER_ONLY",
      "Only the workspace owner can appoint a lead for a team that has none.",
      403,
    );
  }
  if (team.status !== "ACTIVE") throw E.archived();

  return client.$transaction(async (tx) => {
    // Serialised with an archive (which locks the row FOR UPDATE): a lead is
    // never appointed on a group archived in between (closure audit N-8).
    const locked = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT "status" FROM "collaboration_teams" WHERE "id" = ${input.teamId}::uuid FOR SHARE
    `;
    if (locked[0]?.status !== "ACTIVE") throw E.archived();
    await lockCollaborationTeamMembership(tx, input.teamId);
    const leads = await tx.collaborationTeamMember.count({
      where: validLeadWhere(input.teamId, team.workspaceId),
    });
    if (leads > 0) {
      throw new CollaborationTeamError(
        "LEAD_PRESENT",
        "This team already has a lead. Ask them to change its leadership.",
        409,
      );
    }
    const existing = await tx.collaborationTeamMember.findFirst({
      where: { teamId: input.teamId, userId: input.newLeadUserId, ...effectiveGroupMemberWhere(team.workspaceId) },
      select: { id: true, role: true },
    });
    let memberId: string;
    let previousRole: string | null = null;
    if (existing) {
      previousRole = existing.role;
      await tx.collaborationTeamMember.update({ where: { id: existing.id }, data: { role: "LEAD" } });
      memberId = existing.id;
    } else if (input.newLeadUserId === team.workspace.ownerUserId) {
      // The owner appoints themself; any earlier row of theirs is reused.
      const prior = await tx.collaborationTeamMember.findFirst({
        where: { teamId: input.teamId, userId: input.newLeadUserId },
        select: { id: true, role: true },
      });
      if (prior) {
        previousRole = prior.role;
        await tx.collaborationTeamMember.update({
          where: { id: prior.id },
          // A returning row is a fresh appointment: no stale removal state.
          data: { role: "LEAD", status: "ACTIVE", suspendedAt: null, removedAt: null, statusReason: null },
        });
        memberId = prior.id;
      } else {
        const created = await tx.collaborationTeamMember.create({
          data: { teamId: input.teamId, userId: input.newLeadUserId, role: "LEAD", status: "ACTIVE" },
          select: { id: true },
        });
        memberId = created.id;
      }
    } else {
      throw new CollaborationTeamError(
        "LEAD_RECOVERY_TARGET_NOT_MEMBER",
        "Choose a current member of this team, or appoint yourself.",
        409,
      );
    }
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "MEMBER_ROLE_CHANGED",
      targetType: "MEMBER",
      targetId: memberId,
      metadata: { memberId, role: "LEAD", previousRole, reason: "lead_recovery" },
    });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, { memberId, previousRole });
    return { memberId };
  });
}

export async function changeMemberRole(
  input: {
    teamId: string;
    actorUserId: string;
    memberId: string;
    role: string;
    auditTx?: CollaborationMutationAudit;
  },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  const { team, role: actorRole } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.member.change_role",
  );
  const newRole = validateRole(input.role);

  // Only LEAD can grant LEAD.
  if (newRole === "LEAD" && actorRole !== "LEAD")
    throw E.forbidden("team.transfer_lead");

  const member = await client.collaborationTeamMember.findUnique({
    where: { id: input.memberId },
    select: {
      id: true,
      userId: true,
      role: true,
      status: true,
      teamId: true,
    },
  });
  if (!member || member.teamId !== input.teamId) throw E.notFound("Member");
  if (member.role === newRole) {
    if (input.auditTx) await input.auditTx(client, undefined);
    return;
  }
  await assertMayActOnLead(client, {
    workspaceId: team.workspaceId,
    actorUserId: input.actorUserId,
    actorRole,
    targetRole: String(member.role),
  });

  await client.$transaction(async (tx) => {
    // Serialised with every other membership writer of this group: two
    // concurrent demotions of the last two LEADs cannot both pass the count.
    await lockCollaborationTeamMembership(tx, input.teamId);
    /*
     * THE LAST-LEAD COUNT BELONGS IN THE TRANSACTION THAT WRITES.
     *
     * This counted on `client` BEFORE the transaction opened, then demoted
     * inside it — a read-then-write across two snapshots. Two concurrent
     * demotions of the two remaining LEADs each read a count of 2, each passed,
     * and the team was left with none: the exact state this guard exists to
     * make impossible, reachable by doing the thing twice at once.
     *
     * `suspendMember` already counted inside its transaction; this and
     * `removeMember` did not. All three agree now.
     */
    if (member.role === "LEAD" && newRole !== "LEAD") {
      const leadCount = await tx.collaborationTeamMember.count({
        where: validLeadWhere(input.teamId, team.workspaceId),
      });
      if (leadCount <= 1)
        throw E.conflict(
          "Cannot demote the last LEAD. Transfer leadership first.",
        );
    }
    await tx.collaborationTeamMember.update({
      where: { id: input.memberId },
      data: { role: newRole },
    });
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType:
        member.role !== "LEAD" && newRole === "LEAD"
          ? "LEAD_TRANSFERRED"
          : "MEMBER_ROLE_CHANGED",
      targetType: "USER",
      targetId: member.userId,
      metadata: { from: member.role, to: newRole },
    });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, undefined);
  });
}

export async function suspendMember(
  input: {
    teamId: string;
    actorUserId: string;
    memberId: string;
    reason?: string | null;
    auditTx?: CollaborationMutationAudit;
  },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  const { team, role: actorRole } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.member.suspend",
  );
  const member = await client.collaborationTeamMember.findUnique({
    where: { id: input.memberId },
    select: { id: true, userId: true, status: true, role: true, teamId: true },
  });
  if (!member || member.teamId !== input.teamId) throw E.notFound("Member");
  if (member.status !== "ACTIVE") {
    if (input.auditTx) await input.auditTx(client, undefined);
    return;
  }
  await assertMayActOnLead(client, {
    workspaceId: team.workspaceId,
    actorUserId: input.actorUserId,
    actorRole,
    targetRole: String(member.role),
  });
  /**
   * A TEAM MAY NOT BE SUSPENDED OUT OF ITS OWN LEADERSHIP.
   *
   * `removeMember` and `changeMemberRole` both protect the last LEAD; suspend
   * did not, and suspension denies access exactly as removal does. An ADMIN
   * could therefore suspend the only LEAD and leave a team where nobody can
   * grant LEAD — `changeMemberRole` requires a LEAD actor to hand it out, and
   * there is no longer one.
   *
   * The count is taken inside the same transaction as the write below.
   */
  // IR-06 — under a Review placement rule the member's held reviews may be
  // released below: lock them FIRST (the order a verdict uses), then the
  // membership. The whole transaction is retried after a lock-cycle abort.
  const releasesReviews = await reviewAssignmentRequiresPlacement(team.workspaceId, client);
  await withDeadlockRetry(() => client.$transaction(async (tx) => {
    if (releasesReviews) {
      await lockReviewWorkflowsHeldByTx(tx as unknown as PrismaClient, { teamId: team.workspaceId, userIds: [member.userId] });
    }
    await lockCollaborationTeamMembership(tx, input.teamId);
    if (member.role === "LEAD") {
      const remainingLeads = await tx.collaborationTeamMember.count({
        where: { ...validLeadWhere(input.teamId, team.workspaceId), id: { not: member.id } },
      });
      if (remainingLeads === 0) {
        throw E.conflict(
          "Cannot suspend the last LEAD. Transfer leadership first.",
        );
      }
    }
    await tx.collaborationTeamMember.update({
      where: { id: input.memberId },
      data: {
        status: "SUSPENDED",
        suspendedAt: new Date(),
        statusReason: (input.reason ?? "").slice(0, 400) || null,
      },
    });
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "MEMBER_SUSPENDED",
      targetType: "USER",
      targetId: member.userId,
    });
    // Members re-audit B9 — a suspended member can no longer act on their
    // tasks in this group (self-service needs an effective membership), so
    // the group's open tasks they hold go back to it, unassigned, history kept.
    await releaseTeamTasksTx(tx, {
      workspaceId: team.workspaceId,
      userIds: [member.userId],
      collaborationTeamId: input.teamId,
      actorUserId: input.actorUserId,
      reason: "group_member_suspended",
    });
    // F-31 (2026-11-27) — under an explicit Review placement policy, a member
    // no longer placed in ANY Collaboration Team loses Review eligibility: the
    // reviews they hold go back to the queue (decision history kept).
    if (
      (await reviewAssignmentRequiresPlacement(team.workspaceId, tx as unknown as PrismaClient)) &&
      !(await isPlacedWorkspaceMember({ workspaceId: team.workspaceId, userId: member.userId }, tx as unknown as PrismaClient))
    ) {
      await releaseReviewWorkflowsHeldByTx(tx, {
        teamId: team.workspaceId,
        userIds: [member.userId],
        actorUserId: input.actorUserId,
        reason: "review_placement_lost",
      });
    }
    await revokeGrantsLostWithGroupReachTx(tx, { teamId: input.teamId, actorUserId: input.actorUserId });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, undefined);
  }));
}

/**
 * WCR-15 (2026-09-07) — THE WAY BACK FROM SUSPENDED.
 *
 * `suspendMember` existed and nothing undid it. The route's schema accepted
 * `status: "ACTIVE"`, no branch handled it, and the response was `{ ok: true }`
 * — so the product could suspend a group member permanently and report the
 * reinstatement as successful.
 *
 * Reinstating is a MEMBERSHIP-STATUS change and carries the same authority as
 * suspending (`team.member.suspend`), not the role-change authority: putting
 * someone back is not a promotion, and requiring LEAD for it would leave an
 * ADMIN able to suspend people they cannot restore.
 *
 * REMOVED is deliberately NOT reinstatable here. A removal is a decision to end
 * the assignment, and the way back is to add the person again through
 * `addExistingMember` — which re-checks that they are still an ACTIVE member of
 * the workspace. Quietly flipping a REMOVED row to ACTIVE would skip that
 * check and could re-admit somebody who has since left the workspace entirely.
 */
export async function reinstateMember(
  input: { teamId: string; actorUserId: string; memberId: string; auditTx?: CollaborationMutationAudit },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  const { team } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.member.suspend",
  );
  const member = await client.collaborationTeamMember.findUnique({
    where: { id: input.memberId },
    select: { id: true, userId: true, status: true, teamId: true },
  });
  if (!member || member.teamId !== input.teamId) throw E.notFound("Member");
  if (member.status === "ACTIVE") {
    if (input.auditTx) await input.auditTx(client, undefined);
    return;
  }
  if (member.status === "REMOVED") {
    throw E.conflict(
      "This person was removed from the team. Add them again from the workspace directory.",
    );
  }

  // The workspace membership must still be live. A group row can outlive the
  // access behind it (see `effectiveGroupMemberWhere`), so un-suspending
  // without this check would restore a group seat to somebody who can no
  // longer enter the workspace at all.
  const workspaceMembership = await client.teamMember.findFirst({
    where: { teamId: team.workspaceId, userId: member.userId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!workspaceMembership) {
    throw E.invalid(
      "This person is no longer an active member of the parent workspace.",
    );
  }

  if (team.status !== "ACTIVE") throw E.archived();

  await client.$transaction(async (tx) => {
    // CT-03 — a reinstated member takes a place in the group exactly as an
    // added one does, so it asks the same capacity rule under the same lock.
    await lockAndAssertCollaborationTeamMemberCapacity(tx, {
      teamId: input.teamId,
      addingUserIds: [member.userId],
    });
    await tx.collaborationTeamMember.update({
      where: { id: input.memberId },
      data: { status: "ACTIVE", suspendedAt: null, statusReason: null },
    });
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "MEMBER_REINSTATED",
      targetType: "USER",
      targetId: member.userId,
    });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, undefined);
  });
}

export async function removeMember(
  input: {
    teamId: string;
    actorUserId: string;
    memberId: string;
    auditTx?: CollaborationMutationAudit;
  },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  const { team, role: actorRole } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.member.remove",
  );
  const member = await client.collaborationTeamMember.findUnique({
    where: { id: input.memberId },
    select: { id: true, userId: true, status: true, role: true, teamId: true },
  });
  if (!member || member.teamId !== input.teamId) throw E.notFound("Member");
  if (member.status === "REMOVED") {
    if (input.auditTx) await input.auditTx(client, undefined);
    return;
  }
  await assertMayActOnLead(client, {
    workspaceId: team.workspaceId,
    actorUserId: input.actorUserId,
    actorRole,
    targetRole: String(member.role),
  });
  // IR-06 — same lock order and retry as suspendMember.
  const releasesReviews = await reviewAssignmentRequiresPlacement(team.workspaceId, client);
  await withDeadlockRetry(() => client.$transaction(async (tx) => {
    if (releasesReviews) {
      await lockReviewWorkflowsHeldByTx(tx as unknown as PrismaClient, { teamId: team.workspaceId, userIds: [member.userId] });
    }
    await lockCollaborationTeamMembership(tx, input.teamId);
    // Same correction as `changeMemberRole` above: counted outside the
    // transaction, written inside it. Two concurrent removals of the last two
    // LEADs both saw 2 and both proceeded.
    if (member.role === "LEAD") {
      const leadCount = await tx.collaborationTeamMember.count({
        where: validLeadWhere(input.teamId, team.workspaceId),
      });
      if (leadCount <= 1)
        throw E.conflict("Cannot remove the last LEAD. Transfer leadership first.");
    }
    await tx.collaborationTeamMember.update({
      where: { id: input.memberId },
      data: { status: "REMOVED", removedAt: new Date() },
    });
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "MEMBER_REMOVED",
      targetType: "USER",
      targetId: member.userId,
    });
    // Members re-audit B9 — the open tasks they held in this group go back
    // to it, unassigned (never cancelled), each recorded on the timeline.
    await releaseTeamTasksTx(tx, {
      workspaceId: team.workspaceId,
      userIds: [member.userId],
      collaborationTeamId: input.teamId,
      actorUserId: input.actorUserId,
      reason: "group_member_removed",
    });
    // F-31 (2026-11-27) — under an explicit Review placement policy, a member
    // no longer placed in ANY Collaboration Team loses Review eligibility: the
    // reviews they hold go back to the queue (decision history kept).
    if (
      (await reviewAssignmentRequiresPlacement(team.workspaceId, tx as unknown as PrismaClient)) &&
      !(await isPlacedWorkspaceMember({ workspaceId: team.workspaceId, userId: member.userId }, tx as unknown as PrismaClient))
    ) {
      await releaseReviewWorkflowsHeldByTx(tx, {
        teamId: team.workspaceId,
        userIds: [member.userId],
        actorUserId: input.actorUserId,
        reason: "review_placement_lost",
      });
    }
    await revokeGrantsLostWithGroupReachTx(tx, { teamId: input.teamId, actorUserId: input.actorUserId });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, undefined);
  }));
}

// -----------------------------------------------------------------------------
// Invitations
// -----------------------------------------------------------------------------

// =============================================================================
// (RETIRED) createEmailInvite — the per-group invitation writer
// =============================================================================
//
// WORKSPACE AND COLLABORATION ARCHITECTURE CLOSURE (2026-09-06) — DELETED, so
// that a new `CollaborationTeamInvite` row is not merely unreached but
// unwritable.
//
// There is ONE invitation authority, and it invites into the WORKSPACE, where
// acceptance atomically claims a seat. A group is filled by ASSIGNING someone
// who already holds one (`addExistingMember`), which is why a second
// invitation system with its own token, its own expiry, its own capacity rules
// and its own accept path could only ever disagree with the entitlement that
// is actually sold.
//
// Its route was retired to a typed 410 in the reconciliation and this function
// then had no caller. Retiring a route stops the traffic; deleting the writer
// stops the possibility, which is the difference between a surface being off
// and an authority being gone.
//
// WHAT DELIBERATELY REMAINS, AND FOR HOW LONG:
//   * `acceptInvite` and `revokeInvite` — links that were already sent are in
//     people's mailboxes. Completing or withdrawing an obligation that was
//     validly issued is not a new write, and both paths are bounded by rows
//     that no longer come into existence, so the set they act on only shrinks.
//   * The `collaboration_team_invites` table and its history. No migration
//     drops it: the record that an invitation was sent is a fact about the
//     workspace, and this closure does not delete history.
//
// Both go when no PENDING legacy invitation remains and no accept link can
// still be in flight — one TTL after the last one was issued.

export async function revokeInvite(
  input: { teamId: string; actorUserId: string; inviteId: string; auditTx?: CollaborationMutationAudit },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  const { team } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.invite.revoke",
  );
  const invite = await client.collaborationTeamInvite.findUnique({
    where: { id: input.inviteId },
    select: { id: true, teamId: true, status: true },
  });
  if (!invite || invite.teamId !== input.teamId) throw E.notFound("Invite");
  if (invite.status !== "PENDING") {
    if (input.auditTx) await input.auditTx(client, undefined);
    return;
  }
  await client.$transaction(async (tx) => {
    await tx.collaborationTeamInvite.update({
      where: { id: input.inviteId },
      data: { status: "REVOKED", revokedAtUtc: new Date() },
    });
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "INVITE_REVOKED",
      targetType: "INVITE",
      targetId: input.inviteId,
    });
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, undefined);
  });
}

/**
 * Accept an invite. Idempotent — if the accepting user is ALREADY an
 * active member of the team (via this invite, another invite, or a
 * direct add), the call succeeds with `{ alreadyMember: true }` so the
 * UI can render "You are already a member" with a team link instead of
 * an error page. This short-circuit runs BEFORE the expiry / revoked /
 * capacity checks: an existing member re-clicking a stale invite link
 * must not see a failure.
 *
 * Stable failure codes (CollaborationTeamError.code):
 *   - INVITE_NOT_FOUND               (404)
 *   - INVITE_REVOKED                 (410)
 *   - INVITE_EXPIRED                 (410)
 *   - INVITE_ALREADY_USED            (409)
 *   - WORKSPACE_MEMBERSHIP_REQUIRED  (403)
 *
 * Capacity / plan-restriction failures propagate from the canonical
 * billing guard as BillingLimitError:
 *   - TEAM_INVITES_NOT_INCLUDED      (402, zero-team owner plan)
 *   - TEAM_MEMBER_LIMIT_REACHED      (409, with details)
 */
export type AcceptInviteResult = { teamId: string; workspaceId: string; memberId: string; alreadyMember: boolean };

export async function acceptInvite(
  input: { rawToken: string; actorUserId: string; auditTx?: CollaborationMutationAudit<AcceptInviteResult> },
  client: PrismaClient = defaultPrisma,
): Promise<AcceptInviteResult> {
  const hash = hashInviteToken(input.rawToken);
  /**
   * COMPATIBILITY REPAIR — the selector, not the model.
   *
   * `CollaborationTeamInvite` declares `@@unique([tokenHash], name:
   * "collaboration_team_invite_token_hash_uniq")`, and a NAMED single-field
   * unique is a trap in both directions:
   *
   *   - Prisma's RUNTIME validator wants the constraint's NAME, so
   *     `findUnique({ where: { tokenHash } })` threw
   *     `PrismaClientValidationError` on EVERY call and the accept route
   *     returned 500 for every token — valid, expired, revoked and unknown
   *     alike. Nobody could accept an invitation, in any plan, ever.
   *   - The generated TYPE does not carry that name as a property, and its
   *     `AtLeast<O, K>` produces a branch that is plain `O` when `K` is not a
   *     key of `O`, so `{ tokenHash }` type-checked and `{ <the name> }` does
   *     not. tsc could not have caught it and cannot express the fix.
   *
   * `findFirst` sidesteps both: `tokenHash` is an ordinary, fully-typed filter
   * field, the column is unique in the database so exactly one row can match,
   * and no cast is needed to talk past a generated type. Casting here would
   * have silenced the compiler while leaving the runtime call malformed.
   *
   * It went unnoticed because every test that names `acceptInvite` matches the
   * SOURCE TEXT of this file, and the one behavioural invite test runs against
   * a proxy-mocked Prisma that cannot produce a validation error.
   *
   * The model itself is deprecated by Phase 2 — but a deprecated endpoint that
   * 500s is still a live defect for every link already in someone's inbox, so
   * it is repaired before it is retired.
   */
  const invite = await client.collaborationTeamInvite.findFirst({
    where: { tokenHash: hash },
    select: {
      id: true,
      teamId: true,
      workspaceId: true,
      email: true,
      role: true,
      status: true,
      expiresAtUtc: true,
      maxUses: true,
      useCount: true,
      acceptedByUserId: true,
      createdByUserId: true,
    },
  });
  if (!invite) throw E.inviteNotFound();

  // Already-a-member SUCCESS short-circuit (mandated UX): an active
  // member re-accepting any invite to their team gets a success
  // response with the team link, never an error.
  const activeMembership = await client.collaborationTeamMember.findFirst({
    where: {
      teamId: invite.teamId,
      userId: input.actorUserId,
      status: "ACTIVE",
    },
    select: { id: true },
  });
  if (activeMembership) {
    const already: AcceptInviteResult = {
      teamId: invite.teamId,
      workspaceId: invite.workspaceId,
      memberId: activeMembership.id,
      alreadyMember: true,
    };
    if (input.auditTx) await input.auditTx(client, already);
    return already;
  }

  if (invite.status === "REVOKED") throw E.inviteRevoked();
  // PRO-K2-14 — a consumed invitation is answered as consumed BEFORE the
  // expiry branch: replaying an old ACCEPTED link after its expiry rewrote
  // the stored fact "accepted" to EXPIRED.
  // Consumed by someone else (or by this user before their membership
  // was removed) — invites are single-use (maxUses is always written 1).
  if (invite.status === "ACCEPTED" || invite.useCount >= invite.maxUses)
    throw E.inviteAlreadyUsed();
  if (invite.expiresAtUtc.getTime() < Date.now()) {
    // Only a still-PENDING row becomes EXPIRED; history is never rewritten.
    await client.collaborationTeamInvite.updateMany({
      where: { id: invite.id, status: "PENDING" },
      data: { status: "EXPIRED" },
    });
    throw E.inviteExpired();
  }
  if (invite.status === "EXPIRED") throw E.inviteExpired();
  // An archived group admits nobody (2026-10-28): archive revokes pending
  // invitations, and a link minted in the instant before is refused here.
  const inviteTeam = await client.collaborationTeam.findUnique({
    where: { id: invite.teamId },
    select: { status: true },
  });
  if (!inviteTeam || inviteTeam.status !== "ACTIVE") throw E.archived();
  // PRO-K2-14 / DEC-28 — a pending invitation cannot exercise authority its
  // inviter no longer holds: the inviter must still be an effective member
  // allowed to invite into this group.
  //
  // NEW-RG-07-4 / NEW-RG-26-3 (owner decision F) — THE AUTHORITY MODEL OF THIS
  // FAMILY. A group invitation was issued by the (retired) group writer, which
  // required an ACTIVE group membership whose role carries
  // `team.member.invite`; workspace governance alone never issued one. So the
  // inviter is judged by exactly that: an effective group member (membership
  // and workspace access both live) holding `team.member.invite` now. The role
  // ceiling is the group one (`assertGroupRoleWithinActorAuthority`: only a
  // LEAD grants LEAD), and acceptance already clamps a stored LEAD to MEMBER
  // below, so no stored role can exceed it. A lost authority is answered with
  // the shared refusal (409 INVITE_INVITER_AUTHORITY_LOST) and the invitation
  // is left PENDING, untouched. No writer can re-issue a group invitation, so
  // the AUTHORIZED RE-APPROVAL PATH is the group's own: a LEAD or ADMIN adds
  // the person (already a workspace member, which this path also requires)
  // through POST /v1/collaboration-teams/:teamId/members.
  if (invite.createdByUserId) {
    const inviter = await client.collaborationTeamMember.findFirst({
      where: { teamId: invite.teamId, userId: invite.createdByUserId, ...effectiveGroupMemberWhere(invite.workspaceId) },
      select: { role: true },
    });
    if (
      !inviter ||
      !collaborationTeamRoleHasPermission(inviter.role as CollaborationTeamRole, "team.member.invite")
    ) {
      throw E.inviterAuthorityLost();
    }
  }

  /**
   * BIND THE INVITE TO THE PERSON IT WAS ADDRESSED TO.
   *
   * The invite carries an email and nothing compared it to the accepting
   * account, so anyone who obtained the link — a forwarded mail, a shared
   * screen, a proxy log — could claim the role it carried. The workspace
   * invite path has always checked this (`teams.routes.ts`); this path never
   * did, and the role it hands out can be LEAD.
   *
   * Normalised on both sides so a case or whitespace difference is not
   * mistaken for a different person.
   */
  if (invite.email) {
    const actor = await client.user.findUnique({
      where: { id: input.actorUserId },
      select: { email: true },
    });
    const actorEmail = (actor?.email ?? "").trim().toLowerCase();
    if (!actorEmail || actorEmail !== invite.email.trim().toLowerCase()) {
      throw new CollaborationTeamError(
        "INVITE_EMAIL_MISMATCH",
        "Sign in with the address this invitation was sent to.",
        403,
      );
    }
  }

  // Confirm the accepting user is also a member of the parent workspace.
  // Constitutional rule: collaboration teams live inside a workspace,
  // and only workspace members may join its teams. The caller should
  // redirect to a workspace-join flow.
  //
  // B3A-F-005 (free-audit 0ea0) — decided by the canonical member authority,
  // not an ACTIVE-row read: a member whose access window has expired, or whose
  // Organization is suspended or archived, holds an ACTIVE row and is not a
  // member who may join anything. Expiry ends the member's OWN access (A2-26
  // keeps only standing links they issued); every role may join a group, so
  // the permission asked is the one every role holds.
  const wsAccess = await evaluateMemberAccess(
    {
      teamId: invite.workspaceId,
      userId: input.actorUserId,
      permission: "evidence.read",
      resourceKind: "collaboration_team_invite",
      resourceId: invite.id,
    },
    client,
  );
  if (!wsAccess.allowed) throw E.workspaceMembershipRequired();

  // Canonical capacity + plan gate (owner entitlement). Runs AFTER the
  // already-member short-circuit so it only fires when the accept would
  // actually add a seat. Propagates TEAM_MEMBER_LIMIT_REACHED /
  // TEAM_INVITES_NOT_INCLUDED with details.
  await assertCollaborationTeamMemberLimit(invite.teamId, 1, client);

  /**
   * WCR-23 (2026-09-07) — A LEGACY ROW MAY NOT MINT AUTHORITY.
   *
   * The stored `role` was written straight onto the new membership. That was
   * safe once `assertGroupRoleWithinActorAuthority` guarded every writer — but
   * the writer this table's rows came from, `createEmailInvite`, was DELETED
   * *after* those rows existed and it enforced no ceiling. Any PENDING
   * invitation minted by a group ADMIN before the ceiling landed still carries
   * whatever role it was given, including LEAD, and this path would grant it.
   *
   * A compatibility path exists to honour obligations that were validly
   * issued. An escalation was not validly issued. LEAD is clamped to the
   * default rather than refused outright, because refusing would strand a
   * person who was legitimately invited to a group and merely handed the wrong
   * role by a bug — they join, and a real LEAD can promote them deliberately.
   *
   * The population is finite and shrinks to nothing: no writer can create
   * another of these rows.
   */
  const invitedRole = validateRole(invite.role);
  const role: CollaborationTeamRole =
    invitedRole === "LEAD" ? "MEMBER" : invitedRole;
  const result = await client.$transaction(async (tx) => {
    // CT-02 — the group's capacity, asked under the per-group lock before the
    // claim, so a refusal leaves the invitation unconsumed.
    await lockAndAssertCollaborationTeamMemberCapacity(tx, {
      teamId: invite.teamId,
      addingUserIds: [input.actorUserId],
    });
    /**
     * GUARDED CLAIM FIRST — the write that decides the race.
     *
     * This used to read `invite.useCount` OUTSIDE the transaction and then
     * write `useCount: invite.useCount + 1` with no predicate, so two
     * concurrent accepts of a single-use invite both read 0, both passed the
     * `useCount >= maxUses` check above, and both provisioned a membership.
     * No unique constraint could catch it, because the two memberships are for
     * two different users.
     *
     * `updateMany` with the consumption predicate in its WHERE is one atomic
     * statement against the row's committed state: exactly one caller sees
     * `count === 1` and proceeds; every other sees 0 and is refused. The
     * ORGANIZATION invite path has always done it this way
     * (`teams.routes.ts` invite accept); this brings the collaboration path to
     * the same standard rather than inventing a third.
     */
    const claimed = await tx.collaborationTeamInvite.updateMany({
      where: {
        id: invite.id,
        status: "PENDING",
        useCount: { lt: invite.maxUses },
      },
      data: {
        useCount: { increment: 1 },
        status: "ACCEPTED",
        acceptedByUserId: input.actorUserId,
        acceptedAtUtc: new Date(),
      },
    });
    if (claimed.count === 0) throw E.inviteAlreadyUsed();

    const existing = await tx.collaborationTeamMember.findUnique({
      where: {
        collaboration_team_member_team_user_uniq: {
          teamId: invite.teamId,
          userId: input.actorUserId,
        },
      },
      select: { id: true, status: true },
    });
    let memberId: string;
    if (existing) {
      if (existing.status !== "ACTIVE") {
        const m = await tx.collaborationTeamMember.update({
          where: { id: existing.id },
          data: {
            status: "ACTIVE",
            role,
            joinedAt: new Date(),
            suspendedAt: null,
            removedAt: null,
            statusReason: null,
          },
        });
        memberId = m.id;
      } else {
        memberId = existing.id;
      }
    } else {
      const m = await tx.collaborationTeamMember.create({
        data: {
          teamId: invite.teamId,
          userId: input.actorUserId,
          role,
          status: "ACTIVE",
        },
        select: { id: true },
      });
      memberId = m.id;
    }
    // The invite was already consumed by the guarded claim at the top of this
    // transaction. Writing it a second time here is what made the claim
    // non-atomic in the first place.
    await recordActivity(tx, {
      teamId: invite.teamId,
      workspaceId: invite.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "INVITE_ACCEPTED",
      targetType: "INVITE",
      targetId: invite.id,
      metadata: { role },
    });
    const accepted: AcceptInviteResult = {
      teamId: invite.teamId,
      workspaceId: invite.workspaceId,
      memberId,
      alreadyMember: false,
    };
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, accepted);
    return accepted;
  });

  return result;
}

// -----------------------------------------------------------------------------
// Activity feed
// -----------------------------------------------------------------------------

// -----------------------------------------------------------------------------
// Assignment target validation
// -----------------------------------------------------------------------------

/**
 * Prove that a Case / Evidence / Review record exists inside THIS workspace.
 *
 * A Collaboration Team references its workspace's records; it never owns them
 * and never reaches outside. The scope predicates are the canonical ones from
 * `@proovra/shared-runtime`, so this agrees with every other read of the same
 * population — including the personal-workspace rule for legacy rows whose
 * `team_id` is NULL.
 *
 * The refusal is deliberately the same shape for "does not exist" and "belongs
 * to another workspace": the caller must not learn which.
 */
/**
 * Is this record in this workspace? ONE predicate, two callers.
 *
 * The write path asserts it (below) and the reverse projection asks it as a
 * question. Both must mean the same thing by "in this workspace" — including a
 * PERSONAL workspace's legacy `team_id IS NULL` rows, which only these
 * canonical scope predicates know how to identify — so there is one
 * implementation and the assert is a thin wrapper over it.
 */
export async function assignmentTargetExistsInWorkspace(
  client: PrismaClient,
  workspaceId: string,
  targetType: CollaborationTeamAssignmentTarget,
  targetId: string,
): Promise<boolean> {
  if (targetType === "CASE") {
    const found = await client.case.findFirst({
      where: { AND: [await workspaceCaseWhere(workspaceId, client), { id: targetId }] },
      select: { id: true },
    });
    return Boolean(found);
  }
  if (targetType === "EVIDENCE") {
    const found = await client.evidence.findFirst({
      where: {
        AND: [await workspaceEvidenceWhere(workspaceId, client), { id: targetId }],
      },
      select: { id: true },
    });
    return Boolean(found);
  }
  // REVIEW — a review workflow belongs to the workspace THROUGH its evidence.
  // Scoping it by its own nullable `team_id` would reproduce the original
  // defect on a second table; scoping through the relation cannot.
  const found = await client.evidenceReviewWorkflow.findFirst({
    where: {
      id: targetId,
      evidence: await workspaceEvidenceWhere(workspaceId, client),
    },
    select: { id: true },
  });
  return Boolean(found);
}

/**
 * Members audit CT-04 — the records ONE PERSON may reach, through the canonical
 * list scopes (`record-reach`: accessible workspaces × the restricted-case rule,
 * Evidence inheriting it). A group references records; it never widens who may
 * see them, so every picker row, hydrated label and new task is intersected
 * with this.
 */
async function targetReachFor(
  userId: string,
  /** AUD-0017 (TXP-018) — the caller's connection, inside its transaction. */
  client?: PrismaClient,
): Promise<{
  caseWhere: Prisma.CaseWhereInput;
  evidenceWhere: Prisma.EvidenceWhereInput;
}> {
  const ids = await accessibleWorkspaceIdsFor(userId, client);
  return {
    caseWhere: caseReachWhere(userId, ids),
    evidenceWhere: evidenceReachWhere(userId, ids),
  };
}

/** Can this person reach this record (inside this workspace)? */
async function assignmentTargetReachableBy(
  client: PrismaClient,
  userId: string,
  workspaceId: string,
  targetType: CollaborationTeamAssignmentTarget,
  targetId: string,
): Promise<boolean> {
  const reach = await targetReachFor(userId, client);
  if (targetType === "CASE") {
    return Boolean(
      await client.case.findFirst({
        where: { AND: [await workspaceCaseWhere(workspaceId, client), reach.caseWhere, { id: targetId }] },
        select: { id: true },
      }),
    );
  }
  if (targetType === "EVIDENCE") {
    return Boolean(
      await client.evidence.findFirst({
        where: {
          AND: [await workspaceEvidenceWhere(workspaceId, client), reach.evidenceWhere, { id: targetId }],
        },
        select: { id: true },
      }),
    );
  }
  return Boolean(
    await client.evidenceReviewWorkflow.findFirst({
      where: {
        id: targetId,
        evidence: { AND: [await workspaceEvidenceWhere(workspaceId, client), reach.evidenceWhere] },
      },
      select: { id: true },
    }),
  );
}

/**
 * Members audit CT-01 / REV-04 — the plan capability a task needs. Every task
 * is a REVIEW_TASKS_AND_QUEUES operation (TEAM and eligible Enterprise); a task
 * that points at a review workflow is additionally a review ASSIGNMENT. PRO
 * keeps Collaboration Teams for case access and basic record review, never
 * Team tasks.
 */
async function assertTeamTaskCapability(
  workspaceId: string,
  targetType: CollaborationTeamAssignmentTarget,
): Promise<void> {
  if (!(await workspaceIncludesReviewCapability(workspaceId, "REVIEW_TASKS_AND_QUEUES"))) {
    throw E.taskCapabilityNotIncluded("REVIEW_TASKS_AND_QUEUES");
  }
  if (
    targetType === "REVIEW" &&
    !(await workspaceIncludesReviewCapability(workspaceId, "REVIEW_ASSIGNMENTS"))
  ) {
    throw E.taskCapabilityNotIncluded("REVIEW_ASSIGNMENTS");
  }
}

/**
 * Members audit CT-06 — who may carry a task: an EFFECTIVE member of the group
 * (ACTIVE in the group and in the workspace), in a role that does work, who can
 * reach the record the task is about. The raw group row alone is not enough.
 */
async function assertTaskAssigneeEligible(
  client: PrismaClient,
  input: {
    teamId: string;
    workspaceId: string;
    assigneeUserId: string;
    targetType: CollaborationTeamAssignmentTarget;
    targetId: string;
  },
  /**
   * Members re-audit B5 — `client` is the write's own transaction: the REVIEW
   * authority reads placement under a share lock held until the task commits.
   */
  options: { inTransaction?: boolean } = {},
): Promise<void> {
  const member = await client.collaborationTeamMember.findFirst({
    where: {
      teamId: input.teamId,
      userId: input.assigneeUserId,
      ...effectiveGroupMemberWhere(input.workspaceId),
    },
    select: { role: true },
  });
  if (!member || !TASK_ASSIGNABLE_ROLES.has(String(member.role))) {
    throw E.assigneeNotEligible();
  }
  const reachable = await assignmentTargetReachableBy(
    client,
    input.assigneeUserId,
    input.workspaceId,
    input.targetType,
    input.targetId,
  );
  if (!reachable) {
    throw E.assigneeCannotReachRecord();
  }
  // Members audit REV-04 — a task that points at a review workflow hands its
  // assignee review work, so the assignee passes the ONE reviewer authority
  // (workspace review capability, record reach, placement) exactly as a
  // reviewer assignment would. A group role alone is not a review capability.
  if (input.targetType === "REVIEW") {
    const workflow = await client.evidenceReviewWorkflow.findUnique({
      where: { id: input.targetId },
      select: { evidenceId: true },
    });
    if (!workflow) throw E.notFound("Review");
    try {
      await assertWorkAssigneeEligible(
        {
          workspaceId: input.workspaceId,
          assigneeUserId: input.assigneeUserId,
          permission: "evidence_request.review",
          evidenceId: workflow.evidenceId,
        },
        client,
        // The Review placement rule, exactly as a direct reviewer assignment.
        { inTransaction: options.inTransaction === true, placementRule: "review" },
      );
    } catch (err) {
      if (err instanceof AssigneeEligibilityError) throw E.assigneeNotEligible();
      throw err;
    }
  }
}

async function assertAssignmentTargetInWorkspace(
  client: PrismaClient,
  workspaceId: string,
  targetType: CollaborationTeamAssignmentTarget,
  targetId: string,
): Promise<void> {
  const ok = await assignmentTargetExistsInWorkspace(
    client,
    workspaceId,
    targetType,
    targetId,
  );
  if (ok) return;
  if (targetType === "CASE") throw E.notFound("Case");
  if (targetType === "EVIDENCE") throw E.notFound("Evidence record");
  throw E.notFound("Review");
}

/**
 * The records in this workspace that a group may be assigned.
 *
 * The console used to ask the operator to PASTE A UUID — "copy it from the
 * case detail page" — and then rendered what came back as `targetId.slice(0,8)…`
 * with no link. That is not a workflow anyone can perform twice; it is a text
 * box that happens to accept an identifier.
 *
 * Same scope predicates as the validation on the write path, so the picker can
 * only ever offer something the write will accept.
 */
export async function listAssignableTargets(
  input: {
    workspaceId: string;
    /** Members audit CT-04 — the picker offers only what the actor may reach. */
    actorUserId: string;
    targetType: CollaborationTeamAssignmentTarget;
    search?: string | null;
    limit?: number;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{
  targets: Array<{ id: string; label: string; sublabel: string | null; status: string }>;
}> {
  const take = boundedPage(input.limit);
  const search = (input.search ?? "").trim();
  const reach = await targetReachFor(input.actorUserId);

  if (input.targetType === "CASE") {
    const rows = await client.case.findMany({
      where: {
        AND: [
          await workspaceCaseWhere(input.workspaceId, client),
          reach.caseWhere,
          ...(search
            ? [
                {
                  OR: [
                    { name: { contains: search, mode: "insensitive" as const } },
                    {
                      referenceNumber: {
                        contains: search,
                        mode: "insensitive" as const,
                      },
                    },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: { updatedAt: "desc" },
      take,
      select: { id: true, name: true, referenceNumber: true, status: true },
    });
    return {
      targets: rows.map((r) => ({
        id: r.id,
        label: r.name,
        sublabel: r.referenceNumber,
        status: String(r.status),
      })),
    };
  }

  if (input.targetType === "EVIDENCE") {
    const rows = await client.evidence.findMany({
      where: {
        AND: [
          await workspaceEvidenceWhere(input.workspaceId, client),
          reach.evidenceWhere,
          { lifecycleState: { not: "DESTROYED" } },
          ...(search
            ? [{ title: { contains: search, mode: "insensitive" as const } }]
            : []),
        ],
      },
      orderBy: { createdAt: "desc" },
      take,
      select: { id: true, title: true, status: true },
    });
    return {
      targets: rows.map((r) => ({
        id: r.id,
        label: r.title ?? "Untitled evidence record",
        sublabel: null,
        status: String(r.status),
      })),
    };
  }

  const rows = await client.evidenceReviewWorkflow.findMany({
    where: {
      evidence: { AND: [await workspaceEvidenceWhere(input.workspaceId, client), reach.evidenceWhere] },
    },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      status: true,
      evidence: { select: { title: true } },
    },
  });
  return {
    targets: rows.map((r) => ({
      id: r.id,
      label: r.evidence?.title
        ? `Review — ${r.evidence.title}`
        : "Review",
      sublabel: null,
      status: String(r.status),
    })),
  };
}

// -----------------------------------------------------------------------------
// Membership directories — the two bounded reads that replace the unbounded one
// -----------------------------------------------------------------------------

const MEMBER_PAGE_DEFAULT = 25;
const MEMBER_PAGE_MAX = 100;

function boundedPage(limit: number | undefined): number {
  if (!Number.isFinite(limit ?? NaN)) return MEMBER_PAGE_DEFAULT;
  return Math.min(Math.max(Math.trunc(limit as number), 1), MEMBER_PAGE_MAX);
}

/** Display name that never falls back to an address. */
export function safeDisplayName(user: {
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
}): string {
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return user.displayName?.trim() || full || "Workspace member";
}

/**
 * ACTIVE workspace members who are not yet in this team.
 *
 * This is what a team is built from. The old flow asked for an email address
 * and sent an invitation the recipient could only accept if they were already
 * in the workspace — so the address was never the thing that granted access,
 * and asking for it only invited the operator to type one that could not work.
 */
export async function listEligibleWorkspaceMembersForTeam(
  input: {
    workspaceId: string;
    teamId: string;
    search?: string | null;
    limit?: number;
    cursor?: string | null;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{
  members: Array<{
    userId: string;
    displayName: string;
    email: string | null;
    avatarUrl: string | null;
    workspaceRole: string;
  }>;
  nextCursor: string | null;
}> {
  const take = boundedPage(input.limit);
  const search = (input.search ?? "").trim();

  /**
   * WCR-21 (2026-09-07) — THE EXCLUSION IS A JOIN, NOT AN ARRAY.
   *
   * This loaded EVERY member of the group with an unbounded `findMany` and
   * shipped their ids back to PostgreSQL as a `notIn` array. Bounded at 500 by
   * the catalog today, so it was not hurting anyone — but it was the one
   * unbounded read left on a paginated path, and it grows with any Enterprise
   * contract that raises the per-group ceiling, which WCR-07 just made
   * possible.
   *
   * Expressed as a relation filter, the exclusion never leaves the database:
   * one query, no array, and it cannot get slower as a group grows. It also
   * fixes a subtler thing — the array was a SNAPSHOT taken microseconds before
   * the page query, so somebody added to the group in between could still be
   * offered as eligible.
   */
  const rows = await client.teamMember.findMany({
    where: {
      teamId: input.workspaceId,
      status: "ACTIVE",
      // ONE `user` clause. A second one would silently REPLACE this key rather
      // than combine with it, which would re-offer people already in the group
      // the moment somebody typed in the search box.
      user: {
        collaborationTeamMemberships: {
          none: {
            teamId: input.teamId,
            status: { in: ["ACTIVE", "SUSPENDED"] },
          },
        },
        ...(search
          ? {
              OR: [
                { displayName: { contains: search, mode: "insensitive" as const } },
                { firstName: { contains: search, mode: "insensitive" as const } },
                { lastName: { contains: search, mode: "insensitive" as const } },
                { email: { contains: search, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
    },
    orderBy: { id: "asc" },
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    take: take + 1,
    select: {
      id: true,
      role: true,
      user: {
        select: {
          id: true,
          email: true,
          displayName: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
        },
      },
    },
  });

  const page = rows.slice(0, take);
  return {
    members: page.map((r) => ({
      userId: r.user.id,
      displayName: safeDisplayName(r.user),
      // The person choosing who to add is a member manager by construction
      // (`team.member.invite`), and distinguishing two people with the same
      // name is the whole job of this list.
      email: r.user.email,
      avatarUrl: r.user.avatarUrl,
      workspaceRole: r.role,
    })),
    nextCursor: rows.length > take ? page[page.length - 1]?.id ?? null : null,
  };
}

/**
 * One page of a team's membership, filtered and searched by the DATABASE.
 *
 * `viewerCanSeeContact` is the privacy boundary: an address is administrative
 * data, and a VIEWER or an EXTERNAL collaborator holding `team.read` is not an
 * administrator. The detail endpoint used to hand every member's address to
 * everyone in the team, including guests.
 */
export async function listCollaborationTeamMembers(
  input: {
    teamId: string;
    /** Required — the proven workspace, for the effective-membership join. */
    workspaceId: string;
    viewerCanSeeContact: boolean;
    search?: string | null;
    status?: string | null;
    role?: string | null;
    limit?: number;
    cursor?: string | null;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{
  members: Array<{
    id: string;
    userId: string;
    role: CollaborationTeamRole;
    status: string;
    joinedAt: Date;
    suspendedAt: Date | null;
    removedAt: Date | null;
    displayName: string;
    email: string | null;
    avatarUrl: string | null;
  }>;
  nextCursor: string | null;
  totalActive: number;
}> {
  const take = boundedPage(input.limit);
  const search = (input.search ?? "").trim();
  /**
   * WCR-11 — with no explicit `status` filter the caller means "the people who
   * are effectively in this group", which excludes anyone whose workspace
   * membership has ended. An EXPLICIT status filter is a deliberate request for
   * history (a roster of who was suspended, say) and is honoured as asked.
   */
  const effective = effectiveGroupMemberWhere(input.workspaceId);
  // PRO-K2-24 — `status=ACTIVE` is not history: the pickers that ask for it
  // (assignee, lead recovery) mean "who can be handed this now", so it gets the
  // effective-membership predicate too. Only other explicit statuses read
  // history as asked.
  const historyStatus = input.status && input.status !== "ACTIVE" ? input.status : null;
  const where: Prisma.CollaborationTeamMemberWhereInput = {
    teamId: input.teamId,
    ...(historyStatus ? { status: historyStatus } : effective),
    ...(input.role ? { role: input.role } : {}),
    ...(search
      ? {
          user: {
            // `AND` because the effective-membership predicate above also
            // constrains `user`; a bare second `user` key would silently
            // replace it and re-admit departed members through the search box.
            AND: [
              {
                OR: [
                  { displayName: { contains: search, mode: "insensitive" } },
                  { firstName: { contains: search, mode: "insensitive" } },
                  { lastName: { contains: search, mode: "insensitive" } },
                  { email: { contains: search, mode: "insensitive" } },
                ],
              },
              ...(historyStatus
                ? []
                : [
                    {
                      teamMembers: {
                        some: { teamId: input.workspaceId, status: "ACTIVE" as const },
                      },
                    },
                  ]),
            ],
          },
        }
      : {}),
  };

  const [rows, totalActive] = await Promise.all([
    client.collaborationTeamMember.findMany({
      where,
      orderBy: { id: "asc" },
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: take + 1,
      select: {
        id: true,
        userId: true,
        role: true,
        status: true,
        joinedAt: true,
        suspendedAt: true,
        removedAt: true,
        user: {
          select: {
            email: true,
            displayName: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
          },
        },
      },
    }),
    client.collaborationTeamMember.count({
      // WCR-11 — the total beside a page is the EFFECTIVE population, never
      // the raw row count, so "showing 25 of 40" cannot include leavers.
      where: { teamId: input.teamId, ...effective },
    }),
  ]);

  const page = rows.slice(0, take);
  return {
    members: page.map((m) => ({
      id: m.id,
      userId: m.userId,
      role: m.role as CollaborationTeamRole,
      status: m.status,
      joinedAt: m.joinedAt,
      suspendedAt: m.suspendedAt,
      removedAt: m.removedAt,
      displayName: safeDisplayName(m.user),
      email: input.viewerCanSeeContact ? m.user.email : null,
      avatarUrl: m.user.avatarUrl,
    })),
    nextCursor: rows.length > take ? page[page.length - 1]?.id ?? null : null,
    totalActive,
  };
}

/**
 * PRO-K2-22 — the ids of the records, cases and review workflows a restricted
 * case closes to this viewer inside the group's workspace (case-visibility.ts
 * through record-reach.ts). A group row that names one of them keeps its
 * existence but not the closed record's id, note or metadata.
 */
async function closedTargetIdsFor(
  client: PrismaClient,
  workspaceId: string,
  viewerUserId: string,
): Promise<Set<string>> {
  const [hidden, workflows] = await Promise.all([
    hiddenRecordIdsInWorkspace(workspaceId, viewerUserId, client),
    hiddenWorkflowIdsInWorkspace(workspaceId, viewerUserId, client),
  ]);
  return new Set([...hidden.evidenceIds, ...hidden.caseIds, ...workflows]);
}

function withoutClosedIds(metadata: unknown, closed: Set<string>): unknown {
  if (closed.size === 0 || !metadata || typeof metadata !== "object" || Array.isArray(metadata)) return metadata;
  return Object.fromEntries(
    Object.entries(metadata as Record<string, unknown>).filter(([, v]) => !(typeof v === "string" && closed.has(v))),
  );
}

export async function listTeamActivity(
  input: {
    teamId: string;
    actorUserId: string;
    limit?: number;
    cursor?: string | null;
    /** Proven by the route binding — a bounded READ for a workspace governor. */
    viaWorkspaceGovernance?: boolean;
  },
  client: PrismaClient = defaultPrisma,
) {
  await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.activity.read",
    input.viaWorkspaceGovernance,
  );
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  /**
   * WCR-14 (2026-09-07) — A STABLE ORDER, BECAUSE THE CURSOR NEEDS ONE.
   *
   * This ordered by `createdAt` alone and paged on `id`. Two rows sharing a
   * timestamp have no defined order between requests, so the boundary between
   * page N and page N+1 could move: rows repeat, rows vanish. It is not a rare
   * race — `recordActivity` runs inside the mutation's transaction and several
   * events are frequently written in one, so ties are the normal case, not the
   * edge case.
   *
   * `listAssignments` was given `(createdAt desc, id desc)` and a matching
   * index in the same pass that paginated it; activity was paginated and got
   * neither. Both halves land here: the tiebreak, and the index that lets
   * PostgreSQL walk this rather than sort the partition on every page
   * (`20280511000000_collaboration_activity_keyset_index`).
   */
  const rows = await client.collaborationTeamActivity.findMany({
    where: { teamId: input.teamId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  // PRO-K2-22 — target ids and metadata naming a closed record are withheld.
  const groupRow = await client.collaborationTeam.findUnique({ where: { id: input.teamId }, select: { workspaceId: true } });
  const closed = groupRow ? await closedTargetIdsFor(client, groupRow.workspaceId, input.actorUserId) : new Set<string>();
  return {
    items: items.map((r) => ({
      id: r.id,
      eventType: r.eventType as CollaborationTeamActivityEventType,
      actorUserId: r.actorUserId,
      targetType: r.targetType,
      targetId: r.targetId && closed.has(r.targetId) ? null : r.targetId,
      metadata: withoutClosedIds(r.metadata, closed),
      createdAt: r.createdAt,
    })),
    nextCursor: hasMore ? items[items.length - 1]!.id : null,
  };
}

// -----------------------------------------------------------------------------
// Assignments
// -----------------------------------------------------------------------------

export async function createAssignment(
  input: {
    teamId: string;
    actorUserId: string;
    targetType: string;
    targetId: string;
    assigneeUserId?: string | null;
    priority?: string;
    dueAtUtc?: Date | null;
    note?: string | null;
    auditTx?: CollaborationMutationAudit<{ id: string }>;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{ id: string }> {
  const { team } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.assignment.create",
  );
  const targetType = validateAssignmentTarget(input.targetType);
  const priority = validatePriority(input.priority);
  const note = input.note ? input.note.slice(0, 600) : null;

  /**
   * THE TARGET MUST EXIST, AND IT MUST BE IN THIS WORKSPACE.
   *
   * `targetId` was written straight through: any uuid at all was accepted as a
   * CASE, EVIDENCE or REVIEW reference, with no lookup, no tenant check and no
   * foreign key. A group could therefore carry an assignment pointing at a
   * record in someone else's workspace, or at nothing.
   *
   * It granted no access — a Collaboration Team owns nothing and confers
   * nothing, and every read of a Case or an Evidence record still goes through
   * its own authorization. What it did produce was a dangling reference inside
   * an evidence system, and a reference an operator cannot open is worse than
   * no reference at all.
   *
   * Validated through the canonical workspace scope predicates, not by a bare
   * `teamId` equality: a PERSONAL workspace's legacy `team_id IS NULL` rows are
   * identified by their owner, and `evidenceScopeFor` is the one rule that
   * knows it.
   */
  await assertTeamTaskCapability(team.workspaceId, targetType);
  await assertAssignmentTargetInWorkspace(
    client,
    team.workspaceId,
    targetType,
    input.targetId,
  );
  // CT-04 — the actor must be able to reach the record, with the same refusal
  // as "not in this workspace", so a restricted case is not disclosed.
  if (
    !(await assignmentTargetReachableBy(
      client,
      input.actorUserId,
      team.workspaceId,
      targetType,
      input.targetId,
    ))
  ) {
    if (targetType === "CASE") throw E.notFound("Case");
    if (targetType === "EVIDENCE") throw E.notFound("Evidence record");
    throw E.notFound("Review");
  }

  const result = await client.$transaction(async (tx) => {
    // The assignee is decided INSIDE the write (members re-audit B5): the
    // placement a REVIEW task's assignee relies on stays share-locked until
    // the task commits, so a racing group archive cannot leave it unplaced.
    if (input.assigneeUserId) {
      await assertTaskAssigneeEligible(
        tx as unknown as PrismaClient,
        {
          teamId: input.teamId,
          workspaceId: team.workspaceId,
          assigneeUserId: input.assigneeUserId,
          targetType,
          targetId: input.targetId,
        },
        { inTransaction: true },
      );
    }
    const a = await tx.collaborationTeamAssignment.create({
      data: {
        teamId: input.teamId,
        workspaceId: team.workspaceId,
        assigneeUserId: input.assigneeUserId ?? null,
        assignedByUserId: input.actorUserId,
        targetType,
        targetId: input.targetId,
        status: "OPEN",
        priority,
        dueAtUtc: input.dueAtUtc ?? null,
        note,
      },
      select: { id: true },
    });
    await recordActivity(tx, {
      teamId: input.teamId,
      workspaceId: team.workspaceId,
      actorUserId: input.actorUserId,
      eventType: "ASSIGNMENT_CREATED",
      targetType,
      targetId: input.targetId,
      metadata: {
        assignmentId: a.id,
        priority,
        assigneeUserId: input.assigneeUserId ?? null,
      },
    });

    /**
     * AN ASSIGNMENT NOBODY IS TOLD ABOUT IS NOT AN ASSIGNMENT.
     *
     * Work could be handed to a named person with a priority and a due date
     * and reach them only if they happened to open that group's Work tab. The
     * declared `ASSIGNMENT_ASSIGNED` notification type existed for this and
     * had no producer anywhere in the repository.
     *
     * Only the named assignee is notified. TEAM-LEVEL work (no assignee) is
     * deliberately silent: notifying every member that the group has a new
     * item turns the group into a mailing list, and unassigned work is exactly
     * what the Overview's "unassigned" count and the Work filter exist to
     * surface.
     *
     * In the transaction, so the notification and the assignment commit
     * together.
     */
    if (input.assigneeUserId) {
      await emitTeamNotifications(tx, {
        teamId: input.teamId,
        workspaceId: team.workspaceId,
        actorUserId: input.actorUserId,
        recipientUserIds: [input.assigneeUserId],
        type: "ASSIGNMENT_ASSIGNED",
        title: "Work assigned to you",
        body: "You have been made responsible for a record assigned to your team.",
        targetType: "ASSIGNMENT",
        targetId: a.id,
      });
    }
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, { id: a.id });
    return a;
  });
  return result;
}

export async function updateAssignment(
  input: {
    teamId: string;
    actorUserId: string;
    assignmentId: string;
    status?: string;
    priority?: string;
    assigneeUserId?: string | null;
    dueAtUtc?: Date | null;
    note?: string | null;
    auditTx?: CollaborationMutationAudit;
  },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  const assignment = await client.collaborationTeamAssignment.findUnique({
    where: { id: input.assignmentId },
    select: {
      id: true,
      teamId: true,
      workspaceId: true,
      assigneeUserId: true,
      // Needed to tell the person who handed the work over that it closed.
      assignedByUserId: true,
      status: true,
      priority: true,
      targetType: true,
      targetId: true,
    },
  });
  if (!assignment || assignment.teamId !== input.teamId)
    throw E.notFound("Assignment");

  /**
   * WHO MAY ACT ON A TASK (members audit CT-07).
   *
   * An assignee may move THEIR OWN task through its working states — start it,
   * put it back, complete it — whatever their group role, as long as they are
   * still an effective member. Anything else (someone else's task, an
   * unassigned one, cancelling, reassigning, re-prioritising, editing) is a
   * supervisory act and needs `team.assignment.reassign`. Before this, a
   * MEMBER could complete anybody's task and a CONTRIBUTOR assignee could not
   * complete their own.
   */
  const statusOnly =
    input.status !== undefined &&
    input.priority === undefined &&
    input.assigneeUserId === undefined &&
    input.dueAtUtc === undefined &&
    input.note === undefined;
  const actorIsAssignee =
    assignment.assigneeUserId !== null && assignment.assigneeUserId === input.actorUserId;
  const selfService =
    statusOnly && actorIsAssignee && ASSIGNEE_SELF_TRANSITIONS.has(String(input.status));
  if (selfService) {
    const own = await client.collaborationTeamMember.findFirst({
      where: {
        teamId: input.teamId,
        userId: input.actorUserId,
        ...effectiveGroupMemberWhere(assignment.workspaceId),
      },
      select: { id: true },
    });
    if (!own) throw E.forbidden("team.assignment.complete");
  } else {
    await requireMemberWithPermission(
      client,
      input.teamId,
      input.actorUserId,
      "team.assignment.reassign",
    );
  }

  // A supervisor handing work on, or a new task being started, is Team-task
  // work: on a plan without it only settling existing tasks remains
  // (complete, cancel, release), so a downgrade strands nothing.
  if (input.assigneeUserId !== undefined && input.assigneeUserId) {
    await assertTeamTaskCapability(
      assignment.workspaceId,
      assignment.targetType as CollaborationTeamAssignmentTarget,
    );
  }

  const data: Prisma.CollaborationTeamAssignmentUpdateInput = {};
  const eventEmissions: Array<CollaborationTeamActivityEventType> = [];
  const meta: Record<string, unknown> = { assignmentId: assignment.id };

  if (input.status !== undefined) {
    const status = validateAssignmentStatus(input.status);
    // CT-08 — the explicit state machine. Re-asserting the current state is an
    // idempotent no-op; anything not listed refuses.
    if (status !== assignment.status) {
      const allowed = TEAM_TASK_TRANSITIONS[String(assignment.status)] ?? [];
      if (!allowed.includes(status)) {
        throw E.taskTransitionInvalid(String(assignment.status), status);
      }
    }
    data.status = status;
    if (status === "COMPLETED" && assignment.status !== "COMPLETED") {
      data.completedAtUtc = new Date();
      eventEmissions.push("ASSIGNMENT_COMPLETED");
    } else if (status === "CANCELLED" && assignment.status !== "CANCELLED") {
      eventEmissions.push("ASSIGNMENT_CANCELLED");
    } else if (status === "REASSIGNED" && assignment.status !== "REASSIGNED") {
      eventEmissions.push("ASSIGNMENT_REASSIGNED");
    }
  }
  if (input.priority !== undefined) {
    const priority = validatePriority(input.priority);
    data.priority = priority;
    if (priority !== assignment.priority) {
      eventEmissions.push("ASSIGNMENT_PRIORITY_CHANGED");
      meta.priority = priority;
    }
  }
  if (input.assigneeUserId !== undefined) {
    if (TEAM_TASK_TRANSITIONS[String(assignment.status)]?.length === 0) {
      throw E.taskTransitionInvalid(String(assignment.status), "REASSIGNED");
    }
    // The new assignee is decided inside the guarded write below (B5).
    (data as Record<string, unknown>).assigneeUserId = input.assigneeUserId ?? null;
    eventEmissions.push("ASSIGNMENT_REASSIGNED");
    meta.assigneeUserId = input.assigneeUserId ?? null;
  }
  if (input.dueAtUtc !== undefined) {
    data.dueAtUtc = input.dueAtUtc;
    eventEmissions.push("ASSIGNMENT_DUE_CHANGED");
    meta.dueAtUtc = input.dueAtUtc ? input.dueAtUtc.toISOString() : null;
  }
  if (input.note !== undefined) {
    data.note = input.note ? input.note.slice(0, 600) : null;
  }
  if (Object.keys(data).length === 0) {
    if (input.auditTx) await input.auditTx(client, undefined);
    return;
  }

  const outcome = await client.$transaction(async (tx) => {
    // Members re-audit B5 — the new assignee passes the authority INSIDE the
    // write, the placement it relies on share-locked until commit.
    if (input.assigneeUserId) {
      await assertTaskAssigneeEligible(
        tx as unknown as PrismaClient,
        {
          teamId: input.teamId,
          workspaceId: assignment.workspaceId,
          assigneeUserId: input.assigneeUserId,
          targetType: assignment.targetType as CollaborationTeamAssignmentTarget,
          targetId: assignment.targetId,
        },
        { inTransaction: true },
      );
    }
    /**
     * GUARDED WRITE (members audit CT-08). The state the transition was judged
     * from is part of the WHERE: two concurrent completions both read OPEN and
     * both passed the machine; only one may write. The loser sees zero rows
     * and, when the row already holds the state it wanted, succeeds as the
     * idempotent no-op it is — without a second event or notification.
     */
    const written = await tx.collaborationTeamAssignment.updateMany({
      where: { id: input.assignmentId, status: assignment.status as never },
      data: data as Prisma.CollaborationTeamAssignmentUpdateManyMutationInput,
    });
    if (written.count === 0) {
      const now = await tx.collaborationTeamAssignment.findUnique({
        where: { id: input.assignmentId },
        select: { status: true },
      });
      if (now && data.status !== undefined && now.status === data.status) return "noop" as const;
      throw E.taskTransitionInvalid(String(now?.status ?? assignment.status), String(data.status ?? assignment.status));
    }

    // ONE TRANSACTION (members re-audit, third round, N3). The timeline
    // events, the notifications and the audit row commit with the guarded
    // write or not at all; they used to follow it in a second transaction,
    // so a failure there left a committed change with no record of it.
    for (const evt of eventEmissions) {
      await recordActivity(tx, {
        teamId: input.teamId,
        workspaceId: assignment.workspaceId,
        actorUserId: input.actorUserId,
        eventType: evt,
        targetType: "ASSIGNMENT",
        targetId: assignment.id,
        metadata: meta,
      });
    }

    /**
     * TELL THE PERSON WHOSE WORK THIS NOW IS.
     *
     * In the transaction, for the same reason the access-review fan-out is:
     * work that was handed to somebody without telling them is worse than work
     * that was never handed over, so the notification commits with the change
     * or not at all.
     *
     * DELIBERATELY NARROW. Only two transitions are worth interrupting
     * somebody for — becoming the assignee, and the work being finished — and
     * only the people they concern are told. Priority and due-date edits are
     * recorded on the activity timeline and do NOT notify: an operator
     * triaging twenty rows would otherwise send twenty interruptions, which is
     * how a notification channel gets muted and then ignored.
     */
    if (
      input.assigneeUserId !== undefined &&
      input.assigneeUserId &&
      input.assigneeUserId !== assignment.assigneeUserId
    ) {
      await emitTeamNotifications(tx, {
        teamId: input.teamId,
        workspaceId: assignment.workspaceId,
        actorUserId: input.actorUserId,
        recipientUserIds: [input.assigneeUserId],
        type: "ASSIGNMENT_ASSIGNED",
        title: "Work assigned to you",
        body: "You are now responsible for a record assigned to your team.",
        targetType: "ASSIGNMENT",
        targetId: assignment.id,
      });
    }
    if (data.status === "COMPLETED" && assignment.status !== "COMPLETED") {
      // The people who need to know a piece of work closed are the person who
      // was carrying it and the person who handed it over — not the whole
      // group, which would make completion the noisiest event in the product.
      const recipients = [
        assignment.assigneeUserId,
        assignment.assignedByUserId,
      ].filter((id): id is string => Boolean(id));
      if (recipients.length) {
        await emitTeamNotifications(tx, {
          teamId: input.teamId,
          workspaceId: assignment.workspaceId,
          actorUserId: input.actorUserId,
          recipientUserIds: Array.from(new Set(recipients)),
          type: "ASSIGNMENT_COMPLETED",
          title: "Assigned work completed",
          body: "Work assigned to your team has been marked completed.",
          targetType: "ASSIGNMENT",
          targetId: assignment.id,
        });
      }
    }
    if (input.auditTx) await input.auditTx(tx as unknown as PrismaClient, undefined);
    return "written" as const;
  });
  if (outcome === "noop" && input.auditTx) await input.auditTx(client, undefined);
}

/**
 * One page of a group's assignments.
 *
 * This returned `take: 200` with no cursor, which is a truncation rather than
 * a page: the two hundred and first assignment was simply invisible, with
 * nothing in the response to say so. Keyset pagination on a STABLE order
 * (`createdAt`, then `id` to break ties) makes the rest reachable and makes
 * "there is more" a fact the client is told rather than one it has to guess.
 *
 * The ordering changed with it. Sorting by status and priority first is a
 * presentation preference, and it is not stable enough to page on — two rows
 * with the same status and priority have no defined order between requests, so
 * a cursor over them can repeat or skip. The surface sorts what it displays;
 * the page boundary is the database's.
 */
/**
 * The identity of an assigned record, resolved at READ time.
 *
 * Deliberately NOT stored on the assignment row. A Collaboration Team holds a
 * REFERENCE to a canonical record and no copy of it: a case renamed on
 * `/cases` must read as renamed here the moment it changes, and a denormalised
 * label is a second copy of a fact that silently goes stale. `resolved: false`
 * says the record could not be read in this workspace and is the honest answer
 * — never a fabricated title.
 */
export type AssignmentTargetView = {
  resolved: boolean;
  label: string | null;
  sublabel: string | null;
  /** The canonical record's own state (case status, evidence status, review status). */
  state: string | null;
  /** REVIEW only — the review workflow's operational deadlines, projected read-only. */
  review: {
    slaStatus: string | null;
    dueAtUtc: Date | null;
    escalationLevel: number;
  } | null;
};

const UNRESOLVED_TARGET: AssignmentTargetView = {
  resolved: false,
  label: null,
  sublabel: null,
  state: null,
  review: null,
};

function targetKey(targetType: string, targetId: string): string {
  return `${targetType}:${targetId}`;
}

/**
 * RESOLVE A PAGE OF TARGETS IN THREE QUERIES, NEVER ONE PER ROW.
 *
 * The Work surface used to print the target TYPE ("Case") and a link that said
 * "Open case", because the list response carried nothing but a uuid. Twenty
 * rows read as twenty identical lines and the one question the row exists to
 * answer — *which* case? — could only be answered by opening each one.
 *
 * Two rules govern this function:
 *
 *   BATCHED. One `IN (...)` per target type present on the page, at most
 *   three queries regardless of page size. A per-row lookup would put a
 *   hundred queries behind one screen at the 200-row cap.
 *
 *   RE-SCOPED. Every lookup is intersected with the canonical workspace
 *   predicate rather than trusting the `workspaceId` on the assignment row.
 *   `assertAssignmentTargetInWorkspace` only started validating targets at
 *   WRITE time recently; rows written before that accepted any uuid at all,
 *   including one belonging to another tenant. Reading their label back
 *   without re-scoping would turn a dangling reference into a cross-workspace
 *   disclosure. A row that does not resolve renders as unresolved, which is
 *   also exactly what a since-deleted record should look like.
 *
 * This grants nothing. Every link still lands on a canonical page that
 * authorizes the caller independently.
 */
async function hydrateAssignmentTargets(
  client: PrismaClient,
  workspaceId: string,
  rows: ReadonlyArray<{ targetType: string; targetId: string }>,
  /**
   * Members audit CT-04 — labels are resolved only for records the VIEWER may
   * reach. A task on a restricted case the viewer is not on reads as
   * unresolved: the row is the group's, the case name is not theirs to see.
   */
  viewerUserId: string,
): Promise<Map<string, AssignmentTargetView>> {
  const out = new Map<string, AssignmentTargetView>();
  if (rows.length === 0) return out;
  const reach = await targetReachFor(viewerUserId);

  const idsByType = new Map<string, string[]>();
  for (const r of rows) {
    const list = idsByType.get(r.targetType);
    if (list) list.push(r.targetId);
    else idsByType.set(r.targetType, [r.targetId]);
  }

  const caseIds = idsByType.get("CASE") ?? [];
  const evidenceIds = idsByType.get("EVIDENCE") ?? [];
  const reviewIds = idsByType.get("REVIEW") ?? [];

  const [cases, evidence, reviews] = await Promise.all([
    caseIds.length
      ? client.case.findMany({
          where: {
            AND: [
              await workspaceCaseWhere(workspaceId, client),
              reach.caseWhere,
              { id: { in: caseIds } },
            ],
          },
          select: {
            id: true,
            name: true,
            referenceNumber: true,
            status: true,
            priority: true,
          },
        })
      : Promise.resolve([]),
    evidenceIds.length
      ? client.evidence.findMany({
          where: {
            AND: [
              await workspaceEvidenceWhere(workspaceId, client),
              reach.evidenceWhere,
              { id: { in: evidenceIds } },
            ],
          },
          select: {
            id: true,
            title: true,
            status: true,
            lifecycleState: true,
          },
        })
      : Promise.resolve([]),
    reviewIds.length
      ? client.evidenceReviewWorkflow.findMany({
          where: {
            AND: [
              { evidence: { AND: [await workspaceEvidenceWhere(workspaceId, client), reach.evidenceWhere] } },
              { id: { in: reviewIds } },
            ],
          },
          select: {
            ...SLA_FACT_SELECT,
            teamId: true,
            status: true,
            slaStatus: true,
            dueAt: true,
            escalationLevel: true,
            evidence: { select: { title: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  for (const c of cases) {
    out.set(targetKey("CASE", c.id), {
      resolved: true,
      label: c.name,
      sublabel: c.referenceNumber,
      state: String(c.status),
      review: null,
    });
  }
  for (const e of evidence) {
    out.set(targetKey("EVIDENCE", e.id), {
      resolved: true,
      // Evidence titles are optional; the placeholder is the same one the
      // picker uses, so the two surfaces name the same record identically.
      label: e.title ?? "Untitled evidence record",
      sublabel: e.lifecycleState ? String(e.lifecycleState) : null,
      state: String(e.status),
      review: null,
    });
  }
  // Review follow-up (D-16) — an open review's SLA status is the badge's
  // reading now (the Inbox's), never the stored latch the sweep refreshes.
  const slaNow = await readTimeSlaStatusById(reviews, client);
  for (const r of reviews) {
    out.set(targetKey("REVIEW", r.id), {
      resolved: true,
      label: r.evidence?.title
        ? `Review — ${r.evidence.title}`
        : "Evidence review",
      sublabel: null,
      state: String(r.status),
      // Projected READ-ONLY from the canonical review workflow. Teams do not
      // own review state, set SLAs or escalate — this is the operational
      // context a responsible group needs in order to decide what to do next,
      // and the link goes to the console that owns the actions.
      review: {
        slaStatus: slaNow.get(r.id) ?? null,
        dueAtUtc: r.dueAt,
        escalationLevel: r.escalationLevel,
      },
    });
  }

  return out;
}

/** The sentinel the Work surface uses to ask for team-level (unassigned) rows. */
export const ASSIGNEE_UNASSIGNED = "UNASSIGNED";

/** Statuses that represent work still owed. Completed/cancelled work is not due. */
const OPEN_ASSIGNMENT_STATUSES = ["OPEN", "IN_PROGRESS"] as const;

/**
 * How many of a GROUP's own assignments a target-label search will scan.
 *
 * The search has to run in two steps because `targetId` is a plain uuid column
 * with no foreign key — there is no relation for Prisma to filter through. The
 * cheap direction is to bound by the GROUP's work (this cap) and search inside
 * it, not to search the workspace's records and hope the matches happen to be
 * assigned here: a workspace with ten thousand cases can match three thousand
 * of them while two belong to this team.
 */
const ASSIGNMENT_SEARCH_SCAN_CAP = 5000;

export async function listAssignments(
  input: {
    teamId: string;
    actorUserId: string;
    status?: string | null;
    /** CASE | EVIDENCE | REVIEW */
    targetType?: string | null;
    /** LOW | NORMAL | HIGH | URGENT */
    priority?: string | null;
    /** A member's user id, or `UNASSIGNED` for team-level work. */
    assigneeUserId?: string | null;
    /** `true` narrows to open work whose due date has passed. */
    overdueOnly?: boolean;
    /** Matches the assignment note or the assigned record's own label. */
    search?: string | null;
    limit?: number;
    cursor?: string | null;
    /** Proven by the route binding — a bounded READ for a workspace governor. */
    viaWorkspaceGovernance?: boolean;
  },
  client: PrismaClient = defaultPrisma,
) {
  const { team } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.read",
    input.viaWorkspaceGovernance,
  );

  /**
   * EVERY FILTER IS THE DATABASE'S, NOT THE PAGE'S.
   *
   * The Work surface filtered an already-fetched cursor page by search,
   * assignee and priority. On a group with more work than one page that is not
   * a filter at all — it hides rows the operator can see and shows a count
   * that means "matches on this page", while the row they are looking for sits
   * on page two. The status filter went to the server and the others did not,
   * so two controls beside each other behaved differently and neither said so.
   *
   * All of them compose into one WHERE and page with the same keyset cursor.
   */
  const now = new Date();

  /**
   * ONE status clause, composed from two inputs that can both name it.
   *
   * Spreading them separately let `overdueOnly` overwrite an explicit status:
   * asking for COMPLETED work that is overdue would silently have returned
   * OPEN work instead — a filter answering a question nobody asked. Overdue
   * only ever means "still owed", so an explicit terminal status intersected
   * with it is legitimately empty, and saying so is correct.
   */
  const explicitStatus = input.status
    ? validateAssignmentStatus(input.status)
    : null;
  const statusClause = input.overdueOnly
    ? explicitStatus
      ? (OPEN_ASSIGNMENT_STATUSES as ReadonlyArray<string>).includes(
          explicitStatus,
        )
        ? { status: explicitStatus }
        : { status: { in: [] as string[] } }
      : { status: { in: [...OPEN_ASSIGNMENT_STATUSES] } }
    : explicitStatus
      ? { status: explicitStatus }
      : {};

  const where: Record<string, unknown> = {
    teamId: input.teamId,
    ...statusClause,
    ...(input.targetType
      ? { targetType: validateAssignmentTarget(input.targetType) }
      : {}),
    ...(input.priority ? { priority: validatePriority(input.priority) } : {}),
    ...(input.assigneeUserId
      ? input.assigneeUserId === ASSIGNEE_UNASSIGNED
        ? { assigneeUserId: null }
        : { assigneeUserId: input.assigneeUserId }
      : {}),
    // Overdue is DERIVED, never stored: a column holding "is overdue" is a
    // fact that goes stale on its own the moment a clock ticks.
    ...(input.overdueOnly ? { dueAtUtc: { lt: now } } : {}),
  };

  /**
   * TARGET SEARCH — bounded, two-step, and honest about its bound.
   *
   * Step one reads this GROUP's assignment ids (capped). Step two asks the
   * canonical tables which of THOSE records match the term, re-scoped to the
   * workspace exactly as the hydration is. The result narrows the final page
   * query. A term therefore matches the assignment's own note or the name of
   * the record it points at — which is what an operator means by "search".
   */
  const term = (input.search ?? "").trim();
  // PRO-K2-22 — resolved ONCE, before the search: a record closed to the
  // viewer hides its task's id and note from the page (below) AND from the
  // match, so a search term cannot confirm the content of a note the viewer
  // is not shown.
  const closedTargets = await closedTargetIdsFor(client, team.workspaceId, input.actorUserId);
  if (term) {
    const scanned = await client.collaborationTeamAssignment.findMany({
      where: where as never,
      select: { targetType: true, targetId: true },
      take: ASSIGNMENT_SEARCH_SCAN_CAP,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const matchedTargetIds = await searchAssignmentTargets(
      client,
      team.workspaceId,
      scanned,
      term,
      input.actorUserId,
    );
    where.OR = [
      closedTargets.size > 0
        ? { note: { contains: term, mode: "insensitive" }, targetId: { notIn: [...closedTargets] } }
        : { note: { contains: term, mode: "insensitive" } },
      ...(matchedTargetIds.length
        ? [{ targetId: { in: matchedTargetIds } }]
        : []),
    ];
  }

  const take = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const found = await client.collaborationTeamAssignment.findMany({
    where: where as never,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  });
  const rows = found.slice(0, take);
  const nextCursor = found.length > take ? rows[rows.length - 1].id : null;

  // ONE batched hydration for the whole page — see `hydrateAssignmentTargets`.
  const targets = await hydrateAssignmentTargets(
    client,
    team.workspaceId,
    rows,
    input.actorUserId,
  );

  // PRO-K2-22 — a task on a record closed to the viewer keeps its row (CT-04)
  // but not the record's id or the free-text note about it (closedTargets is
  // resolved above, before the search).
  const items = rows.map((a) => ({
    id: a.id,
    targetType: a.targetType as CollaborationTeamAssignmentTarget,
    targetId: closedTargets.has(a.targetId) ? null : a.targetId,
    // The record this assignment is ABOUT — resolved, never stored.
    target: targets.get(targetKey(a.targetType, a.targetId)) ?? UNRESOLVED_TARGET,
    assigneeUserId: a.assigneeUserId,
    assignedByUserId: a.assignedByUserId,
    status: a.status as CollaborationTeamAssignmentStatus,
    priority: a.priority as CollaborationTeamAssignmentPriority,
    dueAtUtc: a.dueAtUtc,
    // Derived here so the surface never re-derives it against a different
    // clock — and so "overdue" means the same thing in the list, the filter
    // and the Overview aggregate.
    overdue:
      a.dueAtUtc !== null &&
      a.dueAtUtc < now &&
      (OPEN_ASSIGNMENT_STATUSES as ReadonlyArray<string>).includes(a.status),
    note: closedTargets.has(a.targetId) ? null : a.note,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    completedAtUtc: a.completedAtUtc,
  }));
  return {
    items,
    nextCursor,
    total: await client.collaborationTeamAssignment.count({ where: where as never }),
  };
}

/**
 * THE SAME RELATIONSHIP, READ FROM THE RECORD'S SIDE.
 *
 * `CollaborationTeamAssignment` has been the group-responsibility authority
 * since it shipped, and it was write-only in practice: no case surface, no
 * evidence surface, no review console and no inbox ever read it. A team could
 * be made responsible for a case, with an assignee, a priority and a due date,
 * and the case could not say so.
 *
 * This closes that without adding anything. It is a READ of the one authority
 * — the same rows the Work tab lists, keyed the other way. There is no
 * `responsibleTeamId` column, no mirror table and no second writer: assigning
 * from the Case page and assigning from the Team page both go through
 * `createAssignment`, which is what makes "bidirectional" a property of the UX
 * and not of the storage.
 *
 * SCOPE. The caller has already been bound to a workspace by
 * `requireWorkspace`; rows are filtered to that workspace AND intersected with
 * the canonical predicate for the record itself, so a legacy row written
 * before `assertAssignmentTargetInWorkspace` existed cannot surface another
 * tenant's group against a record here.
 *
 * IT GRANTS NOTHING. Responsibility is not access: `/cases/:id` and
 * `/evidence/:id` authorize their own reads and always did, and nothing here
 * changes what a caller may open. It answers "who is on this?", which is a
 * question about coordination, not custody.
 */
export async function listResponsibilityForTarget(
  input: {
    workspaceId: string;
    actorUserId: string;
    targetType: CollaborationTeamAssignmentTarget;
    targetId: string;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{
  assignments: Array<{
    id: string;
    teamId: string;
    teamName: string;
    teamStatus: string;
    assigneeUserId: string | null;
    status: CollaborationTeamAssignmentStatus;
    priority: CollaborationTeamAssignmentPriority;
    dueAtUtc: Date | null;
    overdue: boolean;
    note: string | null;
    createdAt: Date;
  }>;
}> {
  /**
   * The record must be in THIS workspace before its responsibility is
   * described. Reusing the same predicate the write path validates against
   * means the two cannot disagree about what "in this workspace" means —
   * including a PERSONAL workspace's legacy `team_id IS NULL` rows, which only
   * these predicates know how to identify.
   */
  // Members audit CT-04 / CT-05 — the record must be one the ACTOR may reach,
  // and only the groups the actor is an effective member of are described:
  // another group's work on the same record is that group's business.
  const reachable = await assignmentTargetReachableBy(
    client,
    input.actorUserId,
    input.workspaceId,
    input.targetType,
    input.targetId,
  );
  if (!reachable) return { assignments: [] };

  const now = new Date();
  const rows = await client.collaborationTeamAssignment.findMany({
    where: {
      workspaceId: input.workspaceId,
      targetType: input.targetType,
      targetId: input.targetId,
      team: {
        members: {
          some: { userId: input.actorUserId, ...effectiveGroupMemberWhere(input.workspaceId) },
        },
      },
      // Terminal rows are history, not responsibility. A record shows who is
      // on it now; the group's own activity timeline holds who used to be.
      status: { in: [...OPEN_ASSIGNMENT_STATUSES] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    // A record carried by more than a handful of groups at once is not a
    // coordination problem this panel can solve; the bound keeps one record's
    // panel from becoming an unbounded read.
    take: 20,
    select: {
      id: true,
      teamId: true,
      assigneeUserId: true,
      status: true,
      priority: true,
      dueAtUtc: true,
      note: true,
      createdAt: true,
      team: { select: { name: true, status: true } },
    },
  });

  return {
    assignments: rows.map((r) => ({
      id: r.id,
      teamId: r.teamId,
      teamName: r.team.name,
      teamStatus: r.team.status,
      assigneeUserId: r.assigneeUserId,
      status: r.status as CollaborationTeamAssignmentStatus,
      priority: r.priority as CollaborationTeamAssignmentPriority,
      dueAtUtc: r.dueAtUtc,
      overdue: r.dueAtUtc !== null && r.dueAtUtc < now,
      note: r.note,
      createdAt: r.createdAt,
    })),
  };
}

/**
 * THE GROUP'S OPERATIONAL SNAPSHOT — counted by the database, never by the page.
 *
 * Overview used to answer "is this team healthy?" from `team.members` and
 * `team.invites`, which are BOUNDED PREVIEWS (25 members, 50 invites). So
 * "Membership 25/25 active" was what a four-hundred-person Enterprise group
 * read, and every health row beside it was computed from the same truncated
 * array. WCR-08 fixed exactly this for the header badge and stopped there.
 *
 * Everything here is a `count` or a `groupBy` — the database counts, the page
 * renders. No aggregate loads rows to measure them, so the numbers stay exact
 * at any size and cost the same at any size.
 *
 * Every number is about ASSIGNED WORK and MEMBERSHIP, both of which the group
 * owns. Nothing here re-derives case or evidence state: those belong to their
 * own authorities and are read through the canonical link.
 */
export type CollaborationTeamOverview = {
  work: {
    open: number;
    inProgress: number;
    completed: number;
    overdue: number;
    dueSoon: number;
    highPriority: number;
    unassigned: number;
    byTargetType: { CASE: number; EVIDENCE: number; REVIEW: number };
  };
  members: {
    active: number;
    suspended: number;
    managers: number;
  };
  /** Per-member open workload, ordered heaviest first. Bounded. */
  workload: ReadonlyArray<{
    userId: string;
    open: number;
    overdue: number;
  }>;
  /**
   * =========================================================================
   * EVIDENCE-REVIEW LOAD — the OTHER thing this group's people are carrying.
   * =========================================================================
   * `workload` above counts this group's own assignments. It says nothing
   * about the evidence reviews the same people are holding elsewhere in the
   * workspace, so a lead could reassign work to the member with the lightest
   * group load and hand it to the person with the deepest review queue.
   *
   * These rows are the canonical `ReviewerWorkloadSnapshot` — the same rows
   * `/v1/reviewer-ops/workload` serves — narrowed to this group's effective
   * members. Nothing is recomputed and nothing is stored.
   *
   * `null` means the snapshot pass has never produced a row for anyone in this
   * group. That is reported as UNKNOWN rather than as zeros, because a reviewer
   * with no snapshot and a reviewer with an empty queue are not the same
   * person, and only one of them is safe to load up. `computedAtUtc` on each
   * row carries the age, so a stale answer can be labelled as one.
   */
  reviewLoad: ReadonlyArray<{
    userId: string;
    activeReviewCount: number;
    overdueReviewCount: number;
    dueSoonReviewCount: number;
    escalatedReviewCount: number;
    capacityScore: number;
    computedAtUtc: string;
  }> | null;
};

/** "Due soon" horizon. Product default, not a stored SLA — reviews own theirs. */
const DUE_SOON_WINDOW_MS = 72 * 60 * 60 * 1000;

/** Bounded workload list — a group is people, not a dataset. */
const WORKLOAD_MAX_MEMBERS = 50;

export async function getTeamOverview(
  input: {
    teamId: string;
    actorUserId: string;
    /** Proven by the route binding — a bounded READ for a workspace governor. */
    viaWorkspaceGovernance?: boolean;
  },
  client: PrismaClient = defaultPrisma,
): Promise<CollaborationTeamOverview> {
  const { team } = await requireMemberWithPermission(
    client,
    input.teamId,
    input.actorUserId,
    "team.read",
    input.viaWorkspaceGovernance,
  );
  const now = new Date();
  const dueSoonCutoff = new Date(now.getTime() + DUE_SOON_WINDOW_MS);
  const openWork = {
    teamId: input.teamId,
    status: { in: [...OPEN_ASSIGNMENT_STATUSES] },
  };

  const [
    byStatus,
    byTarget,
    overdue,
    dueSoon,
    highPriority,
    unassigned,
    memberRows,
    workloadOpen,
    workloadOverdue,
  ] = await Promise.all([
    client.collaborationTeamAssignment.groupBy({
      by: ["status"],
      where: { teamId: input.teamId },
      _count: { _all: true },
    }),
    client.collaborationTeamAssignment.groupBy({
      by: ["targetType"],
      where: openWork,
      _count: { _all: true },
    }),
    client.collaborationTeamAssignment.count({
      where: { ...openWork, dueAtUtc: { lt: now } },
    }),
    client.collaborationTeamAssignment.count({
      where: { ...openWork, dueAtUtc: { gte: now, lt: dueSoonCutoff } },
    }),
    client.collaborationTeamAssignment.count({
      where: { ...openWork, priority: { in: ["HIGH", "URGENT"] } },
    }),
    client.collaborationTeamAssignment.count({
      where: { ...openWork, assigneeUserId: null },
    }),
    // WCR-11 — effective members only, the same population the roster counts.
    client.collaborationTeamMember.groupBy({
      by: ["status"],
      where: { teamId: input.teamId, ...effectiveGroupMemberWhere(team.workspaceId) },
      _count: { _all: true },
    }),
    client.collaborationTeamAssignment.groupBy({
      by: ["assigneeUserId"],
      where: { ...openWork, assigneeUserId: { not: null } },
      _count: { _all: true },
    }),
    client.collaborationTeamAssignment.groupBy({
      by: ["assigneeUserId"],
      where: {
        ...openWork,
        assigneeUserId: { not: null },
        dueAtUtc: { lt: now },
      },
      _count: { _all: true },
    }),
  ]);

  const [managers, groupMemberRows] = await Promise.all([
    client.collaborationTeamMember.count({
      where: {
        teamId: input.teamId,
        status: "ACTIVE",
        role: { in: ["LEAD", "ADMIN"] },
        ...effectiveGroupMemberWhere(team.workspaceId),
      },
    }),
    // The group's own people, bounded by the same cap the workload list uses.
    client.collaborationTeamMember.findMany({
      where: {
        teamId: input.teamId,
        ...effectiveGroupMemberWhere(team.workspaceId),
      },
      select: { userId: true },
      take: WORKLOAD_MAX_MEMBERS,
    }),
  ]);

  /**
   * The review-load fan-in.
   *
   * Narrowed to this group's members BEFORE anything is returned: the
   * workspace snapshot covers every reviewer in the workspace, and this
   * surface is authorized for a group, not for the workspace's whole reviewer
   * roster. A caller who reached this overview through
   * `allowWorkspaceGovernorRead` could survey the workspace anyway — but the
   * caller who reached it as a group member could not, and the narrowing is
   * what makes one code path safe for both.
   *
   * A failure here degrades to UNKNOWN. Reviewer-ops is a neighbouring
   * subsystem, and a group's roster should not stop rendering because its
   * snapshot table is unavailable.
   */
  const groupMemberIds = new Set(groupMemberRows.map((m) => m.userId));
  let reviewLoad: CollaborationTeamOverview["reviewLoad"] = null;
  if (groupMemberIds.size > 0) {
    try {
      const snapshots = await listLatestWorkloadSnapshots(
        { teamId: team.workspaceId, limit: 500 },
        client,
      );
      const mine = snapshots
        .filter((r) => groupMemberIds.has(r.reviewerUserId))
        .map((r) => ({
          userId: r.reviewerUserId,
          activeReviewCount: r.activeReviewCount,
          overdueReviewCount: r.overdueReviewCount,
          dueSoonReviewCount: r.dueSoonReviewCount,
          escalatedReviewCount: r.escalatedReviewCount,
          capacityScore: r.capacityScore,
          computedAtUtc: r.computedAtUtc,
        }))
        .sort(
          (a, b) =>
            b.activeReviewCount - a.activeReviewCount ||
            a.userId.localeCompare(b.userId),
        );
      // No row for anyone in this group is UNKNOWN, not "everybody is free".
      reviewLoad = mine.length > 0 ? mine : null;
    } catch {
      reviewLoad = null;
    }
  }

  const statusCount = (s: string): number =>
    byStatus.find((r) => r.status === s)?._count._all ?? 0;
  const targetCount = (t: string): number =>
    byTarget.find((r) => r.targetType === t)?._count._all ?? 0;
  const memberCount = (s: string): number =>
    memberRows.find((r) => r.status === s)?._count._all ?? 0;

  const overdueByUser = new Map<string, number>();
  for (const row of workloadOverdue) {
    if (row.assigneeUserId) {
      overdueByUser.set(row.assigneeUserId, row._count._all);
    }
  }
  const workload = workloadOpen
    .filter((r): r is typeof r & { assigneeUserId: string } =>
      Boolean(r.assigneeUserId),
    )
    .map((r) => ({
      userId: r.assigneeUserId,
      open: r._count._all,
      overdue: overdueByUser.get(r.assigneeUserId) ?? 0,
    }))
    .sort((a, b) => b.open - a.open || a.userId.localeCompare(b.userId))
    .slice(0, WORKLOAD_MAX_MEMBERS);

  return {
    work: {
      open: statusCount("OPEN"),
      inProgress: statusCount("IN_PROGRESS"),
      completed: statusCount("COMPLETED"),
      overdue,
      dueSoon,
      highPriority,
      unassigned,
      byTargetType: {
        CASE: targetCount("CASE"),
        EVIDENCE: targetCount("EVIDENCE"),
        REVIEW: targetCount("REVIEW"),
      },
    },
    members: {
      active: memberCount("ACTIVE"),
      suspended: memberCount("SUSPENDED"),
      managers,
    },
    workload,
    reviewLoad,
  };
}

/**
 * Which of THESE assignment targets match a search term, by the canonical
 * record's own name. Bounded by the caller's already-capped id set and
 * re-scoped to the workspace — the same rule `hydrateAssignmentTargets`
 * follows, and for the same reason.
 */
async function searchAssignmentTargets(
  client: PrismaClient,
  workspaceId: string,
  rows: ReadonlyArray<{ targetType: string; targetId: string }>,
  term: string,
  viewerUserId: string,
): Promise<string[]> {
  if (rows.length === 0) return [];
  const reach = await targetReachFor(viewerUserId);
  const idsByType = new Map<string, string[]>();
  for (const r of rows) {
    const list = idsByType.get(r.targetType);
    if (list) list.push(r.targetId);
    else idsByType.set(r.targetType, [r.targetId]);
  }
  const caseIds = idsByType.get("CASE") ?? [];
  const evidenceIds = idsByType.get("EVIDENCE") ?? [];
  const reviewIds = idsByType.get("REVIEW") ?? [];
  const like = { contains: term, mode: "insensitive" as const };

  const [cases, evidence, reviews] = await Promise.all([
    caseIds.length
      ? client.case.findMany({
          where: {
            AND: [
              await workspaceCaseWhere(workspaceId, client),
              reach.caseWhere,
              { id: { in: caseIds } },
              { OR: [{ name: like }, { referenceNumber: like }] },
            ],
          },
          select: { id: true },
        })
      : Promise.resolve([]),
    evidenceIds.length
      ? client.evidence.findMany({
          where: {
            AND: [
              await workspaceEvidenceWhere(workspaceId, client),
              reach.evidenceWhere,
              { id: { in: evidenceIds } },
              { title: like },
            ],
          },
          select: { id: true },
        })
      : Promise.resolve([]),
    reviewIds.length
      ? client.evidenceReviewWorkflow.findMany({
          where: {
            AND: [
              { evidence: { AND: [await workspaceEvidenceWhere(workspaceId, client), reach.evidenceWhere] } },
              { id: { in: reviewIds } },
              { evidence: { title: like } },
            ],
          },
          select: { id: true },
        })
      : Promise.resolve([]),
  ]);

  return [
    ...cases.map((r) => r.id),
    ...evidence.map((r) => r.id),
    ...reviews.map((r) => r.id),
  ];
}

// =============================================================================
// Internal helpers exposed for tests
// =============================================================================

export const __internal__ = {
  generateInviteToken,
  hashInviteToken,
  base32Encode,
};

function maskEmail(email: string): string {
  const idx = email.indexOf("@");
  if (idx <= 1) return "***";
  const head = email[0];
  const tail = email.slice(idx);
  return `${head}***${tail}`;
}

/**
 * WCR-17 — the phone equivalent of `maskEmail`.
 *
 * Keeps the last two digits, which is enough for the person who sent the
 * invitation to recognise which one a row refers to, and not enough for anyone
 * else to contact them. `null` stays `null`: an absent number is not a secret
 * and rendering "***" for it would invent a value.
 */
function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (trimmed.length <= 2) return "***";
  return `***${trimmed.slice(-2)}`;
}
