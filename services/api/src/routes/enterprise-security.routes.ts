/**
 * PHASE 10 §10.4/§10.6/§10.8 (2026-07-23) — authorized production routes for
 * advanced enterprise identity. Every route goes through canonical
 * authorization (`authorizeOrFail`, `identity.org_policy.*`) + step-up for
 * high-risk changes, and calls ONLY the canonical services (no direct
 * membership/lifecycle/policy writes here).
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { platformSessionCurrentlyVerified } from "../middleware/require-platform-admin.js";

import { authorizeOrFail } from "../middleware/authorize.js";
import { authorizeWithEmergencyOverlay } from "../middleware/authorize-emergency.js";
import { requireAuth } from "../middleware/auth.js";
// PHASE 12B C10 — Support Access / Break-Glass are INTERNAL STAFF capabilities.
// Platform-staff status is resolved from persistence, never from a request field.
import { isPlatformAdmin } from "../services/platform-admin.service.js";
// PHASE 10 HARDENING FIX 1 (2026-07-23) — the support-context token must be
// bound to the EXACT authenticated session minting it.
import { getAuthSessionId, getAuthUserId } from "../auth.js";
import { prisma } from "../db.js";
import {
  checkOrgAccess,
  orgAccessDenial,
} from "../services/organization/org-access.js";
import { requireStepUpForSensitiveAction } from "../services/identity-security/step-up-middleware.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { assertLimiterAvailable } from "../http/limiter-unavailable.js";
import { getMfaPolicy } from "../services/identity-security/mfa-policy.service.js";
import {
  resolveOrgPolicyByOrgId,
  applySecurityPolicyPatch,
  classifyPolicyEditUnderMandatorySso,
  checkHighSecurityReadiness,
  activateHighSecurityMode,
  orgCanonicalTeamId,
} from "../services/identity/org-security-policy.service.js";
import {
  activateBreakGlass,
  revokeBreakGlass,
} from "../services/identity/break-glass.service.js";
import {
  recordEmergencyEscalation,
  startSupportAccess,
  revokeSupportAccess,
} from "../services/identity/support-access.service.js";
import {
  EMERGENCY_ESCALATION_REASON_MIN,
  EMERGENCY_ESCALATION_STEP_UP_RESOURCE,
  EMERGENCY_MAX_DURATION_MS,
  EMERGENCY_MIN_DURATION_MS,
  EMERGENCY_START_STEP_UP_RESOURCE,
} from "../services/identity/support-access-emergency-policy.js";
import { emergencyOrgRevoke } from "../services/access-control/session-quarantine.service.js";
import { liveWorkspaceWhere } from "@proovra/shared-runtime";
// PHASE 10 CLOSURE FIX 1 (2026-07-23) — server-authoritative support-context
// entry. Reads-only: re-validates the caller's grant against the DB, then
// mints the opaque signed token the canonical authorize path verifies.
import {
  recordSupportContextEntry,
  validateGrantForSupportContextEntry,
} from "../services/identity/support-runtime.service.js";
import {
  approveSupportAccessRequest,
  preflightSupportApproval,
  supportApprovalStepUpWorkspace,
  denySupportAccessRequest,
  effectiveSupportStatus,
  listSupportAccessForCustomer,
  notifyCustomerOfEmergencySupportAccess,
  requestSupportAccess,
  revokeSupportAccessAsCustomer,
  sweepExpiredSupportAccess,
  withdrawSupportAccessRequest,
  SUPPORT_ACCESS_MAX_DURATION_SECONDS,
  SUPPORT_ACCESS_MIN_DURATION_SECONDS,
} from "../services/identity/support-access-request.service.js";
import {
  signSupportContextToken,
  SUPPORT_CONTEXT_TOKEN_TTL_SECONDS,
} from "../services/identity/support-context-token.service.js";

function ip(req: FastifyRequest): string | null {
  return (req.ip as string | undefined) ?? null;
}

// PHASE 12 CORRECTION 1 (2026-07-28) — OrganizationSecurityPolicy is keyed and
// resolved by the AUTHORITATIVE organizationId. The public route no longer
// accepts a teamId compatibility shape; org-admin authorization + the org-keyed
// canonical service are the single authority. Every workspace in the org shares
// the ONE policy.
const OrgQuery = z.object({ organizationId: z.string().uuid() });
const PatchBody = z.object({
  organizationId: z.string().uuid(),
  // Optimistic concurrency — the client sends the version it read; a stale value
  // is rejected 409 with ZERO mutation.
  expectedPolicyVersion: z.number().int().nonnegative().optional(),
  ssoRequired: z.boolean().optional(),
  managedIdentityRequired: z.boolean().optional(),
  noPersonalSpace: z.boolean().optional(),
  maxSessionAgeSeconds: z.number().int().positive().max(86_400).nullable().optional(),
  idleTimeoutSeconds: z.number().int().positive().max(86_400).nullable().optional(),
  concurrentSessionLimit: z.number().int().positive().max(1000).nullable().optional(),
  stepUpIntervalSeconds: z.number().int().positive().max(86_400).nullable().optional(),
  allowedAuthMethods: z.array(z.enum(["PASSWORD", "OAUTH", "SSO"])).optional(),
  // PHASE 12B WAVE 1.2 — fields folded from the DELETED legacy
  // PUT /v1/identity/policy writer. One versioned, step-up-gated authority.
  mfaRequiredFlag: z.boolean().optional(),
  allowedEmailDomains: z.array(z.string().min(1).max(253)).max(100).optional(),
  restrictedIpRanges: z.array(z.string().min(1).max(64)).max(100).optional(),
  reviewerSessionTimeoutSeconds: z.number().int().positive().max(86_400).nullable().optional(),
  contributorSessionTimeoutSeconds: z.number().int().positive().max(86_400).nullable().optional(),
  ssoReadyFlag: z.boolean().optional(),
  scimReadyFlag: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
  // 2026-10-28 — step-up assurance (the authenticator ladder's Organization
  // knobs), on the ONE policy row through this ONE versioned, step-up-gated
  // writer.
  stepUpAssurance: z.enum(["STANDARD", "PHISHING_RESISTANT"]).optional(),
  stepUpSmsAllowed: z.boolean().optional(),
  idpStepUpAcceptedContexts: z
    .array(z.string().trim().min(1).max(256))
    .max(16)
    .optional(),
  idpStepUpMaxAgeSeconds: z.number().int().min(30).max(3600).optional(),
});

/**
 * Org-admin authorization for the OrganizationSecurityPolicy surface. Uses the
 * canonical org-access check (ORG_ADMIN+). PV-ORG-001: a non-member and an
 * unknown org both yield the same 404; an ACTIVE member without the role gets
 * 403. Returns the actor id.
 */
async function requireOrgPolicyAdmin(
  req: FastifyRequest,
  reply: FastifyReply,
  organizationId: string,
): Promise<{ actorUserId: string } | null> {
  const actorUserId = getAuthUserId(req);
  const access = await checkOrgAccess(prisma, { orgId: organizationId, userId: actorUserId, minRole: "ORG_ADMIN" });
  if (access.kind !== "ok") {
    const denial = orgAccessDenial(access);
    await reply.code(denial.status).send(denial.body);
    return null;
  }
  return { actorUserId };
}

/**
 * PHASE 12B C10 — PLATFORM-STAFF gate for Support Access and Break-Glass.
 *
 * These are restricted INTERNAL STAFF capabilities, not ordinary
 * Organization-admin features. Before this change the whole family gated on
 * `identity.org_policy.manage` — a CUSTOMER capability. Any org admin holding
 * it in their own workspace could mint a support-access grant over their own
 * Organization, or activate break-glass, purely by calling the API: the
 * "support actor is a distinct identity" invariant the schema comment asserts
 * was not actually enforced at the authorization layer.
 *
 * The gate is now: platform staff (`isPlatformAdmin`) AND, for the routes that
 * still need a workspace anchor, the canonical `authorizeOrFail` chain. Staff
 * status is resolved from the persisted `User.platformRole` / the env allowlist
 * — never from a request field, and (since ADM-001, 2026-08-27) never from the
 * JWT `role` claim either: that claim is a login-time snapshot with a 30-day
 * lifetime, so a withdrawn grant would otherwise have kept minting support
 * grants over customer organizations for a month. `isPlatformAdmin` re-reads
 * the authoritative row on every request and fails closed.
 *
 * Denial is a flat 404 so a customer admin probing these paths cannot even
 * learn that the support surface exists.
 */
async function requirePlatformStaff(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<{ actorUserId: string } | null> {
  const actorUserId = getAuthUserId(req);
  const role =
    (req.user as { platformRole?: string | null; role?: string | null } | undefined)
      ?.platformRole ??
    (req.user as { role?: string | null } | undefined)?.role ??
    null;
  // AUD-0021 — staff authority also requires a session with a verified second factor.
  const staff = (await isPlatformAdmin(actorUserId, role)) && (await platformSessionCurrentlyVerified(req));
  if (!staff) {
    await reply.code(404).send({ error: { code: "NOT_FOUND" } });
    return null;
  }
  return { actorUserId };
}

/**
 * PHASE 12B C10 — secret-free projection of a support-access grant. Never
 * includes the support-context token, the signing material, or any customer
 * payload; only the dual identity (support actor + customer Organization), the
 * bounded scope, the reason, and the lifecycle timestamps an auditor needs.
 */
function projectSupportGrant(row: {
  id: string;
  supportUserId: string;
  organizationId: string;
  teamId: string | null;
  reason: string;
  accessLevel: string;
  status: string;
  approvedByUserId: string | null;
  startedAtUtc: Date;
  expiresAtUtc: Date;
  revokedAtUtc: Date | null;
  requestedAtUtc?: Date | null;
  requestedDurationSeconds?: number | null;
  requestExpiresAtUtc?: Date | null;
  approvalBasis?: string | null;
  approvedAtUtc?: Date | null;
  emergencyReason?: string | null;
  deniedAtUtc?: Date | null;
  endedBySide?: string | null;
  escalationId?: string | null;
  auditOwedSinceUtc?: Date | null;
}) {
  return {
    id: row.id,
    supportUserId: row.supportUserId,
    organizationId: row.organizationId,
    teamId: row.teamId,
    reason: row.reason,
    accessLevel: row.accessLevel,
    status: row.status,
    approvedByUserId: row.approvedByUserId,
    startedAtUtc: row.startedAtUtc.toISOString(),
    expiresAtUtc: row.expiresAtUtc.toISOString(),
    revokedAtUtc: row.revokedAtUtc?.toISOString() ?? null,
    // Derived, not stored — the staff console renders live state rather than
    // recomputing expiry from clocks it does not control.
    expired: row.revokedAtUtc === null && row.expiresAtUtc.getTime() <= Date.now(),
    /*
     * THE ANSWER TO "WHO CAN REACH CUSTOMER DATA RIGHT NOW".
     *
     * `status` is the stored column, and nothing sweeps it the moment a window
     * closes — so a grant that lapsed a second ago still reads ACTIVE there.
     * The sibling break-glass projection already derives this; this one did
     * not, and the support-access console is exactly where a stale ACTIVE is
     * most misleading. Same helper, so the two surfaces cannot disagree about
     * what "active" means.
     */
    effectiveStatus: effectiveSupportStatus(row),
    /*
     * OA-13 — HOW THIS GRANT CAME TO EXIST, so the console never shows an
     * operator's statement as a customer's decision.
     *   CUSTOMER_APPROVED      an owner/administrator of the customer approved
     *                          the request in their own session;
     *   EMERGENCY_NO_APPROVER  staff started it without the customer and
     *                          recorded why;
     *   null                   recorded before the request lifecycle: any
     *                          approver on it was named by the operator.
     */
    approvalBasis: row.approvalBasis ?? null,
    approvedAtUtc: row.approvedAtUtc?.toISOString() ?? null,
    emergencyReason: row.emergencyReason ?? null,
    requestedAtUtc: row.requestedAtUtc?.toISOString() ?? null,
    requestedDurationSeconds: row.requestedDurationSeconds ?? null,
    requestExpiresAtUtc: row.requestExpiresAtUtc?.toISOString() ?? null,
    deniedAtUtc: row.deniedAtUtc?.toISOString() ?? null,
    endedBySide: row.endedBySide ?? null,
    // W5 — an emergency start co-signed by a second administrator during the
    // cool-down names the co-signature; null otherwise.
    escalationId: row.escalationId ?? null,
    // W5 — true while a containment step (revoke, withdraw, deny, expiry)
    // still owes an audit row the maintenance sweep has not yet appended.
    auditPending: row.auditOwedSinceUtc != null,
  };
}

/**
 * OA-13 — names beside the ids, so the operator reads which customer and which
 * workspace a row is over without resolving a uuid by hand. A lookup of names
 * for rows already selected: it narrows nothing.
 */
async function withCustomerNames<T extends { organizationId: string; teamId: string | null }>(
  grants: T[],
): Promise<Array<T & { organizationName: string | null; workspaceName: string | null }>> {
  const customerIds = [...new Set(grants.map((g) => g.organizationId))];
  const workspaceIds = [...new Set(grants.map((g) => g.teamId).filter((v): v is string => !!v))];
  const [customers, workspaces] = await Promise.all([
    prisma.organization.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }),
    prisma.team.findMany({ where: { id: { in: workspaceIds } }, select: { id: true, name: true } }),
  ]);
  const customerName = new Map(customers.map((o) => [o.id, o.name]));
  const workspaceName = new Map(workspaces.map((t) => [t.id, t.name]));
  return grants.map((g) => ({
    ...g,
    organizationName: customerName.get(g.organizationId) ?? null,
    workspaceName: g.teamId ? (workspaceName.get(g.teamId) ?? null) : null,
  }));
}

/** The database predicate for an EFFECTIVE support-access status (OA-13). */
function supportStatusWhere(
  status: "PENDING" | "ACTIVE" | "DENIED" | "WITHDRAWN" | "REVOKED" | "EXPIRED" | undefined,
  now: Date,
) {
  if (status === "PENDING") return { status: "PENDING", expiresAtUtc: { gt: now } };
  if (status === "DENIED") return { status: "DENIED" };
  if (status === "WITHDRAWN") return { status: "WITHDRAWN" };
  if (status === "EXPIRED") {
    return {
      OR: [
        { status: "EXPIRED" },
        { status: { in: ["ACTIVE", "PENDING"] }, expiresAtUtc: { lte: now } },
      ],
    };
  }
  return grantStatusWhere(status, now);
}

/**
 * PHASE 12B C10 — secret-free projection of a break-glass grant.
 * `stepUpProofId` is deliberately reduced to a boolean: the proof EXISTS is the
 * auditable fact; the challenge id itself is strong-auth material and is never
 * projected to any client.
 */
function projectEmergencyGrant(row: {
  id: string;
  organizationId: string;
  emergencyUserId: string;
  grantedRole: string;
  reason: string;
  status: string;
  requestedByUserId: string;
  stepUpProofId: string | null;
  startedAtUtc: Date;
  expiresAtUtc: Date;
  revokedAtUtc: Date | null;
  revokedByUserId: string | null;
}) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    emergencyUserId: row.emergencyUserId,
    grantedRole: row.grantedRole,
    reason: row.reason,
    status: row.status,
    requestedByUserId: row.requestedByUserId,
    stepUpProofRecorded: row.stepUpProofId !== null,
    startedAtUtc: row.startedAtUtc.toISOString(),
    expiresAtUtc: row.expiresAtUtc.toISOString(),
    revokedAtUtc: row.revokedAtUtc?.toISOString() ?? null,
    revokedByUserId: row.revokedByUserId,
    expired: row.revokedAtUtc === null && row.expiresAtUtc.getTime() <= Date.now(),
    /**
     * THE STATUS AN OPERATOR SHOULD ACT ON.
     *
     * `status` is the STORED word, and nothing sweeps it when a grant's window
     * simply runs out — so a lapsed grant sat in the column as ACTIVE while
     * the `expired` boolean beside it said otherwise. One row, two answers,
     * and a staff console that listed emergency access as live hours after it
     * had stopped being live.
     *
     * The stored value is kept, because it records what a writer last decided
     * and a REVOKED grant must never be softened into merely EXPIRED. This is
     * the derived one, and it is what the list filters on.
     */
    effectiveStatus: effectiveGrantStatus(row),
  };
}

/**
 * ACTIVE only while the window is open; otherwise EXPIRED. A revocation is a
 * decision and outranks the clock.
 */
function effectiveGrantStatus(row: {
  status: string;
  expiresAtUtc: Date;
  revokedAtUtc: Date | null;
}): "ACTIVE" | "REVOKED" | "EXPIRED" {
  if (row.status === "REVOKED" || row.revokedAtUtc !== null) return "REVOKED";
  if (row.expiresAtUtc.getTime() <= Date.now()) return "EXPIRED";
  return row.status === "ACTIVE" ? "ACTIVE" : "EXPIRED";
}

/**
 * The database predicate for an EFFECTIVE status.
 *
 * Filtering on the stored column alone is what let `?status=ACTIVE` answer
 * with grants whose window had closed. Expiry is a function of time, so the
 * clock has to appear in the query rather than only in the projection.
 */
function grantStatusWhere(status: "ACTIVE" | "REVOKED" | "EXPIRED" | undefined, now: Date) {
  if (status === "ACTIVE") return { status: "ACTIVE", expiresAtUtc: { gt: now } };
  if (status === "REVOKED") return { status: "REVOKED" };
  if (status === "EXPIRED") {
    return {
      OR: [
        { status: "EXPIRED" },
        // Never swept, but lapsed: expired in every sense that matters.
        { status: "ACTIVE", expiresAtUtc: { lte: now } },
      ],
    };
  }
  return {};
}

/**
 * What the org-admin editor shows. `ResolvedSecurityPolicy` is the enforcement
 * shape and carries no list, marker or note, so the editor painted every one of
 * them as unset: enforced IP ranges read as empty, a saved note vanished on reload.
 * These columns are configuration, returned only to this ORG_ADMIN+ surface.
 */
async function projectPolicyForAdmin<T extends object>(organizationId: string, policy: T) {
  const row = await prisma.organizationSecurityPolicy.findUnique({
    where: { organizationId },
    select: {
      securityMode: true,
      mfaRequiredFlag: true,
      allowedEmailDomains: true,
      restrictedIpRanges: true,
      reviewerSessionTimeoutSeconds: true,
      contributorSessionTimeoutSeconds: true,
      ssoReadyFlag: true,
      scimReadyFlag: true,
      notes: true,
    },
  });
  if (!row) return policy;
  const { securityMode, ...configuration } = row;
  return { ...policy, ...configuration, highSecurityMode: securityMode === "HIGH_SECURITY" };
}

export async function enterpriseSecurityRoutes(app: FastifyInstance) {
  // ── §10.1 read policy (org-keyed) ────────────────────────────────────
  app.get("/v1/security-policy", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const q = OrgQuery.parse(req.query ?? {});
    const auth = await requireOrgPolicyAdmin(req, reply, q.organizationId);
    if (!auth) return;
    // Discriminated result: NOT_APPLICABLE for SYSTEM/non-CUSTOMER orgs; a
    // CUSTOMER org with NO provisioned policy FAILS CLOSED (503
    // POLICY_NOT_PROVISIONED — the editor provisions v1 explicitly via PATCH).
    try {
      const resolution = await resolveOrgPolicyByOrgId(q.organizationId);
      if (resolution.applicability !== "ORGANIZATION") {
        return reply.send({ applicability: "NOT_APPLICABLE", reason: resolution.reason, policy: null });
      }
      // The MFA requirement in force. Sign-in reads the level, set from Security
      // Center or the setup wizard; the legacy flag alone cannot express it.
      const teamId = await orgCanonicalTeamId(q.organizationId);
      const mfa = teamId ? await getMfaPolicy(teamId) : null;
      return reply.send({
        applicability: "ORGANIZATION",
        organizationId: resolution.organizationId,
        policy: await projectPolicyForAdmin(q.organizationId, resolution.policy),
        mfaPolicyLevel: mfa?.level ?? "OFF",
      });
    } catch (err) {
      if ((err as { code?: string }).code === "POLICY_NOT_PROVISIONED") {
        return reply.code(503).send({ error: { code: "POLICY_NOT_PROVISIONED" } });
      }
      throw err;
    }
  });

  // ── §10.1/§10.2/§10.7 patch policy (versioned; optimistic; step-up) ──
  app.patch("/v1/security-policy", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = PatchBody.parse(req.body ?? {});
    const auth = await requireOrgPolicyAdmin(req, reply, body.organizationId);
    if (!auth) return;
    const actorSession = {
      authMethod: typeof req.user?.authMethod === "string" ? req.user.authMethod : null,
      ssoConnectionId: typeof req.user?.ssoConnId === "string" ? req.user.ssoConnId : null,
      mfaAt: typeof (req.user as { mfaAt?: unknown } | undefined)?.mfaAt === "number"
        ? ((req.user as { mfaAt?: number }).mfaAt as number)
        : null,
    };
    {
      // Only the policy fields are classified, not the addressing fields.
      const patchOnly: Partial<typeof body> = { ...body };
      delete patchOnly.organizationId;
      delete patchOnly.expectedPolicyVersion;
      const cls = await classifyPolicyEditUnderMandatorySso({
        organizationId: body.organizationId,
        actorUserId: auth.actorUserId,
        patch: patchOnly,
        actorSession,
      });
      // Refused before any step-up is asked for: nothing could make it pass.
      if (cls === "refused") {
        return reply.code(409).send({ error: { code: "SSO_REQUIRED_POLICY_EDIT_NEEDS_SSO" } });
      }
      // IDENT-008 owner recovery: the Organization's workspaces refuse a
      // non-SSO session (that is what is broken), so the step-up is anchored to
      // the owner's own personal workspace, bound to this Organization as its
      // resource. The policy authority re-checks the recovery conditions.
      if (cls === "owner_recovery") {
        const personal = await prisma.team.findFirst({
          where: { ownerUserId: auth.actorUserId, isPersonal: true },
          select: { id: true },
        });
        if (!personal) return reply.code(409).send({ error: { code: "SSO_REQUIRED_POLICY_EDIT_NEEDS_SSO" } });
        const gate = await requireStepUpForSensitiveAction({
          req,
          reply,
          teamId: personal.id,
          userId: auth.actorUserId,
          purpose: "ORG_SECURITY_POLICY_UPDATE",
          resourceKind: "organization",
          resourceId: body.organizationId,
        });
        if (gate.sent) return;
        const { organizationId, expectedPolicyVersion, ...patch } = body;
        try {
          const policy = await applySecurityPolicyPatch({
            organizationId,
            expectedPolicyVersion: expectedPolicyVersion ?? null,
            actorUserId: auth.actorUserId,
            patch,
            ipAddress: ip(req),
            userAgent: (req.headers["user-agent"] as string) ?? null,
            actorSession,
          });
          return reply.send({ policy: await projectPolicyForAdmin(organizationId, policy) });
        } catch (err) {
          const e = err as { code?: string; details?: unknown };
          if (e.code === "POLICY_VERSION_CONFLICT") return reply.code(409).send({ error: { code: e.code, details: e.details } });
          if (e.code === "SSO_REQUIRED_POLICY_EDIT_NEEDS_SSO") return reply.code(409).send({ error: { code: e.code } });
          throw err;
        }
      }
    }
    // Step-up binds to the org's canonical team (challenge anchor only — never a
    // policy decision key).
    const bindTeamId = await orgCanonicalTeamId(body.organizationId);
    if (bindTeamId) {
      const gate = await requireStepUpForSensitiveAction({ req, reply, teamId: bindTeamId, userId: auth.actorUserId, purpose: "ORG_SECURITY_POLICY_UPDATE" });
      if (gate.sent) return;
    }
    const { organizationId, expectedPolicyVersion, ...patch } = body;
    try {
      const policy = await applySecurityPolicyPatch({
        organizationId,
        expectedPolicyVersion: expectedPolicyVersion ?? null,
        actorUserId: auth.actorUserId,
        patch,
        ipAddress: ip(req),
        userAgent: (req.headers["user-agent"] as string) ?? null,
        // IDENT-008 — the administrator's own way in is checked before SSO
        // becomes the only one.
        actorSession,
      });
      return reply.send({ policy: await projectPolicyForAdmin(organizationId, policy) });
    } catch (err) {
      const e = err as { statusCode?: number; code?: string; details?: unknown };
      if (e.code === "POLICY_VERSION_CONFLICT") return reply.code(409).send({ error: { code: e.code, details: e.details } });
      if (
        e.code === "SSO_REQUIRED_NO_ACTIVE_CONNECTION" ||
        e.code === "SSO_REQUIRED_ACTOR_NOT_SIGNED_IN_WITH_SSO" ||
        e.code === "SSO_REQUIRED_POLICY_EDIT_NEEDS_SSO" ||
        e.code === "RESTRICTED_IP_RANGE_INVALID" ||
        e.code === "RESTRICTED_IP_EXCLUDES_ACTOR"
      ) {
        return reply.code(409).send({ error: { code: e.code } });
      }
      if (e.code === "ORG_SECURITY_POLICY_NOT_APPLICABLE") return reply.code(404).send({ error: { code: "NOT_FOUND" } });
      throw err;
    }
  });

  // ── §10.4 high-security readiness (org-wide dry-run) ──────────────────
  app.get("/v1/security-policy/high-security/readiness", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const q = OrgQuery.parse(req.query ?? {});
    const auth = await requireOrgPolicyAdmin(req, reply, q.organizationId);
    if (!auth) return;
    return reply.send(await checkHighSecurityReadiness(q.organizationId));
  });

  // ── §10.4 high-security ATOMIC activation (step-up; zero partial) ──────
  app.post("/v1/security-policy/high-security/activate", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = OrgQuery.parse(req.body ?? {});
    const auth = await requireOrgPolicyAdmin(req, reply, body.organizationId);
    if (!auth) return;
    const bindTeamId = await orgCanonicalTeamId(body.organizationId);
    if (bindTeamId) {
      const gate = await requireStepUpForSensitiveAction({ req, reply, teamId: bindTeamId, userId: auth.actorUserId, purpose: "ORG_SECURITY_POLICY_UPDATE" });
      if (gate.sent) return;
    }
    const result = await activateHighSecurityMode({ organizationId: body.organizationId, actorUserId: auth.actorUserId, ipAddress: ip(req), userAgent: (req.headers["user-agent"] as string) ?? null });
    if (!result.ok) {
      return reply.code(409).send({ error: { code: "HIGH_SECURITY_PREREQUISITES_UNMET", missing: result.missing } });
    }
    return reply.send({
      policy: await projectPolicyForAdmin(body.organizationId, result.policy),
      affectedSessionUserCount: result.affectedSessionUserCount,
    });
  });

  // ── §10.6 break-glass activate / revoke ───────────────────────────────
  const BreakGlassBody = z.object({ teamId: z.string().uuid(), organizationId: z.string().uuid(), emergencyUserId: z.string().uuid(), reason: z.string().min(8).max(600), grantedRole: z.enum(["EMERGENCY_READ_ONLY", "EMERGENCY_OPERATOR"]).optional() });
  app.post("/v1/break-glass/activate", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = BreakGlassBody.parse(req.body ?? {});
    // PHASE 12B C10 — platform staff FIRST (a customer org admin must not be
    // able to activate break-glass over their own Organization), then the
    // canonical workspace authorization chain for the anchor team.
    if (!(await requirePlatformStaff(req, reply))) return;
    const auth = await authorizeOrFail(req, reply, { teamId: body.teamId, permission: "identity.org_policy.manage" });
    if (!auth) return;
    const gate = await requireStepUpForSensitiveAction({ req, reply, teamId: body.teamId, userId: auth.actorUserId, purpose: "ORG_SECURITY_POLICY_UPDATE" });
    if (gate.sent) return;
    // §0B — the SERVER-VERIFIED challenge id (bound to actor+org+purpose by
    // consumeApprovedChallenge), never a raw client header, is the proof.
    const stepUpProofId = gate.verifiedChallengeId;
    try {
      const grant = await activateBreakGlass({ organizationId: body.organizationId, emergencyUserId: body.emergencyUserId, requestedByUserId: auth.actorUserId, reason: body.reason, grantedRole: body.grantedRole, stepUpProofId });
      return reply.send({ grant: { id: grant.id, grantedRole: grant.grantedRole, expiresAtUtc: grant.expiresAtUtc } });
    } catch (err) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      return reply.code(e.statusCode ?? 500).send({ error: { code: e.code ?? "BREAK_GLASS_FAILED", message: e.message } });
    }
  });
  app.post("/v1/break-glass/revoke", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = z.object({ teamId: z.string().uuid(), grantId: z.string().uuid() }).parse(req.body ?? {});
    if (!(await requirePlatformStaff(req, reply))) return;
    const auth = await authorizeOrFail(req, reply, { teamId: body.teamId, permission: "identity.org_policy.manage" });
    if (!auth) return;
    // PHASE 12B C10 — revocation is the CONTAINMENT direction, so it is
    // deliberately NOT step-up gated: an incident responder must be able to cut
    // emergency access without a second factor round-trip. It is still
    // platform-staff gated and audited by the canonical service.
    await revokeBreakGlass({ grantId: body.grantId, revokedByUserId: auth.actorUserId });
    return reply.send({ ok: true });
  });

  // ── PHASE 12B C10 — break-glass grant LIFECYCLE read (staff console) ────
  // There was no read authority, so the staff surface could mint and revoke
  // emergency access but never SEE it. Secret-free projection; the step-up
  // proof id is reduced to a boolean.
  app.get("/v1/break-glass/grants", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const q = z
      .object({
        organizationId: z.string().uuid().optional(),
        status: z.enum(["ACTIVE", "REVOKED", "EXPIRED"]).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .parse(req.query ?? {});
    if (!(await requirePlatformStaff(req, reply))) return;
    const rows = await prisma.emergencyAccessGrant.findMany({
      where: {
        ...(q.organizationId ? { organizationId: q.organizationId } : {}),
        // Effective status, so a lapsed grant is never answered as ACTIVE.
        ...grantStatusWhere(q.status, new Date()),
      },
      orderBy: [{ startedAtUtc: "desc" }, { id: "desc" }],
      take: Math.min(q.limit ?? 50, 200),
    });
    return reply.send({ grants: rows.map(projectEmergencyGrant) });
  });

  // ── AUD-0037 — the HOLDER's read: the grants that name the caller ───────
  // The staff listing above is platform-staff only, so a customer Organization
  // administrator named as holder could not see the grant they hold, and no
  // screen could offer them the use route. This read answers one question —
  // "which emergency access do I hold right now" — and nothing about anyone
  // else's: the holder is the authenticated caller, never a request field.
  // Same effective-status predicate and same secret-free projection as the
  // staff read, so the two surfaces cannot disagree about what is live.
  //
  // Beside each grant, what the use route needs and the holder cannot look up
  // anywhere else: the Organization's name, its live workspaces (the use route
  // ends the sessions of ONE workspace of the granted Organization), and a
  // workspace of that Organization the holder belongs to — the one their own
  // step-up can be taken in (`stepUpTeamId`), or null when they belong to none
  // (a platform responder steps up in their own current workspace instead).
  app.get("/v1/break-glass/my-grants", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = z
      .object({ organizationId: z.string().uuid().optional() })
      .safeParse(req.query ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "INVALID_QUERY", requestId: req.id } });
    }
    const holderUserId = getAuthUserId(req);
    const rows = await prisma.emergencyAccessGrant.findMany({
      where: {
        emergencyUserId: holderUserId,
        ...(parsed.data.organizationId ? { organizationId: parsed.data.organizationId } : {}),
        ...grantStatusWhere("ACTIVE", new Date()),
      },
      orderBy: [{ expiresAtUtc: "asc" }, { id: "asc" }],
      take: 50,
    });
    if (rows.length === 0) return reply.send({ grants: [] });
    const orgIds = [...new Set(rows.map((r) => r.organizationId))];
    const [organizations, workspaces] = await Promise.all([
      prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } }),
      prisma.team.findMany({
        where: { organizationId: { in: orgIds }, ...liveWorkspaceWhere() },
        select: { id: true, name: true, organizationId: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 500,
      }),
    ]);
    const memberships = await prisma.teamMember.findMany({
      where: { userId: holderUserId, status: "ACTIVE", teamId: { in: workspaces.map((w) => w.id) } },
      select: { teamId: true },
    });
    const memberOf = new Set(memberships.map((m) => m.teamId));
    const orgName = new Map(organizations.map((o) => [o.id, o.name]));
    return reply.send({
      grants: rows.map((row) => {
        const own = workspaces.filter((w) => w.organizationId === row.organizationId);
        return {
          ...projectEmergencyGrant(row),
          organizationName: orgName.get(row.organizationId) ?? null,
          workspaces: own.map((w) => ({ id: w.id, name: w.name })),
          stepUpTeamId: own.find((w) => memberOf.has(w.id))?.id ?? null,
        };
      }),
    });
  });

  // ── §10.8 support-access start / revoke ───────────────────────────────
  const SupportBody = z.object({
    teamId: z.string().uuid(),
    organizationId: z.string().uuid(),
    reason: z.string().min(8).max(600),
    scopeTeamId: z.string().uuid().nullable().optional(),
    accessLevel: z.enum(["READ_ONLY", "ELEVATED"]).optional(),
    // OA-13 — still PARSED so a caller that sends it is told why it is refused
    // (below) instead of having it silently dropped.
    approvedByUserId: z.string().uuid().nullable().optional(),
    /*
     * OWN-2 — the bounded exception to the customer-approver default.
     *
     * Minimum length matches `reason`: a field that accepts "n/a" is a field
     * that will contain "n/a".
     */
    customerApprovalUnavailableReason: z
      .string()
      .min(8)
      .max(600)
      .nullable()
      .optional(),
    /*
     * W5 (PRA-C-02) — the emergency window. Optional: 2 hours by default, at
     * most 4 (support-access-emergency-policy.ts). A customer-approved request
     * keeps its own duration, up to 8 hours, which the customer agrees to.
     */
    durationMinutes: z
      .number()
      .int()
      .min(EMERGENCY_MIN_DURATION_MS / 60_000)
      .max(EMERGENCY_MAX_DURATION_MS / 60_000)
      .optional(),
    /** W5 — a second administrator's co-signature, required during the cool-down. */
    escalationId: z.string().uuid().nullable().optional(),
  });
  app.post("/v1/support-access/start", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    /*
     * safeParse, NOT parse.
     *
     * A raw `.parse` throws a ZodError that the central handler serves as a
     * 500, so "your justification was too short to be one" arrived as "the
     * server broke" — the same failure mode Sentry NODE-W recorded on
     * /v1/ops/metrics. Found by the OWN-2 test that sends "n/a" as the
     * approval-exception reason and expects to be told why it was refused.
     */
    const parsed = SupportBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "INVALID_BODY",
          message:
            "Check the request: a reason must be at least eight characters, ids must be uuids, and an emergency duration is 15 to 240 minutes.",
          requestId: req.id,
        },
      });
    }
    const body = parsed.data;
    // PHASE 12B C10 — the support ACTOR must be PLATFORM STAFF. The previous
    // gate was `identity.org_policy.manage` alone, a CUSTOMER capability, so a
    // customer org admin could mint a support grant over their own Organization
    // and then enter support context with it.
    if (!(await requirePlatformStaff(req, reply))) return;
    /*
     * PRO-043 (AUTHZ-07) — WHAT `teamId` IS HERE.
     *
     * `teamId` is the staff actor's OWN workspace: the console sends the
     * workspace the staff member is signed in to, and it anchors the
     * capability check and the step-up ceremony below, exactly as on /enter
     * and /v1/break-glass/activate. Platform staff are not members of their
     * customers' workspaces, so it cannot be a workspace of the target
     * Organization without making support impossible. It is not the customer
     * authority: that is the verified customer approver, or the bounded and
     * audited OWN-2 exception. The start audit now records the anchor beside
     * the target, so the trail states both halves of the authorization.
     */
    const auth = await authorizeOrFail(req, reply, { teamId: body.teamId, permission: "identity.org_policy.manage" });
    if (!auth) return;
    // The grant states a real scope: a workspace of the named Organization, not
    // one elsewhere that could never match and reads as if it were granted.
    const scopeOrganization = await prisma.organization.findUnique({
      where: { id: body.organizationId },
      select: { id: true },
    });
    const scopeWorkspace = body.scopeTeamId
      ? await prisma.team.findUnique({ where: { id: body.scopeTeamId }, select: { organizationId: true } })
      : null;
    if (!scopeOrganization || (body.scopeTeamId && scopeWorkspace?.organizationId !== body.organizationId)) {
      return reply.code(400).send({ error: { code: "SUPPORT_ACCESS_SCOPE_INVALID" } });
    }
    // W5 — the body's own refusals come BEFORE the step-up, as on the
    // customer approval: a request that could never be granted is refused as
    // such and does not spend the operator's confirmation.
    /*
     * OWN-2 — A CUSTOMER APPROVER IS THE DEFAULT, NOT AN OPTION.
     *
     * `approvedByUserId` was optional, and when supplied it was verified
     * properly — but nothing required it, so the ordinary path minted support
     * access into a customer's organization with no customer in the loop. The
     * verification was sound and guarded a door that was standing open.
     *
     * The exception is real and has to exist: requiring an approver blocks
     * support during a customer-side outage, which is when support is most
     * needed. So it is bounded rather than removed — a grant without an
     * approver must SAY why, in a reason of the same substance the access
     * reason requires, and that text is audited beside the missing approval.
     * "No approver" and "no approver, and here is why" are different facts to
     * anyone reviewing the trail later.
     */
    /*
     * OA-13 — AN OPERATOR CANNOT STATE A CUSTOMER'S APPROVAL.
     *
     * `approvedByUserId` used to be accepted here: the operator typed the id of
     * a customer administrator, the server confirmed the id was one, and the
     * grant was recorded as approved by them. That person did nothing. An
     * approval is now an act of the customer, in the customer's own session
     * (`POST /v1/support-access/requests` then the customer's approve), so this
     * route refuses the field outright rather than ignore it.
     *
     * What remains here is the EMERGENCY start: no customer in the loop, a
     * recorded reason, read-only, a notice queued to the customer's owners and
     * administrators with the grant, and any of them able to revoke.
     * It is labelled as such on the row (EMERGENCY_NO_APPROVER) and on both
     * trails; it is never presented as approval.
     */
    if (body.approvedByUserId) {
      return reply.code(400).send({
        error: {
          code: "SUPPORT_ACCESS_CUSTOMER_APPROVAL_REQUIRED",
          message:
            "A customer's approval cannot be entered by staff. Send the customer a request to approve, or use the emergency start with its recorded reason.",
        },
      });
    }
    if (body.accessLevel === "ELEVATED") {
      return reply.code(400).send({
        error: {
          code: "SUPPORT_ACCESS_LEVEL_UNSUPPORTED",
          message: "An emergency start without the customer is read-only.",
        },
      });
    }
    if (!body.customerApprovalUnavailableReason) {
      return reply.code(400).send({
        error: {
          code: "SUPPORT_ACCESS_APPROVER_REQUIRED",
          message:
            "State why no customer approver was reachable, or send the customer a request to approve.",
        },
      });
    }
    /*
     * OWN-2 — STEP-UP, BECAUSE ENTERING A CUSTOMER TENANT IS AT LEAST AS
     * CONSEQUENTIAL AS ACTIVATING BREAK-GLASS.
     *
     * `/v1/break-glass/activate` twenty lines above requires step-up. This
     * route mints standing access into a customer organization's data and
     * required only the platform-staff gate and a capability — the weakest gate
     * of the three on the highest-consequence operator action in the product.
     * Same purpose and same anchor as break-glass, so an operator meets one
     * ceremony rather than two spellings of one.
     */
    /*
     * W5 (PRA-C-02) — THE STEP-UP IS FOR THIS ACTION ON THIS CUSTOMER.
     *
     * The challenge was bound to the operator's anchor workspace and the
     * purpose only, so an approval taken while looking at one customer could
     * be spent starting emergency access into another. It is now bound to the
     * action (resource kind "support_access_emergency_start") and to the
     * target organization (resource id): a challenge minted for another
     * organization, or for another action, is refused as not found. It stays
     * single use, session-bound, and at most five minutes old (the platform
     * admin context, OA-23).
     */
    {
      const gate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: body.teamId,
        userId: auth.actorUserId,
        purpose: "ORG_SECURITY_POLICY_UPDATE",
        resourceKind: EMERGENCY_START_STEP_UP_RESOURCE,
        resourceId: body.organizationId,
      });
      if (gate.sent) return;
    }
    try {
      // W5 — the grant, both trails and the customer's queued notices commit in
      // one transaction, under the emergency policy (caps, durable rate,
      // cool-down, co-signature). No trail, no grant.
      const grant = await startSupportAccess({
        supportUserId: auth.actorUserId,
        organizationId: body.organizationId,
        teamId: body.scopeTeamId ?? null,
        reason: body.reason,
        accessLevel: "READ_ONLY",
        approvedByUserId: null,
        customerApprovalUnavailableReason: body.customerApprovalUnavailableReason,
        anchorTeamId: body.teamId,
        escalationId: body.escalationId ?? null,
        ...(body.durationMinutes ? { durationMs: body.durationMinutes * 60_000 } : {}),
      });
      // The notices were queued with the grant; this sends them and reports
      // what happened (sent, retrying, or undeliverable) — never "informed"
      // when they were not. A notice is information, not an approval.
      const notification = await notifyCustomerOfEmergencySupportAccess({
        organizationId: body.organizationId,
        supportUserId: auth.actorUserId,
        queued: (grant as { notices?: Parameters<typeof notifyCustomerOfEmergencySupportAccess>[0]["queued"] }).notices ?? null,
      });
      return reply.send({
        grant: {
          id: grant.id,
          accessLevel: grant.accessLevel,
          expiresAtUtc: grant.expiresAtUtc,
          approvalBasis: "EMERGENCY_NO_APPROVER",
          escalationId: (grant as { escalationId?: string | null }).escalationId ?? null,
        },
        notification,
      });
    } catch (err) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      if (!e?.statusCode) {
        // The transaction rolled back: no grant, no trail row, no notice. The
        // driver's message is not the operator's business.
        return reply.code(503).send({
          error: {
            code: "SUPPORT_ACCESS_FAILED",
            message: "Emergency access could not be started with its audit record. Nothing was granted; try again.",
          },
        });
      }
      return reply.code(e.statusCode).send({ error: { code: e.code ?? "SUPPORT_ACCESS_FAILED", message: e.message } });
    }
  });
  app.post("/v1/support-access/revoke", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    /*
     * REVOCATION IS A PLATFORM ACTION, AND THE CALLER DOES NOT PICK ITS GATE.
     *
     * This ran `authorizeOrFail` on `body.teamId` — a workspace the CALLER
     * names — and demanded `identity.org_policy.manage` in it. Platform staff
     * are not members of their customers' workspaces, so the people whose job
     * this is were refused 403 while the field that decided it was supplied by
     * the request. A caller-controlled value must never choose whether
     * authority applies, and killing live support access into customer data
     * must never be the leg that is hardest to reach.
     *
     * `teamId` is still accepted for audit context and step-up anchoring; it
     * is no longer the authority. The authority is platform staff, and the
     * actor recorded is the authenticated staff user.
     */
    const body = z.object({ teamId: z.string().uuid().optional(), grantId: z.string().uuid() }).parse(req.body ?? {});
    const staff = await requirePlatformStaff(req, reply);
    if (!staff) return;
    const found = await revokeSupportAccess({ grantId: body.grantId, revokedByUserId: staff.actorUserId });
    if (found === false) return reply.code(404).send({ error: { code: "NOT_FOUND" } });
    return reply.send({ ok: true });
  });

  /*
   * W5 (PRA-C-02) — THE CO-SIGNATURE FOR AN EMERGENCY START DURING THE COOL-DOWN.
   *
   * For 24 hours after a customer revoked support access or denied a request,
   * an emergency start over that customer is refused unless a SECOND platform
   * administrator co-signs it here: their own verified session, their own
   * step-up bound to this action and this organization, their own reason. The
   * co-signature names the one operator who may use it, is valid for fifteen
   * minutes, and is spent by exactly one start. It lifts the cool-down only;
   * the caps and the 24-hour start limit still apply. It is on the platform
   * trail when given, and on both trails (in the start's rows) when used.
   */
  const EscalationBody = z.object({
    teamId: z.string().uuid(),
    organizationId: z.string().uuid(),
    operatorUserId: z.string().uuid(),
    reason: z.string().min(EMERGENCY_ESCALATION_REASON_MIN).max(600),
  });
  app.post("/v1/support-access/emergency/escalations", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = EscalationBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "INVALID_BODY",
          message: `Name the customer organization and the operator, and give an escalation reason of at least ${EMERGENCY_ESCALATION_REASON_MIN} characters.`,
        },
      });
    }
    const body = parsed.data;
    if (!(await requirePlatformStaff(req, reply))) return;
    const auth = await authorizeOrFail(req, reply, { teamId: body.teamId, permission: "identity.org_policy.manage" });
    if (!auth) return;
    if (body.operatorUserId === auth.actorUserId) {
      return reply.code(403).send({
        error: {
          code: "SUPPORT_ACCESS_ESCALATION_SELF",
          message: "A co-signature is a second administrator's. You cannot co-sign your own emergency start.",
        },
      });
    }
    const organization = await prisma.organization.findUnique({
      where: { id: body.organizationId },
      select: { id: true, kind: true },
    });
    if (!organization) return reply.code(400).send({ error: { code: "SUPPORT_ACCESS_SCOPE_INVALID" } });
    if (organization.kind === "SYSTEM") {
      return reply.code(403).send({
        error: {
          code: "SUPPORT_ACCESS_ACCOUNT_HOLDER_APPROVAL_REQUIRED",
          message: "A personal account cannot be entered by the emergency start, co-signed or not.",
        },
      });
    }
    // The operator must be platform staff now; a co-signature for someone who
    // could never start the access is refused rather than stored.
    if (!(await isPlatformAdmin(body.operatorUserId, null))) {
      return reply.code(400).send({
        error: { code: "SUPPORT_ACCESS_ESCALATION_OPERATOR_INVALID", message: "That operator is not platform staff." },
      });
    }
    const gate = await requireStepUpForSensitiveAction({
      req,
      reply,
      teamId: body.teamId,
      userId: auth.actorUserId,
      purpose: "ORG_SECURITY_POLICY_UPDATE",
      resourceKind: EMERGENCY_ESCALATION_STEP_UP_RESOURCE,
      resourceId: body.organizationId,
    });
    if (gate.sent) return;
    try {
      // The co-signature and its platform audit row commit together.
      const escalation = await recordEmergencyEscalation({
        organizationId: body.organizationId,
        operatorUserId: body.operatorUserId,
        approverUserId: auth.actorUserId,
        reason: body.reason,
        anchorTeamId: body.teamId,
      });
      return reply.code(201).send({
        escalation: {
          id: escalation.id,
          organizationId: body.organizationId,
          operatorUserId: body.operatorUserId,
          expiresAtUtc: escalation.expiresAtUtc.toISOString(),
        },
      });
    } catch {
      return reply.code(503).send({
        error: {
          code: "SUPPORT_ACCESS_ESCALATION_UNAVAILABLE",
          message: "The co-signature could not be recorded with its audit row. Nothing was stored; try again.",
        },
      });
    }
  });

  // ── PHASE 12B C10 — support-access grant LIFECYCLE read (staff console) ──
  // Secret-free: the support-context TOKEN is never projected here. It exists
  // only in the /enter response and lives in memory on the staff client.
  app.get("/v1/support-access/grants", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const q = z
      .object({
        organizationId: z.string().uuid().optional(),
        status: z.enum(["PENDING", "ACTIVE", "DENIED", "WITHDRAWN", "REVOKED", "EXPIRED"]).optional(),
        mine: z.enum(["true", "false"]).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .parse(req.query ?? {});
    const staff = await requirePlatformStaff(req, reply);
    if (!staff) return;
    // ONE predicate for the rows and the count. Two separately-built filters
    // is how a list and its total drift apart under a filter change.
    const where = {
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
      /*
       * The clock is part of the filter, not only part of the projection.
       *
       * Filtering on the stored column alone made `?status=ACTIVE` answer with
       * grants whose window had already closed, and `?status=EXPIRED` miss
       * them — so the one question this console exists to answer, "show me
       * live access into customer data", returned access that was already
       * dead and hid access that was. Same predicate the break-glass surface
       * uses, so the two cannot drift.
       */
      ...supportStatusWhere(q.status, new Date()),
      // Default view is the caller's OWN grants — those are the only ones they
      // can actually enter context with.
      ...(q.mine === "false" ? {} : { supportUserId: staff.actorUserId }),
    };
    const limit = Math.min(q.limit ?? 50, 200);
    // OA-13 — record the lapses the clock already made, so the stored status
    // and both trails agree with what this list is about to show.
    await sweepExpiredSupportAccess(q.mine === "false" ? {} : { supportUserId: staff.actorUserId });
    const [rows, total] = await Promise.all([
      prisma.supportAccessGrant.findMany({
        where,
        orderBy: [{ startedAtUtc: "desc" }, { id: "desc" }],
        take: limit,
      }),
      prisma.supportAccessGrant.count({ where }),
    ]);
    // `total` and `limit` are SIBLINGS of `grants`: the page can now say
    // "Showing 50 of 137" instead of "50 support grants", and no caller that
    // only reads `grants` sees a different shape.
    // Names beside the ids: the operator reads which customer and workspace a
    // row is over without resolving a uuid by hand.
    return reply.send({
      grants: await withCustomerNames(rows.map(projectSupportGrant)),
      total,
      limit,
    });
  });

  // ── OA-13 — support access is REQUESTED by staff and APPROVED by the customer ──
  //
  // Operator side (platform staff, verified second factor, step-up — the same
  // ceremony as the emergency start): state the customer, the scope, the reason
  // and the duration. Nothing is granted: the row is PENDING until an owner or
  // administrator of that exact customer approves it in their own session.
  const sendLifecycleError = (reply: FastifyReply, err: unknown) => {
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (!e?.statusCode || !e.code) throw err;
    return reply.code(e.statusCode).send({ error: { code: e.code, message: e.message } });
  };
  const SupportRequestBody = z.object({
    teamId: z.string().uuid(),
    organizationId: z.string().uuid(),
    scopeTeamId: z.string().uuid().nullable().optional(),
    reason: z.string().min(8).max(600),
    durationMinutes: z
      .number()
      .int()
      .min(SUPPORT_ACCESS_MIN_DURATION_SECONDS / 60)
      .max(SUPPORT_ACCESS_MAX_DURATION_SECONDS / 60),
  });
  app.post("/v1/support-access/requests", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = SupportRequestBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "INVALID_BODY",
          message:
            "Check the request: a reason of at least eight characters, a duration between 15 minutes and 8 hours, and ids that are uuids.",
          requestId: req.id,
        },
      });
    }
    const body = parsed.data;
    if (!(await requirePlatformStaff(req, reply))) return;
    // `teamId` is the staff actor's OWN workspace: the anchor of the capability
    // check and the step-up, exactly as on /start. It is not the customer.
    const auth = await authorizeOrFail(req, reply, { teamId: body.teamId, permission: "identity.org_policy.manage" });
    if (!auth) return;
    {
      const gate = await requireStepUpForSensitiveAction({ req, reply, teamId: body.teamId, userId: auth.actorUserId, purpose: "ORG_SECURITY_POLICY_UPDATE" });
      if (gate.sent) return;
    }
    try {
      const { grant, notification } = await requestSupportAccess({
        supportUserId: auth.actorUserId,
        organizationId: body.organizationId,
        teamId: body.scopeTeamId ?? null,
        reason: body.reason,
        durationSeconds: body.durationMinutes * 60,
        anchorTeamId: body.teamId,
      });
      return reply.code(201).send({ request: projectSupportGrant(grant), notification });
    } catch (err) {
      return sendLifecycleError(reply, err);
    }
  });
  app.post("/v1/support-access/requests/:grantId/withdraw", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const params = z.object({ grantId: z.string().uuid() }).safeParse(req.params ?? {});
    if (!params.success) return reply.code(400).send({ error: { code: "INVALID_BODY" } });
    // Withdrawing is the containment direction, like revoke: platform staff,
    // no further ceremony.
    const staff = await requirePlatformStaff(req, reply);
    if (!staff) return;
    try {
      const row = await withdrawSupportAccessRequest({ grantId: params.data.grantId, actorUserId: staff.actorUserId });
      return reply.send({ request: projectSupportGrant(row) });
    } catch (err) {
      return sendLifecycleError(reply, err);
    }
  });

  // Customer side. The caller is an ordinary signed-in customer; their
  // authority is an ACTIVE owner/administrator membership of the organization
  // the PERSISTED request names (the account holder for a personal workspace).
  // Nothing in the request chooses the organization that is checked, and the
  // staff member who asked is refused whatever membership they hold.
  app.get("/v1/support-access/customer/requests", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const q = z.object({ organizationId: z.string().uuid().optional() }).safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: { code: "INVALID_QUERY" } });
    const result = await listSupportAccessForCustomer({
      userId: getAuthUserId(req),
      organizationId: q.data.organizationId ?? null,
    });
    return reply.send(result);
  });
  const CustomerGrantParams = z.object({ grantId: z.string().uuid() });
  /*
   * OA-13 follow-up — ONE per-user budget across approve, deny and revoke.
   *
   * The organization security mutations beside these routes (security policy,
   * verified domains, break-glass) carry no per-user limiter of their own; the
   * repository's per-user limit for a sensitive account mutation is the one on
   * password change (`enforceRateLimit`, bound "global", refusal 429
   * `rate_limited`, `assertLimiterAvailable` when the store cannot decide).
   * Same helper and same shape here. Ten a minute: an administrator answering
   * several requests is not refused; a script walking grant ids is. Counted
   * before the grant is read, so probing ids spends the budget too.
   */
  const supportDecisionLimited = async (req: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    const rl = await enforceRateLimit({
      key: `support-access:customer-decision:user:${getAuthUserId(req)}`,
      bound: "global",
      max: 10,
      windowSec: 60,
    });
    if (rl.allowed) return false;
    assertLimiterAvailable(rl);
    await reply.code(429).send({ error: { code: "rate_limited" } });
    return true;
  };
  const SupportApprovalBody = z.object({
    // The terms the approver was shown. The approval is of these, or nothing.
    organizationId: z.string().uuid(),
    teamId: z.string().uuid().nullable(),
    accessLevel: z.string().min(1).max(24),
    durationSeconds: z.number().int().positive(),
  });
  app.post("/v1/support-access/customer/requests/:grantId/approve", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const params = CustomerGrantParams.safeParse(req.params ?? {});
    const body = SupportApprovalBody.safeParse(req.body ?? {});
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: { code: "INVALID_BODY", message: "State the request you are approving: its organization, workspace, access level and duration." } });
    }
    if (await supportDecisionLimited(req, reply)) return;
    const approverUserId = getAuthUserId(req);
    try {
      // Who may approve, and whether this is still the request that was shown,
      // BEFORE the step-up: a caller who could never approve is refused as such.
      const { grant } = await preflightSupportApproval({
        grantId: params.data.grantId,
        approverUserId,
        terms: body.data,
      });
      /*
       * OA-13 follow-up — STEP-UP ON APPROVAL, BY THE REPOSITORY'S OWN RULE.
       *
       * The comparable customer-side security mutations re-prove the person
       * with a fresh step-up: the organization security policy
       * (ORG_SECURITY_POLICY_UPDATE, above), verified domains
       * (ORG_DOMAIN_VERIFY / _REMOVE), member role changes (MEMBER_ROLE_CHANGE)
       * and API keys. Approving support access discloses the customer's record
       * titles and record owners' email addresses to PROOVRA staff, so it is
       * held to the same rule, with the challenge bound to THIS request.
       * Fails closed like the domain writes: no workspace to step up in, no
       * approval.
       *
       * Deny and revoke are NOT gated: they are the containment direction
       * (they only ever end or prevent access), as break-glass revoke is not.
       */
      const stepUpTeamId = await supportApprovalStepUpWorkspace(prisma, {
        organizationId: grant.organizationId,
        userId: approverUserId,
      });
      if (!stepUpTeamId) {
        return reply.code(409).send({
          error: {
            code: "STEP_UP_WORKSPACE_REQUIRED",
            message:
              "Approving support access needs a step-up confirmation, which is made in a workspace. Join a workspace of this organization, then try again. You can deny the request without one.",
          },
        });
      }
      const gate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: stepUpTeamId,
        userId: approverUserId,
        purpose: "ORG_SECURITY_POLICY_UPDATE",
        resourceKind: "support_access_grant",
        resourceId: grant.id,
      });
      if (gate.sent) return;
      const row = await approveSupportAccessRequest({
        grantId: params.data.grantId,
        approverUserId,
        terms: body.data,
      });
      return reply.send({ status: "ACTIVE", expiresAtUtc: row.expiresAtUtc.toISOString() });
    } catch (err) {
      return sendLifecycleError(reply, err);
    }
  });
  app.post("/v1/support-access/customer/requests/:grantId/deny", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const params = CustomerGrantParams.safeParse(req.params ?? {});
    if (!params.success) return reply.code(400).send({ error: { code: "INVALID_BODY" } });
    if (await supportDecisionLimited(req, reply)) return;
    try {
      await denySupportAccessRequest({ grantId: params.data.grantId, deniedByUserId: getAuthUserId(req) });
      return reply.send({ status: "DENIED" });
    } catch (err) {
      return sendLifecycleError(reply, err);
    }
  });
  app.post("/v1/support-access/customer/requests/:grantId/revoke", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const params = CustomerGrantParams.safeParse(req.params ?? {});
    if (!params.success) return reply.code(400).send({ error: { code: "INVALID_BODY" } });
    if (await supportDecisionLimited(req, reply)) return;
    try {
      await revokeSupportAccessAsCustomer({ grantId: params.data.grantId, revokedByUserId: getAuthUserId(req) });
      return reply.send({ status: "REVOKED" });
    } catch (err) {
      return sendLifecycleError(reply, err);
    }
  });

  // ── §10.6 Step 4 — break-glass EMERGENCY OPERATE (CONSUMES a grant) ─────
  // The runtime COMPOSITION point: an incident responder presenting an ACTIVE
  // EMERGENCY_OPERATOR grant + server-verified step-up performs a RESTRICTED
  // containment operation. Authorization runs through the bounded emergency
  // OVERLAY over canonical authorize (`authorizeWithEmergencyOverlay`), whose
  // decision is deferred entirely to the ONE break-glass authority. The action
  // string is matched against the operator allowlist there; destructive
  // Evidence / legal-hold / retention / billing actions are NEVER on it. With
  // no emergency entry the overlay delegates verbatim to canonical authorize.
  const EmergencyRevokeBody = z.object({
    teamId: z.string().uuid(),
    organizationId: z.string().uuid(),
    grantId: z.string().uuid(),
    // Retained for older clients; the use proof is now the holder's own
    // step-up, verified below (AUD-0037).
    stepUpProofId: z.string().min(1).optional(),
    /**
     * The workspace the holder's step-up is bound to. Defaults to `teamId`
     * (a customer administrator steps up in their own workspace); a platform
     * responder who is no member of the customer workspace steps up in one of
     * their own. The challenge is bound to the holder and to THIS grant.
     */
    stepUpTeamId: z.string().uuid().optional(),
    reason: z.string().min(8).max(600),
  });
  app.post("/v1/break-glass/emergency/sessions/revoke", { preHandler: requireAuth }, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = EmergencyRevokeBody.parse(req.body ?? {});
    /*
     * AUD-0037 (R-BG-001) — the NAMED HOLDER uses the grant: a platform
     * responder or the customer Organization administrator it names. The use
     * was gated on platform staff (so a named customer administrator was
     * refused) and bound to the ACTIVATOR's step-up proof (which a holder who
     * is not the activator cannot present). The ONE break-glass authority
     * below still binds the actor to the grant's holder, the grant to the
     * Organization, the time box and the restricted capability; the proof is
     * now the holder's own fresh step-up, bound to this grant.
     */
    const holderUserId = getAuthUserId(req);
    const stepUp = await requireStepUpForSensitiveAction({
      req,
      reply,
      teamId: body.stepUpTeamId ?? body.teamId,
      userId: holderUserId,
      purpose: "ORG_SECURITY_POLICY_UPDATE",
      resourceKind: "break_glass_grant",
      resourceId: body.grantId,
    });
    if (stepUp.sent) return;
    // The overlay binds the grant to `organizationId`, and the action below runs
    // on `teamId`. Both come from the request, so nothing tied them together: a
    // grant on one Organization could end the sessions of a workspace in another.
    const revokeTeam = await prisma.team.findUnique({ where: { id: body.teamId }, select: { organizationId: true } });
    if (revokeTeam?.organizationId !== body.organizationId) {
      return reply.code(403).send({ error: { code: "break_glass_denied", reason: "org_scope_mismatch" } });
    }
    const authz = await authorizeWithEmergencyOverlay(req, reply, {
      teamId: body.teamId,
      organizationId: body.organizationId,
      permission: "identity.org_policy.manage",
      action: "session.revoke",
      grantId: body.grantId,
      stepUpProofId: stepUp.verifiedChallengeId,
      holderStepUpVerified: true,
    });
    if (!authz) return; // overlay already sent the bounded deny/401/503
    // On allow, perform the canonical containment operation. No membership is
    // minted; the overlay audited the emergency decision at critical severity.
    const result = await emergencyOrgRevoke({ teamId: body.teamId, actorUserId: authz.actorUserId, reason: body.reason });
    return reply.send({ viaEmergency: authz.viaEmergency, capability: authz.emergencyCapability ?? null, ...result });
  });

  // ── §10.8 CLOSURE FIX 1 / HARDENING FIX 1 — server-authoritative
  // support-context ENTRY ─────────────────────────────────────────────────
  // The support actor explicitly enters Support context for a grant they
  // already hold (minted by `/v1/support-access/start` above). The server
  // re-validates that EXACT grant against the DB — ACTIVE, unexpired,
  // unrevoked, `supportUserId` === the authenticated caller — and, ONLY on
  // success, mints an OPAQUE signed token BOUND to the caller's CURRENT
  // authenticated session (`getAuthSessionId` — the hashed `sid` claim
  // `requireAuth` already resolved onto `req.user`). This route performs NO
  // grant mutation (read-only); the grant authority stays entirely in
  // support-access.service.ts. The returned token is what the client
  // attaches as `x-proovra-support-context` on subsequent requests — it
  // REPLACES the deleted client-controlled `x-proovra-support-mode` boolean.
  // Mode / scope / org / workspace / action / approval are NEVER carried in
  // the token; every one of those is re-resolved from the persisted grant
  // by `applySupportAccessGuard` (support-runtime.service.ts) on every
  // subsequent request. `middleware/authorize.ts` requires the token's
  // `sessionIdHash` to match the PRESENTING request's session — minting
  // here from a different session than the one that later presents the
  // token always fails closed.
  const SupportEnterBody = z.object({
    teamId: z.string().uuid(),
    grantId: z.string().uuid(),
  });
  app.post(
    "/v1/support-access/enter",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = SupportEnterBody.parse(req.body ?? {});
      // PHASE 12B C10 — platform staff first, then the same capability gate as
      // /start and /revoke.
      if (!(await requirePlatformStaff(req, reply))) return;
      const auth = await authorizeOrFail(req, reply, {
        teamId: body.teamId,
        permission: "identity.org_policy.manage",
      });
      if (!auth) return;
      /*
       * OWN-2 — step-up on ENTRY as well as on minting.
       *
       * A grant is durable and a session is not. Without this, a grant minted
       * behind step-up hours earlier could be entered from any later session
       * of the same staff account with no second factor — which makes the
       * ceremony on `/start` a one-time cost rather than a control on the
       * act of actually reading customer data.
       */
      {
        const gate = await requireStepUpForSensitiveAction({ req, reply, teamId: body.teamId, userId: auth.actorUserId, purpose: "ORG_SECURITY_POLICY_UPDATE" });
        if (gate.sent) return;
      }
      // Fail closed BEFORE any grant read: a request whose session cannot
      // be resolved (e.g. a pre-Phase-19 token with no `sid`) can never
      // mint a session-bound token — there is nothing to bind it to.
      let sessionIdHash: string;
      try {
        sessionIdHash = getAuthSessionId(req);
      } catch {
        return reply.code(403).send({
          error: { code: "SUPPORT_CONTEXT_ENTRY_DENIED", reason: "session_unresolved" },
        });
      }
      const validated = await validateGrantForSupportContextEntry({
        actorUserId: auth.actorUserId,
        grantId: body.grantId,
      });
      // D32 — entry is audited in its own right, on every outcome that
      // reached the grant decision.
      // W5 (PRA-C-03) — a successful entry is written to both trails before the
      // token exists; if it cannot be, no token is minted.
      try {
        await recordSupportContextEntry({
          actorUserId: auth.actorUserId,
          grantId: body.grantId,
          anchorTeamId: body.teamId,
          outcome: validated.valid ? "success" : "denied",
          reason: validated.valid ? null : validated.reason,
          ipAddress: ip(req),
          userAgent: (req.headers["user-agent"] as string) ?? null,
        });
      } catch {
        return reply.code(503).send({
          error: {
            code: "SUPPORT_CONTEXT_AUDIT_UNAVAILABLE",
            message: "Support context entry must be audited, and the audit could not be written. Nothing was minted; try again.",
          },
        });
      }
      if (!validated.valid) {
        return reply.code(403).send({
          error: { code: "SUPPORT_CONTEXT_ENTRY_DENIED", reason: validated.reason },
        });
      }
      const token = signSupportContextToken({
        grantId: validated.grant.id,
        supportUserId: validated.grant.supportUserId,
        sessionIdHash,
      });
      return reply.send({
        supportContextToken: token,
        expiresInSeconds: SUPPORT_CONTEXT_TOKEN_TTL_SECONDS,
      });
    },
  );

  // ── §10.8 Step 5 — support runtime PER-REQUEST GUARD ───────────────────
  // Support-access ENFORCEMENT is NOT a client-called oracle. It runs
  // server-side on the canonical authorization path (`evaluateAuthorize` →
  // `applySupportAccessGuard`, middleware/authorize.ts) for EVERY authorized
  // operation, with the action SERVER-DERIVED from the route permission and
  // the grant SERVER-PINNED by the caller's opaque support-context token
  // (never a client-controlled boolean — see CLOSURE FIX 1, 2026-07-23). The
  // former `/v1/support-access/authorize-action` oracle was removed
  // (2026-07-23) so authorization enforcement is never delegated to the
  // client. See phase-10-support-enforcement.test.ts for the behavioral
  // coverage.
}
