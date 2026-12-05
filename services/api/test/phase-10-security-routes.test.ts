/**
 * PHASE 10 §10.4/§10.6/§10.8 — PRODUCTION-ROUTE tests (fastify inject) through
 * the real `enterpriseSecurityRoutes` handlers: authorization + step-up +
 * canonical-service calls. Only auth/step-up/db process boundaries are mocked.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";

const H = vi.hoisted(() => ({
  actorUserId: "admin-1",
  authAllowed: true,
  /** PV-ORG-001 — which denial checkOrgAccess reports when authAllowed is false. */
  orgDenial: "forbidden" as "forbidden" | "not_found",
  stepUpSent: false,
  readiness: {
    hasActiveSsoConnection: true, ssoConnectionTested: true, hasVerifiedDomain: true,
    hasBreakGlassReadiness: true, unresolvedPersonalCustodyUserIds: [] as string[], contractActive: true,
  },
  writes: [] as string[],
  // §10.6 emergency-operate + §10.8 support-runtime consumption seams.
  emergencyAllow: true,
  emergencyReason: "forbidden_action" as string,
  emergencyAction: "" as string,
  supportContext: null as null | { grantId: string; supportActorUserId: string; organizationId: string; teamId: string | null; mode: string; reason: string; expiresAtUtc: string },
  supportContextReason: "no_grant" as string,
  supportAllow: true,
  supportDenyReason: "support_read_only" as string,
  supportActionSeen: "" as string,
  policyResolution: "org" as "org" | "not_provisioned" | "not_applicable",
  stepUpBoundTeamId: "" as string,
}));

vi.mock("../src/auth.js", () => ({ getAuthUserId: () => H.actorUserId }));
// The routes read the scope a grant names and the Organization of the workspace
// an emergency action runs on.
vi.mock("../src/db.js", () => ({
  prisma: {
    organizationSecurityPolicy: { findUnique: async () => null },
    organization: { findUnique: async () => ({ id: "44444444-4444-4444-8444-444444444444" }) },
    team: { findUnique: async () => ({ organizationId: "44444444-4444-4444-8444-444444444444" }) },
  },
}));
// AUD-0021 — the fake session verified a second factor (platform routes require it).
vi.mock("../src/middleware/auth.js", () => ({
  requireAuth: async (req: { user?: Record<string, unknown> }) => {
    req.user = { ...(req.user ?? {}), mfaAt: Math.floor(Date.now() / 1000) };
  },
}));
// PHASE 12B C10 — support-access / break-glass are now PLATFORM-STAFF gated
// (they previously gated on the CUSTOMER capability `identity.org_policy.manage`
// alone, so an org admin could mint support access over their own org). These
// tests drive the staff-authorized path; the non-staff concealed-denial matrix
// lives in phase-12b-identity-security-matrix.test.ts.
vi.mock("../src/services/platform-admin.service.js", () => ({
  isPlatformAdmin: async () => true,
}));
vi.mock("../src/middleware/authorize.js", () => ({
  authorizeOrFail: async (_req: unknown, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
    if (!H.authAllowed) { reply.code(403).send({ error: { code: "permission_denied" } }); return null; }
    return { actorUserId: H.actorUserId, teamId: "ws-1" };
  },
}));
vi.mock("../src/services/identity-security/step-up-middleware.js", () => ({
  requireStepUpForSensitiveAction: async (input: { teamId: string; reply: { code: (n: number) => { send: (b: unknown) => void } } }) => {
    H.stepUpBoundTeamId = input.teamId;
    if (H.stepUpSent) { input.reply.code(401).send({ error: { code: "STEP_UP_REQUIRED" } }); return { sent: true }; }
    return { sent: false, verifiedChallengeId: "verified-chal-1" };
  },
}));
// Canonical services — assert the routes CALL them (behavioral), not re-impl.
// PHASE 12 CORRECTION 1 — the org-keyed OrganizationSecurityPolicy authority.
// The REAL module (its pure `orgAccessDenial` rendering included), with only
// the gate's decision replaced.
vi.mock("../src/services/organization/org-access.js", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  checkOrgAccess: async () => (H.authAllowed ? { kind: "ok", orgId: "org-1", role: "ORG_ADMIN" } : { kind: H.orgDenial }),
}));
vi.mock("../src/services/identity/org-security-policy.service.js", () => ({
  resolveOrgPolicyByOrgId: async () => {
    if (H.policyResolution === "not_provisioned") { const e = new Error("no policy") as Error & { statusCode: number; code: string }; e.statusCode = 503; e.code = "POLICY_NOT_PROVISIONED"; throw e; }
    if (H.policyResolution === "not_applicable") return { applicability: "NOT_APPLICABLE", reason: "SYSTEM" };
    return { applicability: "ORGANIZATION", organizationId: "org-1", policy: { policyVersion: 1, ssoRequired: false } };
  },
  orgCanonicalTeamId: async () => "team-1",
  // IDENT-008 — no policy here requires SSO, so every edit is unrestricted.
  classifyPolicyEditUnderMandatorySso: async () => "unrestricted",
  applySecurityPolicyPatch: async (i: { patch: Record<string, unknown>; expectedPolicyVersion?: number | null }) => {
    // Optimistic concurrency — a stale expected version is a 409 with ZERO write.
    if (i.expectedPolicyVersion === 999) {
      const e = new Error("stale") as Error & { statusCode: number; code: string; details: unknown };
      e.statusCode = 409; e.code = "POLICY_VERSION_CONFLICT"; e.details = { expected: 999, current: 1 };
      throw e;
    }
    H.writes.push("applySecurityPolicyPatch");
    return { policyVersion: 2, ...i.patch };
  },
  checkHighSecurityReadiness: async () => {
    const { evaluateHighSecurityActivation } = await import("../src/services/identity/enterprise-security-policy.policy.js");
    return { readiness: evaluateHighSecurityActivation(H.readiness), prerequisites: H.readiness };
  },
  activateHighSecurityMode: async () => {
    H.writes.push("activateHighSecurityMode");
    const { evaluateHighSecurityActivation } = await import("../src/services/identity/enterprise-security-policy.policy.js");
    const v = evaluateHighSecurityActivation(H.readiness);
    return v.ok ? { ok: true, policy: { securityMode: "HIGH_SECURITY", policyVersion: 2 }, affectedSessionUserCount: 3 } : { ok: false, missing: (v as { missing: string[] }).missing };
  },
}));
vi.mock("../src/services/identity/break-glass.service.js", () => ({
  activateBreakGlass: async (i: { reason: string; stepUpProofId: string }) => {
    H.writes.push("activateBreakGlass");
    if (!i.stepUpProofId) { const e = new Error("no proof") as Error & { statusCode: number; code: string }; e.statusCode = 403; e.code = "BREAK_GLASS_STEP_UP_REQUIRED"; throw e; }
    return { id: "eag-1", grantedRole: "EMERGENCY_READ_ONLY", expiresAtUtc: new Date(Date.now() + 3600_000) };
  },
  revokeBreakGlass: async () => { H.writes.push("revokeBreakGlass"); },
  // The ONE emergency authority — the real overlay (authorize-emergency.ts) runs
  // and defers its entire decision here. We record the action it was evaluated
  // against so the route→overlay→authority chain is proven, not stubbed away.
  evaluateEmergencyAccess: async (_grantId: string, ctx: { actorUserId: string; organizationId: string; action: string }) => {
    H.emergencyAction = ctx.action;
    return H.emergencyAllow
      ? { allowed: true, actorUserId: ctx.actorUserId, organizationId: ctx.organizationId, capability: "operate" }
      : { allowed: false, reason: H.emergencyReason };
  },
}));
// Downstream containment operation — assert it runs ONLY on emergency allow.
vi.mock("../src/services/access-control/session-quarantine.service.js", () => ({
  emergencyOrgRevoke: async () => { H.writes.push("emergencyOrgRevoke"); return { usersRevoked: 2, sessionsAffected: 5 }; },
}));
// Support runtime authority — the route composes resolve + per-request guard.
vi.mock("../src/services/identity/support-runtime.service.js", () => ({
  resolveSupportRuntimeContext: async () => (H.supportContext ? { context: H.supportContext } : { context: null, reason: H.supportContextReason }),
  authorizeSupportAction: async (i: { action: string }) => { H.supportActionSeen = i.action; return H.supportAllow ? { allowed: true } : { allowed: false, reason: H.supportDenyReason }; },
}));
vi.mock("../src/services/identity/support-access.service.js", () => ({
  startSupportAccess: async (i: { accessLevel?: string; approvedByUserId?: string | null }) => {
    H.writes.push("startSupportAccess");
    if (i.accessLevel === "ELEVATED" && !i.approvedByUserId) { const e = new Error("approval") as Error & { statusCode: number; code: string }; e.statusCode = 403; e.code = "SUPPORT_APPROVAL_REQUIRED"; throw e; }
    return { id: "sag-1", accessLevel: i.accessLevel ?? "READ_ONLY", expiresAtUtc: new Date(Date.now() + 3600_000) };
  },
  revokeSupportAccess: async () => { H.writes.push("revokeSupportAccess"); },
}));

import { enterpriseSecurityRoutes } from "../src/routes/enterprise-security.routes.js";

const TEAM = "33333333-3333-4333-8333-333333333333";
const ORG = "44444444-4444-4444-8444-444444444444";
const EMG = "55555555-5555-4555-8555-555555555555";

let app: FastifyInstance;
beforeEach(async () => {
  H.authAllowed = true; H.orgDenial = "forbidden"; H.stepUpSent = false; H.writes.length = 0;
  H.emergencyAllow = true; H.emergencyReason = "forbidden_action"; H.emergencyAction = "";
  H.supportContext = { grantId: "sag-1", supportActorUserId: "support-1", organizationId: ORG, teamId: null, mode: "READ_ONLY", reason: "ticket", expiresAtUtc: new Date(Date.now() + 3600_000).toISOString() };
  H.supportContextReason = "no_grant"; H.supportAllow = true; H.supportDenyReason = "support_read_only"; H.supportActionSeen = "";
  H.readiness = { hasActiveSsoConnection: true, ssoConnectionTested: true, hasVerifiedDomain: true, hasBreakGlassReadiness: true, unresolvedPersonalCustodyUserIds: [], contractActive: true };
  H.policyResolution = "org"; H.stepUpBoundTeamId = "";
  app = Fastify();
  await app.register(enterpriseSecurityRoutes);
  await app.ready();
});

const stepUpHeaders = { "content-type": "application/json", "x-proovra-step-up-challenge-id": "chal-1" };

describe("§10.1/§10.7 — PATCH security policy (authorized + step-up)", () => {
  it("authorized manager with step-up patches the versioned policy", async () => {
    const res = await app.inject({ method: "PATCH", url: "/v1/security-policy", headers: stepUpHeaders, payload: { organizationId: ORG, ssoRequired: true, maxSessionAgeSeconds: 3600 } });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).policy.policyVersion).toBe(2);
    expect(H.writes).toContain("applySecurityPolicyPatch");
  });
  it("missing step-up → 401, ZERO policy write", async () => {
    H.stepUpSent = true;
    const res = await app.inject({ method: "PATCH", url: "/v1/security-policy", headers: { "content-type": "application/json" }, payload: { organizationId: ORG, ssoRequired: true } });
    expect(res.statusCode).toBe(401);
    expect(H.writes).toEqual([]);
  });
  it("PHASE 12B acceptance — GET fails closed 503 POLICY_NOT_PROVISIONED for a Customer org with no policy", async () => {
    H.policyResolution = "not_provisioned";
    const res = await app.inject({ method: "GET", url: `/v1/security-policy?organizationId=${ORG}` });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body).error.code).toBe("POLICY_NOT_PROVISIONED");
  });
  it("PHASE 12B acceptance — Personal/OWNED/SYSTEM return explicit NOT_APPLICABLE (no fabricated policy)", async () => {
    H.policyResolution = "not_applicable";
    const res = await app.inject({ method: "GET", url: `/v1/security-policy?organizationId=${ORG}` });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.applicability).toBe("NOT_APPLICABLE");
    expect(body.policy).toBeNull();
  });
  it("PHASE 12B acceptance — step-up binds to the org's ONE canonical team (workspace-independent)", async () => {
    const res = await app.inject({ method: "PATCH", url: "/v1/security-policy", headers: stepUpHeaders, payload: { organizationId: ORG, ssoRequired: true } });
    expect(res.statusCode).toBe(200);
    // The middleware was invoked with orgCanonicalTeamId(ORG) — the SAME
    // binding for every admin regardless of which workspace they operate in.
    expect(H.stepUpBoundTeamId).toBe("team-1");
  });

  it("PHASE 12B WAVE 1.2 — folded legacy fields flow through the ONE canonical writer", async () => {
    const res = await app.inject({
      method: "PATCH", url: "/v1/security-policy", headers: stepUpHeaders,
      payload: {
        organizationId: ORG,
        mfaRequiredFlag: true,
        allowedEmailDomains: ["ACME.com"],
        restrictedIpRanges: ["10.0.0.0/8"],
        reviewerSessionTimeoutSeconds: 3600,
        contributorSessionTimeoutSeconds: 1800,
        ssoReadyFlag: true,
        scimReadyFlag: false,
        notes: "compliance annotation",
      },
    });
    expect(res.statusCode).toBe(200);
    // The write went through applySecurityPolicyPatch (versioned canonical writer).
    expect(H.writes).toContain("applySecurityPolicyPatch");
    const body = JSON.parse(res.body).policy;
    expect(body.policyVersion).toBe(2);
    expect(body.mfaRequiredFlag).toBe(true);
  });

  it("stale expectedPolicyVersion → 409 conflict, ZERO write", async () => {
    const res = await app.inject({ method: "PATCH", url: "/v1/security-policy", headers: stepUpHeaders, payload: { organizationId: ORG, expectedPolicyVersion: 999, ssoRequired: true } });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error.code).toBe("POLICY_VERSION_CONFLICT");
    expect(H.writes).toEqual([]);
  });
  it("readiness dry-run returns the org-wide prerequisite verdict", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/security-policy/high-security/readiness?organizationId=${ORG}` });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).readiness.ok).toBe(true);
  });
  // PV-ORG-001 — one convention for the org family: a NON-member is told
  // exactly what a caller asking about a missing org is told (404); an ACTIVE
  // member without the role is told the truth (403). Neither writes.
  it("non-member → 404 identical to a missing org, ZERO write", async () => {
    H.authAllowed = false;
    H.orgDenial = "not_found";
    const res = await app.inject({ method: "PATCH", url: "/v1/security-policy", headers: stepUpHeaders, payload: { organizationId: ORG, ssoRequired: true } });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body)).toEqual({ error: { code: "not_found" } });
    expect(H.writes).toEqual([]);
  });
  it("member without the org-admin role → 403 forbidden, ZERO write", async () => {
    H.authAllowed = false;
    H.orgDenial = "forbidden";
    const res = await app.inject({ method: "PATCH", url: "/v1/security-policy", headers: stepUpHeaders, payload: { organizationId: ORG, ssoRequired: true } });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body)).toEqual({ error: { code: "forbidden" } });
    expect(H.writes).toEqual([]);
  });
});

describe("§10.4 — high-security atomic activation route", () => {
  it("all prerequisites met → activates HIGH_SECURITY + reports affected sessions", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/security-policy/high-security/activate", headers: stepUpHeaders, payload: { organizationId: ORG } });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.policy.securityMode).toBe("HIGH_SECURITY");
    expect(body.affectedSessionUserCount).toBe(3);
  });
  it("a missing prerequisite → 409, exact missing reasons, ZERO activation", async () => {
    H.readiness.hasVerifiedDomain = false;
    H.readiness.unresolvedPersonalCustodyUserIds = ["u1"];
    const res = await app.inject({ method: "POST", url: "/v1/security-policy/high-security/activate", headers: stepUpHeaders, payload: { organizationId: ORG } });
    expect(res.statusCode).toBe(409);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe("HIGH_SECURITY_PREREQUISITES_UNMET");
    expect(body.error.missing).toEqual(expect.arrayContaining(["verified_domain", "unresolved_personal_custody"]));
  });
});

describe("§10.6 — break-glass route", () => {
  it("activate with step-up proof → grant returned", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/break-glass/activate", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, emergencyUserId: EMG, reason: "SSO provider outage recovery" } });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).grant.grantedRole).toBe("EMERGENCY_READ_ONLY");
    expect(H.writes).toContain("activateBreakGlass");
  });
});

describe("§10.8 — support-access route (dual identity, read-only default)", () => {
  /*
   * OWN-2 — THESE TWO CASES GAINED HEADERS AND A FIELD, AND THAT IS THE POINT.
   *
   * They used to POST with `{"content-type": "application/json"}` and no more,
   * and they passed: minting standing access into a customer organization
   * needed the platform-staff gate and a capability, and nothing else. Break
   * glass, one section above, has always required step-up.
   *
   * Both now carry `stepUpHeaders` and name a customer approver — the two
   * controls OWN-2 adds — and the four cases below assert that removing either
   * one is refused. The change to these payloads is not an accommodation; it is
   * the new contract, and the refusals are asserted rather than assumed.
   */
  const APPROVER = "77777777-7777-4777-8777-777777777777";

  /*
   * OA-13 — AN APPROVER NAMED BY STAFF IS NOT A CUSTOMER APPROVAL.
   *
   * These cases used to mint a grant by sending `approvedByUserId`: the id of
   * a customer administrator, typed by the operator. The customer now approves
   * a request in their own session (oa13-support-access-request-lifecycle
   * integration suite); this route is only the emergency start, read-only,
   * with its recorded reason, and it refuses the field.
   */
  const EMERGENCY = "customer IdP outage, no admin reachable";

  it("start records the support ACTOR and is READ_ONLY, labelled as an emergency start", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/support-access/start", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, reason: "investigate support ticket", customerApprovalUnavailableReason: EMERGENCY } });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).grant.accessLevel).toBe("READ_ONLY");
    expect(JSON.parse(res.body).grant.approvalBasis).toBe("EMERGENCY_NO_APPROVER");
  });

  it("an approver stated by staff is refused, and mints nothing", async () => {
    H.writes.length = 0;
    const res = await app.inject({ method: "POST", url: "/v1/support-access/start", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, reason: "investigate support ticket", approvedByUserId: APPROVER } });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe("SUPPORT_ACCESS_CUSTOMER_APPROVAL_REQUIRED");
    expect(H.writes).not.toContain("startSupportAccess");
  });

  it("ELEVATED without the customer → refused", async () => {
    H.writes.length = 0;
    const res = await app.inject({ method: "POST", url: "/v1/support-access/start", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, reason: "investigate support ticket", accessLevel: "ELEVATED", customerApprovalUnavailableReason: EMERGENCY } });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe("SUPPORT_ACCESS_LEVEL_UNSUPPORTED");
    expect(H.writes).not.toContain("startSupportAccess");
  });

  it("no customer approver and no stated reason → refused", async () => {
    // The ordinary path before OWN-2: a grant into a customer organization
    // with no customer anywhere in it, and nothing recorded about why.
    const res = await app.inject({ method: "POST", url: "/v1/support-access/start", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, reason: "investigate support ticket" } });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe("SUPPORT_ACCESS_APPROVER_REQUIRED");
  });

  it("no approver but a stated reason → allowed, because an outage is real", async () => {
    // The bounded exception. Requiring an approver unconditionally blocks
    // support during a customer-side outage, which is when support is most
    // needed — so the exception exists, and it has to say something.
    const res = await app.inject({ method: "POST", url: "/v1/support-access/start", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, reason: "investigate support ticket", customerApprovalUnavailableReason: "customer IdP outage, no admin reachable" } });
    expect(res.statusCode).toBe(200);
  });

  it("a reason too short to mean anything is not a reason", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/support-access/start", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, reason: "investigate support ticket", customerApprovalUnavailableReason: "n/a" } });
    expect(res.statusCode).toBe(400);
  });

  /*
   * THE STEP-UP GATE IS DRIVEN THROUGH THE HARNESS, NOT THROUGH A HEADER.
   *
   * This file mocks `requireStepUpForSensitiveAction` — deliberately, because
   * the ceremony has its own suite and what belongs here is whether the ROUTE
   * consults it. So omitting the header proves nothing (the mock never reads
   * one); `H.stepUpSent` makes the gate refuse, and a route that never called
   * it would sail past.
   *
   * `H.stepUpBoundTeamId` is also asserted: a gate anchored on the wrong
   * workspace is a gate, and is not this gate.
   */
  it("start consults the step-up gate, anchored on the request's workspace", async () => {
    H.stepUpBoundTeamId = "";
    await app.inject({ method: "POST", url: "/v1/support-access/start", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, reason: "investigate support ticket", customerApprovalUnavailableReason: EMERGENCY } });
    expect(H.stepUpBoundTeamId, "/start never called the step-up gate").toBe(TEAM);
  });

  it("start is refused when step-up is not satisfied, and mints nothing", async () => {
    H.stepUpSent = true;
    H.writes.length = 0;
    const res = await app.inject({ method: "POST", url: "/v1/support-access/start", headers: stepUpHeaders, payload: { teamId: TEAM, organizationId: ORG, reason: "investigate support ticket", customerApprovalUnavailableReason: EMERGENCY } });
    expect(res.statusCode, "a support grant was minted with no step-up").toBe(401);
    expect(H.writes, "a grant was written behind an unsatisfied step-up").not.toContain("startSupportAccess");
  });

  it("entering a grant is refused when step-up is not satisfied", async () => {
    // A grant is durable and a session is not. Without step-up here, a grant
    // minted behind step-up hours earlier could be entered from any later
    // session of the same account with no second factor.
    H.stepUpSent = true;
    const res = await app.inject({ method: "POST", url: "/v1/support-access/enter", headers: stepUpHeaders, payload: { teamId: TEAM, grantId: GRANT } });
    expect(res.statusCode, "support context was entered with no step-up").toBe(401);
  });
});

// The GRANT the emergency-operate route consumes (uuid; the mocked authority
// records the action it is evaluated against).
const GRANT = "66666666-6666-4666-8666-666666666666";

describe("§10.6 Step 4 — break-glass EMERGENCY OPERATE (route CONSUMES a grant via the overlay)", () => {
  const emgPayload = { teamId: TEAM, organizationId: ORG, grantId: GRANT, stepUpProofId: "verified-chal-1", reason: "contain compromised sessions" };

  it("valid grant + allowlisted action → overlay allows → canonical revoke runs (viaEmergency)", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/break-glass/emergency/sessions/revoke", headers: { "content-type": "application/json" }, payload: emgPayload });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.viaEmergency).toBe(true);
    expect(body.usersRevoked).toBe(2);
    // The overlay was evaluated against the RESTRICTED operator action string.
    expect(H.emergencyAction).toBe("session.revoke");
    // The containment op ran ONLY after the overlay allowed.
    expect(H.writes).toContain("emergencyOrgRevoke");
  });

  it("overlay denial (forbidden/expired/revoked) → 403 break_glass_denied, ZERO operation", async () => {
    H.emergencyAllow = false; H.emergencyReason = "grant_expired";
    const res = await app.inject({ method: "POST", url: "/v1/break-glass/emergency/sessions/revoke", headers: { "content-type": "application/json" }, payload: emgPayload });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error).toMatchObject({ code: "break_glass_denied", reason: "grant_expired" });
    // Fail closed: the canonical containment op was NEVER reached.
    expect(H.writes).not.toContain("emergencyOrgRevoke");
  });

  it("schema/infra unavailability → 503 (fail-closed retry posture), ZERO operation", async () => {
    H.emergencyAllow = false; H.emergencyReason = "schema_unavailable";
    const res = await app.inject({ method: "POST", url: "/v1/break-glass/emergency/sessions/revoke", headers: { "content-type": "application/json" }, payload: emgPayload });
    expect(res.statusCode).toBe(503);
    expect(H.writes).not.toContain("emergencyOrgRevoke");
  });
});

// §10.8 Step 5 — support enforcement is now server-side on the canonical
// authorization path (evaluateAuthorize → applySupportAccessGuard). Its
// behavioral coverage lives in phase-10-support-enforcement.test.ts; the former
// client-called `/authorize-action` oracle was removed so enforcement is never
// delegated to the client.
