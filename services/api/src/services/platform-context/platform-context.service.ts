/**
 * Phase 32.8 Foundation — Canonical platform-context builder.
 *
 * Reads the user + active workspace + team membership, then projects
 * them into the canonical PlatformContextEnvelope returned by
 * GET /v1/platform/context.
 *
 * Hard rules:
 *
 *   1. Side-effect free. No audit writes. No analytics events. No
 *      signed URLs. No queue enqueue. Caller is a pure read.
 *
 *   2. Every section has per-section try/catch — a single sub-query
 *      failure degrades that section only and never collapses the
 *      whole envelope. Failure surfaces in
 *      `envelope.diagnostics.sectionStatus[name] === "degraded"`.
 *
 *   3. NO MEMBER fallback. If membership.role cannot be resolved, the
 *      field is `null` and the frontend renders an honest "Role
 *      unavailable" state — it does NOT substitute a literal "MEMBER".
 *
 *   4. PERSONAL workspaces ALWAYS resolve to OWNER. A user owns their
 *      own evidence by definition. PRO plan does not change this.
 *
 *   5. Capabilities and navigation come from
 *      `resolveCapabilities` + `filterNavigationRegistry` — no extra
 *      "ad-hoc check" branches live here.
 */

import { resolveEntitlement } from "../packaging/entitlement.service.js";
import { prisma } from "../../db.js";
import {
  isPlatformAdmin as resolveIsPlatformAdmin,
  platformAuthoritySources,
} from "../platform-admin.service.js";
import { resolvePlatformSessionVerification } from "../platform-admin-verification.service.js";
import { resolveCapabilities, resolvePersona } from "./capability-registry.js";
// DOM-14 — the ONE kind→legacy-scope mapper; the envelope uses it rather than
// keeping its own copy.
import {
  ACTIVE_MEMBER_COUNT_SELECT,
  legacyScopeFromKind,
  planProducesOperationalConditions,
  withholdLapsedOperationsWrites,
} from "./workspace-capability.service.js";
import { evaluateMemberAccess } from "../identity/access-policy.service.js";
import { resolveSoleEntitledSharedTeamWorkspace } from "./sole-team-workspace.service.js";
import { getPlanCapabilities } from "../plan-catalog.service.js";
import {
  workspaceIncludesExternalReview,
  workspaceIncludesReviewCapability,
  workspaceIncludesReviewerOperations,
} from "../billing-enforcement.service.js";
import { collaborationLimitsFor } from "../billing/workspace-seats.service.js";
import {
  NO_CONTRACT_LIMITS,
  resolveEffectiveReviewCapabilities,
  resolveEnterpriseContractLimits,
} from "../billing/enterprise-contract-limits.js";
import { resolveEnterpriseContract } from "../organization/enterprise-contract.service.js";
import { deriveOperationalEligibility } from "./operational-eligibility.js";
// ATTENTION ARCHITECTURE (2026-08-22) — the canonical answer to "is this an Enterprise
// customer?", replacing a `billingPlan === "ENTERPRISE"` string comparison.
import { resolveEnterpriseAuthority } from "./enterprise-authority.js";
import {
  buildNavigationProjection,
  filterNavigationRegistry,
  type NavigationGateContext,
} from "./navigation-registry.js";
import {
  CAPABILITY_SCHEMA_VERSION,
  NAVIGATION_SCHEMA_VERSION,
  isWorkspaceRole,
  type PlatformContextAccount,
  type PlatformContextActiveSpace,
  type PlatformContextAvailableWorkspace,
  type PlatformContextDiagnostics,
  type PlatformContextDuplicatePersonalCandidate,
  type PlatformContextEnvelope,
  type PlatformContextOrganization,
  type PlatformContextPersonalSpace,
  type PlatformContextRecoveryAction,
  type PlatformContextWorkspace,
  type SectionStatus,
  type WorkspacePlan,
  type WorkspaceRole,
  type OrganizationKindValue,
  PLATFORM_CONTEXT_VERSION,
  type CanonicalContextOrganization,
  type CanonicalContextOrganizationMembership,
  type CanonicalContextWorkspace,
  type CanonicalPlatformContext,
} from "./types.js";
import { ensurePersonalWorkspace } from "./workspace-bootstrap.service.js";
// PHASE 2 (2026-07-21) — the ONE canonical workspace-kind classifier.
import { resolveWorkspaceKind } from "../identity/workspace-kind.js";
// ARCH-003 — the ONE tenancy→commerce derivation, shared with billing.
import {
  billingShapeForWorkspaceKind,
  // COMMERCIAL CLOSURE (2026-09-08) — the ONE intake rule (plan OR wallet).
  resolveWorkspaceIntakeEntitlement,
} from "@proovra/shared-billing";
// PHASE 10 STEP 5 (2026-07-23) — active support-access envelope projection.
// The ONE authority (support-access.service) evaluates the grant; this
// builder only reads + shapes it. Additive envelope section.
import { buildSupportAccessEnvelopeSection } from "../identity/support-runtime.service.js";
// PHASE 10 §13.2 STEP 6 (2026-07-23) — managed-identity no-personal-space
// signal for CLIENT-SIDE hiding (defense in depth; the server guards in
// workspace-bootstrap.service.ts + platform-context.routes.ts are the
// enforcement). Read-only call — never a fork of the identity-mode authority.
import { personalSpaceAllowed as resolvePersonalSpaceAllowed } from "../identity/identity-mode.service.js";

/**
 * A1-09 / B-18 — the canonical access decision's MEMBERSHIP-level refusals
 * (authorize.ts resolveDenyHttpStatus treats the same set as "a context you
 * cannot enter"). Any of them ends the selected workspace context.
 */
const SELECTED_CONTEXT_MEMBERSHIP_DENIALS: ReadonlySet<string> = new Set([
  "no_actor",
  "member_not_active",
  "member_access_expired",
  "organization_not_active",
  "workspace_kind_unresolved",
]);

// Locked product model: only the ENTERPRISE plan (ORGANIZATION workspace)
// is an enterprise workspace. TEAM is a subscription plan inside a PERSONAL
// workspace — it is NOT enterprise and must NOT unlock ENTERPRISE-tier
// surfaces (review ops, governance, SSO/SCIM, investigation, org admin).
// TEAM retains its PROFESSIONAL tier + all TEAM plan capabilities via the
// plan path (`tiersAllowedByPlan`) and `getPlanCapabilities("TEAM")`; those
// are independent of this flag.
const PRO_PLAN_KEYS: ReadonlySet<WorkspacePlan> = new Set(["PRO", "TEAM"]);

function coercePlan(raw: string | null | undefined): WorkspacePlan | null {
  if (!raw) return null;
  const upper = String(raw).toUpperCase();
  if (
    upper === "FREE" ||
    upper === "PAYG" ||
    upper === "PRO" ||
    upper === "TEAM" ||
    upper === "ENTERPRISE"
  ) {
    return upper;
  }
  return null;
}

function coerceRole(raw: string | null | undefined): WorkspaceRole | null {
  if (!raw) return null;
  return isWorkspaceRole(raw) ? raw : null;
}

/**
 * AUD-0047 — the switcher name of a personal workspace somebody else owns:
 * "<Owner>'s workspace", or a generic label when the owner has no name on
 * record. Never an id, and never the owner's email address. Bounded like
 * every Team name (120).
 */
function sharedWorkspaceName(ownerName: string | null): string {
  if (!ownerName) return "Shared workspace";
  const label = `${ownerName}'s workspace`;
  return label.length > 120 ? label.slice(0, 120) : label;
}

export type BuildPlatformContextInput = {
  userId: string;
  requestId: string;
  /** Closure 2026-11-29 (UX-12) — set on the one rebuild after the sole-Team-workspace move. */
  skipSoleTeamResolution?: boolean;
  /**
   * PRO-T1-16 — the workspace THIS client names (x-proovra-workspace-id). The
   * account pointer is one value shared by every tab and device, so a switch in
   * one re-targeted every other at its next context read. A named workspace the
   * caller may still enter is the one this envelope describes; one they cannot
   * enter is ignored (the pointer answers, as for a client that names nothing).
   * The pointer itself is only ever moved by an explicit switch.
   */
  requestedWorkspaceId?: string | null;
  jwtRole?: string | null;
  /**
   * OA-34 — this request's session facts (`req.user.mfaAt`,
   * `req.user.sessionIdHash`), so the envelope can say whether a platform
   * administrator's session is currently verified for the admin context.
   * Absent means "not verified" — never assumed.
   */
  session?: { mfaAtSec: number | null; sessionIdHash: string | null } | null;
  /**
   * Phase B0 — Wire-version requested by the caller. When `3`, the
   * envelope omits the legacy `workspace` field so clients that
   * have completed the migration cannot accidentally read it. When
   * absent / `2`, the legacy field is still emitted alongside the
   * canonical `account` / `personalSpace` / `organizations[]` /
   * `activeSpace` sections (no breaking change).
   *
   * The route layer reads `x-platform-context-version` from the
   * request and passes the parsed number here. Unknown / malformed
   * values default to the legacy emission for safety.
   */
  requestedSchemaVersion?: 2 | 3;
};

export type BuildPlatformContextResult =
  | { ok: true; envelope: PlatformContextEnvelope }
  | { ok: false; reason: "user_not_found" };

/**
 * Build the canonical PlatformContextEnvelope for `userId`.
 *
 * Returns `{ ok: false, reason: "user_not_found" }` only when the
 * user record itself is missing — every other partial-failure mode
 * is reflected in the per-section status fields.
 */
/**
 * PRO-T1-16 — may the caller enter this workspace as their context? The same
 * test the pointer selection applies: an ACTIVE membership and no
 * membership-level denial from the canonical member-access authority.
 */
async function requestedWorkspaceEnterable(userId: string, workspaceId: string): Promise<boolean> {
  try {
    const membership = await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId: workspaceId, userId } },
      select: { status: true },
    });
    if (!membership || membership.status !== "ACTIVE") return false;
    const access = await evaluateMemberAccess({ teamId: workspaceId, userId, permission: "evidence.read" });
    return access.allowed || !SELECTED_CONTEXT_MEMBERSHIP_DENIALS.has(String(access.reason));
  } catch {
    return false;
  }
}

export async function buildPlatformContext(
  input: BuildPlatformContextInput,
): Promise<BuildPlatformContextResult> {
  const now = new Date();
  const generatedAt = now.toISOString();

  // -------------------------------------------------------------------------
  // User
  // -------------------------------------------------------------------------
  let userStatus: SectionStatus = "ok";
  const userRow = await prisma.user
    .findUnique({
      where: { id: input.userId },
      select: {
        id: true,
        email: true,
        displayName: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        locale: true,
        timezone: true,
        platformRole: true,
        currentWorkspaceId: true,
      },
    })
    .catch(() => {
      userStatus = "degraded";
      return null;
    });

  if (!userRow) {
    return { ok: false, reason: "user_not_found" };
  }

  // -------------------------------------------------------------------------
  // Platform admin elevation
  // -------------------------------------------------------------------------
  // ADM-001 — the authority is `userRow.platformRole`, which this function has
  // ALREADY read from the database on this request. Passing it through avoids a
  // second identical query while keeping the decision on current state; the
  // `jwtRole` argument is diagnostic only and can no longer grant anything.
  let isPlatformAdmin = false;
  try {
    isPlatformAdmin = await resolveIsPlatformAdmin(
      userRow.id,
      input.jwtRole ?? null,
      userRow.platformRole ?? null,
    );
  } catch {
    isPlatformAdmin = false;
  }

  // OA-34 / OA-23 — the account holding platform authority and the SESSION
  // being verified for it are different facts. The shell needs both: without
  // the second it showed a console in which every call answered 403.
  let adminVerification: "verified" | "reverification_required" | "mfa_sign_in_required" | null = null;
  let adminVerificationExpiresAt: string | null = null;
  if (isPlatformAdmin) {
    const verification = await resolvePlatformSessionVerification({
      userId: userRow.id,
      mfaAtSec: input.session?.mfaAtSec ?? null,
      sessionIdHash: input.session?.sessionIdHash ?? null,
    }).catch(() => ({ state: "reverification_required" as const, lastVerifiedAtSec: null }));
    if (verification.state === "verified") {
      adminVerification = "verified";
      adminVerificationExpiresAt = new Date(verification.expiresAtSec * 1000).toISOString();
    } else if (verification.state === "mfa_required") {
      adminVerification = "mfa_sign_in_required";
    } else {
      adminVerification = "reverification_required";
    }
  }
  const adminAuthoritySources = isPlatformAdmin
    ? platformAuthoritySources(userRow.id, userRow.platformRole ?? null)
    : [];

  // -------------------------------------------------------------------------
  // Workspace + membership
  //
  // Phase EMERGENCY-RECOVERY — every authenticated user gets a real
  // `Team` row tagged `isPersonal=true` via `ensurePersonalWorkspace`.
  // The platform NEVER returns `workspace.status === "no-workspace"`
  // for an authenticated user with a healthy DB. Stale or invalid
  // `currentWorkspaceId` values fall back to the personal workspace
  // instead of producing a broken shell.
  // -------------------------------------------------------------------------
  let workspaceStatus: SectionStatus = "ok";
  let workspaceSource: PlatformContextDiagnostics["workspaceSource"] =
    "personal_bootstrap";
  const bootstrap: PlatformContextDiagnostics["bootstrap"] = {
    attempted: false,
    reused: false,
    created: false,
    activeWorkspaceUpdated: false,
  };
  let workspace: PlatformContextWorkspace = {
    status: "no-workspace",
    id: null,
    name: null,
    scope: "PERSONAL",
    // No workspace has been selected yet, so nothing about its kind is
    // proven. Null rather than an assumed PERSONAL — consumers fail closed.
    workspaceKind: null,
    organizationKind: null,
    organizationId: null,
    plan: null,
    membership: {
      role: "OWNER",
      isOwner: true,
      isAdmin: true,
      memberCount: 1,
    },
  };

  // ---------------------------------------------------------------------------
  // PHASE 12 — POINT 7 (2026-08-05): resolve the Personal-Space PERMISSION
  // ONCE, before anything can select, heal into, or persist a personal
  // context.
  //
  // It used to be resolved near the very end of this function, purely to
  // decide whether the switcher OFFERED a Personal option — while three
  // earlier code paths had already selected the personal workspace and one of
  // them had written `User.currentWorkspaceId` to it. So a user whose
  // Organization was suspended, whose membership went inactive, or whose
  // pointer went stale was durably moved into a Personal Space the same
  // envelope then declined to offer. Resolving it here makes the permission an
  // input to selection instead of a footnote about presentation.
  //
  // Degrades to `true` (unchanged legacy behavior) on a resolution failure:
  // the personal-scope MUTATION guards remain the authority and each of them
  // resolves this independently, so a read-path outage must not lock a
  // STANDARD user out of their own workspace.
  // ---------------------------------------------------------------------------
  let personalSpaceAllowedFlag = true;
  try {
    personalSpaceAllowedFlag = await resolvePersonalSpaceAllowed(userRow.id);
  } catch {
    personalSpaceAllowedFlag = true;
  }

  // Step 1 — ensure the user has a personal workspace. This is
  // idempotent (the loser of a concurrent insert race re-fetches the
  // winner). The personal team is the fallback target whenever the
  // selected `currentWorkspaceId` is missing or stale — but ONLY when this
  // identity is permitted a Personal Space at all.
  let personalTeamId: string | null = null;
  let personalTeamName: string | null = null;
  if (personalSpaceAllowedFlag) {
    try {
      bootstrap.attempted = true;
      const personal = await ensurePersonalWorkspace({ userId: userRow.id });
      personalTeamId = personal.teamId;
      personalTeamName = personal.name;
      bootstrap.created = personal.created;
      bootstrap.reused = !personal.created;
    } catch {
      // Bootstrap failed — degraded but recoverable. The workspace
      // section falls through to the synthetic personal mode below.
      workspaceStatus = "degraded";
    }
  }

  // PRO-T1-16 — a named workspace the caller may still enter wins over the
  // shared pointer; a refused one is simply not used.
  let selectedWorkspaceId = userRow.currentWorkspaceId;
  let selectedByRequest = false;
  if (input.requestedWorkspaceId && input.requestedWorkspaceId !== userRow.currentWorkspaceId) {
    if (await requestedWorkspaceEnterable(userRow.id, input.requestedWorkspaceId)) {
      selectedWorkspaceId = input.requestedWorkspaceId;
      selectedByRequest = true;
    }
  }

  if (selectedWorkspaceId) {
    try {
      const team = await prisma.team.findUnique({
        where: { id: selectedWorkspaceId },
        select: {
          id: true,
          name: true,
          billingPlan: true,
          isPersonal: true,
          // ATTENTION ARCHITECTURE (2026-08-22) — the CANONICAL structural discriminator.
          // `isPersonal` alone cannot distinguish OWNED from ORGANIZATION;
          // both are `isPersonal = false`.
          workspaceKind: true,
          organizationId: true,
          // SYSTEM containers are internal bootstrap objects and must never
          // surface as customer Organizations in product UI.
          organization: { select: { kind: true } },
          // OPS-021 — ACTIVE memberships only: a revoked or suspended row is
          // not an operator and must not make a workspace "shared".
          ...ACTIVE_MEMBER_COUNT_SELECT,
        },
      });

      const membership = team
        ? await prisma.teamMember.findUnique({
            where: {
              teamId_userId: {
                teamId: team.id,
                userId: userRow.id,
              },
            },
            select: { role: true, status: true },
          })
        : null;

      let memberOk = Boolean(membership && membership.status === "ACTIVE");
      // A1-09 / B-18 — the selected context follows the SAME member-lifecycle
      // authority every API route applies (evaluateMemberAccess, re-read on
      // each request): a lapsed `accessExpiresAtUtc` or a parent organization
      // that is not ACTIVE ends the selection exactly like an inactive status
      // row, instead of leaving an "active" context whose every call the API
      // refuses. Read-time, so no sweep is needed: nothing flips the status
      // column when a window lapses, and nothing has to. Only membership-level
      // denials count here; a permission answer says nothing about the context.
      if (memberOk && team) {
        const access = await evaluateMemberAccess({
          teamId: team.id,
          userId: userRow.id,
          permission: "evidence.read",
        });
        if (!access.allowed && SELECTED_CONTEXT_MEMBERSHIP_DENIALS.has(String(access.reason))) {
          memberOk = false;
        }
      }

      if (!team || !memberOk) {
        // `currentWorkspaceId` points to a deleted team OR the user
        // is no longer an ACTIVE member. Clear the stale pointer and
        // fall through to the personal workspace — but ONLY when this
        // identity is permitted one. POINT 7: an Organization going
        // suspended, or a membership going inactive, must not durably
        // relocate a `noPersonalSpace` identity into a Personal Space.
        // `personalTeamId` is already null in that case, so the write below
        // cannot fire; the guard is stated for the reader.
        workspaceStatus = "degraded";
        workspaceSource = "personal_bootstrap_after_stale";
        // PRO-T1-16 — a selection this request named is never written back to
        // (or cleared from) the shared pointer.
        if (personalTeamId && personalSpaceAllowedFlag && !selectedByRequest) {
          try {
            await prisma.user.update({
              where: { id: userRow.id },
              data: { currentWorkspaceId: personalTeamId },
            });
            bootstrap.activeWorkspaceUpdated = true;
          } catch {
            // Non-fatal: the frontend still gets a usable envelope.
          }
        }
      } else {
        // Healthy team selection.
        //
        // ATTENTION ARCHITECTURE (2026-08-22) — classification now runs through the
        // CANONICAL classifier rather than reading `isPersonal` directly.
        // The legacy two-value `scope` is DERIVED from the three-value
        // kind, so the envelope can no longer report a classification that
        // disagrees with `Team.workspaceKind`.
        const role: WorkspaceRole | null = coerceRole(
          membership!.role as unknown as string,
        );
        workspaceSource = "current_workspace_id";
        const resolvedKind = resolveWorkspaceKind({
          workspaceKind: team.workspaceKind as unknown as string | null,
          isPersonal: team.isPersonal,
          billingPlan: team.billingPlan as unknown as string | null,
          teamLoaded: true,
        });
        workspace = {
          status: "active",
          id: team.id,
          name: team.name ?? null,
          scope: legacyScopeFromKind(resolvedKind),
          workspaceKind: resolvedKind,
          organizationKind:
            (team.organization?.kind as OrganizationKindValue | undefined) ??
            null,
          organizationId: team.organizationId ?? null,
          plan: coercePlan(team.billingPlan as unknown as string),
          membership: {
            role,
            isOwner: role === "OWNER",
            isAdmin: role === "OWNER" || role === "ADMIN",
            memberCount: team._count?.members ?? 0,
          },
        };
      }
    } catch {
      workspaceStatus = "degraded";
    }
  }

  // Closure 2026-11-29 (UX-12) — before falling back to the caller's OWN
  // Personal Space (an empty or unusable pointer), use the ONE Team workspace
  // they belong to when the answer is unambiguous (see
  // sole-team-workspace.service.ts). The pointer is moved to it and the
  // envelope is rebuilt through the normal selection path once.
  if (
    workspace.status !== "active" &&
    !selectedByRequest &&
    personalSpaceAllowedFlag &&
    !input.skipSoleTeamResolution
  ) {
    const sole = await resolveSoleEntitledSharedTeamWorkspace({
      userId: userRow.id,
      personalTeamId,
      isDenial: (reason) => SELECTED_CONTEXT_MEMBERSHIP_DENIALS.has(reason),
    }).catch(() => null);
    if (sole) {
      const moved = await prisma.user
        .update({ where: { id: userRow.id }, data: { currentWorkspaceId: sole } })
        .then(() => true)
        .catch(() => false);
      if (moved) return buildPlatformContext({ ...input, skipSoleTeamResolution: true });
    }
  }

  // Step 2 — if no healthy team selection was made, point the user
  // at the personal team that the bootstrap just (re)used / created.
  // ALWAYS produces `workspace.status === "active"` so the frontend
  // never sees "No workspace selected" for an authenticated user.
  if (workspace.status !== "active") {
    if (personalTeamId) {
      workspace = {
        status: "active",
        id: personalTeamId,
        name: personalTeamName,
        scope: "PERSONAL",
        // The bootstrap only ever produces a Personal Space (isPersonal=true).
        workspaceKind: "PERSONAL",
        organizationKind: null,
        organizationId: null,
        plan: null,
        membership: {
          role: "OWNER",
          isOwner: true,
          isAdmin: true,
          memberCount: 1,
        },
      };
      // Persist the personal team as the active workspace if not
      // already so. Skipped silently on error — the in-memory
      // envelope is still usable.
      if (
        !bootstrap.activeWorkspaceUpdated &&
        !selectedByRequest &&
        userRow.currentWorkspaceId !== personalTeamId
      ) {
        try {
          await prisma.user.update({
            where: { id: userRow.id },
            data: { currentWorkspaceId: personalTeamId },
          });
          bootstrap.activeWorkspaceUpdated = true;
        } catch {
          // non-fatal
        }
      }
    } else if (personalSpaceAllowedFlag) {
      // Bootstrap genuinely failed (DB unavailable etc.). Surface a
      // synthetic personal-mode envelope so the frontend renders a
      // recovery shell — but DO NOT pretend the workspace is broken.
      workspace = {
        status: "active",
        id: null,
        name: null,
        scope: "PERSONAL",
        // Synthetic recovery shell — no Team row was read, so the kind is
        // unprovable. UNKNOWN keeps every downstream gate fail-closed.
        workspaceKind: "UNKNOWN",
        organizationKind: null,
        organizationId: null,
        plan: null,
        membership: {
          role: "OWNER",
          isOwner: true,
          isAdmin: true,
          memberCount: 1,
        },
      };
    } else {
      // PHASE 12 — POINT 7. Personal Space is NOT permitted for this identity
      // and no authorized workspace was selected. The honest answer is "no
      // workspace", and it is the one answer this branch used to be incapable
      // of giving: it fabricated an active PERSONAL shape with a null id, and
      // every consumer that only reads `workspace.status` read that as a
      // healthy personal context. `workspace` keeps its initial `no-workspace`
      // value; `personalSpaceAllowed: false` on the envelope drives the
      // canonical unavailable panel.
      workspace = {
        status: "no-workspace",
        id: null,
        name: null,
        scope: null,
        workspaceKind: null,
        organizationKind: null,
        organizationId: null,
        plan: null,
        membership: {
          role: null,
          isOwner: false,
          isAdmin: false,
          memberCount: 0,
        },
      };
      workspaceStatus = "degraded";
    }
  }

  /**
   * COMMERCIAL TRUTH CLOSURE (2026-09-08) — the ACTIVE workspace's plan comes
   * from the ONE effective-plan authority, for every workspace kind.
   *
   * What stood here was a hand-written re-derivation: a raw
   * `Entitlement.findFirst({ userId, active: true })` overlaid onto
   * `team.billingPlan`, applied only when the active scope was PERSONAL. It
   * produced the right answer for a personal space and was nonetheless a
   * SECOND implementation of a decision that already has exactly one
   * (`resolveWorkspaceEffectivePlan`, reached through
   * the canonical resolver). Its own comment records the production
   * incident that came from the two copies disagreeing about which entitlement
   * row was live; the fix then was to copy the other implementation's filter,
   * which is the same class of defect one iteration later.
   *
   * `resolveCommercialContext` is the canonical public resolver: it loads
   * the persisted workspace fields and delegates the DECISION. It is used here
   * rather than the full `resolveCommercialContext` envelope deliberately —
   * this is a hot boot-path projection and it needs the plan, not the usage
   * counters, the lifecycle verdict or the enterprise contract. The plan
   * decision is identical either way, because both reach the same function.
   */
  let activeCommercial: Awaited<
    ReturnType<typeof import("../billing/commercial-context.service.js").resolveCommercialPlan>
  > | null = null;
  if (workspace.status === "active" && workspace.id) {
    try {
      const { resolveCommercialPlan } = await import(
        "../billing/commercial-context.service.js"
      );
      /*
       * ONE resolution per request, with an EXPLICIT subject, reused below by
       * the intake rule.
       *
       * `resolveCommercialPlan` rather than the full envelope, and the
       * difference matters HERE more than anywhere: this is the boot
       * projection every authenticated page waits on. The envelope also
       * computes a usage rollup — five aggregates, including storage sums over
       * evidence, reports and packages — a subscription-lifecycle verdict and
       * the Enterprise contract, and this projection reads none of them. Making
       * the first paint pay for counters nobody on it reads is a real cost for
       * no answer.
       *
       * It is still the canonical layer: Phase 9 pins the count of files
       * reaching past it at zero, and the cheap entry point lives INSIDE it
       * precisely so a caller that wants one string does not have to.
       *
       * `WORKSPACE` rather than a declared kind: this path is reached by
       * workspace id before its kind is known, and the resolver classifies it.
       */
      // PRO-PSZ-03 — with the lifecycle verdict, so the envelope's Operations
      // write capabilities match the API's (no usage aggregates).
      activeCommercial = await resolveCommercialPlan({
        type: "WORKSPACE",
        teamId: workspace.id,
        requesterUserId: userRow.id,
      }, { withLifecycle: true });
      const resolvedPlan = coercePlan(activeCommercial.plan as unknown as string);
      if (resolvedPlan) {
        workspace = { ...workspace, plan: resolvedPlan };
      }
    } catch {
      // Resolution degraded — the workspace keeps whatever plan it already
      // carried (the raw column, or null). Reported, never fabricated.
      activeCommercial = null;
      workspaceStatus = workspaceStatus === "ok" ? "degraded" : workspaceStatus;
    }
  }

  // -------------------------------------------------------------------------
  // Flags — derived from workspace + plan
  // -------------------------------------------------------------------------
  // Account-tier plan follows the USER (via Entitlement), not the workspace.
  // PRO is an account-level entitlement, so `isProAccount` must read from
  // the user's Entitlement rather than the workspace's billing plan. The
  // same value is reused later when populating `account.accountPlan`.
  let accountPlan: WorkspacePlan | null = null;
  // PRO-N1-13 — the person's OWN paid-plan state for the shell banner.
  let billingSignal: import("../billing/commercial-context.service.js").AccountBillingSignal | null = null;
  try {
    // PRODUCTION FIX (billing-mismatch): same `active: true` filter as the
    // authoritative billing guard — see the comment in the PERSONAL branch
    // above. The account plan flows into `envelope.account.accountPlan`,
    // which the UI billing badge falls back to when the personal-space
    // plan is null. Mismatch here causes the "FREE plan: 0 of 1 teams
    // used" badge for a user the backend correctly recognises as PRO.
    //
    // INTERNAL PLAN GRANT — through the canonical resolver, not the raw
    // Entitlement row: an account on an internal TEAM grant is TEAM here too,
    // so the boot envelope (web + mobile) agrees with every gate.
    const { resolveAccountBillingSignal, resolveCommercialPlan } = await import(
      "../billing/commercial-context.service.js"
    );
    const accountCommercial = await resolveCommercialPlan({
      type: "PERSONAL_ACCOUNT",
      userId: userRow.id,
    });
    accountPlan = coercePlan(accountCommercial.plan as unknown as string);
    // PRO-N1-13 — the person's own lifecycle, read by the same canonical layer.
    billingSignal = await resolveAccountBillingSignal(userRow.id).catch(() => null);
  } catch {
    accountPlan = null;
  }

  // ATTENTION ARCHITECTURE — read from the CANONICAL kind. `isTeamWorkspace` keeps its
  // long-standing meaning ("shared, non-personal") and is now the union of
  // the two kinds the legacy scope collapsed into one.
  const isPersonalWorkspace = workspace.workspaceKind === "PERSONAL";
  const isTeamWorkspace =
    workspace.workspaceKind === "OWNED" ||
    workspace.workspaceKind === "ORGANIZATION";
  const isProAccount = accountPlan ? PRO_PLAN_KEYS.has(accountPlan) : false;
  // ATTENTION ARCHITECTURE (2026-08-22) — CANONICAL enterprise authority.
  //
  // This used to be `ENTERPRISE_PLAN_KEYS.has(workspace.plan)` — a string
  // comparison against a billing package. `EnterpriseContract` is the
  // schema's declared "ONE authoritative record of an Enterprise
  // customer's commercial scope", and the plan string is documented there
  // as a LEGACY signal. The resolver consults the contract first and falls
  // back to the plan string ONLY on an ORGANIZATION workspace with no
  // contract row, so the fallback cannot promote a PERSONAL or OWNED
  // workspace whose plan column drifted.
  //
  // Never throws: a failed contract read yields `source: "unavailable"`
  // and a false verdict, so a database blip cannot upgrade a tenant.
  const enterprise = await resolveEnterpriseAuthority({
    workspaceKind: workspace.workspaceKind ?? "UNKNOWN",
    organizationKind: workspace.organizationKind,
    organizationId: workspace.organizationId,
    workspaceBillingPlan: workspace.plan,
  });
  const isEnterpriseWorkspace = enterprise.isEnterpriseCustomer;

  // -------------------------------------------------------------------------
  // Canonical plan capabilities.
  //
  // PHASE 4B — resolved BEFORE capabilities (it used to be computed after)
  // because `OPERATIONS_VIEW` is granted from whether the workspace can
  // PRODUCE operational conditions, which is a plan-capability question.
  // The same resolved object feeds `planFeatures` below, so there is still
  // exactly one call to the commercial catalog per envelope.
  // -------------------------------------------------------------------------
  const planCaps = getPlanCapabilities(
    (workspace.plan ?? "FREE") as Parameters<typeof getPlanCapabilities>[0],
  );

  /**
   * REVIEWER OPERATIONS ENTITLEMENT (2026-10-24) — projected from the ONE
   * authority every `/v1/reviewer-ops/*` operations route and the single-item
   * Review routes enforce, not from the bare catalog row: an ACTIVE Enterprise
   * contract can exclude reviewer operations, and `workspace.plan` alone
   * would keep promising them. Fails closed.
   *
   * Resolved BEFORE the capabilities (members audit ENT-01): the capability
   * map is a function of kind, plan AND role, and this is its plan half.
   */
  /**
   * PRO-E2-01 (WS-ENT) — the RECORD-LEVEL review lifecycle (claim, verdicts,
   * close, reopen) is BASIC_RECORD_REVIEW: PRO and above, from the same ladder
   * the review routes enforce (workspaceIncludesReviewCapability). The web
   * gated the whole Review tab on reviewerOperationsIncluded (TEAM: queues,
   * assignment to others, escalation), so a Pro owner could start a review and
   * never record a verdict. Fails closed.
   */
  let basicRecordReviewIncluded = false;
  if (workspace.id) {
    try {
      basicRecordReviewIncluded = await workspaceIncludesReviewCapability(workspace.id, "BASIC_RECORD_REVIEW");
    } catch {
      basicRecordReviewIncluded = false;
    }
  }
  let reviewerOperationsIncluded = false;
  if (workspace.id) {
    try {
      reviewerOperationsIncluded = await workspaceIncludesReviewerOperations(
        workspace.id,
      );
    } catch {
      reviewerOperationsIncluded = false;
    }
  }

  /**
   * COLLABORATION AND TEAM-TASK ENTITLEMENT FROM THE GATES' OWN AUTHORITIES
   * (members ledger M4/C8). The catalog row ignores the Enterprise contract:
   * a SUSPENDED contract still projected 1000 Collaboration Teams, and a
   * contract excluding reviewer operations still projected team task queues,
   * so navigation and buttons offered what every request refused. Both fail
   * closed — without a workspace or on a failed read nothing is offered.
   */
  let collaborationLimits = {
    maxCollaborationTeamsPerWorkspace: 0,
    maxAcceptedMembersPerCollaborationTeam: 0,
    maxAdditionalWorkspaceMembers: 0 as number | null,
    maxPendingInvitesPerTeam: 0,
    maxInvitesPer24h: 0,
  };
  let reviewQueuesIncluded = false;
  /*
   * CHEAPLY, ON THE BOOT PATH (closure verification, 2026-10-28). The full
   * commercial context runs usage and storage aggregates this projection
   * never reads (see `resolveCommercialPlan` above), and routing these limits
   * through it made every first paint wait on them. The plan is already
   * resolved; only an ENTERPRISE workspace needs its contract, read once and
   * projected by the same fail-closed `resolveEnterpriseContractLimits`.
   *
   * Only from a plan the canonical resolver RETURNED on this request: when it
   * degraded, `workspace.plan` is still the raw billing column (a lapsed PRO
   * reads PRO), so the limits and the review flag stay closed instead.
   */
  if (workspace.id && workspace.plan && activeCommercial) {
    try {
      const plan = workspace.plan as Parameters<typeof collaborationLimitsFor>[0]["plan"];
      const contractLimits =
        plan === "ENTERPRISE" && workspace.organizationId
          ? resolveEnterpriseContractLimits(await resolveEnterpriseContract(workspace.organizationId))
          : NO_CONTRACT_LIMITS;
      collaborationLimits = collaborationLimitsFor({ plan, contractLimits });
      reviewQueuesIncluded =
        resolveEffectiveReviewCapabilities({ plan, contract: contractLimits }).REVIEW_TASKS_AND_QUEUES === true;
    } catch {
      // stays closed
    }
  }

  // -------------------------------------------------------------------------
  // Capabilities
  // -------------------------------------------------------------------------
  let capabilityStatus: SectionStatus = "ok";
  let capabilities;
  try {
    capabilities = resolveCapabilities({
      scope: workspace.scope,
      role: workspace.membership.role,
      plan: workspace.plan,
      isPlatformAdmin,
      // ATTENTION ARCHITECTURE — the canonical structural kind, so OWNED and ORGANIZATION
      // stop resolving through one collapsed value.
      workspaceKind: workspace.workspaceKind,
      // PHASE 4B — the two independent qualifiers for tenant Operations.
      // The commercial derivation happens HERE, against the canonical
      // catalog, so the capability resolver stays a pure role/kind
      // function with no feature vocabulary in its input.
      packageProducesOperationalConditions: planProducesOperationalConditions(workspace.plan),
      memberCount: workspace.membership.memberCount,
      // Members audit ENT-01 — the plan halves of the capability map.
      collaborationIncluded: collaborationLimits.maxCollaborationTeamsPerWorkspace > 0,
      reviewerOperationsIncluded,
    });
    // PRO-PSZ-03 — the same lapsed-plan rule `requireOpsCapability` applies.
    withholdLapsedOperationsWrites(capabilities as unknown as Record<string, boolean>, {
      mutationsAllowed: activeCommercial?.lifecycle?.mutationsAllowed,
      memberCount: workspace.membership.memberCount ?? 0,
    });
    // OPS-021 — the Operations capabilities follow the SAME member-lifecycle
    // authority the API applies (evaluateMemberAccess): an expired access
    // window or a suspended parent organization withdraws them here too, so
    // the envelope never offers a surface the API will refuse.
    if (workspace.status === "active" && workspace.id) {
      const access = await evaluateMemberAccess({
        teamId: workspace.id,
        userId: userRow.id,
        permission: "operations.view",
      }).catch(() => ({ allowed: false }));
      if (!access.allowed) {
        for (const key of Object.keys(capabilities) as Array<keyof typeof capabilities>) {
          if (String(key).startsWith("OPERATIONS_") || key === "WORKSPACE_HEALTH_VIEW") {
            capabilities[key] = false;
          }
        }
      }
    }
  } catch {
    capabilityStatus = "degraded";
    capabilities = resolveCapabilities({
      scope: null,
      role: null,
      plan: null,
      isPlatformAdmin: false,
    });
  }

  // -------------------------------------------------------------------------
  // Plan feature flags (2026-07-15) — the CANONICAL commercial capability
  // values (PLAN_CAPABILITIES) projected onto the active workspace's plan
  // so the Operations Center + Notification Preferences resolver can be
  // entitlement-aware WITHOUT the frontend importing the billing package
  // or duplicating the commercial table. This is the single source of
  // truth; no parallel entitlement system.
  //
  // PHASE 4B — `planCaps` is now resolved once, above, before capability
  // resolution needs it. This block projects that same object.
  // -------------------------------------------------------------------------
  /**
   * PLATFORM COMMERCIAL AUTHORITY CLOSURE (2026-09-07) — projected from THE
   * canonical commercial authority, the same one both enforcement routes call.
   *
   * WCR-10 resolved this through the ProductLine packaging engine's
   * `FEATURE_EXTERNAL_PORTAL`, which was faithful to the routes at the time
   * and wrong with them: no purchase path wrote that grant, so the console
   * correctly reported a capability every paying customer had bought and none
   * could use. Pointing both at the plan fixes the answer in one move.
   *
   * Still RENDERING INPUT ONLY — the routes remain the enforcement point.
   */
  let externalReviewEntitled = false;
  if (workspace.id) {
    try {
      externalReviewEntitled = await workspaceIncludesExternalReview(
        workspace.id,
      );
    } catch {
      externalReviewEntitled = false;
    }
  }

  /**
   * B5B-F-205 (free audit 0ea0) — REDACTION, FROM THE AUTHORITY ITS ROUTES
   * ENFORCE. Every redaction write asserts FEATURE_REDACTION through the
   * packaging engine (redaction.routes.ts `gate`, PRO-089), while the web
   * decided the /redaction surface from a plan-name tier: two authorities over
   * one question. Read with `resolveEntitlement` (a read writes no
   * policy-violation row). Rendering input only; fails closed.
   */
  let redactionIncluded = false;
  if (workspace.id) {
    try {
      redactionIncluded =
        (await resolveEntitlement({ prisma, teamId: workspace.id, key: "FEATURE_REDACTION" })).value === true;
    } catch {
      redactionIncluded = false;
    }
  }

  /**
   * PRO-R3-06 / DEC-10 — reads outlive the entitlement. A workspace that lost
   * FEATURE_REDACTION keeps its existing redaction projects readable on the
   * server (redaction.routes `gate`: GETs and the protective quarantine are
   * not entitlement-gated), so the console stays reachable READ-ONLY while
   * such material exists. New work is still refused by every write route.
   * Rendering input only; fails closed (false).
   */
  let redactionReadRetained = false;
  if (workspace.id && !redactionIncluded) {
    try {
      redactionReadRetained =
        (await prisma.redactionProject.findFirst({
          where: { teamId: workspace.id },
          select: { id: true },
        })) !== null;
    } catch {
      redactionReadRetained = false;
    }
  }

  /**
   * COMMERCIAL CLOSURE (2026-09-08) — intake follows the ONE intake rule.
   *
   * `planCaps.intakeIncluded` alone hid the Intake surface from every real
   * Pay-per-evidence customer — a credit buyer sits on FREE by design — while
   * Pricing sells intake links to exactly those customers. Projecting the
   * catalog flag here and enforcing a different rule in the gate would be the
   * two-authority problem in miniature, so both read
   * `resolveWorkspaceIntakeEntitlement`.
   *
   * Resolved against the CURRENT workspace's commercial scope, and fails closed
   * to the catalog value if the wallet cannot be read.
   */
  let intakeIncluded = planCaps.intakeIncluded;
  if (!intakeIncluded && activeCommercial) {
    // The SAME resolution as above — no second commercial lookup on this boot
    // path. `credits` carries the wallet for a single-occupant subject and 0
    // for a shared one, which is what makes the rule safe here: a member's
    // personal wallet can never open intake on a workspace nobody pays for.
    intakeIncluded = resolveWorkspaceIntakeEntitlement({
      plan: activeCommercial.plan,
      billingShape: activeCommercial.billingShape,
      availableEvidenceCredits: Math.max(0, activeCommercial.credits ?? 0),
    }).intakeIncluded;
  }

  const planFeatures = {
    reportsIncluded: planCaps.reportsIncluded,
    verificationPackageIncluded: planCaps.verificationPackageIncluded,
    intakeIncluded,
    casesIncluded: planCaps.casesIncluded,
    reviewerOperationsIncluded,
    basicRecordReviewIncluded,
    // PHASE 12B Track 1A — server-projected surface-tier entitlement (the ONE
    // commercial catalog decides; the frontend never branches on plan names).
    professionalSurfacesIncluded: planCaps.professionalSurfacesIncluded,
    reviewQueuesIncluded,
    teamCollaborationIncluded: collaborationLimits.maxCollaborationTeamsPerWorkspace > 0,
    /**
     * WCR-10 (2026-09-07) — EXTERNAL REVIEW, PROJECTED FROM ITS OWN AUTHORITY.
     *
     * External Review is included by PRO and above
     * (`PlanCapabilities.externalReviewIncluded`, read through
     * `workspaceIncludesExternalReview` so the Enterprise-contract question is
     * asked in one place). `external-review.routes` and
     * `external-portal.routes` enforce it with the SAME function, so this
     * field cannot promise what those routes will refuse.
     *
     * The collaboration detail page rendered its "External reviewers" link on
     * `useCan("REVIEWER_OPS_VIEW")` — a ROLE capability. Role and entitlement
     * are different questions, so an operator with the role followed a link
     * into a console whose first mutation answers 403 ENTITLEMENT_REQUIRED.
     *
     * It is RENDERING INPUT ONLY. The routes remain the enforcement point, and
     * this is resolved per workspace rather than derived from a plan name here
     * — there is no plan-name branch anywhere in this projection.
     */
    externalReviewIncluded: externalReviewEntitled,
    // B5B-F-205 — FEATURE_REDACTION (resolveEntitlement), the routes' authority.
    redactionIncluded,
    // PRO-R3-06 — existing redaction material stays readable after a lapse.
    redactionReadRetained,
    aiAssistanceMonthlyOperations: planCaps.aiAdvisoryMonthlyOperations,
    /*
     * WORKSPACE AND COLLABORATION ARCHITECTURE CLOSURE (2026-09-06) —
     * `canInviteGuests` was REMOVED from the envelope.
     *
     * It projected eligibility for an operation that granted nothing: "guest
     * invitation" wrote a row and stopped — no email was sent, no read path
     * consulted the table, the status never left PENDING. With the operation
     * retired, a client rendering an affordance from this flag would be
     * offering a door with no room behind it, and a client rendering a LOCKED
     * state from it would be telling a paying customer they cannot do
     * something nobody can do. Both are worse than the flag's absence.
     *
     * External reviewers are granted access by the external-review authority,
     * whose commercial gate is `workspaceIncludesExternalReview` — resolved
     * server-side, per workspace, not a plan-name flag carried here.
     */
    /**
     * PHASE 12 — POINT 7 (2026-08-05): the NUMERIC limits, projected.
     *
     * Three collaboration surfaces used to compute these in the browser:
     * `MembersTab`, `InvitesTab` and the collaboration-teams index each called
     * `getCollaborationTeamPlanLimits(useAccount().accountPlan)` and gated the
     * invite affordance on the result. Two things were wrong with that, and
     * only the second is obvious.
     *
     * The obvious one: it made the client a limit authority.
     *
     * The subtler one: the subject was the ACCOUNT plan. A collaboration team
     * lives inside a WORKSPACE, and a workspace's commercial state is its own —
     * an Owned Workspace does not inherit its owner's personal plan. So the
     * capacity badge on an unsubscribed workspace showed the OWNER's Pro
     * allowance, and the invite button stayed enabled right up to a 409 the
     * server was always going to return.
     *
     * These are the same catalog values `billing-guards` enforces, resolved on
     * the ACTIVE workspace. The client renders them; it no longer derives them.
     */
    limits: {
      maxCollaborationTeamsPerWorkspace:
        collaborationLimits.maxCollaborationTeamsPerWorkspace,
      maxAcceptedMembersPerCollaborationTeam:
        collaborationLimits.maxAcceptedMembersPerCollaborationTeam,
      // A contract seat count where one governs; otherwise the catalog's.
      maxAdditionalWorkspaceMembers:
        collaborationLimits.maxAdditionalWorkspaceMembers ??
        planCaps.maxAdditionalWorkspaceMembers,
      maxPendingInvitesPerTeam: collaborationLimits.maxPendingInvitesPerTeam,
      maxInvitesPer24h: collaborationLimits.maxInvitesPer24h,
    },
  };

  // -------------------------------------------------------------------------
  // Persona
  // -------------------------------------------------------------------------
  const resolvedPersona = resolvePersona({
    scope: workspace.scope,
    role: workspace.membership.role,
    collaborationIncluded: collaborationLimits.maxCollaborationTeamsPerWorkspace > 0,
  });

  // -------------------------------------------------------------------------
  // Navigation — server-resolved
  // -------------------------------------------------------------------------
  let navigationStatus: SectionStatus = "ok";
  let navigationGroups;
  let navigationProjection: ReturnType<typeof buildNavigationProjection>;
  // T-125 / PRD-01 — the payload advertises only what the web gates open: the
  // same server-projected commercial answer and active-space kind they read
  // (`activeSpace.type` is derived below by this same TEAM-scope-with-id rule).
  const navigationGate: NavigationGateContext = {
    activeSpaceType:
      workspace.scope === "TEAM" && typeof workspace.id === "string" && workspace.id.length > 0
        ? "ORGANIZATION"
        : workspace.scope
          ? "PERSONAL"
          : null,
    isEnterpriseWorkspace,
    isPlatformAdmin,
    planFeatures,
  };
  try {
    navigationGroups = filterNavigationRegistry(capabilities, navigationGate);
    navigationProjection = buildNavigationProjection(capabilities, navigationGate);
  } catch {
    navigationStatus = "degraded";
    navigationGroups = [];
    // Degraded fallback must match the canonical sidebar shape (groups + pillars).
    // Empty pillars[] keeps pillar-aware consumers happy while still rendering an
    // empty sidebar — distinct from "pillars field missing" which would crash them.
    navigationProjection = {
      sidebar: { groups: [], pillars: [] },
      accountMenu: { items: [] },
    };
  }

  // -------------------------------------------------------------------------
  // ENTERPRISE TENANT MODEL — Organizations + Personal Space + duplicate
  // detection.
  //
  // The TeamMember.findMany query is the source of truth for "what spaces
  // can this user enter". We bound it to 200 rows and split it into:
  //
  //   - organizationRows  — `isPersonal=false` (the real organizations)
  //   - personalRows      — `isPersonal=true` (canonical Personal Space +
  //                         any legacy duplicates flagged by the heuristic)
  //
  // The legacy `availableWorkspaces` array is rebuilt at the end of the
  // section for backward compatibility — but its TEAM entries now exclude
  // personal rows, so the switcher no longer duplicates.
  // -------------------------------------------------------------------------
  let availableWorkspacesStatus: SectionStatus = "ok";
  const organizations: PlatformContextOrganization[] = [];
  // P3 domain remediation (2026-07-21) — canonical, server-authorized
  // context options (grouped into ownedWorkspaces vs organizations by the
  // explicit workspaceKind). The client may group/render but NEVER widens
  // this set.
  const contextOptionRows: Array<{
    workspaceId: string;
    name: string | null;
    kind: "PERSONAL" | "OWNED" | "ORGANIZATION";
    role: ReturnType<typeof coerceRole>;
    organizationId: string | null;
    organizationName: string | null;
  }> = [];
  type PersonalTeamRow = {
    id: string;
    name: string | null;
    ownerUserId: string;
    memberCount: number;
    billingPlan: string | null;
  };
  const personalTeams: PersonalTeamRow[] = [];
  /**
   * AUD-0047 — ACTIVE memberships in personal workspaces somebody ELSE owns.
   *
   * A Pro or Team owner's workspace is their own personal Team
   * (`isPersonal = true`, single-occupant billing) with members invited into
   * it. Those rows used to stop at `personalTeams` and never reach the
   * switcher, so an invitee could accept and then never open the workspace.
   * The caller's OWN personal Team is not collected here — it is
   * `personalSpace`.
   */
  const sharedPersonalRows: Array<{
    workspaceId: string;
    ownerUserId: string;
    role: ReturnType<typeof coerceRole>;
  }> = [];
  /**
   * ARCH-003 — workspace id → WORKSPACE membership id.
   *
   * Collected here, from the same rows the switcher is built from, so the
   * canonical envelope can report a workspace membership id that is visibly a
   * DIFFERENT id space from the governance membership id. Mistaking one for
   * the other is how a governance action gets applied to a workspace row.
   */
  const workspaceMembershipIdByWorkspace = new Map<string, string>();
  try {
    const memberRows = await prisma.teamMember.findMany({
      where: { userId: userRow.id, status: "ACTIVE" },
      select: {
        // ARCH-003 — the WORKSPACE membership id, kept distinct from the
        // ORGANIZATION membership id in the canonical envelope.
        id: true,
        role: true,
        status: true,
        // A1-09 / B-18 — a lapsed time-boxed membership is no switch target (the
        // switch route already refuses it, F-11).
        accessExpiresAtUtc: true,
        team: {
          select: {
            id: true,
            name: true,
            isPersonal: true,
            ownerUserId: true,
            billingPlan: true,
            // P0 remediation (2026-07-21) — parent-organization lifecycle,
            // consulted below so ARCHIVED/SUSPENDED orgs never surface as
            // switch targets.
            // P3 domain remediation (2026-07-21) — explicit kinds + the
            // parent organization identity for the canonical contextOptions
            // grouping (Personal / Your workspaces / Organizations).
            workspaceKind: true,
            organizationId: true,
            organization: {
              select: { status: true, kind: true, name: true },
            },
            // OPS-021 — ACTIVE memberships only: a revoked or suspended row is
          // not an operator and must not make a workspace "shared".
          ...ACTIVE_MEMBER_COUNT_SELECT,
          },
        },
      },
      take: 200,
    });

    for (const m of memberRows) {
      if (!m.team) continue;
      if (m.accessExpiresAtUtc !== null && m.accessExpiresAtUtc.getTime() <= Date.now()) continue;
      workspaceMembershipIdByWorkspace.set(m.team.id, m.id);
      // P0 remediation (2026-07-21) — an ACTIVE membership in a workspace
      // whose parent organization is not ACTIVE is not a valid operating
      // context; exclude it from the switcher (the switch mutation denies
      // it server-side too). Personal teams are exempt (bootstrap
      // container orgs are not lifecycle-managed).
      if (
        !m.team.isPersonal &&
        m.team.organization &&
        m.team.organization.status !== "ACTIVE"
      ) {
        continue;
      }

      // PHASE 2 (2026-07-21) — ONE canonical workspace-kind classifier.
      // The former inline migration-window fallback is replaced by the
      // shared `resolveWorkspaceKind` (services/identity/workspace-kind.ts),
      // which applies the SAME deterministic backfill rule for NULL rows and
      // fails closed (UNKNOWN) when the row is unprovable. UNKNOWN rows are
      // excluded from the switcher — an unclassifiable workspace is not a
      // valid switch target.
      const resolvedKindOrUnknown = resolveWorkspaceKind({
        workspaceKind: (m.team.workspaceKind as string | null) ?? null,
        isPersonal: m.team.isPersonal,
        billingPlan: (m.team.billingPlan as unknown as string) ?? null,
        teamLoaded: true,
      });
      if (resolvedKindOrUnknown === "UNKNOWN") continue;
      const resolvedKind = resolvedKindOrUnknown;

      if (m.team.isPersonal) {
        personalTeams.push({
          id: m.team.id,
          name: m.team.name ?? null,
          ownerUserId: m.team.ownerUserId as unknown as string,
          memberCount: m.team._count?.members ?? 0,
          billingPlan: (m.team.billingPlan as unknown as string) ?? null,
        });
        if ((m.team.ownerUserId as unknown as string) !== userRow.id) {
          sharedPersonalRows.push({
            workspaceId: m.team.id,
            ownerUserId: m.team.ownerUserId as unknown as string,
            role: coerceRole(m.role as unknown as string),
          });
        }
        continue;
      }

      // P3 — canonical context option (grouped later into ownedWorkspaces
      // vs organizations by `resolvedKind`).
      contextOptionRows.push({
        workspaceId: m.team.id,
        name: m.team.name ?? null,
        kind: resolvedKind,
        role: coerceRole(m.role as unknown as string),
        organizationId: (m.team.organizationId as unknown as string) ?? null,
        organizationName: m.team.organization?.name ?? null,
      });

      organizations.push({
        id: m.team.id,
        name: m.team.name ?? null,
        displayName: m.team.name ?? null,
        role: coerceRole(m.role as unknown as string),
        membershipStatus: (m.status as unknown as string) === "ACTIVE"
          ? "ACTIVE"
          : (m.status as unknown as string) === "PENDING"
            ? "PENDING"
            : "INACTIVE",
        plan: coercePlan(m.team.billingPlan as unknown as string),
        memberCount: m.team._count?.members ?? 0,
        // ATTENTION ARCHITECTURE — expose the structural distinction this array's name
        // hides. `organizations` holds every non-personal workspace, so a
        // consumer that means "real customer organization" must filter on
        // these rather than trust the field name.
        workspaceKind: resolvedKind,
        organizationKind:
          (m.team.organization?.kind as OrganizationKindValue | undefined) ??
          null,
      });
    }
  } catch {
    availableWorkspacesStatus = "degraded";
  }

  // ===========================================================================
  // AUD-0047 — joined personal workspaces, NAMED.
  //
  // A personal Team's stored name is the owner's bootstrap label, which may be
  // built from their email address, so it is not what the switcher shows. The
  // name is derived from the owner's display name instead — read for every
  // owner in ONE query — and falls back to a generic label, never to an id.
  // ===========================================================================
  const sharedPersonalWorkspaces: Array<{
    workspaceId: string;
    name: string;
    role: ReturnType<typeof coerceRole>;
  }> = [];
  if (sharedPersonalRows.length > 0) {
    const ownerNames = new Map<string, string>();
    try {
      const owners = await prisma.user.findMany({
        where: {
          id: { in: Array.from(new Set(sharedPersonalRows.map((r) => r.ownerUserId))) },
        },
        select: { id: true, displayName: true, firstName: true, lastName: true },
      });
      for (const o of owners) {
        const ownerName =
          o.displayName?.trim() ||
          [o.firstName, o.lastName].filter(Boolean).join(" ").trim();
        if (ownerName) ownerNames.set(o.id, ownerName);
      }
    } catch {
      // Names degrade to the generic label; the options themselves do not.
    }
    for (const r of sharedPersonalRows) {
      sharedPersonalWorkspaces.push({
        workspaceId: r.workspaceId,
        name: sharedWorkspaceName(ownerNames.get(r.ownerUserId) ?? null),
        role: r.role,
      });
    }
  }

  // ===========================================================================
  // ENTERPRISE TENANT MODEL — duplicate personal-like candidate detection.
  //
  // Heuristic: an "organization" row owned by the viewer with exactly one
  // ACTIVE member (the owner), zero pending invites, and a FREE plan is a
  // candidate for being a legacy personal workspace. We do NOT auto-modify
  // it — we just surface it in diagnostics so /teams can offer remediation.
  // ===========================================================================
  const duplicatePersonalCandidates: PlatformContextDuplicatePersonalCandidate[] = [];
  if (userRow.email && organizations.length > 0) {
    const emailLocal = userRow.email.toLowerCase().split("@")[0] ?? "";
    for (const org of organizations) {
      const name = (org.name ?? "").toLowerCase();
      const looksLikePersonal =
        name.includes("personal workspace") ||
        (emailLocal.length > 0 &&
          name.includes(emailLocal) &&
          name.includes("personal"));
      if (!looksLikePersonal) continue;
      // We need ownerUserId + invite count for the full heuristic. We have
      // ownerUserId implicitly (the org came from memberRows of THIS user)
      // but we need to confirm the user IS the owner of the row.
      try {
        const teamRow = await prisma.team.findUnique({
          where: { id: org.id },
          select: { ownerUserId: true, billingPlan: true },
        });
        if (!teamRow) continue;
        const isOwner = teamRow.ownerUserId === userRow.id;
        const isSingleMember = org.memberCount === 1;
        const isFreePlan = (teamRow.billingPlan ?? "").toUpperCase() === "FREE";
        const reasons: PlatformContextDuplicatePersonalCandidate["reasons"][number][] =
          [];
        reasons.push("name_matches_email_personal");
        if (isSingleMember) reasons.push("single_owner_member");
        if (isFreePlan) reasons.push("free_plan");
        // The heuristic requires at minimum: owner-of-row + single-member
        // + suggestive name. We do not check pending invites here; the row
        // having a single ACTIVE member is a stronger signal.
        if (isOwner && isSingleMember) {
          duplicatePersonalCandidates.push({
            teamId: org.id,
            name: org.name,
            ownerUserId: teamRow.ownerUserId as unknown as string,
            memberCount: org.memberCount,
            reasons,
          });
        }
      } catch {
        // Non-fatal — duplicate detection degrades cleanly.
      }
    }
  }

  // ===========================================================================
  // ENTERPRISE TENANT MODEL — canonical Personal Space.
  //
  // Exactly one personal space per user. If the bootstrap completed, we
  // emit the real Team id; otherwise we emit a degraded shape so the
  // recovery panel renders.
  // ===========================================================================
  /**
   * COMMERCIAL TRUTH CLOSURE (2026-09-08) — the Personal Space's plan does not
   * depend on which workspace is currently selected.
   *
   * This read `workspace.scope === "PERSONAL" ? workspace.plan : null`, so
   * switching to an Organization made the Spaces page render "Plan: —" for the
   * user's own Personal Space. Commercial identity belongs to the subject —
   * the account and its space — not to the navigation state of the browser.
   *
   * `accountPlan` is the account-tier entitlement already resolved above for
   * the flags block, and a Personal Space's effective plan IS its owner's
   * entitlement (`resolveWorkspaceEffectivePlan`, PERSONAL branch). When the
   * personal space happens to be the active workspace we prefer the resolved
   * value so the two sections cannot disagree.
   *
   * AUD-0047 — "the personal space is active" means the caller's OWN one.
   * Inside a joined personal workspace the scope is PERSONAL too, and reading
   * `workspace.plan` there handed the member's own Personal Space the owner's
   * PRO/TEAM plan.
   */
  const personalSpacePlan =
    workspace.scope === "PERSONAL" &&
    personalTeamId !== null &&
    workspace.id === personalTeamId &&
    workspace.plan
      ? workspace.plan
      : (accountPlan ?? null);

  const personalSpace: PlatformContextPersonalSpace = personalTeamId
    ? {
        status: "active",
        id: personalTeamId,
        label: "Personal Space",
        ownerUserId: userRow.id,
        plan: personalSpacePlan,
      }
    : {
        status: "degraded",
        id: null,
        label: "Personal Space",
        ownerUserId: userRow.id,
        plan: null,
      };

  // ===========================================================================
  // ENTERPRISE TENANT MODEL — Account section.
  // ===========================================================================
  // The account-tier plan follows the user, not any one workspace. We
  // prefer the latest Entitlement, falling back to null. `accountPlan` is
  // already resolved up in the flags section (where `isProAccount` needs
  // it); we reuse that value here rather than re-querying.
  const account: PlatformContextAccount = {
    userId: userRow.id,
    email: userRow.email ?? null,
    displayName:
      userRow.displayName ??
      ([userRow.firstName, userRow.lastName].filter(Boolean).join(" ").trim() ||
        null),
    accountPlan,
    accountStatus: "active",
    billingSignal,
  };

  // ===========================================================================
  // ENTERPRISE TENANT MODEL — ActiveSpace.
  //
  // Derived from the legacy workspace.scope so we stay coherent with all
  // existing per-section logic and the legacy `workspace` field. The
  // displayName is bounded — never raw UUIDs.
  //
  // PERSONAL-FIRST RESCUE — derivation order is now:
  //
  //   1. If workspace.scope === "TEAM" AND workspace.id is a real id →
  //      emit ORGANIZATION (the normal org-workspace case).
  //   2. If workspace.scope === "PERSONAL" (or anything else) AND we
  //      have ANY usable personal id (workspace.id OR personalSpace.id) →
  //      emit PERSONAL with that id. This is the path that fires when
  //      the user is on their personal workspace, OR when the active
  //      team workspace was unreachable and we fell back to personal.
  //   3. If we have NO usable id at all (bootstrap failed) → emit
  //      PERSONAL with id=null (degraded shape; the frontend's
  //      `WorkspaceRecoveryPanel` renders for this case).
  //
  // The previous logic silently emitted `type: "ORGANIZATION"` with an
  // empty-string id whenever scope wasn't "PERSONAL", which produced
  // an envelope where the frontend gate saw `activeSpace.type ===
  // "ORGANIZATION"` and let the route load — but every team-scoped
  // request fired with an empty string. The new derivation refuses to
  // emit ORGANIZATION without a real id, falling back to PERSONAL
  // instead so the personal workspace is always usable.
  // ===========================================================================
  let activeSpace: PlatformContextActiveSpace;
  const workspaceIdNonEmpty =
    typeof workspace.id === "string" && workspace.id.length > 0;
  if (workspace.scope === "TEAM" && workspaceIdNonEmpty) {
    activeSpace = {
      type: "ORGANIZATION",
      id: workspace.id as string,
      displayName: workspace.name ?? "Organization workspace",
      roleLabel: workspace.membership.role,
      // PHASE 12 POINT 4 STEP 1 — the SERVER-resolved plan of the ACTIVE
      // space, on the CANONICAL section. Consumers that need the active plan
      // (the Billing capacity chips) read it here instead of re-deriving it
      // from account/personalSpace/organizations with an owner-account
      // fallback, and without reaching into the deprecated legacy
      // `workspace` section.
      plan: workspace.plan,
    };
  } else {
    // PERSONAL — pick the best available id; ALWAYS emit type=PERSONAL.
    const personalId: string | null = workspaceIdNonEmpty
      ? (workspace.id as string)
      : personalSpace.id ?? null;
    // AUD-0047 — a PERSONAL workspace is not necessarily the caller's own. In
    // one a Pro/Team owner invited them into, it carries that workspace's name
    // and the caller's real role, never "Personal Space" / "Owner".
    const joined = personalId
      ? sharedPersonalWorkspaces.find((w) => w.workspaceId === personalId)
      : undefined;
    activeSpace = joined
      ? {
          type: "PERSONAL",
          id: joined.workspaceId,
          displayName: joined.name,
          roleLabel: joined.role,
          plan: workspace.plan,
          shared: true,
        }
      : {
          type: "PERSONAL",
          id: personalId,
          displayName: "Personal Space",
          roleLabel: "Owner",
          // Same SERVER-resolved active plan (personal Entitlement overlay).
          plan: workspace.plan,
          shared: false,
        };
  }

  // ===========================================================================
  // P3 DOMAIN REMEDIATION (2026-07-21) — canonical server-authorized
  // context options. Grouping is by the EXPLICIT workspaceKind, never by
  // isPersonal alone:
  //   personalSpace     — the bootstrap Personal Space
  //   ownedWorkspaces   — self-service OWNED workspaces ("Your workspaces")
  //   organizations     — ORGANIZATION workspaces grouped by parent org
  // Governance-only org membership (OrganizationMembership without an
  // ACTIVE TeamMember) intentionally does NOT appear here — it belongs to
  // the /organizations management list, not the switcher.
  // ===========================================================================
  const ownedWorkspaceOptions = contextOptionRows
    .filter((r) => r.kind === "OWNED")
    .map((r) => ({
      workspaceId: r.workspaceId,
      name: r.name,
      kind: "OWNED" as const,
      role: r.role,
      lifecycleStatus: "active" as const,
    }));
  const orgGroups = new Map<
    string,
    {
      organizationId: string;
      organizationName: string | null;
      workspaces: Array<{
        workspaceId: string;
        workspaceName: string | null;
        kind: "ORGANIZATION";
        workspaceRole: ReturnType<typeof coerceRole>;
        lifecycleStatus: "active";
      }>;
    }
  >();
  for (const r of contextOptionRows) {
    if (r.kind !== "ORGANIZATION" || !r.organizationId) continue;
    const group = orgGroups.get(r.organizationId) ?? {
      organizationId: r.organizationId,
      organizationName: r.organizationName,
      workspaces: [],
    };
    group.workspaces.push({
      workspaceId: r.workspaceId,
      workspaceName: r.name,
      kind: "ORGANIZATION",
      workspaceRole: r.role,
      lifecycleStatus: "active",
    });
    orgGroups.set(r.organizationId, group);
  }
  // PHASE 10 §13.2 STEP 6 (2026-07-23) — a managed enterprise identity has NO
  // personal space, even when a personal Team row exists from before it
  // became managed (grandfathered). `personalTeamId` alone is NOT enough:
  // it stays populated for a grandfathered row (the bootstrap only blocks
  // NEW creation, not an existing row's read). Suppress the switcher option
  // here so the client never offers a Personal choice the server guards
  // (workspace-bootstrap.service.ts / platform-context.routes.ts
  // switch-workspace) would deny.
  //
  // POINT 7 — `personalSpaceAllowedFlag` is now resolved ONCE at the top of
  // this function, BEFORE selection, so it governs bootstrap, stale-pointer
  // healing and the no-healthy-selection fallback as well as this list.
  //
  // AUD-0047 — "Shared with you": personal workspaces somebody else owns. The
  // rule above is about the caller's OWN Personal Space; these are offered on
  // the condition the switch route applies to them. Its personal-space gate
  // (`assertPersonalSpaceAllowed`) runs for EVERY `isPersonal` target, so for
  // an identity without a Personal Space they would be choices it refuses.
  const sharedWorkspaceOptions = personalSpaceAllowedFlag
    ? sharedPersonalWorkspaces.map((w) => ({
        workspaceId: w.workspaceId,
        name: w.name,
        kind: "PERSONAL" as const,
        role: w.role,
        lifecycleStatus: "active" as const,
      }))
    : [];
  const contextOptions = {
    personalSpace: personalTeamId && personalSpaceAllowedFlag
      ? {
          workspaceId: personalTeamId,
          name: "Personal Space" as const,
          kind: "PERSONAL" as const,
          role: "OWNER" as const,
          lifecycleStatus: "active" as const,
        }
      : null,
    ownedWorkspaces: ownedWorkspaceOptions,
    sharedWorkspaces: sharedWorkspaceOptions,
    organizations: Array.from(orgGroups.values()),
    activeContext: {
      workspaceId: activeSpace.id,
      kind:
        activeSpace.type === "PERSONAL"
          ? ("PERSONAL" as const)
          : (contextOptionRows.find(
              (r) => r.workspaceId === activeSpace.id,
            )?.kind ?? ("ORGANIZATION" as const)),
      organizationId:
        contextOptionRows.find((r) => r.workspaceId === activeSpace.id)
          ?.organizationId ?? null,
      displayName: activeSpace.displayName,
    },
  };

  // ===========================================================================
  // Legacy `availableWorkspaces` — kept for backward compatibility. Rebuilt
  // from the canonical organizations + personal space so it no longer
  // duplicates personal rows under TEAM or pushes a synthetic id.
  // ===========================================================================
  const availableWorkspaces: PlatformContextAvailableWorkspace[] = [];
  // Personal first (always uses the real Team id).
  // POINT 7 — this legacy list used to offer the Personal workspace
  // unconditionally while `contextOptions.personalSpace` correctly withheld
  // it, so a consumer still reading the compatibility section was handed a
  // selectable option the server would then refuse. The permission gate is
  // stated here too rather than relying on `personalTeamId` happening to be
  // null: two lists that disagree is exactly the bug being closed.
  if (personalTeamId && personalSpaceAllowedFlag) {
    availableWorkspaces.push({
      id: personalTeamId,
      name: personalSpace.label,
      scope: "PERSONAL",
      role: "OWNER",
    });
  }
  // Organizations — strictly `isPersonal=false` rows.
  for (const org of organizations) {
    availableWorkspaces.push({
      id: org.id,
      name: org.name,
      scope: "TEAM",
      role: org.role,
    });
  }

  // (2026-07-20) The workspace persona profile (readWorkspacePersonaProfile)
  // was removed with the workspace-persona / workflow-personalization
  // feature. It was UX-layer only and never granted capabilities.

  // -------------------------------------------------------------------------
  // Operational eligibility (2026-07-15) — the canonical relevance
  // projection consumed by the Operations Center + Notification
  // Preferences surfaces. Derived from ALREADY-authorized signals:
  //   - `organizations` (ACTIVE non-personal TeamMember rows — reused)
  //   - `capabilities` (resolved capability map — reused)
  //   - `planFeatures` (canonical PLAN_CAPABILITIES — reused)
  //   - `workspace.membership.role`
  // plus TWO minimal tenant-scoped existence checks that the envelope did
  // not already run (collaboration-team membership + pending invitations).
  // Every query is user/email-scoped; nothing crosses a tenant boundary.
  // This block controls UI relevance ONLY — the aggregation still enforces
  // every data decision by per-source membership/role scoping.
  // -------------------------------------------------------------------------
  let collaborationMemberActive = false;
  let hasPendingInvitation = false;
  try {
    const [collabMembers, workspaceInvites, orgInvites] = await Promise.all([
      // Active member of ≥1 collaboration team (the org-membership case is
      // covered separately by `organizations`).
      prisma.collaborationTeamMember.count({
        where: { userId: userRow.id, status: "ACTIVE" },
      }),
      // Members audit CT-14 / defect 16 (2026-10-25) — still-actionable
      // incoming WORKSPACE invitation, read from the one invitation authority
      // that grants membership (`team_invites`, written only by
      // workspace-invitation.service, which stores the address trimmed and
      // lower-cased). This used to read the retired Collaboration Team
      // invitation table, which no current writer fills, so the signal was
      // always false. A pending row has neither acceptedAt nor revokedAt and
      // has not expired — the same predicate the roster count uses.
      userRow.email
        ? prisma.teamInvite.count({
            where: {
              email: userRow.email.trim().toLowerCase(),
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: now },
            },
          })
        : Promise.resolve(0),
      // Still-actionable incoming organization invitation (mirrors the inbox
      // org_invite query so the Invitations filter is stable pre-item-load).
      userRow.email
        ? prisma.organizationInvite.count({
            where: {
              email: userRow.email.trim().toLowerCase(),
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: now },
            },
          })
        : Promise.resolve(0),
    ]);
    collaborationMemberActive = collabMembers > 0;
    hasPendingInvitation = workspaceInvites > 0 || orgInvites > 0;
  } catch {
    // Degraded — conservative FALSE (hide plan/participation-gated
    // surfaces rather than overexpose). Incoming/universal categories are
    // unaffected; a real item still reveals its category via the override.
    collaborationMemberActive = false;
    hasPendingInvitation = false;
  }

  // ===========================================================================
  // PHASE 12 CORRECTIVE PASS §1 (ARCH-003, 2026-08-07) — THE CANONICAL,
  // VERSIONED CONTEXT.
  //
  // Built from the SAME already-authorized rows the legacy sections use — not
  // from a second set of queries. A second query is a second authority, and the
  // two would eventually disagree about who may enter what.
  //
  // What it separates:
  //   * `organizations` holds ORGANIZATION ids, read from
  //     OrganizationMembership. The legacy field of the same name holds
  //     WORKSPACE ids, which is the ARCH-003 finding.
  //   * `organizationWorkspaces` holds WORKSPACE ids, each carrying the
  //     Organization it belongs to.
  //   * `organizationMembershipId` and `workspaceMembershipId` are named apart
  //     because they are rows in different tables.
  //
  // ACTIVE only, throughout: `contextOptionRows` is already filtered to ACTIVE
  // workspace memberships in ACTIVE parent Organizations, and the governance
  // memberships below are filtered to ACTIVE by the query.
  // ===========================================================================
  let canonicalOrganizations: CanonicalContextOrganization[] = [];
  let canonicalOrgMemberships: CanonicalContextOrganizationMembership[] = [];
  try {
    const govRows = await prisma.organizationMembership.findMany({
      where: {
        userId: userRow.id,
        status: "ACTIVE",
        // CUSTOMER organizations only. A SYSTEM container is the internal row
        // that backs a Personal or Owned workspace; surfacing one as an
        // Organization the user "belongs to" is what made the legacy field
        // ambiguous in the first place.
        organization: { kind: "CUSTOMER", status: "ACTIVE" },
      },
      select: {
        id: true,
        organizationId: true,
        role: true,
        organization: { select: { name: true } },
      },
      take: 200,
    });
    canonicalOrganizations = govRows.map((r) => ({
      organizationId: r.organizationId,
      name: r.organization?.name ?? null,
      status: "ACTIVE" as const,
    }));
    canonicalOrgMemberships = govRows.map((r) => ({
      organizationMembershipId: r.id,
      organizationId: r.organizationId,
      organizationRole: String(r.role),
      status: "ACTIVE" as const,
    }));
  } catch {
    // Degraded reads leave the canonical governance sections EMPTY rather than
    // partially populated: an empty list denies, a half list invites a client
    // to believe it has the whole picture.
    canonicalOrganizations = [];
    canonicalOrgMemberships = [];
  }

  const toCanonicalWorkspace = (row: {
    workspaceId: string;
    name: string | null;
    kind: "PERSONAL" | "OWNED" | "ORGANIZATION";
    role: ReturnType<typeof coerceRole>;
    organizationId: string | null;
  }): CanonicalContextWorkspace => ({
    workspaceId: row.workspaceId,
    name: row.name,
    kind: row.kind,
    workspaceRole: row.role,
    workspaceMembershipId: workspaceMembershipIdByWorkspace.get(row.workspaceId) ?? null,
    // An Organization id ONLY for ORGANIZATION workspaces. PERSONAL and OWNED
    // are backed by internal SYSTEM containers, and reporting those container
    // ids here would put a non-customer id in an Organization field.
    organizationId: row.kind === "ORGANIZATION" ? row.organizationId : null,
  });

  const canonicalOwned = contextOptionRows
    .filter((r) => r.kind === "OWNED")
    .map(toCanonicalWorkspace);
  const canonicalOrgWorkspaces = contextOptionRows
    .filter((r) => r.kind === "ORGANIZATION")
    .map(toCanonicalWorkspace);
  // AUD-0047 — the same rows the switcher offers, so the two cannot disagree.
  const canonicalShared = sharedWorkspaceOptions.map((w) =>
    toCanonicalWorkspace({
      workspaceId: w.workspaceId,
      name: w.name,
      kind: "PERSONAL",
      role: w.role,
      organizationId: null,
    }),
  );

  const canonicalPersonal: CanonicalContextWorkspace | null =
    personalTeamId && personalSpaceAllowedFlag
      ? {
          workspaceId: personalTeamId,
          name: "Personal Space",
          kind: "PERSONAL",
          workspaceRole: "OWNER",
          workspaceMembershipId:
            workspaceMembershipIdByWorkspace.get(personalTeamId) ?? null,
          organizationId: null,
        }
      : null;

  // The CURRENT workspace is looked up among the workspaces already proven
  // enterable. A pointer at anything else resolves to `null` — never to a
  // substitute, which is what "no silent fallback" means here.
  const canonicalCurrentWorkspace: CanonicalContextWorkspace | null =
    [canonicalPersonal, ...canonicalOwned, ...canonicalShared, ...canonicalOrgWorkspaces].find(
      (w): w is CanonicalContextWorkspace =>
        w !== null && w.workspaceId === activeSpace.id,
    ) ?? null;

  /**
   * ARCH-003 — the repair is REPORTED, not silent.
   *
   * The builder already heals a stale pointer to the caller's own Personal
   * Space rather than rendering a broken shell, and that is the right
   * behaviour. What was missing is the client being able to TELL: a healed
   * context and a requested one were indistinguishable in the envelope, so a
   * surface could not say "we brought you home" and could not notice a
   * pointer that keeps going stale. It can never heal onto somebody else's
   * workspace — the lookup above is over workspaces already proven enterable.
   */
  const canonicalCurrentWorkspaceSource: CanonicalPlatformContext["currentWorkspaceSource"] =
    canonicalCurrentWorkspace === null
      ? "NONE"
      : userRow.currentWorkspaceId === canonicalCurrentWorkspace.workspaceId
        ? "POINTER"
        : "REPAIRED_TO_PERSONAL";

  const canonicalCurrentOrganization: CanonicalContextOrganization | null =
    canonicalCurrentWorkspace?.organizationId
      ? (canonicalOrganizations.find(
          (o) => o.organizationId === canonicalCurrentWorkspace.organizationId,
        ) ?? null)
      : null;

  const canonical: CanonicalPlatformContext = {
    contextVersion: PLATFORM_CONTEXT_VERSION,
    account: {
      accountId: userRow.id,
      email: userRow.email ?? null,
      displayName: account.displayName ?? null,
      accountPlan: account.accountPlan ?? null,
    },
    personalSpace: canonicalPersonal,
    ownedWorkspaces: canonicalOwned,
    sharedWorkspaces: canonicalShared,
    organizations: canonicalOrganizations,
    organizationMemberships: canonicalOrgMemberships,
    organizationWorkspaces: canonicalOrgWorkspaces,
    currentWorkspace: canonicalCurrentWorkspace,
    currentWorkspaceSource: canonicalCurrentWorkspaceSource,
    currentOrganization: canonicalCurrentOrganization,
    capabilities: Object.keys(capabilities).filter(
      (k) => (capabilities as Record<string, unknown>)[k] === true,
    ),
    commercialContext: {
      effectivePlan: activeSpace.plan ?? null,
      // Derived from the CURRENT workspace's canonical kind by the one shared
      // function; never inferred from the plan.
      billingShape: canonicalCurrentWorkspace
        ? billingShapeForWorkspaceKind(canonicalCurrentWorkspace.kind)
        : null,
    },
  };

  const operationalEligibility = deriveOperationalEligibility({
    capabilities,
    activeRole: workspace.membership.role,
    isActiveAdmin: workspace.membership.isAdmin === true,
    organizations,
    collaborationMemberActive,
    hasPendingInvitation,
    planFeatures,
  });

  // -------------------------------------------------------------------------
  // PHASE 10 STEP 5 (2026-07-23) — active support-access projection.
  //
  // When the authenticated actor is a support user with an ACTIVE grant, the
  // envelope exposes BOTH identities so the shell renders a persistent
  // support banner. The evaluation is owned entirely by the support-access
  // authority (via buildSupportAccessEnvelopeSection); a missing grant, an
  // expired/revoked grant, or an unapplied table all heal to `null`.
  // -------------------------------------------------------------------------
  let supportAccess: Awaited<
    ReturnType<typeof buildSupportAccessEnvelopeSection>
  > = null;
  try {
    supportAccess = await buildSupportAccessEnvelopeSection(
      { supportActorUserId: userRow.id, nowMs: now.getTime() },
      prisma,
    );
  } catch {
    supportAccess = null;
  }

  // -------------------------------------------------------------------------
  // Envelope
  // -------------------------------------------------------------------------
  //
  // Phase B0 — `requestedSchemaVersion` controls whether the
  // legacy `workspace` field is emitted. Clients on v3 get the
  // canonical shape only; v2 (default) gets both legacy + canonical
  // so the migration is non-breaking.
  const wireVersion: 2 | 3 = input.requestedSchemaVersion === 3 ? 3 : 2;
  const envelope: PlatformContextEnvelope = {
    authoritySchemaVersion: wireVersion,
    capabilitySchemaVersion: CAPABILITY_SCHEMA_VERSION,
    navigationSchemaVersion: NAVIGATION_SCHEMA_VERSION,
    generatedAt,

    user: {
      id: userRow.id,
      email: userRow.email ?? null,
      displayName: userRow.displayName ?? null,
      firstName: userRow.firstName ?? null,
      lastName: userRow.lastName ?? null,
      avatarUrl: userRow.avatarUrl ?? null,
      locale: userRow.locale ?? null,
      timezone: userRow.timezone ?? null,
    },

    platform: {
      isPlatformAdmin,
      platformRole: userRow.platformRole ?? null,
      // OA-25 — the two-state label the account menu and palette read. It is
      // DERIVED from `adminVerification` (OA-23/34: the admin gate's own rule,
      // 30-minute window included), never from a second predicate: "verified"
      // is VERIFIED, either "…required" state is REQUIRED, a non-administrator
      // is null.
      adminSessionVerification:
        adminVerification == null ? null : adminVerification === "verified" ? "VERIFIED" : "REQUIRED",
      adminAuthoritySources,
      adminVerification,
      adminVerificationExpiresAt,
    },

    workspace,
    flags: {
      isPersonalWorkspace,
      isTeamWorkspace,
      isProAccount,
      isEnterpriseWorkspace,
    },
    persona: { resolvedPersona },
    capabilities,
    planFeatures,
    // ATTENTION ARCHITECTURE — the enterprise verdict PLUS its provenance, so a support
    // engineer can distinguish a contract-backed Enterprise from a legacy
    // plan-string one without opening the database.
    enterprise,
    operationalEligibility,
    navigation: {
      status: navigationStatus,
      // Legacy `groups` retained for backwards compatibility.
      groups: navigationGroups,
      // Phase ROUTE-FIX — separate sidebar + account-menu projections.
      sidebar: navigationProjection.sidebar,
      accountMenu: navigationProjection.accountMenu,
    },
    availableWorkspaces,

    // ENTERPRISE TENANT MODEL — canonical product sections.
    account,
    // ARCH-003 — the CANONICAL, versioned context. Organization fields carry
    // Organization ids; Workspace fields carry Workspace ids.
    canonical,
    personalSpace,
    organizations,
    activeSpace,
    // P3 domain remediation (2026-07-21) — canonical grouped context
    // options (Personal / Your workspaces / Organizations).
    contextOptions,
    duplicatePersonalCandidates,

    diagnostics: {
      sectionStatus: {
        user: userStatus,
        workspace: workspaceStatus,
        capabilities: capabilityStatus,
        navigation: navigationStatus,
        availableWorkspaces: availableWorkspacesStatus,
      },
      resolvedAt: generatedAt,
      requestId: input.requestId,
      workspaceSource,
      bootstrap,
      activeSpaceSource:
        activeSpace.type === "ORGANIZATION"
          ? "organization"
          : personalTeamId
            ? bootstrap.created
              ? "personal_space_bootstrap"
              : "personal_space_existing"
            : "unavailable",
      staleWorkspaceHealed:
        workspaceSource === "personal_bootstrap_after_stale",
      duplicatePersonalRowsDetected: duplicatePersonalCandidates.length,
    },
    recoveryActions: buildRecoveryActions({
      workspace,
      workspaceStatus,
      bootstrapAttempted: bootstrap.attempted,
      personalTeamPresent: !!personalTeamId,
    }),
    // PHASE 10 STEP 5 — active support access (null for ordinary users).
    supportAccess,
    // PHASE 10 §13.2 STEP 6 (2026-07-23) — client-hiding signal only; the
    // authoritative deny lives server-side (workspace-bootstrap.service.ts,
    // platform-context.routes.ts switch-workspace, evidence/capture/billing
    // guards). `true` for every STANDARD identity (unchanged behavior).
    personalSpaceAllowed: personalSpaceAllowedFlag,
  };

  return { ok: true, envelope };
}

/**
 * Phase EMERGENCY-RECOVERY — bounded recovery action descriptors.
 *
 * Healthy envelope → empty list. Degraded or fallback states surface
 * structured CTAs that the frontend renders in a recovery panel
 * (never a blank shell).
 */
function buildRecoveryActions(input: {
  workspace: PlatformContextWorkspace;
  workspaceStatus: SectionStatus;
  bootstrapAttempted: boolean;
  personalTeamPresent: boolean;
}): ReadonlyArray<PlatformContextRecoveryAction> {
  // Truly broken: workspace is not active. Frontend renders the
  // structured recovery panel with explicit next-step CTAs.
  if (input.workspace.status !== "active") {
    const actions: PlatformContextRecoveryAction[] = [];
    if (!input.personalTeamPresent) {
      actions.push({
        id: "create_personal_workspace",
        label: "Create personal workspace",
        href: "/settings",
      });
    }
    actions.push({
      id: "create_team",
      label: "Create or join a team",
      href: "/teams",
    });
    actions.push({
      id: "open_settings",
      label: "Open account settings",
      href: "/settings",
    });
    actions.push({
      id: "retry",
      label: "Retry",
      href: null,
    });
    return actions;
  }
  // Healthy envelope — no recovery actions surfaced.
  return [];
}
