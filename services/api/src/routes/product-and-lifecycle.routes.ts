/**
 * PROOVRA Phase 4B — Product & Lifecycle HTTP routes.
 *
 * Covers:
 *   * Entitlement / packaging endpoints.
 *   * Evidence exchange packages + signed delivery.
 *   * Chain-of-custody transfers.
 *   * Webhook endpoints + delivery log.
 *   * Retention policies.
 *   * Legal holds.
 *   * Archive tier transitions.
 *   * Destruction governance (request → approve → execute → certificate).
 *   * Lifecycle dashboard.
 *   * Lifecycle verification-package preview.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isDomainError } from "../errors.js";
import { z } from "zod";

import { prisma } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
// PHASE 12 VERTICAL C — canonical authorization for the integration
// delivery-history read. `resolveWorkspace` below derives the workspace
// server-side but checks neither ACTIVE membership, parent-Organization
// lifecycle, access expiry, nor capability.
import { getAuthUserId } from "../auth.js";
import { authorizeOrFail, evaluateCurrentWorkspace, sendDenyResponse } from "../middleware/authorize.js";
import { requirePlatformAdmin } from "../middleware/require-platform-admin.js";
import { provenRequestWorkspace } from "../services/access/request-workspace.js";
import { requireWorkspacePermission } from "../middleware/require-workspace-permission.js";
import {
  extractPrismaDiagnostic,
  isPrismaTableOrColumnMissing,
} from "./_governance-error-bound.js";

import {
  assertFeatureEntitlement,
  assertQuotaEntitlement,
  applyProductLine,
  consumeQuotaEntitlement,
  listEntitlements,
  upsertEntitlementGrant,
  listEntitlementGrantRecords,
  revokeEntitlementGrant,
} from "../services/packaging/entitlement.service.js";
import {
  createExchangePackage,
  exchangePackageOpenTo,
  generateSignedUrl,
  listPackages,
  listPackageDeliveries,
  recordPackageDelivery,
  recordPackageDownload,
  requestExchangePackageRebuild,
  revokePackage,
} from "../services/exchange/evidence-exchange.service.js";
import { listDeliveryActivity } from "../services/exchange/signed-delivery.service.js";
import {
  acceptChainTransfer,
  chainTransferOpenTo,
  initiateChainTransfer,
  listChainTransfers,
  rejectChainTransfer,
  revokeChainTransfer,
  completeChainTransfer,
} from "../services/exchange/chain-transfer.service.js";
import {
  WebhookEndpointLimitError,
  createWebhookEndpoint,
  deactivateWebhookEndpoint,
  lifecycleEndpointCreatorStanding,
  listWebhookEndpoints,
} from "../services/packaging/webhooks/webhook-platform.service.js";
import {
  computeUpcomingExpirations,
  createRetentionPolicy,
  listRetentionPolicies,
  releaseRetentionPolicy,
} from "../services/lifecycle/retention-engine.service.js";
import { readRetentionPosture } from "../services/governance-lifecycle/retention-posture.service.js";
// PHASE 12B CLUSTER 8 — the /v1/lifecycle/legal-holds routes stay REGISTERED
// (the Legal Holds product surface consumes them) but are now THIN ADAPTERS
// over the ONE canonical Legal-Hold authority. Physical route deletion is
// gated on the applied + verified backfill migration.
import {
  LegalHoldError,
  listLifecycleLegalHoldsLegacyShape,
  placeCanonicalLegalHold,
  releaseLegalHoldAnyStore,
  approveLegalHoldRelease,
  legalHoldClosedTo,
  legalHoldReleaseRefusal,
  listRecordsCommittedToDestruction,
  projectCanonicalLegalHold,
  requestLegalHoldRelease,
} from "../services/governance/legal-hold.service.js";
import { caseClosedTo, evidenceClosedTo, hiddenRecordIdsInWorkspace } from "../services/access/record-reach.js";
import {
  listArchiveTransitions,
  projectArchiveCostsByTier,
  transitionEvidenceTier,
  ArchiveTierError,
} from "../services/lifecycle/archive-tier.service.js";
import { assertTeamAllowsRetentionPolicies } from "../services/billing-enforcement.service.js";
import {
  assertDestructionRequestActionable,
  createDestructionRequest,
  listEligibleDestructionApprovers,
  getDestructionCertificate,
  getDestructionCertificateArtifact,
  destructionRequestClosedTo,
  listDestructionRequests,
  recordApproval,
  rejectDestructionRequest,
  executeDestruction,
} from "../services/lifecycle/destruction-governance.service.js";
import { projectLifecycleDashboard } from "../services/lifecycle/lifecycle-dashboard.service.js";
import { computeLifecycleCapabilityStatus } from "../services/lifecycle/capability-status.service.js";
import { requireStepUpForSensitiveAction } from "../services/identity-security/step-up-middleware.js";
import { refuseIfSessionQuarantined } from "../services/access-control/adaptive-runtime-gate.service.js";
// The canonical tenant-audit facade. Releasing evidence (signed link,
// delivery, download authorisation) and withdrawing it (revoke, webhook
// deactivation) are operator actions and are recorded through it.
import { emitTenantAudit } from "../services/audit/tenant-audit.service.js";
import {
  VERIFICATION_PACKAGE_LIFECYCLE_PREVIEW_KINDS,
  buildLifecyclePackagePreview,
} from "../services/lifecycle/lifecycle-manifest.service.js";
import {
  POLICY_VIOLATION_CODES,
  listPolicyViolations,
  countPolicyViolations,
  type PolicyViolationCode,
} from "../services/lifecycle/policy-violation.service.js";

import {
  LEGAL_HOLD_KINDS,
  PRODUCT_LINES,
  EXCHANGE_PACKAGE_KINDS,
  ENTITLEMENT_KEYS,
  type WebhookEventKind,
} from "@proovra/shared";

// ---------------------------------------------------------------------------
// Workspace resolver (the same authority as trust-and-governance.routes.ts)
// ---------------------------------------------------------------------------

/**
 * AUTHZ-006 — the workspace this request acts in, as the guard proved it, so a
 * handler cannot act anywhere its guard did not look. A route with no guard
 * evaluates membership here and asks for its own permission next.
 */
async function resolveWorkspace(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<{ teamId: string; userId: string } | null> {
  const proven = provenRequestWorkspace(req);
  if (proven) return proven;
  const outcome = await evaluateCurrentWorkspace(req, { permission: "evidence.read" });
  if (!outcome.allowed) {
    // PRO-BL2-06 — an outage / unauthenticated context keeps its own answer.
    if (outcome.httpStatus === 503 || outcome.httpStatus === 401) {
      sendDenyResponse(reply, outcome);
      return null;
    }
    reply.code(403).send({ denial: "WORKSPACE_NOT_FOUND" });
    return null;
  }
  return { teamId: outcome.context.workspaceId, userId: outcome.context.userId };
}

// ---------------------------------------------------------------------------
// Route registration
// ---------------------------------------------------------------------------

/**
 * D63 — destruction refusals the service classifies are answered in the
 * lifecycle pages' `{ denial }` shape with their own status; anything else is
 * rethrown for the central handler.
 */
function sendDestructionRefusal(reply: FastifyReply, err: unknown) {
  if (isDomainError(err)) {
    const eligibleAtUtc = err.metadata.eligibleAtUtc;
    return reply
      .code(err.httpStatus)
      .send({ denial: err.publicCode, ...(eligibleAtUtc ? { eligibleAtUtc } : {}) });
  }
  throw err;
}

/**
 * GOV-001 — every write on the destruction path answers to the entitlement, the
 * same one its read route has always checked. Returns true when it refused.
 */
async function denyWithoutDestructionGovernance(reply: FastifyReply, teamId: string): Promise<boolean> {
  const featureOk = await assertFeatureEntitlement({ teamId, key: "FEATURE_DESTRUCTION_GOVERNANCE" });
  if (featureOk.ok) return false;
  reply.code(403).send({ denial: "ENTITLEMENT_REQUIRED", key: "FEATURE_DESTRUCTION_GOVERNANCE" });
  return true;
}

/**
 * B5B-F-301 (Free-user audit 0ea0) — the Enterprise retention gate, in the
 * response shape the sibling writer (`denyIfTeamNotEnterprise`) sends.
 */
async function refuseUnlessEnterpriseRetention(reply: FastifyReply, teamId: string): Promise<boolean> {
  try {
    await assertTeamAllowsRetentionPolicies(teamId);
    return false;
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode ?? 402;
    const code = (err as { code?: string }).code ?? "ENTERPRISE_FEATURE_REQUIRED";
    reply.code(status).send({
      error: {
        code,
        message: (err as Error).message ?? "Retention policies are included only on Enterprise plans",
        upgradeCta: "/contact-sales",
      },
    });
    return true;
  }
}

/** PRO-BL2-04 — rolls the replay's re-queue back when the daily delivery quota refuses it. */
class ReplayQuotaExceeded extends Error {
  constructor(readonly limit: number) {
    super("replay_quota_exceeded");
  }
}

export async function productAndLifecycleRoutes(app: FastifyInstance) {
  // =========================================================================
  // Entitlements
  // =========================================================================

  app.get(
    "/v1/packaging/entitlements",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: entitlement state is commercial plan data.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "billing.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const entitlements = await listEntitlements({ teamId: ctx.teamId });
      return reply.code(200).send({ entitlements });
    },
  );

  /*
   * BILLING-001 — THESE TWO WRITERS ARE THE PLATFORM OPERATOR'S.
   *
   * They were gated on `billing.manage`, and that is a customer OWNER's
   * permission, so any owner on any plan could grant their own workspace paid
   * features, with `source: "PLAN"` and an expiry of their choice. What a
   * contract sold is resolved from the contract (`resolveEntitlement`); these
   * routes are how an operator states an exception to it. The target is named
   * explicitly, because the operator is not a member of it, and `teamId` is the
   * workspace their step-up was minted against, as on every admin route.
   */
  const OperatorEntitlementTarget = z.object({
    teamId: z.string().uuid(),
    targetWorkspaceId: z.string().uuid(),
    /**
     * OA-17 — the customer (Organization) being administered. When stated, the
     * target workspace must belong to it: an exception recorded from customer
     * A's page can never land on a workspace of customer B. The console always
     * states it; `null` says "a workspace outside any Organization".
     */
    organizationId: z.string().uuid().nullable().optional(),
  });

  const operatorTarget = async (
    req: FastifyRequest,
    reply: FastifyReply,
    body: z.infer<typeof OperatorEntitlementTarget>,
  ): Promise<{ workspaceId: string; organizationId: string | null; operatorUserId: string } | null> => {
    const operatorUserId = getAuthUserId(req);
    const gate = await requireStepUpForSensitiveAction({
      req,
      reply,
      teamId: body.teamId,
      userId: operatorUserId,
      purpose: "CAPABILITY_GRANT",
      resourceKind: "workspace",
      resourceId: body.targetWorkspaceId,
    });
    if (gate.sent) return null;
    const workspace = await prisma.team.findUnique({
      where: { id: body.targetWorkspaceId },
      select: { id: true, organizationId: true },
    });
    if (!workspace) {
      await reply.code(404).send({ error: { code: "WORKSPACE_NOT_FOUND" }, message: "Workspace not found." });
      return null;
    }
    // OA-17 — the workspace must be the named customer's. Checked AFTER the
    // step-up so a refusal here cannot be used to probe ownership unverified.
    if (body.organizationId !== undefined && workspace.organizationId !== body.organizationId) {
      await reply.code(409).send({
        error: { code: "WORKSPACE_NOT_IN_CUSTOMER" },
        message: "That workspace does not belong to the customer being administered. Nothing was changed.",
      });
      return null;
    }
    return { workspaceId: workspace.id, organizationId: workspace.organizationId, operatorUserId };
  };

  app.post(
    "/v1/packaging/entitlements/apply-product-line",
    { preHandler: requirePlatformAdmin },
    async (req, reply) => {
      // PRO-R3-07 / DEC-12 — a product line applied by an operator is bounded
      // too: every grant it writes carries the stated expiry.
      const body = OperatorEntitlementTarget.extend({
        line: z.enum(PRODUCT_LINES),
        expiresAtUtc: z.string().datetime(),
      }).parse(req.body);
      if (new Date(body.expiresAtUtc).getTime() <= Date.now()) {
        return reply.code(400).send({
          error: { code: "ENTITLEMENT_GRANT_EXPIRY_REQUIRED" },
          message: "A product line applied by an operator needs an expiry in the future.",
        });
      }
      const target = await operatorTarget(req, reply, body);
      if (!target) return reply;
      // Phase O — Sentry NODE-1K safety net. The repair migration
      // 20270802000000_phase_sentry_batch_schema_drift_repair adds
      // the missing `delegated_admin_grants` columns
      // (`granted_to_user_id`, `scope_target_id`, `created_at`,
      // `updated_at`). Belt-and-braces: catch any residual P2022/P2021
      // raised by `applyProductLine` itself — the route returns an explicit
      // degraded payload instead of 500ing. NEVER a silent suppression: the
      // caller sees `degraded: true` + `reason: "SCHEMA_NOT_READY"` and can
      // surface a banner.
      try {
        const res = await applyProductLine({
          teamId: target.workspaceId,
          line: body.line,
          grantedByUserId: target.operatorUserId,
          expiresAtUtc: new Date(body.expiresAtUtc),
        });
        await emitTenantAudit({
          action: "billing.entitlement_product_line_applied",
          outcome: "success",
          sourceApp: "API",
          actorUserId: target.operatorUserId,
          actorAuthority: "PLATFORM_ADMIN",
          organizationId: target.organizationId,
          workspaceId: target.workspaceId,
          resourceType: "workspace",
          resourceId: target.workspaceId,
          metadata: { line: body.line, granted: res.granted },
        });
        return reply.code(200).send({ ok: res.ok, granted: res.granted });
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? String((err as { code?: unknown }).code ?? "")
            : "";
        if (code === "P2022" || code === "P2021") {
          return reply.code(200).send({
            ok: false,
            granted: 0,
            applied: false,
            degraded: true,
            reason: "SCHEMA_NOT_READY",
          });
        }
        throw err;
      }
    },
  );

  app.post(
    "/v1/packaging/entitlements/grant",
    { preHandler: requirePlatformAdmin },
    async (req, reply) => {
      const body = OperatorEntitlementTarget.extend({
        /*
         * PLATFORM COMMERCIAL AUTHORITY CLOSURE (2026-09-07) — VALIDATED,
         * not cast.
         *
         * This was `z.string() as z.ZodType<EntitlementKey>`: a cast that
         * asserts a shape Zod never checks, so any string could be written
         * as an entitlement key. Nine keys have now been retired from the
         * vocabulary because they were duplicate commercial authorities, and
         * the stated reason for deleting the KEY rather than only its
         * readers is that a key which still exists can be granted here and
         * read back by a future gate. That reasoning only holds if this
         * boundary actually enforces the vocabulary.
         */
        key: z.enum(ENTITLEMENT_KEYS),
        value: z.union([z.boolean(), z.number()]),
        kind: z.enum(["FEATURE", "QUOTA", "LIMIT"] as const),
        source: z.enum(["PLAN", "CUSTOM", "PROMO"] as const).optional(),
        productLine: z.enum(PRODUCT_LINES).nullable().optional(),
        // PRO-R3-07 / DEC-12 (WS-ENT) — a NEW exception names its end: an
        // operator grant without an expiry never ended, survived every
        // downgrade and was inventoried nowhere. Legacy unbounded rows are
        // left in place and inventoried for review (dry-run script), not
        // destroyed.
        expiresAtUtc: z.string().datetime(),
        // OA-17 — why the exception is made; listed with it. REQUIRED.
        reason: z.string().trim().min(3).max(400),
        /*
         * OA-17 — REQUIRED on a grant (the key must be present): the customer
         * whose workspace this is, or `null` for a workspace outside any
         * Organization. It was optional, so a direct API call could omit it
         * and skip the customer check the console's requests got. Now every
         * grant states whose workspace it believes it is writing to, and the
         * server compares that with the workspace's stored Organization.
         */
        organizationId: z.string().uuid().nullable(),
      }).parse(req.body);
      if (new Date(body.expiresAtUtc).getTime() <= Date.now()) {
        return reply.code(400).send({
          error: { code: "ENTITLEMENT_GRANT_EXPIRY_REQUIRED" },
          message: "An entitlement exception needs an expiry in the future.",
        });
      }
      const target = await operatorTarget(req, reply, body);
      if (!target) return reply;
      /*
       * OA-17 — THE GRANT AND ITS AUDIT RECORD COMMIT TOGETHER, as the revoke
       * does. The record used to be written after the upsert had committed: a
       * failed audit write answered 500 with the exception already in force.
       * If the record cannot be written now, there is no grant.
       */
      const res = await prisma.$transaction(async (txRaw) => {
        const tx = txRaw as unknown as typeof prisma;
        const granted = await upsertEntitlementGrant({
          prisma: tx,
          reason: body.reason,
          teamId: target.workspaceId,
          key: body.key,
          value: body.value,
          kind: body.kind,
          source: body.source,
          productLine: body.productLine ?? null,
          grantedByUserId: target.operatorUserId,
          expiresAtUtc: new Date(body.expiresAtUtc),
        });
        await emitTenantAudit(
          {
            action: "billing.entitlement_granted",
            outcome: "success",
            sourceApp: "API",
            actorUserId: target.operatorUserId,
            actorAuthority: "PLATFORM_ADMIN",
            organizationId: target.organizationId,
            workspaceId: target.workspaceId,
            resourceType: "entitlement_grant",
            resourceId: granted.grantId,
            correlationId: req.id,
            metadata: {
              key: body.key,
              kind: body.kind,
              value: body.value,
              source: body.source ?? "PLAN",
              expiresAtUtc: body.expiresAtUtc,
              reason: body.reason,
            },
          },
          tx,
        );
        return granted;
      });
      return reply.code(201).send({ grantId: res.grantId });
    },
  );

  /*
   * OA-17 — WHAT A CUSTOMER HOLDS, AND TAKING IT BACK.
   *
   * An exception could be recorded and then neither seen nor withdrawn: no
   * platform read listed stored grants and no route removed one. Both are the
   * platform operator's, like the two writers above, and both are scoped to
   * ONE named customer: the list returns the grants of that Organization's
   * workspaces (or of one named workspace outside any Organization) and
   * nothing else; the revoke names the workspace and the grant and is refused
   * when they do not belong together or to the named customer.
   */
  app.get(
    "/v1/packaging/entitlements/grants",
    { preHandler: requirePlatformAdmin },
    async (req, reply) => {
      const q = z
        .object({
          organizationId: z.string().uuid().optional(),
          workspaceId: z.string().uuid().optional(),
        })
        .refine((v) => (v.organizationId ? 1 : 0) + (v.workspaceId ? 1 : 0) === 1, {
          message: "Name exactly one of organizationId or workspaceId.",
        })
        .parse(req.query ?? {});
      const workspaces = await prisma.team.findMany({
        where: q.organizationId ? { organizationId: q.organizationId } : { id: q.workspaceId },
        select: { id: true, name: true, organizationId: true },
        orderBy: { name: "asc" },
        take: 500,
      });
      if (workspaces.length === 0) {
        if (q.organizationId) {
          const exists = await prisma.organization.findUnique({ where: { id: q.organizationId }, select: { id: true } });
          if (exists) return reply.code(200).send({ grants: [] });
        }
        return reply.code(404).send({ error: { code: "CUSTOMER_NOT_FOUND" }, message: "Customer not found." });
      }
      const records = await listEntitlementGrantRecords({ workspaceIds: workspaces.map((w) => w.id) });
      const actorIds = [...new Set(records.map((r) => r.grantedByUserId).filter((id): id is string => !!id))];
      const actors = actorIds.length
        ? await prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, email: true, displayName: true },
          })
        : [];
      const actorById = new Map(actors.map((a) => [a.id, a]));
      const nameById = new Map(workspaces.map((w) => [w.id, w.name]));
      return reply.code(200).send({
        grants: records.map((r) => ({
          ...r,
          workspaceName: nameById.get(r.workspaceId) ?? null,
          grantedBy: r.grantedByUserId
            ? {
                userId: r.grantedByUserId,
                display:
                  actorById.get(r.grantedByUserId)?.displayName ??
                  actorById.get(r.grantedByUserId)?.email ??
                  null,
              }
            : null,
        })),
      });
    },
  );

  app.post(
    "/v1/packaging/entitlements/revoke",
    { preHandler: requirePlatformAdmin },
    async (req, reply) => {
      const body = OperatorEntitlementTarget.extend({
        grantId: z.string().uuid(),
        reason: z.string().trim().min(3).max(400),
      }).parse(req.body);
      const operatorUserId = getAuthUserId(req);
      const gate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: body.teamId,
        userId: operatorUserId,
        purpose: "CAPABILITY_REVOKE",
        resourceKind: "workspace",
        resourceId: body.targetWorkspaceId,
      });
      if (gate.sent) return reply;
      const workspace = await prisma.team.findUnique({
        where: { id: body.targetWorkspaceId },
        select: { id: true, organizationId: true },
      });
      if (!workspace) {
        return reply.code(404).send({ error: { code: "WORKSPACE_NOT_FOUND" }, message: "Workspace not found." });
      }
      if (body.organizationId !== undefined && workspace.organizationId !== body.organizationId) {
        return reply.code(409).send({
          error: { code: "WORKSPACE_NOT_IN_CUSTOMER" },
          message: "That workspace does not belong to the customer being administered. Nothing was changed.",
        });
      }
      const res = await revokeEntitlementGrant({
        grantId: body.grantId,
        workspaceId: workspace.id,
        revokedByUserId: operatorUserId,
        // REQUIRED audit, inside the removal's transaction: if this throws,
        // the grant is still there.
        record: (tx, revoked) =>
          emitTenantAudit(
            {
              action: "billing.entitlement_revoked",
              outcome: "success",
              sourceApp: "API",
              actorUserId: operatorUserId,
              actorAuthority: "PLATFORM_ADMIN",
              organizationId: workspace.organizationId,
              workspaceId: workspace.id,
              resourceType: "entitlement_grant",
              resourceId: revoked.id,
              previousState: revoked.expired ? "EXPIRED" : "ACTIVE",
              resultingState: "REVOKED",
              correlationId: req.id,
              metadata: {
                key: revoked.key,
                kind: revoked.kind,
                value: revoked.value,
                source: revoked.source,
                grantedAtUtc: revoked.grantedAtUtc,
                expiresAtUtc: revoked.expiresAtUtc,
                grantedByUserId: revoked.grantedByUserId,
                reason: body.reason,
              },
            },
            tx,
          ),
      });
      if (!res.ok) {
        return reply.code(404).send({
          error: { code: "ENTITLEMENT_GRANT_NOT_FOUND" },
          message: "That exception is not held by this workspace. It may already have been revoked.",
        });
      }
      return reply.code(200).send({ revoked: true, grantId: res.revoked.id, key: res.revoked.key });
    },
  );

  // =========================================================================
  // Exchange packages
  // =========================================================================

  app.get(
    "/v1/exchange/packages",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate. resolveWorkspace above
      // resolves the workspace but authorizes nothing; listing packages is a member-level read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "evidence.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      // Phase O Stream B — schema-drift safety net for NODE-1R
      // (evidence_exchange_packages.updated_at missing on production
      // until repair migration is applied). On Prisma P2021/P2022 we
      // return a bounded empty payload with `degraded: true` so the
      // UI can render an honest empty/degraded state instead of a
      // Prisma 500. All other errors propagate to the central
      // handler so real bugs are NOT swallowed.
      try {
        const packages = await listPackages({ teamId: ctx.teamId, viewerUserId: ctx.userId });
        return reply.code(200).send({ packages });
      } catch (err) {
        if (isPrismaTableOrColumnMissing(err)) {
          const diag = extractPrismaDiagnostic(err);
          reply.log.warn(
            {
              event: "exchange.packages.schema_not_ready",
              requestId: reply.request?.id ?? null,
              teamId: ctx.teamId,
              prismaName: diag.name,
              prismaCode: diag.code,
              missingColumn: diag.missingColumn,
              missingTable: diag.missingTable,
              modelName: diag.modelName,
              message: diag.message,
            },
            "GET /v1/exchange/packages degraded: schema not ready",
          );
          return reply.code(200).send({
            packages: [],
            degraded: true,
            reason: "SCHEMA_NOT_READY",
          });
        }
        throw err;
      }
    },
  );

  app.post(
    "/v1/exchange/packages",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate. resolveWorkspace above
      // resolves the workspace but authorizes nothing; creating an exchange package exports evidence.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "evidence.generate_package",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }

      // Feature gate
      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_EVIDENCE_EXCHANGE",
      });
      if (!featureOk.ok) {
        return reply.code(403).send({
          denial: "ENTITLEMENT_REQUIRED",
          key: "FEATURE_EVIDENCE_EXCHANGE",
        });
      }

      // Quota gate
      const quotaOk = await assertQuotaEntitlement({
        teamId: ctx.teamId,
        key: "QUOTA_EXPORT_PACKAGES_PER_MONTH",
        requested: 1,
      });
      if (!quotaOk.ok) {
        return reply.code(429).send({
          denial: "QUOTA_EXCEEDED",
          key: "QUOTA_EXPORT_PACKAGES_PER_MONTH",
        });
      }

      const body = z
        .object({
          kind: z.enum(EXCHANGE_PACKAGE_KINDS),
          evidenceIds: z.array(z.string().uuid()).min(1).max(500),
          caseId: z.string().uuid().nullable().optional(),
          scopeNote: z.string().min(1).max(400).optional(),
          // PRO-W1C-05 (DEC-25) — optional; absent = FULL_FORENSIC (today's package).
          disclosureProfile: z.enum(["FULL_FORENSIC", "EXTERNAL_DISCLOSURE"]).optional(),
        })
        .parse(req.body);
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "EXPORT_GENERATE_PACKAGE" })).refused) return;
      const res = await createExchangePackage({
        teamId: ctx.teamId,
        kind: body.kind,
        evidenceIds: body.evidenceIds,
        caseId: body.caseId ?? null,
        scopeNote: body.scopeNote ?? null,
        createdByUserId: ctx.userId,
        disclosureProfile: body.disclosureProfile,
      });
      if (!res.ok && res.denial === "QUOTA_EXCEEDED") {
        // PRO-BL2-02 — the reservation, not the read above, is the gate.
        return reply.code(429).send({
          denial: "QUOTA_EXCEEDED",
          key: "QUOTA_EXPORT_PACKAGES_PER_MONTH",
        });
      }
      if (!res.ok) {
        // PRO-O1Z-02 — the export verdict's outcome, not which record.
        return reply
          .code(409)
          .send(res.denial === "EXPORT_BLOCKED" ? { denial: res.denial, outcome: res.outcome } : { denial: res.denial });
      }
      // PRO-W1C-05 — the profile the package WAS created under (additive): a
      // client that asked for one learns whether this server honoured it.
      return reply
        .code(201)
        .send({ packageId: res.packageId, disclosureProfile: body.disclosureProfile ?? "FULL_FORENSIC" });
    },
  );

  // D59 — "Build again". A failed build returns the package to DRAFT, and
  // until this route nothing could hand it back to the builder. Same gates as
  // creation (a build that succeeds meters the export allowance), a
  // conditional DRAFT -> BUILDING, and a package in another workspace answers
  // exactly like a missing one.
  app.post(
    "/v1/exchange/packages/:id/build",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "evidence.generate_package",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await exchangePackageOpenTo({ teamId: ctx.teamId, packageId: id, userId: ctx.userId }))) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }

      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_EVIDENCE_EXCHANGE",
      });
      if (!featureOk.ok) {
        return reply.code(403).send({
          denial: "ENTITLEMENT_REQUIRED",
          key: "FEATURE_EVIDENCE_EXCHANGE",
        });
      }
      const quotaOk = await assertQuotaEntitlement({
        teamId: ctx.teamId,
        key: "QUOTA_EXPORT_PACKAGES_PER_MONTH",
        requested: 1,
      });
      if (!quotaOk.ok) {
        return reply.code(429).send({
          denial: "QUOTA_EXCEEDED",
          key: "QUOTA_EXPORT_PACKAGES_PER_MONTH",
        });
      }

      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "EXPORT_GENERATE_PACKAGE" })).refused) return;
      const res = await requestExchangePackageRebuild({
        teamId: ctx.teamId,
        packageId: id,
      });
      if (!res.ok && res.reason === "NOT_FOUND") {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      if (!res.ok && res.reason === "QUOTA_EXCEEDED") {
        return reply.code(429).send({
          denial: "QUOTA_EXCEEDED",
          key: "QUOTA_EXPORT_PACKAGES_PER_MONTH",
        });
      }
      if (!res.ok) {
        await emitTenantAudit({
          action: "exchange.package.build_requested",
          outcome: "denied",
          sourceApp: "API",
          actorUserId: ctx.userId,
          workspaceId: ctx.teamId,
          resourceType: "evidence_exchange_package",
          resourceId: id,
          capability: "evidence.generate_package",
          previousState: res.state,
          requestedState: "BUILDING",
          resultingState: res.state,
          reasonCode: "EXCHANGE_PACKAGE_NOT_DRAFT",
        });
        return reply.code(409).send({
          code: "EXCHANGE_PACKAGE_NOT_DRAFT",
          denial: "EXCHANGE_PACKAGE_NOT_DRAFT",
          state: res.state,
        });
      }
      await emitTenantAudit({
        action: "exchange.package.build_requested",
        outcome: "success",
        sourceApp: "API",
        actorUserId: ctx.userId,
        workspaceId: ctx.teamId,
        resourceType: "evidence_exchange_package",
        resourceId: id,
        capability: "evidence.generate_package",
        previousState: res.previousState,
        requestedState: "BUILDING",
        resultingState: "BUILDING",
      });
      return reply.code(202).send({ packageId: id, state: "BUILDING" });
    },
  );

  // ---------------------------------------------------------------------------
  // (RETIRED) POST /v1/exchange/packages/:id/ready — typed 410 (WCC 2026-09-17)
  //
  // It let a caller declare a package READY with a storage key, sha256 and
  // size it typed itself, and minted a signed URL on the way, outside the
  // worker's build. The worker is the only party that computes those facts:
  // it moves BUILDING -> READY with the hash it produced and meters the
  // export. A human asks for a build with POST /v1/exchange/packages/:id/build.
  // No web, mobile, worker or e2e caller existed. The route keeps
  // authentication and does nothing else: it reads and writes no package data.
  // ---------------------------------------------------------------------------
  app.post(
    "/v1/exchange/packages/:id/ready",
    { preHandler: requireAuth },
    async (_req, reply) =>
      reply.code(410).send({
        error: {
          code: "EXCHANGE_PACKAGE_MANUAL_READY_RETIRED",
          message:
            "Marking a package ready by hand is retired. The package builder marks it ready; request a build instead.",
        },
        canonical: "/v1/exchange/packages/:id/build",
      }),
  );

  app.post(
    "/v1/exchange/packages/:id/sign-url",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate. resolveWorkspace above
      // resolves the workspace but authorizes nothing; minting a signed URL hands out evidence access.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "evidence.generate_package",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }

      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await exchangePackageOpenTo({ teamId: ctx.teamId, packageId: id, userId: ctx.userId }))) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      // PHASE 12 POINT 4 — minting a signed URL hands out storage access to evidence.
      // Canonical step-up, evaluated AFTER the capability gate so a denial
      // never even offers a challenge. Target-bound to this exact package,
      // so an elevation obtained for another package cannot be replayed here.
      const stepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: ctx.teamId,
        userId: ctx.userId,
        purpose: "PACKAGE_EXPORT_HIGH_RISK",
        resourceKind: "evidence_exchange_package",
        resourceId: id,
      });
      if (stepUp.sent) return reply;
      const q = z
        .object({ ttlSeconds: z.coerce.number().int().positive().optional() })
        .parse(req.query ?? {});
      const res = await generateSignedUrl({
        teamId: ctx.teamId,
        packageId: id,
        ttlSeconds: q.ttlSeconds ?? 3600,
        actorUserId: ctx.userId,
      });
      if (!res.ok) {
        // PRO-O1Z-02 — the workspace's package-download policy (the code the
        // other package downloads answer with); an unreadable policy is retryable.
        if (res.denial === "POLICY_BLOCKED") {
          return reply
            .code(res.code === "GOVERNANCE_CHECK_FAILED" ? 503 : 403)
            .send({ denial: res.denial, code: res.code });
        }
        if (res.denial === "EXPORT_BLOCKED") return reply.code(409).send({ denial: res.denial, outcome: res.outcome });
        if (res.denial === "DOWNLOAD_UNAVAILABLE") return reply.code(503).send({ denial: res.denial });
        return reply.code(404).send({ denial: res.denial });
      }
      // A signed link hands out access to the package's evidence. The URL
      // itself is never recorded — only who minted it, for what, and until when.
      await emitTenantAudit({
        action: "exchange.package.signed_url_issued",
        outcome: "success",
        sourceApp: "API",
        actorUserId: ctx.userId,
        workspaceId: ctx.teamId,
        resourceType: "evidence_exchange_package",
        resourceId: id,
        capability: "evidence.generate_package",
        metadata: {
          expiresAtUtc: res.expiresAtUtc,
          ttlSeconds: q.ttlSeconds ?? 3600,
        },
      });
      return reply.code(200).send({ signedUrl: res.signedUrl, expiresAtUtc: res.expiresAtUtc });
    },
  );

  // PHASE 12B — durable delivery history (the Exchange page previously kept
  // this in session state only). Workspace comes from resolveWorkspace and the
  // package is re-resolved from persistence, so a client cannot widen scope.
  // Projection carries no bucket/key/signed URL. A package in another
  // workspace 404s exactly like a missing one.
  app.get(
    "/v1/exchange/packages/:packageId/deliveries",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate. resolveWorkspace above
      // resolves the workspace but authorizes nothing; listing deliveries is a member-level read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "evidence.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const { packageId } = z
        .object({ packageId: z.string().uuid() })
        .parse(req.params);
      if (!(await exchangePackageOpenTo({ teamId: ctx.teamId, packageId, userId: ctx.userId }))) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      const query = z
        .object({
          cursor: z.string().uuid().optional(),
          limit: z.coerce.number().int().min(1).max(100).optional(),
        })
        .parse(req.query ?? {});
      const res = await listPackageDeliveries({
        teamId: ctx.teamId,
        packageId,
        cursor: query.cursor ?? null,
        limit: query.limit,
      });
      if (!res.ok) return reply.code(404).send({ denial: "NOT_FOUND" });
      return reply
        .code(200)
        .send({ deliveries: res.deliveries, nextCursor: res.nextCursor });
    },
  );

  app.post(
    "/v1/exchange/packages/:id/deliveries",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate. resolveWorkspace above
      // resolves the workspace but authorizes nothing; recording a delivery sends evidence to a recipient.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "evidence.generate_package",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }

      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await exchangePackageOpenTo({ teamId: ctx.teamId, packageId: id, userId: ctx.userId }))) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      // PHASE 12 POINT 4 — recording a delivery transmits the package to an external recipient.
      // Canonical step-up, evaluated AFTER the capability gate so a denial
      // never even offers a challenge. Target-bound to this exact package,
      // so an elevation obtained for another package cannot be replayed here.
      const stepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: ctx.teamId,
        userId: ctx.userId,
        purpose: "PACKAGE_EXPORT_HIGH_RISK",
        resourceKind: "evidence_exchange_package",
        resourceId: id,
      });
      if (stepUp.sent) return reply;
      const body = z
        .object({
          recipientEmail: z.string().email().max(320).optional(),
          recipientOrgSlug: z.string().min(1).max(120).optional(),
          channel: z.string().min(1).max(20).optional(),
        })
        .parse(req.body ?? {});
      const res = await recordPackageDelivery({
        teamId: ctx.teamId,
        packageId: id,
        recipientEmail: body.recipientEmail ?? null,
        recipientOrgSlug: body.recipientOrgSlug ?? null,
        channel: body.channel ?? "SIGNED_URL",
      });
      // PRO-BL2-07 — a package that cannot be released records no delivery.
      if (!res.ok && res.denial === "PACKAGE_NOT_READY") return reply.code(409).send({ denial: "PACKAGE_NOT_READY" });
      if (!res.ok) return reply.code(404).send({ denial: "NOT_FOUND" });
      // Recording a delivery releases the package to an external recipient.
      // The recipient's address stays on the delivery row (referenced by id);
      // the append-only trail carries only whether one was named.
      await emitTenantAudit({
        action: "exchange.package.delivery_recorded",
        outcome: "success",
        sourceApp: "API",
        actorUserId: ctx.userId,
        workspaceId: ctx.teamId,
        resourceType: "evidence_exchange_package",
        resourceId: id,
        capability: "evidence.generate_package",
        metadata: {
          deliveryId: res.deliveryId ?? null,
          channel: body.channel ?? "SIGNED_URL",
          recipientOrgSlug: body.recipientOrgSlug ?? null,
          recipientEmailProvided: Boolean(body.recipientEmail),
        },
      });
      return reply.code(201).send({ deliveryId: res.deliveryId });
    },
  );

  app.post(
    "/v1/exchange/deliveries/:id/download",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate. resolveWorkspace above
      // resolves the workspace but authorizes nothing; recording a download is weaker than issuing the delivery.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "evidence.download_package",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const delivery = await prisma.evidenceExchangePackageDelivery.findFirst({
        where: { id, teamId: ctx.teamId },
        select: { packageId: true },
      });
      if (
        delivery &&
        !(await exchangePackageOpenTo({ teamId: ctx.teamId, packageId: delivery.packageId, userId: ctx.userId }))
      ) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      const res = await recordPackageDownload({
        teamId: ctx.teamId,
        deliveryId: id,
        actorUserId: ctx.userId,
      });
      if (!res.ok && res.denial === "POLICY_BLOCKED") {
        return reply
          .code(res.code === "GOVERNANCE_CHECK_FAILED" ? 503 : 403)
          .send({ denial: res.denial, code: res.code });
      }
      if (!res.ok && res.denial === "PACKAGE_NOT_READY") return reply.code(409).send({ denial: "PACKAGE_NOT_READY" });
      if (!res.ok) return reply.code(404).send({ denial: "NOT_FOUND" });
      await emitTenantAudit({
        action: "exchange.delivery.download_authorized",
        outcome: "success",
        sourceApp: "API",
        actorUserId: ctx.userId,
        workspaceId: ctx.teamId,
        resourceType: "evidence_exchange_delivery",
        resourceId: id,
        capability: "evidence.download_package",
      });
      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    "/v1/exchange/packages/:id/revoke",
    { preHandler: [requireAuth, requireWorkspacePermission("governance.exchange.decide")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await exchangePackageOpenTo({ teamId: ctx.teamId, packageId: id, userId: ctx.userId }))) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      const res = await revokePackage({
        teamId: ctx.teamId,
        packageId: id,
        actorUserId: ctx.userId,
      });
      if (!res.ok) return reply.code(404).send({ denial: "NOT_FOUND" });
      // A replayed revoke changed nothing and is recorded as such.
      await emitTenantAudit({
        action: "exchange.package.revoke",
        outcome: res.revoked ? "success" : "no_op",
        sourceApp: "API",
        actorUserId: ctx.userId,
        workspaceId: ctx.teamId,
        resourceType: "evidence_exchange_package",
        resourceId: id,
        actorAuthority: "ORG_ADMIN",
        previousState: res.previousState ?? null,
        requestedState: "REVOKED",
        resultingState: "REVOKED",
      });
      return reply.code(200).send({ ok: true });
    },
  );

  // =========================================================================
  // Chain transfers
  // =========================================================================

  app.get(
    "/v1/exchange/chain-transfers",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate. resolveWorkspace above
      // resolves the workspace but authorizes nothing; listing chain transfers is a member-level read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "evidence.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const transfers = await listChainTransfers({ teamId: ctx.teamId, viewerUserId: ctx.userId });
      const team = await prisma.team.findUnique({
        where: { id: ctx.teamId },
        select: { organizationId: true },
      });
      // A sender names the recipient by this id, so the recipient has to see it.
      return reply.code(200).send({ transfers, organizationId: team?.organizationId ?? null });
    },
  );

  app.post(
    "/v1/exchange/chain-transfers",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("governance.exchange.manage"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;

      // Feature gate
      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_CHAIN_TRANSFER",
      });
      if (!featureOk.ok) {
        return reply.code(403).send({
          denial: "ENTITLEMENT_REQUIRED",
          key: "FEATURE_CHAIN_TRANSFER",
        });
      }

      const body = z
        .object({
          // Optional: the workspace's own organization unless a caller states it.
          fromOrganizationId: z.string().uuid().optional(),
          toOrganizationId: z.string().uuid(),
          toOrganizationSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,80}$/).optional(),
          evidenceIds: z.array(z.string().uuid()).min(1).max(500),
          caseId: z.string().uuid().nullable().optional(),
          reasonNote: z.string().min(1).max(400).nullable().optional(),
          expiresAtUtc: z.string().datetime().nullable().optional(),
        })
        .parse(req.body);
      const sender = await prisma.team.findUnique({
        where: { id: ctx.teamId },
        select: { organizationId: true },
      });
      const res = await initiateChainTransfer({
        teamId: ctx.teamId,
        fromOrganizationId: body.fromOrganizationId ?? sender?.organizationId ?? "",
        toOrganizationId: body.toOrganizationId,
        toOrganizationSlug: body.toOrganizationSlug ?? null,
        evidenceIds: body.evidenceIds,
        caseId: body.caseId ?? null,
        reasonNote: body.reasonNote ?? null,
        initiatedByUserId: ctx.userId,
        expiresAtUtc: body.expiresAtUtc ?? null,
      });
      if (!res.ok) return reply.code(409).send({ denial: res.denial });
      return reply.code(201).send({ transferId: res.transferId });
    },
  );

  app.post(
    "/v1/exchange/chain-transfers/:id/accept",
    { preHandler: [requireAuth, requireWorkspacePermission("governance.exchange.decide")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await chainTransferOpenTo({ teamId: ctx.teamId, transferId: id, userId: ctx.userId }))) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      const res = await acceptChainTransfer({
        teamId: ctx.teamId,
        transferId: id,
        acceptingUserId: ctx.userId,
      });
      if (!res.ok) {
        // OBS-CHAIN-TRANSFER — an offer that no longer stands says why
        // (initiator authority ended, record not transferable or held, or a
        // newer transfer). Additive field; the 409 is unchanged.
        return reply
          .code(res.denial === "NOT_FOUND" ? 404 : 409)
          .send({ denial: res.denial, ...("reason" in res ? { reason: res.reason } : {}) });
      }
      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    "/v1/exchange/chain-transfers/:id/reject",
    { preHandler: [requireAuth, requireWorkspacePermission("governance.exchange.decide")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await chainTransferOpenTo({ teamId: ctx.teamId, transferId: id, userId: ctx.userId }))) {
        return reply.code(409).send({ denial: "NOT_FOUND" });
      }
      const body = z
        .object({ reason: z.string().min(1).max(400).optional() })
        .parse(req.body ?? {});
      const res = await rejectChainTransfer({
        teamId: ctx.teamId,
        transferId: id,
        rejectingUserId: ctx.userId,
        reason: body.reason ?? null,
      });
      if (!res.ok) return reply.code(409).send({ denial: res.denial });
      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    "/v1/exchange/chain-transfers/:id/revoke",
    { preHandler: [requireAuth, requireWorkspacePermission("governance.exchange.decide")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await chainTransferOpenTo({ teamId: ctx.teamId, transferId: id, userId: ctx.userId }))) {
        return reply.code(409).send({ denial: "NOT_FOUND" });
      }
      const res = await revokeChainTransfer({
        teamId: ctx.teamId,
        transferId: id,
        actorUserId: ctx.userId,
      });
      if (!res.ok) return reply.code(409).send({ denial: res.denial });
      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    "/v1/exchange/chain-transfers/:id/complete",
    { preHandler: [requireAuth, requireWorkspacePermission("governance.exchange.decide")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (!(await chainTransferOpenTo({ teamId: ctx.teamId, transferId: id, userId: ctx.userId }))) {
        return reply.code(409).send({ denial: "NOT_FOUND" });
      }
      const body = z
        .object({ packageId: z.string().uuid() })
        .parse(req.body);
      const res = await completeChainTransfer({
        teamId: ctx.teamId,
        transferId: id,
        packageId: body.packageId,
        actorUserId: ctx.userId,
      });
      // closure3 M1 — a record no longer transferable (held, deleted, moved)
      // says why; additive field, the 409 is unchanged.
      if (!res.ok) {
        return reply.code(409).send({ denial: res.denial, ...("reason" in res ? { reason: res.reason } : {}) });
      }
      return reply.code(200).send({ ok: true });
    },
  );

  // =========================================================================
  // Webhooks
  // =========================================================================

  app.get(
    "/v1/integrations/webhooks/endpoints",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: webhook endpoint config is integration-owner data.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "integration.webhook.manage",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_WEBHOOKS",
        record: false, // PRO-BL2-08 — a read is not a violation attempt
      });
      if (!featureOk.ok) {
        return reply.code(403).send({ denial: "ENTITLEMENT_REQUIRED", key: "FEATURE_WEBHOOKS" });
      }
      const endpoints = await listWebhookEndpoints({ teamId: ctx.teamId });
      return reply.code(200).send({ endpoints });
    },
  );

  app.post(
    "/v1/integrations/webhooks/endpoints",
    { preHandler: [requireAuth, requireWorkspacePermission("integration.lifecycle_webhook.manage")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;

      // Feature gate
      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_WEBHOOKS",
      });
      if (!featureOk.ok) {
        return reply.code(403).send({ denial: "ENTITLEMENT_REQUIRED", key: "FEATURE_WEBHOOKS" });
      }

      const body = z
        .object({
          url: z.string().url().max(2000),
          subscribedEvents: z.array(z.string().min(1).max(80)).min(1),
        })
        .parse(req.body);

      // WEBHOOK-STEPUP — a lifecycle endpoint is a new signed outbound
      // destination, the same act integration webhooks gate on
      // INTEGRATION_WEBHOOK_CREATE.
      const gate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: ctx.teamId,
        userId: ctx.userId,
        purpose: "INTEGRATION_WEBHOOK_CREATE",
        resourceKind: "team",
        resourceId: ctx.teamId,
      });
      if (gate.sent) return reply;

      // Limit gate (PRO-062): enforced inside the create, by live count under
      // a lock, so it holds under concurrency.
      let res: Awaited<ReturnType<typeof createWebhookEndpoint>>;
      try {
        res = await createWebhookEndpoint({
          teamId: ctx.teamId,
          url: body.url,
          subscribedEvents: body.subscribedEvents as ReadonlyArray<WebhookEventKind>,
          createdByUserId: ctx.userId,
        });
      } catch (err) {
        if (err instanceof WebhookEndpointLimitError) {
          return reply.code(429).send({
            denial: "LIMIT_EXCEEDED",
            key: "INTEGRATION_WEBHOOK_ENDPOINTS_MAX",
          });
        }
        throw err;
      }
      // PRO-G1-08 — the create is a tenant audit fact (same envelope as the
      // deactivate below); never the secret. A failed audit does not fail the
      // committed create (the tracker counts it).
      void emitTenantAudit({
        action: "integration.lifecycle_webhook.create",
        outcome: "success",
        sourceApp: "API",
        actorUserId: ctx.userId,
        workspaceId: ctx.teamId,
        resourceType: "lifecycle_webhook_endpoint",
        resourceId: res.endpointId,
        actorAuthority: "ORG_ADMIN",
        requestedState: "ACTIVE",
        resultingState: "ACTIVE",
        metadata: { url: body.url, subscribedEvents: body.subscribedEvents },
      }).catch(() => null);
      // secret is ONLY returned in this response
      return reply.code(201).send({
        endpointId: res.endpointId,
        secret: res.secret,
      });
    },
  );

  app.post(
    "/v1/integrations/webhooks/endpoints/:id/deactivate",
    { preHandler: [requireAuth, requireWorkspacePermission("integration.lifecycle_webhook.manage")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const res = await deactivateWebhookEndpoint({
        teamId: ctx.teamId,
        endpointId: id,
        actorUserId: ctx.userId,
      });
      if (!res.ok) return reply.code(404).send({ denial: "NOT_FOUND" });
      await emitTenantAudit({
        action: "integration.lifecycle_webhook.deactivate",
        outcome: res.deactivated ? "success" : "no_op",
        sourceApp: "API",
        actorUserId: ctx.userId,
        workspaceId: ctx.teamId,
        resourceType: "lifecycle_webhook_endpoint",
        resourceId: id,
        actorAuthority: "ORG_ADMIN",
        previousState: res.previousState ?? null,
        requestedState: "DEACTIVATED",
        resultingState: "DEACTIVATED",
      });
      return reply.code(200).send({ ok: true });
    },
  );

  app.get(
    "/v1/integrations/webhooks/deliveries",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 VERTICAL C — authorization BEFORE the query. Delivery
      // history names external recipients, so it is gated on the integration
      // capability rather than bare authentication, and a cross-Organization
      // probe is concealed as 404 by `antiEnumeration`.
      const authorized = await authorizeOrFail(req, reply, {
        teamId: ctx.teamId,
        permission: "integration.webhook.manage",
        antiEnumeration: true,
      });
      if (!authorized) return reply;
      const q = z
        .object({
          packageId: z.string().uuid().optional(),
          cursor: z.string().uuid().optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
        })
        .parse(req.query ?? {});
      const page = await listDeliveryActivity({
        teamId: ctx.teamId,
        packageId: q.packageId,
        limit: q.limit,
        cursorId: q.cursor ?? null,
      });
      return reply
        .code(200)
        .send({ deliveries: page.deliveries, nextCursor: page.nextCursor });
    },
  );

  // Phase 4B Final Closure C4 — LifecycleWebhookDelivery observability.
  //
  //   GET  /v1/integrations/webhooks/lifecycle-deliveries
  //        Returns the 200 most recent LifecycleWebhookDelivery rows with
  //        extended observability fields: responseStatus, responseBodyExcerpt,
  //        attemptCount, nextAttemptAtUtc.
  //
  //   POST /v1/integrations/webhooks/lifecycle-deliveries/:id/replay
  //        Requires ORG_ADMIN. Resets state=PENDING + nextAttemptAtUtc=now +
  //        attemptCount=0 so the dispatcher picks it up on its next tick.
  //        Dead-lettered deliveries can be replayed this way.

  app.get(
    "/v1/integrations/webhooks/lifecycle-deliveries",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: delivery history is integration-owner data.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "integration.webhook.manage",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const rows = await prisma.lifecycleWebhookDelivery.findMany({
        where: { teamId: ctx.teamId },
        orderBy: { enqueuedAtUtc: "desc" },
        take: 200,
        select: {
          id: true,
          endpointId: true,
          eventKind: true,
          state: true,
          attemptCount: true,
          responseStatus: true,
          enqueuedAtUtc: true,
          lastAttemptAtUtc: true,
          deliveredAtUtc: true,
          deadLetteredAtUtc: true,
          nextAttemptAtUtc: true,
        },
      });
      return reply.code(200).send({
        deliveries: rows.map((r) => ({
          id: r.id,
          endpointId: r.endpointId,
          eventKind: r.eventKind,
          state: r.state,
          attemptCount: r.attemptCount,
          responseStatus: r.responseStatus,
          // PRO-061 — the receiver's body is never echoed to the tenant: a
          // destination could be made to answer with what the worker reached.
          // Rows written before the fix may still hold one; it is not read.
          responseBodyExcerpt: null,
          enqueuedAtUtc: r.enqueuedAtUtc.toISOString(),
          lastAttemptAtUtc: r.lastAttemptAtUtc?.toISOString() ?? null,
          deliveredAtUtc: r.deliveredAtUtc?.toISOString() ?? null,
          deadLetteredAtUtc: r.deadLetteredAtUtc?.toISOString() ?? null,
          nextAttemptAtUtc: r.nextAttemptAtUtc?.toISOString() ?? null,
        })),
      });
    },
  );

  app.post(
    "/v1/integrations/webhooks/lifecycle-deliveries/:id/replay",
    { preHandler: [requireAuth, requireWorkspacePermission("integration.lifecycle_webhook.manage")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

      const row = await prisma.lifecycleWebhookDelivery.findFirst({
        where: { id, teamId: ctx.teamId },
        select: { id: true, state: true, endpoint: { select: { id: true, state: true, createdByUserId: true } } },
      });
      if (!row) return reply.code(404).send({ denial: "NOT_FOUND" });

      // B7B-F05 (owner directive) — a replay is a MANUAL retry: new outbound
      // traffic the operator chooses to send, so it asks FEATURE_WEBHOOKS as
      // the endpoint create does. Already-ACTIVE endpoints of a workspace that
      // lost the entitlement keep their own scheduled deliveries (F-15).
      const replayEntitled = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_WEBHOOKS",
        actorUserId: ctx.userId,
      });
      if (!replayEntitled.ok) {
        return reply.code(403).send({ denial: "ENTITLEMENT_REQUIRED", key: "FEATURE_WEBHOOKS" });
      }
      // A deactivated endpoint (removed by an operator, or by workspace
      // closure / suspension) is not sent to; re-queueing to it would only
      // reset the delivery's history. Same answer as the integration retry.
      if (row.endpoint?.state !== "ACTIVE") {
        return reply.code(409).send({ denial: "ENDPOINT_INACTIVE" });
      }
      // NEW-RG-07-2 — a replay queues a delivery, so it asks the endpoint
      // creator's standing exactly as emitWebhookEvent does (the one shared
      // decision). LOST deactivates the endpoint, and the replay gets the
      // inactive endpoint's answer; an unresolved answer queues nothing and
      // ends nothing (503, retry later). Asked before the re-queue and the
      // quota unit, so a refusal changes neither.
      const creator = await lifecycleEndpointCreatorStanding({
        teamId: ctx.teamId,
        endpointId: row.endpoint.id,
        createdByUserId: row.endpoint.createdByUserId,
      });
      if (creator.verdict === "LOST") {
        return reply.code(409).send({ denial: "ENDPOINT_INACTIVE" });
      }
      if (creator.verdict !== "HOLDS") {
        return reply.code(503).send({ denial: "CREATOR_AUTHORITY_UNAVAILABLE" });
      }
      // WS-SCHED / PRO-G1Z-07 — only a SETTLED delivery is replayed. Resetting
      // a row the dispatcher holds (DISPATCHING) or has queued (PENDING /
      // RETRYING) let the next tick claim and POST it again while the first
      // attempt was still running. Conditional on the settled state, so a
      // concurrent claim and replay produce one send.
      //
      // PRO-BL2-04 — "unlimited manual replays": a replay is a delivery, so it
      // consumes one unit of QUOTA_WEBHOOK_DELIVERIES_PER_DAY. The unit is
      // spent in the SAME transaction, AFTER the conditional re-queue took
      // effect: a replay refused as in flight costs nothing, and a replay the
      // quota refuses re-queues nothing (the transaction rolls back).
      const replay = await prisma.$transaction(async (tx) => {
        const replayed = await tx.lifecycleWebhookDelivery.updateMany({
          where: { id, teamId: ctx.teamId, state: { in: ["FAILED", "DEAD_LETTERED", "DELIVERED"] } },
          data: {
            state: "PENDING",
            nextAttemptAtUtc: new Date(),
            attemptCount: 0,
            lastAttemptAtUtc: null,
            responseStatus: null,
            responseBodyPreview: null,
          },
        });
        if (replayed.count !== 1) return { outcome: "IN_FLIGHT" as const };
        const quota = await consumeQuotaEntitlement({
          prisma: tx as never,
          teamId: ctx.teamId,
          key: "QUOTA_WEBHOOK_DELIVERIES_PER_DAY",
        });
        if (!quota.ok) throw new ReplayQuotaExceeded(quota.limit);
        return { outcome: "REPLAYED" as const };
      }).catch((err: unknown) => {
        if (err instanceof ReplayQuotaExceeded) return { outcome: "QUOTA_EXCEEDED" as const, limit: err.limit };
        throw err;
      });
      if (replay.outcome === "QUOTA_EXCEEDED") {
        return reply.code(429).send({
          denial: "QUOTA_EXCEEDED",
          key: "QUOTA_WEBHOOK_DELIVERIES_PER_DAY",
          limit: replay.limit,
        });
      }
      if (replay.outcome === "IN_FLIGHT") {
        return reply.code(409).send({ denial: "DELIVERY_IN_FLIGHT", state: row.state });
      }
      // PRO-G1-08 — a replay re-sends workspace data to an external URL.
      void emitTenantAudit({
        action: "integration.lifecycle_webhook.delivery_replay",
        outcome: "success",
        sourceApp: "API",
        actorUserId: ctx.userId,
        workspaceId: ctx.teamId,
        resourceType: "lifecycle_webhook_delivery",
        resourceId: id,
        previousState: row.state ?? null,
        requestedState: "PENDING",
        resultingState: "PENDING",
      }).catch(() => null);
      return reply.code(200).send({ ok: true, replayedId: id });
    },
  );

  // =========================================================================
  // Retention policies
  // =========================================================================

  app.get(
    "/v1/lifecycle/retention/policies",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: retention policy read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "retention.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const [policies, posture] = await Promise.all([
        listRetentionPolicies({ teamId: ctx.teamId }),
        readRetentionPosture([ctx.teamId]),
      ]);
      // The other table's policies bind records too: the page says they exist.
      return reply.code(200).send({ policies, governancePolicyCount: posture.governancePolicyCount });
    },
  );

  app.post(
    "/v1/lifecycle/retention/policies",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("governance.retention_policy.manage"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const body = z
        .object({
          name: z.string().min(1).max(200),
          template: z.string().min(1).max(60),
          years: z.number().int().positive().optional(),
          scopeKind: z.enum(["WORKSPACE", "DEPARTMENT", "CASE"] as const),
          scopeTargetId: z.string().uuid().optional(),
          inheritsFromId: z.string().uuid().optional(),
          isOverride: z.boolean().optional(),
          exceptions: z.array(z.string().uuid()).optional(),
        })
        .parse(req.body);
      // B5B-F-301 (Free-user audit 0ea0) — the same Enterprise gate as the
      // other writer to this store (governance-lifecycle.routes.ts
      // denyIfTeamNotEnterprise): FREE.enterpriseFeatures.retentionPolicy is
      // false. A binding retention policy is not created by a Free account.
      if (await refuseUnlessEnterpriseRetention(reply, ctx.teamId)) return;
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "RETENTION_POLICY_UPDATE" })).refused) return;
      // B5B-F-301 remainder — the sibling writer's account step-up, its exact
      // contract (governance-lifecycle.routes.ts POST retention-policies):
      // purpose RETENTION_POLICY_UPDATE, the team as the resource on create.
      // Answered by the live web retention page and the setup wizard.
      const stepUp = await requireStepUpForSensitiveAction({
        req, reply,
        teamId: ctx.teamId,
        userId: ctx.userId,
        purpose: "RETENTION_POLICY_UPDATE",
        resourceKind: "evidence_retention_policy",
        resourceId: ctx.teamId,
      });
      if (stepUp.sent) return;
      const res = await createRetentionPolicy({
        teamId: ctx.teamId,
        name: body.name,
        template: body.template as never,
        years: body.years,
        scopeKind: body.scopeKind,
        scopeTargetId: body.scopeTargetId,
        inheritsFromId: body.inheritsFromId,
        isOverride: body.isOverride,
        exceptions: body.exceptions,
        createdByUserId: ctx.userId,
      });
      if (!res.ok) return reply.code(409).send({ denial: res.denial });
      return reply.code(201).send({ policyId: res.policyId });
    },
  );

  app.post(
    "/v1/lifecycle/retention/policies/:id/release",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("governance.retention_policy.manage"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      // B5B-F-301 — as the sibling writer gates its policy changes.
      if (await refuseUnlessEnterpriseRetention(reply, ctx.teamId)) return;
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "RETENTION_POLICY_UPDATE" })).refused) return;
      // B5B-F-301 remainder — as the sibling's transition: the policy is the resource.
      const stepUp = await requireStepUpForSensitiveAction({
        req, reply,
        teamId: ctx.teamId,
        userId: ctx.userId,
        purpose: "RETENTION_POLICY_UPDATE",
        resourceKind: "evidence_retention_policy",
        resourceId: id,
      });
      if (stepUp.sent) return;
      const res = await releaseRetentionPolicy({
        teamId: ctx.teamId,
        policyId: id,
        actorUserId: ctx.userId,
      });
      if (!res.ok) return reply.code(404).send({ denial: "NOT_FOUND" });
      return reply.code(200).send({ ok: true });
    },
  );

  app.get(
    "/v1/lifecycle/retention/upcoming-expirations",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: retention projection read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "retention.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      // B5B-F-305 (free-audit 0ea0): the sample names records; a record a
      // restricted case closes to the reader is neither named nor counted.
      const expirations = await computeUpcomingExpirations({
        teamId: ctx.teamId,
        closedEvidenceIds: (await hiddenRecordIdsInWorkspace(ctx.teamId, ctx.userId)).evidenceIds,
      });
      return reply.code(200).send({ expirations });
    },
  );

  // =========================================================================
  // Legal holds
  // =========================================================================

  app.get(
    "/v1/lifecycle/legal-holds",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 3 — canonical capability gate. `resolveWorkspace`
      // resolves the workspace but authorizes NOTHING. The retired
      // /v1/governance/legal-holds list enforced this same check through
      // `authorizeOrFail`, so it moves here with the surface rather than being
      // dropped: ACTIVE membership + parent-Organization lifecycle +
      // capability + fail-closed + anti-enumeration.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      /*
       * READING A HOLD IS NOT BUYING ONE (2026-09-08).
       *
       * This list used to require `FEATURE_LEGAL_HOLD`, which under the
       * contract-driven model would hide a workspace's own ACTIVE holds the
       * moment its contract lapsed, was suspended, or the term was withdrawn.
       * That is precisely backwards: the holds still exist, they still block
       * destruction, and the operator who has just been told they cannot
       * destroy a record needs to be able to see WHY.
       *
       * Commercial entitlement answers "may this workspace create a NEW
       * hold?". It does not answer "may this workspace see the holds it
       * already has?" — that is an authorization question, and
       * `governance.policy.read` above has already answered it. Nothing here
       * is enumerable across tenants: the read is workspace-scoped and the
       * capability check is anti-enumerating.
       *
       * ONE surface: every scope (evidence / case / workspace) from the ONE
       * authority, plus any legacy row the backfill has not converted yet so
       * no existing hold disappears from the operator's view.
       */
      const holds = await listLifecycleLegalHoldsLegacyShape({
        teamId: ctx.teamId,
        hidden: await hiddenRecordIdsInWorkspace(ctx.teamId, ctx.userId),
      });
      return reply.code(200).send({ holds });
    },
  );

  app.post(
    "/v1/lifecycle/legal-holds",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("governance.legal_hold.manage"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 3 — the delegated-tier preHandler above restricts WHO
      // may reach this route; it does not check the legal-hold capability on
      // THIS workspace. The retired /v1/governance/legal-holds placement
      // gated on `governance.legal_hold.manage`, so that check moves here.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.legal_hold.manage",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }

      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_LEGAL_HOLD",
      });
      if (!featureOk.ok) {
        return reply.code(403).send({ denial: "ENTITLEMENT_REQUIRED", key: "FEATURE_LEGAL_HOLD" });
      }

      /*
       * THE NUMERIC LEGAL-HOLD CEILING IS GONE (2026-09-08).
       *
       * `LEGAL_HOLD_MAX_ACTIVE` gated this route against numbers nobody sold:
       * an unprovisioned default of 0, 25 on the INVESTIGATIONS product line,
       * 1000 on ENTERPRISE. None of the three is a contract term, and no
       * Enterprise agreement in this repository states how many holds it
       * bought — so the gate refused or permitted on invented figures, and its
       * default of 0 would have refused every workspace the contract had just
       * entitled.
       *
       * Legal Hold admission is a capability question, not a quantity one:
       * `FEATURE_LEGAL_HOLD` above resolves it from plan + Enterprise
       * contract, and that is the whole commercial answer. If a contracted
       * ceiling is ever sold, it belongs on the contract beside the seat and
       * storage terms, and it will arrive through the same resolver rather
       * than as a catalog constant.
       */

      const body = z
        .object({
          kind: z.enum(LEGAL_HOLD_KINDS),
          scopeTargetId: z.string().uuid().nullable().optional(),
          name: z.string().min(1).max(200),
          reason: z.string().min(1).max(600),
          expiresAtUtc: z.string().datetime().nullable().optional(),
        })
        .parse(req.body);

      // GOV-017 — a record or case closed to the caller is, to them, not a
      // target in this workspace. Before the step-up: nobody re-authenticates
      // for a hold that is going to be refused.
      if (
        body.scopeTargetId &&
        ((body.kind === "EVIDENCE" && (await evidenceClosedTo(body.scopeTargetId, ctx.userId))) ||
          (body.kind === "CASE" && (await caseClosedTo(body.scopeTargetId, ctx.userId))))
      ) {
        return reply.code(409).send({ denial: "TARGET_NOT_IN_WORKSPACE" });
      }

      // Phase 3 blocker closure — this lifecycle route is the canonical
      // Legal Hold CREATE path used by the enterprise UI. Placing a hold
      // is a sensitive custody action (LEGAL_HOLD_PLACE is in the MFA
      // force-list), so it must require step-up re-proof when org policy
      // demands it — matching the governance PLACE/RELEASE gates. Additive
      // guard; runs BEFORE createLegalHold; no hold/custody logic changed.
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "LEGAL_HOLD_PLACE" })).refused) return;
      const stepUpGate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: ctx.teamId,
        userId: ctx.userId,
        purpose: "LEGAL_HOLD_PLACE",
        resourceKind: "evidence_legal_hold",
        resourceId: body.scopeTargetId ?? null,
      });
      if (stepUpGate.sent) return;

      // Map the legacy `kind` vocabulary onto canonical scope. ORGANIZATION
      // and WORKSPACE both mean "every record in this workspace" — the
      // organization binding is carried by the hold's organizationId, which
      // the canonical service resolves from the workspace.
      const scope =
        body.kind === "EVIDENCE"
          ? "EVIDENCE"
          : body.kind === "CASE"
            ? "CASE"
            : "WORKSPACE";
      try {
        const hold = await placeCanonicalLegalHold({
          teamId: ctx.teamId,
          scope,
          evidenceId: scope === "EVIDENCE" ? (body.scopeTargetId ?? null) : null,
          caseId: scope === "CASE" ? (body.scopeTargetId ?? null) : null,
          actorUserId: ctx.userId,
          title: body.name,
          reason: body.reason,
          expiresAtUtc: body.expiresAtUtc ? new Date(body.expiresAtUtc) : null,
        });
        return reply.code(201).send({
          holdId: hold.id,
          // GOV-013 — anything this hold arrived too late to protect, by name.
          alreadyCommittedToDestruction: await listRecordsCommittedToDestruction(hold),
        });
      } catch (err) {
        if (err instanceof LegalHoldError) {
          return reply.code(err.statusCode === 404 ? 409 : err.statusCode).send({
            denial:
              err.code === "scope_target_required"
                ? "SCOPE_TARGET_REQUIRED"
                : err.code === "target_not_in_workspace"
                  ? "TARGET_NOT_IN_WORKSPACE"
                  : err.code.toUpperCase(),
          });
        }
        throw err;
      }
    },
  );

  app.post(
    "/v1/lifecycle/legal-holds/:id/release",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("governance.legal_hold.manage"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 3 — same canonical capability gate as placement. The
      // retired /v1/governance/legal-holds/:id/release enforced it; releasing
      // a preservation control must not be reachable on a weaker check than
      // placing one.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.legal_hold.manage",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const body = z
        .object({
          reason: z.string().min(1).max(600).optional(),
          // CLUSTER 8 — release note and optimistic concurrency apply to EVERY
          // scope, not just the case-scoped surface that used to enforce them.
          releaseNote: z.string().min(1).max(4000).optional(),
          expectedVersion: z.number().int().min(1).optional(),
        })
        .parse(req.body ?? {});
      if (await legalHoldClosedTo(id, ctx.teamId, ctx.userId)) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }

      // GOV-011 — refused before step-up is offered, by the second person's
      // recorded approval and nothing the caller can say about itself.
      const refusal = await legalHoldReleaseRefusal({
        teamId: ctx.teamId,
        holdId: id,
        actorUserId: ctx.userId,
      });
      if (refusal) return reply.code(403).send({ denial: refusal.toUpperCase() });

      // CLUSTER 8 — releasing a hold is a sensitive custody action.
      // LEGAL_HOLD_RELEASE is in the MFA force-list and the sibling
      // governance route already gated on it; this route did not.
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "LEGAL_HOLD_RELEASE" })).refused) return;
      const stepUpGate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: ctx.teamId,
        userId: ctx.userId,
        purpose: "LEGAL_HOLD_RELEASE",
        resourceKind: "evidence_legal_hold",
        resourceId: id,
      });
      if (stepUpGate.sent) return;

      try {
        await releaseLegalHoldAnyStore({
          teamId: ctx.teamId,
          holdId: id,
          actorUserId: ctx.userId,
          releaseNote: body.releaseNote ?? body.reason ?? "Released by operator.",
          expectedVersion: body.expectedVersion ?? null,
        });
        return reply.code(200).send({ ok: true });
      } catch (err) {
        if (err instanceof LegalHoldError) {
          return reply.code(err.statusCode).send({
            denial:
              err.code === "hold_not_found"
                ? "NOT_FOUND"
                : err.code.toUpperCase(),
          });
        }
        throw err;
      }
    },
  );

  // GOV-011 — a hold under release approval: one person asks, a second approves.
  app.post(
    "/v1/lifecycle/legal-holds/:id/release-request",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.legal_hold.manage",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const body = z.object({ note: z.string().min(1).max(4000) }).parse(req.body ?? {});
      if (await legalHoldClosedTo(id, ctx.teamId, ctx.userId)) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "LEGAL_HOLD_RELEASE" })).refused) return;
      try {
        const hold = await requestLegalHoldRelease({
          teamId: ctx.teamId,
          holdId: id,
          actorUserId: ctx.userId,
          note: body.note,
        });
        return reply.code(200).send({ hold: projectCanonicalLegalHold(hold) });
      } catch (err) {
        if (err instanceof LegalHoldError) {
          return reply.code(err.statusCode).send({
            denial: err.code === "hold_not_found" ? "NOT_FOUND" : err.code.toUpperCase(),
          });
        }
        throw err;
      }
    },
  );

  app.post(
    "/v1/lifecycle/legal-holds/:id/release-approval",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.legal_hold.manage",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (await legalHoldClosedTo(id, ctx.teamId, ctx.userId)) {
        return reply.code(404).send({ denial: "NOT_FOUND" });
      }
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "LEGAL_HOLD_RELEASE" })).refused) return;
      const stepUpGate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: ctx.teamId,
        userId: ctx.userId,
        purpose: "LEGAL_HOLD_RELEASE",
        resourceKind: "evidence_legal_hold",
        resourceId: id,
      });
      if (stepUpGate.sent) return;
      try {
        const hold = await approveLegalHoldRelease({
          teamId: ctx.teamId,
          holdId: id,
          actorUserId: ctx.userId,
        });
        return reply.code(200).send({ hold: projectCanonicalLegalHold(hold) });
      } catch (err) {
        if (err instanceof LegalHoldError) {
          return reply.code(err.statusCode).send({
            denial: err.code === "hold_not_found" ? "NOT_FOUND" : err.code.toUpperCase(),
          });
        }
        throw err;
      }
    },
  );

  // =========================================================================
  // Archive tier
  // =========================================================================

  app.get(
    "/v1/lifecycle/archive/transitions",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: archive lifecycle read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_ARCHIVE_TIERS",
        record: false, // PRO-BL2-08 — a read is not a violation attempt
      });
      if (!featureOk.ok) {
        return reply.code(403).send({ denial: "ENTITLEMENT_REQUIRED", key: "FEATURE_ARCHIVE_TIERS" });
      }
      // B5B-F-305: a transition names its record and reason.
      const transitions = await listArchiveTransitions({
        teamId: ctx.teamId,
        closedEvidenceIds: (await hiddenRecordIdsInWorkspace(ctx.teamId, ctx.userId)).evidenceIds,
      });
      return reply.code(200).send({ transitions });
    },
  );

  app.post(
    "/v1/lifecycle/archive/transition",
    { preHandler: [requireAuth, requireWorkspacePermission("governance.archive.transition")] },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const body = z
        .object({
          evidenceId: z.string().uuid(),
          toTier: z.string().min(1).max(60),
          reason: z.string().min(1).max(600).optional(),
        })
        .parse(req.body);
      // B5B-F-300 (Free-user audit 0ea0) — the write asks the same commercial
      // question as its sibling list route: archive tiers are an entitlement
      // (FEATURE_ARCHIVE_TIERS, not granted to an unprovisioned workspace),
      // not a role permission every personal OWNER holds. Refused before any
      // row or storage call.
      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_ARCHIVE_TIERS",
      });
      if (!featureOk.ok) {
        return reply.code(403).send({ denial: "ENTITLEMENT_REQUIRED", key: "FEATURE_ARCHIVE_TIERS" });
      }
      // GOV-017 — a record a restricted case closes to the caller is, to
      // them, not a target in this workspace (as on legal holds).
      if (await evidenceClosedTo(body.evidenceId, ctx.userId)) {
        return reply.code(409).send({ denial: "TARGET_NOT_IN_WORKSPACE" });
      }
      try {
        const res = await transitionEvidenceTier({
          teamId: ctx.teamId,
          evidenceId: body.evidenceId,
          toTier: body.toTier as never,
          reason: body.reason ?? null,
          initiatedByUserId: ctx.userId,
        });
        return reply.code(200).send({ transitionId: res.transitionId, costEstimateUsdMicros: res.costEstimateUsdMicros });
      } catch (err) {
        // Bounded denials only: an ArchiveTierError carries its own code; any
        // other failure (a storage call) never returns its raw message.
        if (err instanceof ArchiveTierError) {
          return reply.code(409).send({ denial: err.code });
        }
        req.log?.warn?.({ errName: err instanceof Error ? err.name : "unknown" }, "lifecycle.archive_transition_failed");
        return reply.code(409).send({ denial: "TRANSITION_FAILED" });
      }
    },
  );

  app.get(
    "/v1/lifecycle/archive/costs",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: archive cost read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const costs = await projectArchiveCostsByTier({ teamId: ctx.teamId });
      return reply.code(200).send({ costs });
    },
  );

  // =========================================================================
  // Destruction governance
  // =========================================================================

  app.get(
    "/v1/lifecycle/destruction/requests",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: destruction governance read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const featureOk = await assertFeatureEntitlement({
        teamId: ctx.teamId,
        key: "FEATURE_DESTRUCTION_GOVERNANCE",
        record: false, // PRO-BL2-08 — a read is not a violation attempt
      });
      if (!featureOk.ok) {
        return reply.code(403).send({ denial: "ENTITLEMENT_REQUIRED", key: "FEATURE_DESTRUCTION_GOVERNANCE" });
      }
      const requests = await listDestructionRequests({
        teamId: ctx.teamId,
        closedEvidenceIds: (await hiddenRecordIdsInWorkspace(ctx.teamId, ctx.userId)).evidenceIds,
      });
      return reply.code(200).send({ requests });
    },
  );

  app.get(
    "/v1/lifecycle/destruction/eligible-approvers",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("governance.destruction.request"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      if (await denyWithoutDestructionGovernance(reply, ctx.teamId)) return reply;
      const approvers = await listEligibleDestructionApprovers({
        teamId: ctx.teamId,
        requesterUserId: ctx.userId,
      });
      return reply.code(200).send({ approvers });
    },
  );

  app.post(
    "/v1/lifecycle/destruction/requests",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("governance.destruction.request"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const body = z
        .object({
          evidenceIds: z.array(z.string().uuid()).min(1).max(500),
          reason: z.string().min(1).max(600),
          policyRef: z.string().max(200).nullable().optional(),
          requiredApproverUserIds: z.array(z.string().uuid()).min(1),
        })
        .parse(req.body);
      if (await denyWithoutDestructionGovernance(reply, ctx.teamId)) return reply;
      // RG-20 / IDENT-019 (matrix review NEW-RG-20-1) — a quarantined session
      // keeps its reads and loses every governance transition: opening a
      // destruction request is one.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "WORKSPACE_GOVERNANCE_UPDATE" })).refused) return reply;
      // GOV-017 — the same answer as a record this workspace does not hold.
      for (const evidenceId of body.evidenceIds) {
        if (await evidenceClosedTo(evidenceId, ctx.userId)) {
          return reply.code(404).send({
            error: { code: "DESTRUCTION_EVIDENCE_NOT_FOUND", message: "At least one record in this request does not exist in this workspace." },
          });
        }
      }
      try {
        const res = await createDestructionRequest({
          teamId: ctx.teamId,
          evidenceIds: body.evidenceIds,
          reason: body.reason,
          policyRef: body.policyRef ?? null,
          requestedByUserId: ctx.userId,
          requiredApproverUserIds: body.requiredApproverUserIds,
        });
        if (!res.ok) return reply.code(409).send({ denial: res.denial, holdIds: res.holdIds ?? [] });
        return reply.code(201).send({ requestId: res.requestId });
      } catch (err) {
        return sendDestructionRefusal(reply, err);
      }
    },
  );

  app.post(
    "/v1/lifecycle/destruction/requests/:id/approve",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("governance.destruction.approve"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (await destructionRequestClosedTo(id, ctx.teamId, ctx.userId)) {
        return reply.code(404).send({ error: { code: "DESTRUCTION_REQUEST_NOT_FOUND", message: "Destruction request not found." } });
      }
      if (await denyWithoutDestructionGovernance(reply, ctx.teamId)) return reply;
      try {
        await assertDestructionRequestActionable({
          teamId: ctx.teamId,
          requestId: id,
          action: "APPROVE",
          actorUserId: ctx.userId,
        });
        // SEC-03 — approving destruction needs a fresh factor, on this path too.
        const gate = await requireStepUpForSensitiveAction({
          req,
          reply,
          teamId: ctx.teamId,
          userId: ctx.userId,
          purpose: "EVIDENCE_DESTRUCTION_APPROVE",
          resourceKind: "destruction_request",
          resourceId: id,
        });
        if (gate.sent) return reply;
        const res = await recordApproval({
          teamId: ctx.teamId,
          requestId: id,
          approverUserId: ctx.userId,
        });
        return reply.code(200).send({ ok: res.ok, state: res.state, allApproved: res.allApproved });
      } catch (err) {
        return sendDestructionRefusal(reply, err);
      }
    },
  );

  app.post(
    "/v1/lifecycle/destruction/requests/:id/reject",
    {
      preHandler: [
        requireAuth,
        // GOV-003 — rejecting is a decision on the request, so it takes the
        // decider's permission, not the requester's.
        requireWorkspacePermission("governance.destruction.approve"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (await destructionRequestClosedTo(id, ctx.teamId, ctx.userId)) {
        return reply.code(404).send({ error: { code: "DESTRUCTION_REQUEST_NOT_FOUND", message: "Destruction request not found." } });
      }
      const body = z
        .object({ reason: z.string().min(1).max(600) })
        .parse(req.body ?? { reason: "rejected" });
      if (await denyWithoutDestructionGovernance(reply, ctx.teamId)) return reply;
      // RG-20 / IDENT-019 (matrix review NEW-RG-20-1) — rejecting is a
      // governance decision; a quarantined session does not make it.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: ctx.teamId, userId: ctx.userId, action: "WORKSPACE_GOVERNANCE_UPDATE" })).refused) return reply;
      const res = await rejectDestructionRequest({
        teamId: ctx.teamId,
        requestId: id,
        rejectorUserId: ctx.userId,
        reason: body.reason,
      });
      if (!res.ok) return reply.code(404).send({ denial: "NOT_FOUND" });
      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    "/v1/lifecycle/destruction/requests/:id/execute",
    {
      preHandler: [requireAuth, requireWorkspacePermission("governance.destruction.execute")],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (await destructionRequestClosedTo(id, ctx.teamId, ctx.userId)) {
        return reply.code(404).send({ error: { code: "DESTRUCTION_REQUEST_NOT_FOUND", message: "Destruction request not found." } });
      }
      if (await denyWithoutDestructionGovernance(reply, ctx.teamId)) return reply;
      try {
        await assertDestructionRequestActionable({
          teamId: ctx.teamId,
          requestId: id,
          action: "EXECUTE",
          actorUserId: ctx.userId,
        });
        const gate = await requireStepUpForSensitiveAction({
          req,
          reply,
          teamId: ctx.teamId,
          userId: ctx.userId,
          purpose: "EVIDENCE_DESTRUCTION_EXECUTE",
          resourceKind: "destruction_request",
          resourceId: id,
        });
        if (gate.sent) return reply;
        const res = await executeDestruction({
          teamId: ctx.teamId,
          requestId: id,
          executorUserId: ctx.userId,
        });
        return reply.code(200).send({ ok: true, certificateId: res.certificateId });
      } catch (err) {
        // D63 — a bounded refusal keeps this page's `denial` shape; anything
        // else is a real fault and reaches the central handler as one (the
        // service has already marked the request FAILED). The raw internal
        // message never crosses the wire.
        return sendDestructionRefusal(reply, err);
      }
    },
  );

  app.get(
    "/v1/lifecycle/destruction/requests/:id/certificate",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: destruction certificate read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (await destructionRequestClosedTo(id, ctx.teamId, ctx.userId)) {
        return reply.code(404).send({ error: { code: "DESTRUCTION_REQUEST_NOT_FOUND", message: "Destruction request not found." } });
      }
      const cert = await getDestructionCertificate({
        teamId: ctx.teamId,
        requestId: id,
      });
      if (!cert) return reply.code(404).send({ denial: "NOT_FOUND" });
      return reply.code(200).send({ certificate: cert });
    },
  );

  app.get(
    "/v1/lifecycle/destruction/requests/:id/certificate.json",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: destruction certificate read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      if (await destructionRequestClosedTo(id, ctx.teamId, ctx.userId)) {
        return reply.code(404).send({ error: { code: "DESTRUCTION_REQUEST_NOT_FOUND", message: "Destruction request not found." } });
      }
      const res = await getDestructionCertificateArtifact({
        teamId: ctx.teamId,
        requestId: id,
      });
      if (!res.ok) {
        return reply.code(res.denial === "NOT_FOUND" ? 404 : 503).send({ denial: res.denial });
      }
      void reply.header("Content-Type", "application/json");
      void reply.header(
        "Content-Disposition",
        `attachment; filename="destruction-cert-${id}.json"`,
      );
      if (res.sha256) void reply.header("X-Proovra-Certificate-Sha256", res.sha256);
      return reply.code(200).send(res.bytes);
    },
  );


  // =========================================================================
  // Lifecycle dashboard + VP preview
  // =========================================================================

  app.get(
    "/v1/lifecycle/dashboard",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: destruction certificate read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }
      // Evidence Lifecycle REAL FIX — the wholesale FEATURE_LIFECYCLE_DASHBOARD
      // 403 gate was wrong. The dashboard is the INDEX page of the console
      // and must always be reachable so the operator can see what they have.
      // Per-section entitlement gating already lives on the sub-routes (legal
      // holds, archive, destruction, chain transfers all have their own
      // FEATURE_* checks) AND on the `capabilities` field in the dashboard
      // response itself. The previous gate produced 403 → frontend "Unable to
      // load lifecycle dashboard" red error for every workspace that never
      // had the placeholder FEATURE_LIFECYCLE_DASHBOARD entitlement seeded.
      // We surface entitlement state via the existing capabilities chip
      // mechanism instead of failing the whole page.
      let entitlementMissing = false;
      try {
        const feOk = await assertFeatureEntitlement({
          prisma,
          teamId: ctx.teamId,
          key: "FEATURE_LIFECYCLE_DASHBOARD",
          actorUserId: ctx.userId,
          // PRO-BL2-08 — the dashboard is served either way; a read writes nothing.
          record: false,
        });
        entitlementMissing = !feOk.ok;
      } catch {
        // Engine failure must not break the route — leave the flag false
        // so the user sees the console even if the gate engine is down.
      }
      // Evidence Lifecycle Final Fix — the projector may throw on a
      // freshly-bootstrapped workspace (no events, no entitlement rows)
      // OR when a Prisma schema column is in flight to production.
      // Both cases used to surface as "Unable to load lifecycle dashboard"
      // because the frontend interpreted a 5xx body as an unexpected
      // shape. Tolerate both by returning a fully-typed empty projection
      // and a `degraded: true` flag so the UI can label the state instead
      // of erroring out. Real failures (e.g. authentication) still raise
      // — only DATA-projection failures are converted to a degraded read.
      let dashboard: Awaited<ReturnType<typeof projectLifecycleDashboard>> & {
        degraded?: boolean;
        degradedReason?: string;
      };
      try {
        dashboard = await projectLifecycleDashboard({ teamId: ctx.teamId });
      } catch (err) {
        req.log?.warn?.(
          { err: err instanceof Error ? err.message : "dashboard_projection_failed" },
          "lifecycle_dashboard_projection_failed",
        );
        dashboard = {
          retention: {},
          legalHolds: {},
          archive: {},
          destruction: {},
          upcomingExpirations: {},
          violations: {
            totalLegalHoldViolations: 0,
            totalRetentionViolations: 0,
            byCode: {
              POLICY_VIOLATION_ENTITLEMENT: 0,
              POLICY_VIOLATION_LEGAL_HOLD: 0,
              POLICY_VIOLATION_RETENTION: 0,
              POLICY_VIOLATION_QUOTA: 0,
            },
            totalBounded: 0,
          },
          degraded: true,
          degradedReason:
            "Lifecycle activity projection is temporarily unavailable. Counts will populate once it recovers.",
        } as never;
      }
      // Lifecycle Consolidation — attach per-team capability enforcement status.
      // Additive: failure to compute MUST NOT break the dashboard envelope; the
      // frontend tolerates absence (capabilities is optional in the shared type).
      try {
        const capabilities = await computeLifecycleCapabilityStatus({
          prisma,
          teamId: ctx.teamId,
        });
        (dashboard as { capabilities?: typeof capabilities }).capabilities = capabilities;
      } catch (err) {
        req.log?.warn?.(
          { err: err instanceof Error ? err.message : "capability_status_failed" },
          "lifecycle_capability_status_compute_failed",
        );
      }
      // Surface dashboard entitlement state inside the envelope so the UI
      // can show a soft "upgrade to enable advanced metrics" callout
      // WITHOUT failing the whole page. This is the right granularity:
      // the index page always renders; specific paid features advertise
      // their gated status non-destructively.
      (dashboard as { entitlementMissing?: boolean }).entitlementMissing =
        entitlementMissing;
      return reply.code(200).send({ dashboard });
    },
  );

  app.get(
    "/v1/lifecycle/verification-package/preview",
    {
      preHandler: [
        requireAuth,
        requireWorkspacePermission("audit.lifecycle_package.preview"),
      ],
    },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      const q = z
        .object({
          kind: z.enum(VERIFICATION_PACKAGE_LIFECYCLE_PREVIEW_KINDS),
        })
        .parse(req.query ?? {});
      const manifest = await buildLifecyclePackagePreview({
        teamId: ctx.teamId,
        kind: q.kind,
      });
      return reply.code(200).send({ kind: q.kind, manifest });
    },
  );

  // =========================================================================
  // Phase 4B Final Closure C7 — Policy violation observability
  // =========================================================================

  // GET /v1/lifecycle/violations
  // Returns the most recent POLICY_VIOLATION_* events (cap 200) with
  // optional ?kind= and ?since= filters. Bounded codes only.
  app.get(
    "/v1/lifecycle/violations",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: policy violation read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }

      const q = z
        .object({
          kind: z
            .enum(POLICY_VIOLATION_CODES as unknown as [string, ...string[]])
            .optional(),
          since: z.string().datetime().optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
        })
        .parse(req.query ?? {});

      // B5B-F-305: a violation names a record and a case.
      const violations = await listPolicyViolations({
        teamId: ctx.teamId,
        kind: q.kind as PolicyViolationCode | undefined,
        since: q.since ? new Date(q.since) : undefined,
        limit: q.limit,
        hidden: await hiddenRecordIdsInWorkspace(ctx.teamId, ctx.userId),
      });

      return reply.code(200).send({ violations });
    },
  );

  // GET /v1/lifecycle/violations/counts
  // Returns aggregated per-code counts for the last 30 days (or ?since=).
  app.get(
    "/v1/lifecycle/violations/counts",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ctx = await resolveWorkspace(req, reply);
      if (!ctx) return reply;
      // PHASE 12 POINT 4 — canonical capability gate: policy violation read.
      if (
        !(await authorizeOrFail(req, reply, {
          teamId: ctx.teamId,
          permission: "governance.policy.read",
          antiEnumeration: true,
        }))
      ) {
        return reply;
      }

      const q = z
        .object({
          since: z.string().datetime().optional(),
        })
        .parse(req.query ?? {});

      const counts = await countPolicyViolations({
        teamId: ctx.teamId,
        since: q.since ? new Date(q.since) : undefined,
      });

      return reply.code(200).send({ counts });
    },
  );
}
