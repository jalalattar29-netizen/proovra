/**
 * Phase 32.8E — Workspace Administration aggregator service.
 *
 * Powers `/v1/teams/workspace-admin` — a read-only, audit-free
 * aggregator that consolidates the metadata the enterprise Teams
 * page needs. Replaces N audit-emitting `/v1/teams*` round-trips
 * with a single per-section envelope.
 *
 * Hard rules:
 *   - READ ONLY. No `prisma.*.create / update / delete / upsert`.
 *   - NEVER emits an audit event. Browsing the workspace admin
 *     page is not an auditable view event (the existing
 *     audited `/v1/teams/:id` GET is the canonical "viewed team"
 *     surface and remains untouched).
 *   - NEVER projects API key secrets, webhook secrets, plaintext
 *     billing tokens, or raw sensitive evidence contents.
 *   - Bounded queries — every `findMany` carries `take`.
 *   - Per-section try/catch — partial failures degrade individual
 *     sections, never the whole envelope.
 */

import { prisma } from "../../db.js";
import {
  DESTRUCTION_REVIEW_AWAITING_DECISION,
} from "@proovra/shared";
import {
  workspaceCaseWhere,
  workspaceEvidenceWhere,
} from "@proovra/shared-runtime";
/**
 * COMMERCIAL TRUTH CLOSURE (2026-09-08) — THE one effective-plan authority.
 *
 * This aggregator projected `String(team.billingPlan)` as "Plan". That column
 * has exactly one production writer — Enterprise provisioning — so a Personal
 * Workspace reads `FREE` for the life of the account no matter what its owner
 * pays. A PRO customer opening Workspace Administration was told they were on
 * Free by their own product.
 *
 * The effective plan is a DECISION (`resolveWorkspaceEffectivePlan`, reached
 * through `resolveCommercialContext`), not a column. The raw column survives
 * on the envelope under a name that says what it is.
 */
import { evidenceIdInReach, holdInReach, viewerReachInWorkspace } from "../access/record-reach.js";
import { activeEscalationWhere } from "../reviewer-ops/review-count-definitions.js";
import { countSlaViews, resolveSlaReadWindow } from "../reviewer-ops/review-sla-membership.js";
import { resolveCommercialContext } from "../billing/commercial-context.service.js";

export type SectionStatus = "ok" | "degraded" | "unavailable" | "not_applicable";

/**
 * @deprecated PHASE 3 — Inline `"SINGLE_OCCUPANT" | "SHARED"` declaration.
 *   Prefer the canonical `WorkspaceScope` from
 *   `services/api/src/services/platform-context/types.ts`, or — for
 *   new code that speaks in the Target Domain Blueprint vocabulary —
 *   the `TargetWorkspaceKind` re-exported from `@proovra/shared`.
 *   This is one of 9 parallel `WorkspaceScope` declarations; Phase 3
 *   retains them to avoid a cascading import refactor but new code
 *   MUST consume the canonical type.
 *   See docs/architecture/domain-debt-register.md (DBT-WS-04).
 */
export type WorkspaceScope = "SINGLE_OCCUPANT" | "SHARED";

export type WorkspaceAdminEnvelope = {
  generatedAt: string;
  workspace: {
    id: string;
    name: string;
    scope: WorkspaceScope;
    role: string;
    memberCount: number;
    adminCount: number;
    pendingInviteCount: number;
    /**
     * THE customer-facing commercial plan for this workspace, resolved by
     * `resolveCommercialContext`. Never a persisted column.
     */
    effectivePlan: string;
    /**
     * The RAW persisted `Team.billing_plan`. Diagnostics and Enterprise
     * provisioning introspection ONLY — it is meaningless on a Personal
     * Workspace, whose commercial subject is the owner's entitlement. Never
     * render this as "Plan".
     */
    persistedBillingPlan: string;
    billingStatus: string;
    createdAt: string;
  };
  sections: {
    overview: {
      status: SectionStatus;
      data: {
        ownerEmail: string | null;
        ownerUserId: string;
        caseCount: number;
        evidenceCount: number;
      } | null;
    };
    access: {
      status: SectionStatus;
      members: Array<{
        userId: string;
        email: string | null;
        displayName: string | null;
        role: string;
        status: string;
        joinedAt: string;
        lastSeenAtUtc: string | null;
      }>;
      invites: Array<{
        id: string;
        email: string;
        role: string;
        createdAt: string;
        expiresAt: string;
      }>;
    };
    governanceSnapshot: {
      status: SectionStatus;
      data: {
        policySource: "workspace_row" | "default";
        activeLegalHoldsCount: number;
        activeCaseLegalHoldsCount: number;
        retentionPoliciesCount: number;
        pendingDestructionCount: number;
        allowReportDownload: boolean;
        allowPackageDownload: boolean;
        allowPublicVerify: boolean;
      } | null;
    };
    integrationsPosture: {
      status: SectionStatus;
      data: {
        apiCredentialsCount: number;
        webhookEndpointsCount: number;
        recentFailedDeliveriesCount: number;
      } | null;
    };
    billing: {
      status: SectionStatus;
      data: {
        /** Effective commercial plan — identical to `workspace.effectivePlan`. */
        plan: string;
        /** Raw persisted column. Diagnostics only; never labelled "Plan". */
        persistedBillingPlan: string;
        status: string;
        includedSeats: number;
        activeMembers: number;
        overSeatLimit: boolean;
      } | null;
    };
    operationalAccountability: {
      status: SectionStatus;
      activities: Array<{
        id: string;
        eventType: string;
        actorUserId: string | null;
        targetType: string;
        targetId: string | null;
        createdAt: string;
      }>;
      reviewerWorkload: {
        queuedCount: number;
        assignedCount: number;
        overdueCount: number;
        /** Review L-4 — present (true) when `overdueCount` is a lower bound (count cap). */
        slaCountsCapped?: true;
        openEscalationsCount: number;
      } | null;
    };
  };
};

// ---------------------------------------------------------------------------
// Bounded limits
// ---------------------------------------------------------------------------

const MEMBERS_LIMIT = 100;
const INVITES_LIMIT = 50;
const RECENT_ACTIVITY_LIMIT = 25;

// ---------------------------------------------------------------------------
// Public entrypoint
// ---------------------------------------------------------------------------

export async function buildWorkspaceAdmin(input: {
  teamId: string;
  userId: string;
  role: string;
  /** AZ-R07: member and invitee addresses are for OWNER and ADMIN. */
  canSeeContact: boolean;
  /**
   * PRO-T1C-02 (WS-ENT) — the aggregate was gated on identity.member.read
   * alone, so a VIEWER read billing status, seat use, integration counts and
   * legal-hold/destruction counts. Each section is projected only to a caller
   * holding its permission (billing.read; integration.webhook.manage or
   * integration.api_key.manage; governance.policy.read) and is
   * "not_applicable" otherwise. Omitted = every section (non-route callers).
   */
  sectionAccess?: { billing: boolean; integrations: boolean; governance: boolean };
}): Promise<WorkspaceAdminEnvelope | { notFound: true }> {
  // WORKSPACE-SCOPE CONVERGENCE — the canonical workspace populations.
  // Named `evidenceScope`/`caseScope` rather than `scope`: this module
  // already has a `scope` and it means something else entirely (the
  // SINGLE_OCCUPANT/SHARED display density). Two different facts must not
  // share one name in one function.
  const [physicalEvidenceScope, physicalCaseScope, reach] = await Promise.all([
    workspaceEvidenceWhere(input.teamId, prisma),
    workspaceCaseWhere(input.teamId, prisma),
    viewerReachInWorkspace(input.teamId, input.userId),
  ]);
  // Counts agree with the lists this reader gets (AUTHZ-002, EVID-019).
  const evidenceScope = { AND: [physicalEvidenceScope, reach.evidence] };
  const caseScope = { AND: [physicalCaseScope, reach.cases] };
  const team = await prisma.team.findUnique({
    where: { id: input.teamId },
    select: {
      id: true,
      name: true,
      ownerUserId: true,
      billingPlan: true,
      billingStatus: true,
      includedSeats: true,
      overSeatLimit: true,
      createdAt: true,
    },
  });
  if (!team) {
    return { notFound: true };
  }

  /**
   * THE effective plan, from the one authority.
   *
   * `WORKSPACE` is the honest subject: this route is reached by workspace id
   * before its kind is known, and the resolver classifies it and returns the
   * verdict. Resolution failure degrades to the raw column rather than
   * failing the whole envelope — the aggregator's contract is that a section
   * may be unavailable, never that browsing throws — but the fallback is
   * recorded so a reader can tell a resolved plan from a fallback one.
   */
  let effectivePlan = String(team.billingPlan);
  let effectivePlanResolved = false;
  try {
    const commercial = await resolveCommercialContext({
      type: "WORKSPACE",
      teamId: team.id,
      requesterUserId: input.userId,
    });
    effectivePlan = String(commercial.plan);
    effectivePlanResolved = true;
  } catch {
    // Leave the raw column as the degraded value; `billing.status` below
    // reports `degraded` so the surface can say so rather than assert it.
  }

  const [memberCount, adminCount, pendingInviteCount] = await Promise.all([
    prisma.teamMember.count({ where: { teamId: input.teamId, status: "ACTIVE" } }),
    prisma.teamMember.count({
      where: {
        teamId: input.teamId,
        status: "ACTIVE",
        role: { in: ["OWNER", "ADMIN"] },
      },
    }),
    prisma.teamInvite.count({
      where: {
        teamId: input.teamId,
        acceptedAt: null,
        // PRO-T1C-01 — a revoked (or closure-revoked) invitation is not pending.
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    }),
  ]);
  const scope: WorkspaceScope = memberCount <= 1 ? "SINGLE_OCCUPANT" : "SHARED";

  // ----------- Overview -----------
  let overview: WorkspaceAdminEnvelope["sections"]["overview"] = {
    status: "unavailable",
    data: null,
  };
  try {
    const [owner, caseCount, evidenceCount] = await Promise.all([
      prisma.user.findUnique({
        where: { id: team.ownerUserId },
        select: { id: true, email: true },
      }),
      prisma.case.count({ where: { AND: [caseScope] } }),
      prisma.evidence.count({ where: { AND: [evidenceScope] } }),
    ]);
    overview = {
      status: "ok",
      data: {
        ownerUserId: team.ownerUserId,
        ownerEmail: input.canSeeContact ? (owner?.email ?? null) : null,
        caseCount,
        evidenceCount,
      },
    };
  } catch {
    overview = { status: "unavailable", data: null };
  }

  // ----------- Access (members + invites) -----------
  let access: WorkspaceAdminEnvelope["sections"]["access"] = {
    status: "unavailable",
    members: [],
    invites: [],
  };
  let accessFailures = 0;
  let members: WorkspaceAdminEnvelope["sections"]["access"]["members"] = [];
  let invites: WorkspaceAdminEnvelope["sections"]["access"]["invites"] = [];
  try {
    const rows = await prisma.teamMember.findMany({
      where: { teamId: input.teamId },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      take: MEMBERS_LIMIT,
      select: {
        userId: true,
        role: true,
        status: true,
        createdAt: true,
        lastSeenAtUtc: true,
        user: { select: { email: true, displayName: true } },
      },
    });
    members = rows.map((m) => ({
      userId: m.userId,
      email: input.canSeeContact ? (m.user?.email ?? null) : null,
      displayName: m.user?.displayName ?? null,
      role: String(m.role),
      status: String(m.status),
      joinedAt: m.createdAt.toISOString(),
      lastSeenAtUtc: m.lastSeenAtUtc ? m.lastSeenAtUtc.toISOString() : null,
    }));
  } catch {
    accessFailures += 1;
  }
  try {
    const rows = await prisma.teamInvite.findMany({
      where: {
        // AZ-R07: whom the workspace has invited is contact data, OWNER and
        // ADMIN only. Everyone else reads an empty list.
        teamId: input.canSeeContact ? input.teamId : { in: [] },
        acceptedAt: null,
        // PRO-T1C-01 — a revoked (or closure-revoked) invitation is not pending.
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
      take: INVITES_LIMIT,
      select: {
        id: true,
        email: true,
        role: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    invites = rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: String(r.role),
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
    }));
  } catch {
    accessFailures += 1;
  }
  access = {
    status:
      accessFailures === 0
        ? "ok"
        : accessFailures === 2
          ? "unavailable"
          : "degraded",
    members,
    invites,
  };

  // ----------- Governance snapshot -----------
  let governanceSnapshot: WorkspaceAdminEnvelope["sections"]["governanceSnapshot"] = {
    status: "unavailable",
    data: null,
  };
  if (input.sectionAccess && !input.sectionAccess.governance) {
    governanceSnapshot = { status: "not_applicable", data: null };
  } else try {
    const [
      policy,
      activeLegalHoldsCount,
      activeCaseLegalHoldsCount,
      retentionPoliciesCount,
      pendingDestructionCount,
    ] = await Promise.all([
      prisma.workspaceGovernancePolicy.findUnique({
        where: { teamId: input.teamId },
        select: {
          allowReportDownload: true,
          allowPackageDownload: true,
          allowPublicVerify: true,
        },
      }),
      prisma.evidenceLegalHold.count({
        where: { teamId: input.teamId, status: "ACTIVE", AND: holdInReach(reach) },
      }),
      // P12.3 canonical-only (scope=CASE).
      prisma.evidenceLegalHold
        .count({
          where: { teamId: input.teamId, scope: "CASE", status: "ACTIVE", AND: holdInReach(reach) },
        })
        .catch(() => 0),
      prisma.evidenceRetentionPolicy
        .count({ where: { teamId: input.teamId, status: "ACTIVE" } })
        .catch(() => 0),
      /*
       * The workspace-admin governance snapshot counted statuses that do not
       * exist, so `pendingDestructionCount` was structurally zero — the same
       * defect as the governance control plane and the Home dashboard, in a
       * third place, because the vocabulary was retyped rather than imported.
       */
      prisma.destructionReview
        .count({
          where: {
            teamId: input.teamId,
            ...evidenceIdInReach(reach),
            status: { in: [...DESTRUCTION_REVIEW_AWAITING_DECISION] },
          },
        })
        .catch(() => 0),
    ]);
    governanceSnapshot = {
      status: "ok",
      data: {
        policySource: policy ? "workspace_row" : "default",
        activeLegalHoldsCount,
        activeCaseLegalHoldsCount,
        retentionPoliciesCount,
        pendingDestructionCount,
        allowReportDownload: policy?.allowReportDownload ?? true,
        allowPackageDownload: policy?.allowPackageDownload ?? true,
        allowPublicVerify: policy?.allowPublicVerify ?? true,
      },
    };
  } catch {
    governanceSnapshot = { status: "unavailable", data: null };
  }

  // ----------- Integrations posture -----------
  let integrationsPosture: WorkspaceAdminEnvelope["sections"]["integrationsPosture"] = {
    status: "unavailable",
    data: null,
  };
  if (input.sectionAccess && !input.sectionAccess.integrations) {
    integrationsPosture = { status: "not_applicable", data: null };
  } else try {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [apiCount, webhookCount, failedCount] = await Promise.all([
      prisma.apiCredential
        .count({ where: { teamId: input.teamId } })
        .catch(() => 0),
      prisma.webhookEndpoint
        .count({ where: { teamId: input.teamId } })
        .catch(() => 0),
      prisma.integrationWebhookDelivery
        .count({
          where: {
            teamId: input.teamId,
            status: "FAILED",
            createdAt: { gte: since24h },
          },
        })
        .catch(() => 0),
    ]);
    integrationsPosture = {
      status: "ok",
      data: {
        apiCredentialsCount: apiCount,
        webhookEndpointsCount: webhookCount,
        recentFailedDeliveriesCount: failedCount,
      },
    };
  } catch {
    integrationsPosture = { status: "unavailable", data: null };
  }

  // ----------- Billing snapshot (read-only) -----------
  let billing: WorkspaceAdminEnvelope["sections"]["billing"] = {
    status: "unavailable",
    data: null,
  };
  if (input.sectionAccess && !input.sectionAccess.billing) {
    billing = { status: "not_applicable", data: null };
  } else try {
    billing = {
      // A plan we could not resolve is DEGRADED, not "ok" with a wrong number.
      status: effectivePlanResolved ? "ok" : "degraded",
      data: {
        plan: effectivePlan,
        persistedBillingPlan: String(team.billingPlan),
        status: String(team.billingStatus),
        includedSeats: team.includedSeats,
        activeMembers: memberCount,
        overSeatLimit: team.overSeatLimit,
      },
    };
  } catch {
    billing = { status: "unavailable", data: null };
  }

  // ----------- Operational accountability (activity + reviewer workload) -----
  let operationalAccountability: WorkspaceAdminEnvelope["sections"]["operationalAccountability"] = {
    status: "unavailable",
    activities: [],
    reviewerWorkload: null,
  };
  let opsAnyOk = false;
  let opsAnyFailed = false;
  let activities: WorkspaceAdminEnvelope["sections"]["operationalAccountability"]["activities"] = [];
  let reviewerWorkload: WorkspaceAdminEnvelope["sections"]["operationalAccountability"]["reviewerWorkload"] = null;
  try {
    const rows = await prisma.teamActivity.findMany({
      where: { teamId: input.teamId },
      orderBy: { createdAt: "desc" },
      take: RECENT_ACTIVITY_LIMIT,
      select: {
        id: true,
        eventType: true,
        actorUserId: true,
        targetType: true,
        targetId: true,
        createdAt: true,
      },
    });
    activities = rows.map((r) => ({
      id: r.id,
      eventType: r.eventType,
      actorUserId: r.actorUserId,
      targetType: r.targetType,
      targetId: r.targetId,
      createdAt: r.createdAt.toISOString(),
    }));
    opsAnyOk = true;
  } catch {
    opsAnyFailed = true;
  }
  if (scope === "SHARED") {
    try {
      const [queuedCount, assignedCount, overdueSla, openEscalationsCount] =
        await Promise.all([
          prisma.evidenceReviewWorkflow.count({
            where: { teamId: input.teamId, ...evidenceIdInReach(reach), status: "QUEUED" },
          }),
          prisma.evidenceReviewWorkflow.count({
            where: { teamId: input.teamId, ...evidenceIdInReach(reach), status: "ASSIGNED" },
          }),
          // Round 2 (C H-3): THE definitions — an open review that is overdue
          // (the Inbox's Overdue view), and active escalations (open,
          // acknowledged, reassigned). Review follow-up (D-16): overdue is the
          // badge's reading now, never the stored latch the sweep refreshes.
          resolveSlaReadWindow(input.teamId, prisma as never).then((window) =>
            countSlaViews(
              { teamId: input.teamId, ...evidenceIdInReach(reach) },
              { now: new Date(), window },
              prisma as never,
            ),
          ),
          prisma.reviewEscalation.count({
            where: { teamId: input.teamId, ...activeEscalationWhere(), workflow: { evidence: reach.evidence } },
          }),
        ]);
      reviewerWorkload = {
        queuedCount,
        assignedCount,
        overdueCount: overdueSla.overdue,
        ...(overdueSla.capped ? { slaCountsCapped: true as const } : {}),
        openEscalationsCount,
      };
      opsAnyOk = true;
    } catch {
      opsAnyFailed = true;
    }
  }
  operationalAccountability = {
    status: !opsAnyOk
      ? "unavailable"
      : opsAnyFailed
        ? "degraded"
        : "ok",
    activities,
    reviewerWorkload,
  };

  return {
    generatedAt: new Date().toISOString(),
    workspace: {
      id: team.id,
      name: team.name,
      scope,
      role: input.role,
      memberCount,
      adminCount,
      pendingInviteCount,
      effectivePlan,
      persistedBillingPlan: String(team.billingPlan),
      billingStatus: String(team.billingStatus),
      createdAt: team.createdAt.toISOString(),
    },
    sections: {
      overview,
      access,
      governanceSnapshot,
      integrationsPosture,
      billing,
      operationalAccountability,
    },
  };
}
