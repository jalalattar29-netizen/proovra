/**
 * 2026-12-01 — Review settings save for a Team policy manager WITHOUT an
 * enrolled second factor: fresh, server-verified primary reauthentication
 * (PRIMARY_REAUTH step-up answer), live PostgreSQL, through the real routes.
 *
 * Owner decision: an authorized Team policy manager can save Review settings
 * after FRESH SERVER-VERIFIED REAUTHENTICATION; lacking enrolled MFA must not by
 * itself block ordinary Team policy management. Enterprise organizations, MFA
 * policy, elevated session risk and every review action keep the factor.
 *
 * Before the fix the first case answered `403 STEP_UP_ENROLLMENT_REQUIRED` at
 * /step-up/start (log: D:\pw\ty-notes\logs\auth-before-*.log).
 */
import IORedis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let signJwt: typeof import("../src/services/jwt.js").signJwt;
let hashSessionId: (sid: string) => string;
let hashPassword: typeof import("../src/services/email-password-auth.service.js").hashPassword;
let requiredLegalVersions: Record<string, unknown>;
let ensurePersonalWorkspace: typeof import("../src/services/platform-context/workspace-bootstrap.service.js").ensurePersonalWorkspace;
let sealSecret: typeof import("../src/services/security/mfa-secret-storage.js").sealSecret;
let totp: typeof import("../src/services/security/mfa-totp.js");
let stepUp: typeof import("../src/services/identity-security/step-up.service.js");
let eligibility: typeof import("../src/services/identity-security/step-up-primary-reauth.js");

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies are asserted field by field
type Res = { status: number; body: any; raw: string };
type User = { userId: string; email: string };

const PASSWORD = "Correct-horse-9-battery";
const POLICY = "GOVERNANCE_POLICY_UPDATE";
const KIND = "workspace_reviewer_ops_policy";

async function call(
  token: string,
  method: "GET" | "POST" | "PUT",
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<Res> {
  const res = await harness.app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${token}`,
      ...(payload !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    payload: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  await harness.handlersSettled();
  let body: unknown = null;
  try {
    body = JSON.parse(res.body);
  } catch {
    body = res.body;
  }
  return { status: res.statusCode, body, raw: res.body };
}

let seq = 0;
async function newUser(label: string, opts: { password?: boolean } = {}): Promise<User> {
  seq += 1;
  const email = `pr-${label}-${Date.now()}-${seq}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "Pr", lastName: label, provider: "EMAIL", providerUserId: email },
    select: { id: true },
  });
  await prisma.userLegalAcceptance.createMany({
    data: Object.entries(requiredLegalVersions).map(([policyKey, policyVersion]) => ({
      userId: user.id,
      policyKey,
      policyVersion: policyVersion as string,
      source: "integration-harness",
    })),
  });
  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerifiedAt: new Date(),
      ...(opts.password === false ? {} : { passwordHash: await hashPassword(PASSWORD) }),
    },
  });
  return { userId: user.id, email };
}

/** A Team subscription on the owner's PERSONAL workspace (Team is a personal-workspace tier). */
async function teamOwner(label: string, opts: { password?: boolean } = {}): Promise<User & { teamId: string }> {
  const u = await newUser(label, opts);
  const space = await ensurePersonalWorkspace({ userId: u.userId });
  const updated = await prisma.entitlement.updateMany({ where: { userId: u.userId }, data: { plan: "TEAM", active: true } });
  if (updated.count === 0) await prisma.entitlement.create({ data: { userId: u.userId, plan: "TEAM" } });
  await prisma.user.update({ where: { id: u.userId }, data: { currentWorkspaceId: space.teamId } });
  return { ...u, teamId: space.teamId };
}

async function enrolTotp(userId: string): Promise<string> {
  const sealed = sealSecret(totp.generateTotpSecretBytes());
  const now = new Date();
  return (
    await prisma.mfaFactor.create({
      data: {
        userId,
        kind: "TOTP",
        status: "ACTIVE",
        label: "Authenticator",
        secretCiphertext: Buffer.from(sealed.ciphertext),
        secretIv: Buffer.from(sealed.iv),
        secretAuthTag: Buffer.from(sealed.authTag),
        secretKekId: sealed.kekId,
        verifiedAtUtc: now,
        enrolledAt: now,
      },
      select: { id: true },
    })
  ).id;
}

/** A token whose sid has an inventory row, as every production sign-in writes. */
async function sessionToken(
  u: User,
  teamId: string,
  opts: { issuedMinutesAgo?: number; riskScore?: number; authMethod?: string } = {},
): Promise<{ token: string; sessionIdHash: string }> {
  const now = Math.floor(Date.now() / 1000);
  const token = signJwt(
    { sub: u.userId, provider: "EMAIL", email: u.email, authMethod: "PASSWORD", authAt: now } as never,
    process.env.AUTH_JWT_SECRET as string,
    3600,
  );
  const sid = (JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")) as { sid: string }).sid;
  const sessionIdHash = hashSessionId(sid);
  await prisma.authenticatedSession.create({
    data: {
      userId: u.userId,
      teamId,
      sessionIdHash,
      issuedAtUtc: new Date(Date.now() - (opts.issuedMinutesAgo ?? 60) * 60_000),
      lastSeenAtUtc: new Date(),
      expiresAtUtc: new Date(Date.now() + 24 * 3600_000),
      authMethod: opts.authMethod ?? "PASSWORD",
      riskScore: opts.riskScore ?? 0,
    } as never,
  });
  return { token, sessionIdHash };
}

const ws = (teamId: string, challengeId?: string) => ({
  "x-proovra-workspace-id": teamId,
  ...(challengeId ? { "x-proovra-step-up-challenge-id": challengeId } : {}),
});

async function read(token: string, teamId: string): Promise<Res> {
  return call(token, "GET", `/v1/reviewer-ops/sla-policy?teamId=${teamId}`, undefined, { "x-proovra-workspace-id": teamId });
}

async function start(token: string, teamId: string, purpose: string = POLICY, resourceId: string = teamId, resourceKind = KIND): Promise<Res> {
  return call(token, "POST", "/v1/identity-security/step-up/start", { teamId, purpose, resourceKind, resourceId });
}

async function check(token: string, teamId: string, challengeId: string, answer: Record<string, unknown>): Promise<Res> {
  return call(token, "POST", "/v1/identity-security/step-up/check", { teamId, challengeId, ...answer });
}

async function save(token: string, teamId: string, body: Record<string, unknown>, challengeId?: string): Promise<Res> {
  return call(token, "POST", "/v1/reviewer-ops/sla-policy", { teamId, ...body }, ws(teamId, challengeId));
}

/** Start + answer with the password: an APPROVED primary-reauth challenge id. */
async function reauth(token: string, teamId: string): Promise<string> {
  const s = await start(token, teamId);
  expect(s.status, s.raw.slice(0, 300)).toBe(200);
  expect(s.body.method).toBe("PRIMARY_REAUTH");
  const c = await check(token, teamId, s.body.challenge.id, { password: PASSWORD });
  expect(c.status, c.raw.slice(0, 300)).toBe(200);
  expect(c.body.status).toBe("approved");
  return s.body.challenge.id as string;
}

async function policyRow(teamId: string) {
  return prisma.workspaceGovernancePolicy.findUnique({
    where: { teamId },
    select: { requireStepUpForApprove: true, reviewerInactivityHours: true, version: true } as never,
  }) as unknown as Promise<{ requireStepUpForApprove: boolean; reviewerInactivityHours: number | null; version: number } | null>;
}

async function challengeStatus(id: string): Promise<string> {
  return (await prisma.stepUpChallenge.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
}

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  ({ prisma } = await import("../src/db.js"));
  ({ signJwt } = await import("../src/services/jwt.js"));
  ({ hashSessionId } = await import("../src/services/identity-security/session-revocation.service.js"));
  ({ hashPassword } = await import("../src/services/email-password-auth.service.js"));
  ({ REQUIRED_LEGAL_VERSIONS: requiredLegalVersions } = await import("../src/legal/legal-versioning.js"));
  ({ ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js"));
  ({ sealSecret } = await import("../src/services/security/mfa-secret-storage.js"));
  totp = await import("../src/services/security/mfa-totp.js");
  stepUp = await import("../src/services/identity-security/step-up.service.js");
  eligibility = await import("../src/services/identity-security/step-up-primary-reauth.js");
}, 240_000);

afterAll(async () => {
  await harness?.cleanup();
});

describe("Team owner without a second factor saves Review settings after a password reauthentication", () => {
  it("GET says reauth; save asks; start answers PRIMARY_REAUTH (5 min); password approves; save + readback; replay refused", async () => {
    const o = await teamOwner("happy");
    const { token } = await sessionToken(o, o.teamId);

    const g0 = await read(token, o.teamId);
    expect(g0.status, g0.raw.slice(0, 300)).toBe(200);
    expect(g0.body.viewer).toMatchObject({ canManage: true, verification: "reauth" });
    expect(g0.body.viewer.reauthMethods).toEqual(["password", "sign_in_again"]);
    expect(g0.body.viewer.acceptedFactors).toEqual(["TOTP", "SMS", "WHATSAPP"]);
    const v0 = g0.body.version as number;

    const asked = await save(token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } });
    expect(asked.status).toBe(401);
    expect(asked.body.error.code).toBe("STEP_UP_REQUIRED");
    expect(asked.body.error.details.reason).toBe("save_policy_requires_reauth");

    const s = await start(token, o.teamId);
    expect(s.status, s.raw.slice(0, 300)).toBe(200);
    expect(s.body.method).toBe("PRIMARY_REAUTH");
    expect(s.body.challenge.status).toBe("PENDING");
    expect(s.body.reauthMethods).toEqual(["password", "sign_in_again"]);
    const ttlMs = Date.parse(s.body.challenge.expiresAtUtc) - Date.now();
    expect(ttlMs).toBeGreaterThan(0);
    expect(ttlMs).toBeLessThanOrEqual(300_000);

    const c = await check(token, o.teamId, s.body.challenge.id, { password: PASSWORD });
    expect(c.status, c.raw.slice(0, 300)).toBe(200);
    expect(c.body.status).toBe("approved");

    const saved = await save(
      token,
      o.teamId,
      { expectedVersion: v0, flags: { requireStepUpForApprove: true, reviewerInactivityHours: 36 } },
      s.body.challenge.id,
    );
    expect(saved.status, saved.raw.slice(0, 300)).toBe(200);
    expect(saved.body.version).toBe(v0 + 1);

    const g1 = await read(token, o.teamId);
    expect(g1.body.version).toBe(v0 + 1);
    expect(g1.body.flags.requireStepUpForApprove).toBe(true);
    expect(g1.body.flags.reviewerInactivityHours).toBe(36);

    // Single use: the same proof cannot save again.
    const replay = await save(token, o.teamId, { expectedVersion: v0 + 1, flags: { requireStepUpForApprove: false } }, s.body.challenge.id);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe("STEP_UP_REQUIRED");
    expect((await policyRow(o.teamId))?.requireStepUpForApprove).toBe(true);
  });

  it("a session signed in less than five minutes ago is approved at start (sign in again path); an adopted legacy row never is", async () => {
    const o = await teamOwner("recent", { password: false });
    const fresh = await sessionToken(o, o.teamId, { issuedMinutesAgo: 1, authMethod: "SOCIAL_OAUTH" });
    const g = await read(fresh.token, o.teamId);
    expect(g.body.viewer).toMatchObject({ verification: "reauth", reauthMethods: ["sign_in_again"] });
    const s = await start(fresh.token, o.teamId);
    expect(s.status, s.raw.slice(0, 300)).toBe(200);
    expect(s.body.method).toBe("PRIMARY_REAUTH");
    expect(s.body.challenge.status).toBe("APPROVED");
    const saved = await save(fresh.token, o.teamId, { expectedVersion: g.body.version, flags: { reviewerInactivityHours: 24 } }, s.body.challenge.id);
    expect(saved.status, saved.raw.slice(0, 300)).toBe(200);

    const adopted = await sessionToken(o, o.teamId, { issuedMinutesAgo: 1, authMethod: "ADOPTED_LEGACY" });
    const s2 = await start(adopted.token, o.teamId);
    expect(s2.status).toBe(200);
    expect(s2.body.challenge.status).toBe("PENDING");
    const old = await sessionToken(o, o.teamId, { issuedMinutesAgo: 6, authMethod: "SOCIAL_OAUTH" });
    const s3 = await start(old.token, o.teamId);
    expect(s3.body.challenge.status).toBe("PENDING");
    // No password on this account: a password answer is simply wrong.
    const c = await check(old.token, o.teamId, s3.body.challenge.id, { password: PASSWORD });
    expect(c.status).toBe(400);
  });
});

describe("refusals: wrong password, expiry, replay, bindings", () => {
  it("a wrong password writes nothing, spends the challenge, and attempts are limited", async () => {
    const o = await teamOwner("wrongpw");
    const { token } = await sessionToken(o, o.teamId);
    const v0 = (await read(token, o.teamId)).body.version as number;
    const s = await start(token, o.teamId);
    const bad = await check(token, o.teamId, s.body.challenge.id, { password: "not-the-password" });
    expect(bad.status).toBe(400);
    expect(bad.body.status).toBe("denied");
    expect(await challengeStatus(s.body.challenge.id)).toBe("DENIED");
    // The spent challenge cannot be answered again, even correctly, nor spent.
    const again = await check(token, o.teamId, s.body.challenge.id, { password: PASSWORD });
    expect(again.status).toBe(400);
    const spend = await save(token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } }, s.body.challenge.id);
    expect(spend.status).toBe(401);
    expect((await policyRow(o.teamId))?.requireStepUpForApprove ?? false).toBe(false);

    // Four more wrong answers (five denials in the window), then starting is refused.
    for (let i = 0; i < 4; i += 1) {
      const si = await start(token, o.teamId);
      expect(si.status, si.raw.slice(0, 200)).toBe(200);
      const ci = await check(token, o.teamId, si.body.challenge.id, { password: `wrong-${i}` });
      expect([400, 429]).toContain(ci.status);
    }
    const limited = await start(token, o.teamId);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("rate_limited");
  });

  it("an expired challenge can neither be answered nor spent", async () => {
    const o = await teamOwner("expired");
    const { token } = await sessionToken(o, o.teamId);
    const v0 = (await read(token, o.teamId)).body.version as number;
    const s = await start(token, o.teamId);
    await prisma.stepUpChallenge.update({ where: { id: s.body.challenge.id }, data: { expiresAtUtc: new Date(Date.now() - 1000) } });
    expect((await check(token, o.teamId, s.body.challenge.id, { password: PASSWORD })).status).toBe(400);

    const approved = await reauth(token, o.teamId);
    await prisma.stepUpChallenge.update({ where: { id: approved }, data: { expiresAtUtc: new Date(Date.now() - 1000) } });
    const late = await save(token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } }, approved);
    expect(late.status).toBe(401);
    expect((await policyRow(o.teamId))?.requireStepUpForApprove ?? false).toBe(false);
  });

  it("a cancelled approval (security change) and one whose holder enrolled a factor since are refused at spend", async () => {
    const o = await teamOwner("cancel");
    const { token } = await sessionToken(o, o.teamId);
    const v0 = (await read(token, o.teamId)).body.version as number;
    const a = await reauth(token, o.teamId);
    await stepUp.cancelOutstandingStepUpChallenges(o.userId);
    expect((await save(token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } }, a)).status).toBe(401);

    const b = await reauth(token, o.teamId);
    await enrolTotp(o.userId); // eligibility re-checked at spend: a factor is now held
    const r = await save(token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } }, b);
    expect(r.status).toBe(401);
    expect(await challengeStatus(b)).toBe("APPROVED");
    expect((await policyRow(o.teamId))?.requireStepUpForApprove ?? false).toBe(false);
  });

  it("a proof from another session, another user, another workspace or another purpose is refused", async () => {
    const o = await teamOwner("bind");
    const s1 = await sessionToken(o, o.teamId);
    const s2 = await sessionToken(o, o.teamId);
    const v0 = (await read(s1.token, o.teamId)).body.version as number;
    const proof = await reauth(s1.token, o.teamId);

    // Another session of the same person.
    expect((await save(s2.token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } }, proof)).status).toBe(401);
    // Another user (an ADMIN of the same workspace, no factor) presenting it.
    const admin = await newUser("bind-admin");
    await prisma.teamMember.create({ data: { teamId: o.teamId, userId: admin.userId, role: "ADMIN", status: "ACTIVE" } });
    const at = await sessionToken(admin, o.teamId);
    expect((await save(at.token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } }, proof)).status).toBe(401);
    // Another workspace the same person manages.
    const other = await teamOwner("bind-other");
    await prisma.teamMember.create({ data: { teamId: other.teamId, userId: o.userId, role: "ADMIN", status: "ACTIVE" } });
    const vOther = (await read(s1.token, other.teamId)).body.version as number;
    const cross = await save(s1.token, other.teamId, { expectedVersion: vOther, flags: { requireStepUpForApprove: true } }, proof);
    expect(cross.status).toBe(401);
    expect((await policyRow(other.teamId))?.requireStepUpForApprove ?? false).toBe(false);
    // Another purpose / resource: the approval cannot be consumed for them.
    for (const purpose of ["REVIEWER_OPS_REJECT", "REVIEW_APPROVAL_HIGH_RISK", "EXTERNAL_REVIEW_GRANT_ISSUE"] as const) {
      await expect(
        stepUp.consumeApprovedChallenge({
          teamId: o.teamId,
          userId: o.userId,
          challengeId: proof,
          purpose,
          resourceKind: KIND,
          resourceId: o.teamId,
          sessionIdHash: s1.sessionIdHash,
        }),
      ).rejects.toBeInstanceOf(stepUp.StepUpError);
    }
    await expect(
      stepUp.consumeApprovedChallenge({
        teamId: o.teamId,
        userId: o.userId,
        challengeId: proof,
        purpose: POLICY,
        resourceKind: KIND,
        resourceId: other.teamId,
        sessionIdHash: s1.sessionIdHash,
      }),
    ).rejects.toBeInstanceOf(stepUp.StepUpError);
    // Untouched by all of the above: still spendable by its own session.
    const ok = await save(s1.token, o.teamId, { expectedVersion: v0, flags: { reviewerInactivityHours: 12 } }, proof);
    expect(ok.status, ok.raw.slice(0, 300)).toBe(200);
  });

  it("cross-tenant: a non-member is refused whatever proof it holds; a header naming another workspace is 409", async () => {
    const a = await teamOwner("tenant-a");
    const b = await teamOwner("tenant-b");
    const ta = await sessionToken(a, a.teamId);
    const proof = await reauth(ta.token, a.teamId);
    const vb = (await read((await sessionToken(b, b.teamId)).token, b.teamId)).body.version as number;
    const r = await save(ta.token, b.teamId, { expectedVersion: vb, flags: { requireStepUpForApprove: true } }, proof);
    expect([403, 404]).toContain(r.status);
    const mismatch = await call(
      ta.token,
      "POST",
      "/v1/reviewer-ops/sla-policy",
      { teamId: b.teamId, expectedVersion: vb, flags: { requireStepUpForApprove: true } },
      ws(a.teamId, proof),
    );
    expect(mismatch.status).toBe(409);
    expect((await policyRow(b.teamId))?.requireStepUpForApprove ?? false).toBe(false);
    expect(await challengeStatus(proof)).toBe("APPROVED");
  });
});

describe("authority first, version before the proof", () => {
  it("a REVIEWER (MEMBER) or VIEWER is refused even with a valid reauthentication; GET says read-only with the reason", async () => {
    const o = await teamOwner("authz");
    for (const role of ["MEMBER", "VIEWER"] as const) {
      const m = await newUser(`authz-${role}`);
      await prisma.teamMember.create({ data: { teamId: o.teamId, userId: m.userId, role, status: "ACTIVE" } });
      const { token } = await sessionToken(m, o.teamId);
      const g = await read(token, o.teamId);
      if (g.status === 200) {
        expect(g.body.viewer).toMatchObject({ canManage: false, verification: "refused", reason: "governance_policy_manage_required" });
        expect(g.body.stepUpReadiness).toBeNull();
      }
      const s = await start(token, o.teamId);
      let proof: string | undefined;
      if (s.status === 200 && s.body.method === "PRIMARY_REAUTH") {
        const c = await check(token, o.teamId, s.body.challenge.id, { password: PASSWORD });
        if (c.status === 200) proof = s.body.challenge.id;
      }
      const r = await save(token, o.teamId, { expectedVersion: 0, flags: { requireStepUpForApprove: true } }, proof);
      expect(r.status, `${role}: ${r.raw.slice(0, 200)}`).toBe(403);
      if (proof) expect(await challengeStatus(proof)).toBe("APPROVED");
    }
    expect((await policyRow(o.teamId))?.requireStepUpForApprove ?? false).toBe(false);
  });

  it("a stale version answers 409 without overwriting and WITHOUT spending the proof; the same proof then saves", async () => {
    const o = await teamOwner("stale");
    const { token } = await sessionToken(o, o.teamId);
    const v0 = (await read(token, o.teamId)).body.version as number;
    const first = await reauth(token, o.teamId);
    expect((await save(token, o.teamId, { expectedVersion: v0, flags: { reviewerInactivityHours: 10 } }, first)).status).toBe(200);

    const proof = await reauth(token, o.teamId);
    const stale = await save(token, o.teamId, { expectedVersion: v0, flags: { reviewerInactivityHours: 99 } }, proof);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("POLICY_VERSION_CONFLICT");
    expect(stale.body.error.details).toMatchObject({ expectedVersion: v0, currentVersion: v0 + 1 });
    expect((await policyRow(o.teamId))?.reviewerInactivityHours).toBe(10);
    expect(await challengeStatus(proof)).toBe("APPROVED");

    const ok = await save(token, o.teamId, { expectedVersion: v0 + 1, flags: { reviewerInactivityHours: 20 } }, proof);
    expect(ok.status, ok.raw.slice(0, 300)).toBe(200);
    expect((await read(token, o.teamId)).body.flags.reviewerInactivityHours).toBe(20);
  });

  it("a save without expectedVersion is refused (400) and spends nothing", async () => {
    const o = await teamOwner("noversion");
    const { token } = await sessionToken(o, o.teamId);
    const proof = await reauth(token, o.teamId);
    const r = await save(token, o.teamId, { flags: { requireStepUpForApprove: true } }, proof);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("POLICY_EXPECTED_VERSION_REQUIRED");
    expect(await challengeStatus(proof)).toBe("APPROVED");
    expect((await policyRow(o.teamId))?.requireStepUpForApprove ?? false).toBe(false);
  });
});

describe("factor requirements that stay", () => {
  it("an Enterprise organization (and its MFA policy) keeps the factor: PRIMARY_REAUTH is refused at start and at spend", async () => {
    const A = harness.fixtures.teamA;
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: A.ownerUserId }, select: { id: true, email: true } });
    await prisma.user.update({ where: { id: owner.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
    const s = await sessionToken({ userId: owner.id, email: owner.email ?? "" }, A.teamId);
    const st = await start(s.token, A.teamId);
    expect(st.status, st.raw.slice(0, 300)).toBe(403);
    expect(st.body.error.code).toBe("STEP_UP_ENROLLMENT_REQUIRED");
    expect(st.body.error.message).toMatch(/an authenticator app or a verified phone/);
    expect(st.body.error.message).not.toMatch(/passkey|organization's sign-in/);

    const team = await prisma.team.findUniqueOrThrow({ where: { id: A.teamId }, select: { organizationId: true } });
    await prisma.organizationSecurityPolicy.updateMany({
      where: { organizationId: team.organizationId! },
      data: { mfaPolicyLevel: "ADMINS_ONLY" } as never,
    });
    const e = await eligibility.evaluatePrimaryReauthEligibility({
      teamId: A.teamId,
      userId: owner.id,
      purpose: POLICY,
      resourceKind: KIND,
      sessionIdHash: s.sessionIdHash,
    });
    expect(e).toMatchObject({ eligible: false, reason: "enterprise_organization" });

    // A forged APPROVED primary-reauth row is not spendable there either.
    const forged = await prisma.stepUpChallenge.create({
      data: {
        teamId: A.teamId,
        initiatedByUserId: owner.id,
        purpose: POLICY,
        resourceKind: KIND,
        resourceId: A.teamId,
        status: "APPROVED" as never,
        approvedAtUtc: new Date(),
        authnContext: "password",
        method: "PRIMARY_REAUTH",
        sessionIdHash: s.sessionIdHash,
        organizationId: team.organizationId,
        expiresAtUtc: new Date(Date.now() + 120_000),
      } as never,
    });
    await expect(
      stepUp.consumeApprovedChallenge({
        teamId: A.teamId,
        userId: owner.id,
        challengeId: forged.id,
        purpose: POLICY,
        resourceKind: KIND,
        resourceId: A.teamId,
        sessionIdHash: s.sessionIdHash,
      }),
    ).rejects.toBeInstanceOf(stepUp.StepUpError);
  });

  it("elevated session risk keeps the factor: GET says enroll_required, start refuses with the reason, an approval stops being spendable", async () => {
    const o = await teamOwner("risk");
    const risky = await sessionToken(o, o.teamId, { riskScore: 40 });
    const g = await read(risky.token, o.teamId);
    expect(g.body.viewer).toMatchObject({ canManage: true, verification: "enroll_required", enrollReason: "elevated_session_risk" });
    const st = await start(risky.token, o.teamId);
    expect(st.status).toBe(403);
    expect(st.body.error.code).toBe("STEP_UP_ENROLLMENT_REQUIRED");
    expect(st.body.error.details?.reason).toBe("elevated_session_risk");
    const asked = await save(risky.token, o.teamId, { expectedVersion: g.body.version, flags: { requireStepUpForApprove: true } });
    expect(asked.body.error.details.reason).toBe("save_policy_requires_mfa");

    const calm = await sessionToken(o, o.teamId);
    const proof = await reauth(calm.token, o.teamId);
    await prisma.authenticatedSession.updateMany({ where: { sessionIdHash: calm.sessionIdHash }, data: { riskScore: 45 } });
    const r = await save(calm.token, o.teamId, { expectedVersion: g.body.version, flags: { requireStepUpForApprove: true } }, proof);
    expect(r.status).toBe(401);
    expect((await policyRow(o.teamId))?.requireStepUpForApprove ?? false).toBe(false);
  });

  it("an owner with an authenticator app keeps the factor path; PRIMARY_REAUTH is neither offered nor accepted", async () => {
    const o = await teamOwner("totp");
    await enrolTotp(o.userId);
    const { token, sessionIdHash } = await sessionToken(o, o.teamId);
    const g = await read(token, o.teamId);
    expect(g.body.viewer).toMatchObject({ verification: "factor", reauthMethods: [] });
    const asked = await save(token, o.teamId, { expectedVersion: g.body.version, flags: { requireStepUpForApprove: true } });
    expect(asked.body.error.details.reason).toBe("save_policy_requires_mfa");
    const s = await start(token, o.teamId);
    expect(s.status, s.raw.slice(0, 300)).toBe(200);
    expect(s.body.method).toBe("TOTP");
    const pw = await check(token, o.teamId, s.body.challenge.id, { password: PASSWORD });
    expect(pw.status).toBe(400);
    expect(pw.body.error?.code).toBe("STEP_UP_METHOD_MISMATCH");
    const forged = await prisma.stepUpChallenge.create({
      data: {
        teamId: o.teamId,
        initiatedByUserId: o.userId,
        purpose: POLICY,
        resourceKind: KIND,
        resourceId: o.teamId,
        status: "APPROVED" as never,
        approvedAtUtc: new Date(),
        authnContext: "password",
        method: "PRIMARY_REAUTH",
        sessionIdHash,
        expiresAtUtc: new Date(Date.now() + 120_000),
      } as never,
    });
    const r = await save(token, o.teamId, { expectedVersion: g.body.version, flags: { requireStepUpForApprove: true } }, forged.id);
    expect(r.status).toBe(401);
    expect((await policyRow(o.teamId))?.requireStepUpForApprove ?? false).toBe(false);
  });

  it("review actions never accept PRIMARY_REAUTH: starting one for a review purpose is the enrolment requirement", async () => {
    const o = await teamOwner("review");
    const { token } = await sessionToken(o, o.teamId);
    for (const purpose of ["REVIEW_APPROVAL_HIGH_RISK", "REVIEWER_OPS_REJECT", "REVIEWER_OPS_ARCHIVE", "REVIEWER_OPS_ESCALATION_RESOLVE", "REVIEWER_OPS_BULK_ACTION", "EXTERNAL_REVIEW_GRANT_ISSUE"]) {
      const s = await start(token, o.teamId, purpose, o.teamId, "review_workflow");
      expect(s.status, `${purpose}: ${s.raw.slice(0, 200)}`).toBe(403);
      expect(s.body.error.code).toBe("STEP_UP_ENROLLMENT_REQUIRED");
      expect(s.body.error.message).toMatch(/an authenticator app or a verified phone/);
    }
  });

  it("stepUpReadiness counts the members a checkbox affects and those without an accepted factor", async () => {
    const o = await teamOwner("ready");
    const a = await newUser("ready-a");
    const b = await newUser("ready-b");
    await prisma.teamMember.create({ data: { teamId: o.teamId, userId: a.userId, role: "ADMIN", status: "ACTIVE" } });
    await prisma.teamMember.create({ data: { teamId: o.teamId, userId: b.userId, role: "ADMIN", status: "ACTIVE" } });
    const { token } = await sessionToken(o, o.teamId);
    const before = (await read(token, o.teamId)).body.stepUpReadiness;
    expect(before.requireStepUpForApprove.affectedMembers).toBeGreaterThanOrEqual(3);
    expect(before.requireStepUpForApprove.withoutAcceptedFactor).toBe(before.requireStepUpForApprove.affectedMembers);
    await enrolTotp(b.userId);
    const after = (await read(token, o.teamId)).body.stepUpReadiness;
    expect(after.requireStepUpForApprove.withoutAcceptedFactor).toBe(before.requireStepUpForApprove.withoutAcceptedFactor - 1);
    expect(after.requireStepUpForApprove.acceptedFactors).toEqual(["TOTP", "SMS", "WHATSAPP"]);
  });
});

// -----------------------------------------------------------------------------
// Review fixes (2026-12-01): M-1 scope on (purpose, resource kind); L-5 cap at
// answer time.
// -----------------------------------------------------------------------------

const GOV_KIND = "workspace_governance_policy";

async function putGovernance(token: string, teamId: string, body: Record<string, unknown>, challengeId?: string): Promise<Res> {
  return call(token, "PUT", "/v1/governance/policy", body, ws(teamId, challengeId));
}

async function governanceRow(teamId: string) {
  return prisma.workspaceGovernancePolicy.findUnique({
    where: { teamId },
    select: { allowPublicVerify: true, version: true } as never,
  }) as unknown as Promise<{ allowPublicVerify: boolean; version: number } | null>;
}

/** Forget this user's `account-stepup` limiter bucket only (shared Redis: never flush other keys). */
async function resetAccountStepUpLimiter(userId: string): Promise<void> {
  const url = process.env.REDIS_URL?.trim();
  if (!url) return;
  const r = new IORedis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await r.connect();
    await r.del(`ratelimit:account-stepup:${userId}`);
  } finally {
    r.disconnect();
  }
}

describe("M-1: PRIMARY_REAUTH covers Review settings only, never the workspace governance policy", () => {
  it("a Team owner without a factor: governance policy start is the enrolment requirement (also with a fresh sign-in); Review settings still reauth", async () => {
    const o = await teamOwner("m1start");
    const { token } = await sessionToken(o, o.teamId);
    const v0 = (await read(token, o.teamId)).body.version as number;

    // The governance policy page asks for a step-up for the shared purpose ...
    const asked = await putGovernance(token, o.teamId, { expectedVersion: v0, allowPublicVerify: false });
    expect(asked.status, asked.raw.slice(0, 300)).toBe(401);
    expect(asked.body.error.code).toBe("STEP_UP_REQUIRED");

    // ... and starting it for `workspace_governance_policy` never mints PRIMARY_REAUTH.
    const s = await start(token, o.teamId, POLICY, o.teamId, GOV_KIND);
    expect(s.status, s.raw.slice(0, 300)).toBe(403);
    expect(s.body.error.code).toBe("STEP_UP_ENROLLMENT_REQUIRED");
    expect(
      await prisma.stepUpChallenge.count({ where: { initiatedByUserId: o.userId, method: "PRIMARY_REAUTH" } }),
    ).toBe(0);

    // A session signed in seconds ago is not approved at start for it either.
    const fresh = await sessionToken(o, o.teamId, { issuedMinutesAgo: 1 });
    const sf = await start(fresh.token, o.teamId, POLICY, o.teamId, GOV_KIND);
    expect(sf.status, sf.raw.slice(0, 300)).toBe(403);
    expect(sf.body.error.code).toBe("STEP_UP_ENROLLMENT_REQUIRED");

    // The eligibility rule itself refuses the pair (what start, check and spend run).
    const e = await eligibility.evaluatePrimaryReauthEligibility({
      teamId: o.teamId,
      userId: o.userId,
      purpose: POLICY,
      resourceKind: GOV_KIND,
      sessionIdHash: fresh.sessionIdHash,
    });
    expect(e).toMatchObject({ eligible: false, reason: "purpose_not_allowed" });
    expect(eligibility.isPrimaryReauthScope(POLICY, KIND)).toBe(true);
    expect(eligibility.isPrimaryReauthScope(POLICY, GOV_KIND)).toBe(false);
    expect(eligibility.isPrimaryReauthScope(POLICY, null)).toBe(false);

    // Review settings keep working for the same owner.
    const approved = await reauth(token, o.teamId);
    const saved = await save(token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } }, approved);
    expect(saved.status, saved.raw.slice(0, 300)).toBe(200);
    expect((await policyRow(o.teamId))?.requireStepUpForApprove).toBe(true);
    expect((await governanceRow(o.teamId))?.allowPublicVerify).not.toBe(false);
  });

  it("forged / pre-created PRIMARY_REAUTH rows for workspace_governance_policy are refused at check and at spend; a Review-settings approval cannot be spent there", async () => {
    const o = await teamOwner("m1forge");
    const { token, sessionIdHash } = await sessionToken(o, o.teamId);
    const v0 = (await read(token, o.teamId)).body.version as number;
    const base = {
      teamId: o.teamId,
      initiatedByUserId: o.userId,
      purpose: POLICY,
      resourceKind: GOV_KIND,
      resourceId: o.teamId,
      method: "PRIMARY_REAUTH",
      sessionIdHash,
      expiresAtUtc: new Date(Date.now() + 120_000),
    };

    // A PENDING row for the governance policy cannot be answered by password (even the right one).
    const pending = await prisma.stepUpChallenge.create({ data: { ...base, status: "PENDING" as never } as never });
    const c = await check(token, o.teamId, pending.id, { password: PASSWORD });
    expect(c.status, c.raw.slice(0, 300)).toBe(400);
    expect(c.body.status).toBe("denied");
    expect(await challengeStatus(pending.id)).toBe("DENIED");

    // An APPROVED row (as if minted before the fix) is not spendable by the governance PUT.
    const forged = await prisma.stepUpChallenge.create({
      data: { ...base, status: "APPROVED" as never, approvedAtUtc: new Date(), authnContext: "password" } as never,
    });
    const put = await putGovernance(token, o.teamId, { expectedVersion: v0, allowPublicVerify: false }, forged.id);
    expect(put.status, put.raw.slice(0, 300)).toBe(401);
    expect(put.body.error.code).toBe("STEP_UP_REQUIRED");
    expect(await challengeStatus(forged.id)).toBe("APPROVED");
    await expect(
      stepUp.consumeApprovedChallenge({
        teamId: o.teamId,
        userId: o.userId,
        challengeId: forged.id,
        purpose: POLICY,
        resourceKind: GOV_KIND,
        resourceId: o.teamId,
        sessionIdHash,
      }),
    ).rejects.toMatchObject({ code: "challenge_not_found" });

    // A genuine Review-settings approval cannot be spent on the governance policy.
    const approved = await reauth(token, o.teamId);
    const cross = await putGovernance(token, o.teamId, { expectedVersion: v0, allowPublicVerify: false }, approved);
    expect(cross.status, cross.raw.slice(0, 300)).toBe(401);
    expect(await challengeStatus(approved)).toBe("APPROVED");
    expect((await governanceRow(o.teamId))?.allowPublicVerify).not.toBe(false);
    // ... and it still saves Review settings.
    const saved = await save(token, o.teamId, { expectedVersion: v0, flags: { requireStepUpForApprove: true } }, approved);
    expect(saved.status, saved.raw.slice(0, 300)).toBe(200);
  });
});

describe("L-5: the five-denials cap is enforced when a challenge is answered, before it is spent", () => {
  it("pre-created PENDING primary-reauth challenges get no guess beyond the cap, even with the correct password, until the window passes", async () => {
    const o = await teamOwner("l5pw");
    const { token } = await sessionToken(o, o.teamId);
    await resetAccountStepUpLimiter(o.userId);
    // Seven PENDING challenges started while the denial count is 0.
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const s = await start(token, o.teamId);
      expect(s.status, s.raw.slice(0, 200)).toBe(200);
      expect(s.body.method).toBe("PRIMARY_REAUTH");
      ids.push(s.body.challenge.id as string);
    }
    // Five wrong passwords exhaust the cap.
    for (let i = 0; i < 5; i += 1) {
      const c = await check(token, o.teamId, ids[i]!, { password: `wrong-${i}` });
      expect(c.status, c.raw.slice(0, 200)).toBe(400);
      expect(c.body.status).toBe("denied");
    }
    // The sixth is refused BEFORE it is spent: still PENDING, the correct
    // password never reached the verifier (spend precedes verification).
    const capped = await check(token, o.teamId, ids[5]!, { password: PASSWORD });
    expect(capped.status, capped.raw.slice(0, 200)).toBe(429);
    expect(await challengeStatus(ids[5]!)).toBe("PENDING");
    const capped2 = await check(token, o.teamId, ids[6]!, { password: "another-guess" });
    expect(capped2.status).toBe(429);
    expect(await challengeStatus(ids[6]!)).toBe("PENDING");

    // Once the window has passed (denials older than 15 min) and the shared
    // per-minute limiter has drained, the pending challenge can be answered.
    await prisma.stepUpChallenge.updateMany({
      where: { id: { in: ids.slice(0, 5) } },
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    });
    await resetAccountStepUpLimiter(o.userId);
    const ok = await check(token, o.teamId, ids[5]!, { password: PASSWORD });
    expect(ok.status, ok.raw.slice(0, 300)).toBe(200);
    expect(ok.body.status).toBe("approved");
  });

  it("the same cap applies to authenticator-app challenges at answer time", async () => {
    const o = await teamOwner("l5totp");
    await enrolTotp(o.userId);
    const { token } = await sessionToken(o, o.teamId);
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const s = await start(token, o.teamId);
      expect(s.status, s.raw.slice(0, 200)).toBe(200);
      expect(s.body.method).toBe("TOTP");
      ids.push(s.body.challenge.id as string);
    }
    for (let i = 0; i < 5; i += 1) {
      const c = await check(token, o.teamId, ids[i]!, { code: "000000" });
      expect(c.status, c.raw.slice(0, 200)).toBe(400);
    }
    const capped = await check(token, o.teamId, ids[5]!, { code: "000000" });
    expect(capped.status, capped.raw.slice(0, 200)).toBe(429);
    expect(await challengeStatus(ids[5]!)).toBe("PENDING");
  });
});
