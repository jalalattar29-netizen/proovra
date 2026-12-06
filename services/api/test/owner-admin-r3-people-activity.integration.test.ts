/**
 * OWNER ADMINISTRATION REMEDIATION — People, registration channel, sign-in and
 * activity (OA-02, OA-03, OA-04, OA-05, OA-06, OA-43). Live PostgreSQL 16,
 * through the real routes (`harness.app.inject`); email is the local recording
 * provider.
 *
 * THE FIXTURE IS THE PRODUCTION SHAPE THE AUDIT FOUND
 * ---------------------------------------------------------------------------
 * registered + verified, registered + never verified, a historical guest
 * identity, a closed account, an IdP-managed account, and an account with a
 * second-factor enrolment that was started and never finished.
 *
 * The harness seeds its own tenants, so every assertion is either scoped to
 * this file's accounts (by search tag / id) or a difference between two reads.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { seedUser, type FixtureDeps, type SeededUser } from "./point7/product-fixtures.js";

type Json = Record<string, unknown>;

const PASSWORD = "Owner-Admin-R3-Pass-1234";

describe("OWNER ADMIN R3 — people, registration channel, sign-in and activity (live PostgreSQL 16)", () => {
  let harness: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let recorder: typeof import("@proovra/shared-runtime");
  let authService: typeof import("../src/services/auth.service.js");
  let nonceService: typeof import("../src/services/auth/social-sign-in-nonce.service.js");
  let deps: FixtureDeps;
  let admin: SeededUser;
  let member: SeededUser;
  const tag = `oar3-${Date.now().toString(36)}`;
  let ipCounter = 1;
  const nextIp = () => `198.51.100.${(ipCounter++ % 250) + 1}`;

  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    harness.app.inject({
      method: "POST",
      url,
      remoteAddress: nextIp(),
      headers: { "content-type": "application/json", ...headers },
      payload: payload as never,
    });
  const adminGet = async (url: string, token = admin.token) => {
    const res = await harness.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
    return { statusCode: res.statusCode, body: res.body, json: () => JSON.parse(res.body) as Json };
  };
  const address = (label: string) => `${tag}-${label}-${randomUUID().slice(0, 8)}@test.proovra.local`;
  const tokenFor = (email: string): string => {
    const alias = recorder.recipientAliasFor(email);
    const mail = recorder
      .recordedEmails()
      .filter((m) => m.recipientAlias === alias && m.templateKind === "email_verification" && m.result === "acknowledged")
      .at(-1);
    return new URL(mail!.actionableLink as string).searchParams.get("token") as string;
  };
  const person = async (email: string, extra = "") => {
    const res = await adminGet(`/v1/admin/users?population=all&search=${encodeURIComponent(email)}${extra}`);
    expect(res.statusCode, res.body).toBe(200);
    return ((res.json().items as Json[]) ?? []).find((r) => r.email === email) ?? null;
  };
  const dashboard = async (range: "24h" | "7d" | "30d") => {
    const res = await adminGet(`/v1/admin/analytics/dashboard?dateRange=${range}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json().summary as Json & {
      activeUsers: number;
      totalUsers: number;
      registeredUsers: number;
      guestUsers: number;
      closedUsers: number;
      unverifiedUsers: number;
      activity: {
        activeRegisteredAccounts: number;
        signedInAccounts: number;
        actedAccounts: number;
        newRegistrations: number;
        newRegistrationsByChannel: Record<string, number>;
        coverage: { signInRecordsStartAtUtc: string | null; windowFullyCovered: boolean; limitations: string[] };
        definition: string;
      };
      scope: { windowed: string[]; allTime: string[]; window: { key: string } };
      windowed: { evidenceCreated: number; reportsGenerated: number };
    };
  };

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    recorder = await import("@proovra/shared-runtime");
    authService = await import("../src/services/auth.service.js");
    nonceService = await import("../src/services/auth/social-sign-in-nonce.service.js");
    const { signJwt } = await import("../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    deps = {
      prisma: prisma as never,
      tag,
      mintToken: (userId, email) =>
        signJwt(
          {
            sub: userId,
            provider: "EMAIL",
            email,
            authMethod: "PASSWORD",
            authAt: Math.floor(Date.now() / 1000),
            mfaAt: Math.floor(Date.now() / 1000), // platform routes need an MFA-verified session
          },
          secret,
          60 * 60,
        ),
    };
    admin = await seedUser(deps, "r3-admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });
    member = await seedUser(deps, "r3-member");
  }, 300_000);

  afterAll(async () => {
    recorder?.scriptRecordingProviderFailure(null);
    await harness?.cleanup();
  });

  // ===========================================================================
  // Authorization — the boundary stays where it was (section 10).
  // ===========================================================================

  it("non-admins and anonymous callers are refused on every surface this change touches", async () => {
    for (const url of [
      "/v1/admin/users",
      "/v1/admin/users?population=guest",
      "/v1/admin/lifecycle-requests",
      "/v1/admin/analytics/dashboard?dateRange=7d",
    ]) {
      const anonymous = await harness.app.inject({ method: "GET", url });
      expect(anonymous.statusCode, url).toBe(401);
      const asMember = await adminGet(url, member.token);
      expect(asMember.statusCode, url).toBe(403);
    }
  });

  // ===========================================================================
  // OA-02 — registration channel
  // ===========================================================================

  it("OA-02: the channel a client reports is written at account creation; absent or invalid is unknown", async () => {
    const cases: Array<[string, unknown, string]> = [
      ["web", "web", "web"],
      ["native", "native", "native"],
      ["extension", "extension", "extension"],
      ["upper", " NATIVE ", "native"],
      ["absent", undefined, "unknown"],
      ["garbage", "admin-console", "unknown"],
      ["object", { channel: "web" }, "unknown"],
    ];
    for (const [label, sent, expected] of cases) {
      const email = address(`chan-${label}`);
      const res = await post("/v1/auth/email/register", {
        email,
        password: PASSWORD,
        ...(sent === undefined ? {} : { clientChannel: sent }),
      });
      expect(res.statusCode, `${label}: ${res.body}`).toBe(201);
      const row = await prisma.user.findFirst({ where: { email }, select: { registrationChannel: true, provider: true } });
      expect(row?.registrationChannel, label).toBe(expected);
      // The provider is a different fact and is not touched by the channel.
      expect(row?.provider).toBe("EMAIL");
    }
  });

  it("OA-02: a repeated registration and a later sign-in never rewrite the channel", async () => {
    const email = address("chan-once");
    const first = await post("/v1/auth/email/register", { email, password: PASSWORD, clientChannel: "native" });
    expect(first.statusCode, first.body).toBe(201);
    const before = await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true, createdAt: true } });

    // The same registrant submits the form again, from the web this time.
    const again = await post("/v1/auth/email/register", { email, password: PASSWORD, clientChannel: "web" });
    expect([201, 409]).toContain(again.statusCode);
    expect(await prisma.user.count({ where: { email } })).toBe(1);

    // Verify (signs the person in) and sign in again with a password, both
    // claiming the web.
    const verified = await post("/v1/auth/email/verify", { token: tokenFor(email), password: PASSWORD, clientChannel: "web" });
    expect(verified.statusCode, verified.body).toBe(200);
    const login = await post("/v1/auth/email/login", { email, password: PASSWORD, clientChannel: "web" });
    expect(login.statusCode, login.body).toBe(200);

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: before.id },
      select: { registrationChannel: true, createdAt: true },
    });
    expect(after.registrationChannel).toBe("native");
    expect(after.createdAt.getTime()).toBe(before.createdAt.getTime());
  });

  it("OA-02: a Google/Apple account takes the channel once, at creation, and an attempt's nonce carries it", async () => {
    const subject = `g-${randomUUID()}`;
    const email = address("google");
    const created = await authService.upsertUserWithEmailLinkOutcome({
      provider: "GOOGLE" as never,
      providerUserId: subject,
      email,
      emailVerified: true,
      registrationChannel: "native",
    });
    expect(created.created).toBe(true);
    expect(created.user.registrationChannel).toBe("native");
    expect(created.user.provider).toBe("GOOGLE");

    // The same subject signs in again from the web: not a registration.
    const again = await authService.upsertUserWithEmailLinkOutcome({
      provider: "GOOGLE" as never,
      providerUserId: subject,
      email,
      emailVerified: true,
      registrationChannel: "web",
    });
    expect(again.created).toBe(false);
    expect(again.user.id).toBe(created.user.id);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: created.user.id }, select: { registrationChannel: true } }))
        .registrationChannel,
    ).toBe("native");

    // The attempt's own state: the nonce issued for a native attempt carries
    // the channel and hands it back when the id_token answers it.
    const nonceRes = await post("/v1/auth/oauth/nonce", { provider: "google", clientChannel: "native" });
    expect(nonceRes.statusCode, nonceRes.body).toBe(200);
    const nonce = (JSON.parse(nonceRes.body) as { nonce: string }).nonce;
    const now = Math.floor(Date.now() / 1000);
    const fakeReq = { headers: {}, cookies: {} } as never;
    const bound = await nonceService.bindIdTokenToAttempt(fakeReq, {
      provider: "GOOGLE",
      idToken: "unused",
      claims: { nonce, iat: now, exp: now + 300 },
    });
    expect(bound).toEqual({ ok: true, clientChannel: "native" });

    // A nonce asked for without a channel (an older client) says unknown.
    const plain = await post("/v1/auth/oauth/nonce", { provider: "google" });
    const plainNonce = (JSON.parse(plain.body) as { nonce: string }).nonce;
    const boundPlain = await nonceService.bindIdTokenToAttempt(fakeReq, {
      provider: "GOOGLE",
      idToken: "unused",
      claims: { nonce: plainNonce, iat: now, exp: now + 300 },
    });
    expect(boundPlain).toEqual({ ok: true, clientChannel: "unknown" });
  });

  it("OA-02: an account inserted the way an older API image inserts it (no channel column named) is unknown", async () => {
    const email = address("legacy");
    await prisma.$executeRawUnsafe(
      `INSERT INTO users (id, email, provider, provider_user_id, created_at, updated_at) VALUES (gen_random_uuid(), $1, 'EMAIL', $1, now(), now())`,
      email,
    );
    const row = await prisma.user.findFirstOrThrow({ where: { email }, select: { registrationChannel: true } });
    expect(row.registrationChannel).toBe("unknown");
    const listed = await person(email, "&registrationChannel=unknown");
    expect(listed?.registrationChannel).toBe("unknown");
    expect(await person(email, "&registrationChannel=web")).toBeNull();
  });

  // ===========================================================================
  // The journey: registration → verification → sign-in → activity
  // OA-03, OA-04, OA-43
  // ===========================================================================

  it("OA-04: the email-verification link signs the person in, and that sign-in is the account's last sign-in", async () => {
    // Uses only fields the roster had before this change (`lastLoginAt`), so
    // it states the defect on its own: the person holds a live session and the
    // roster said they had never signed in.
    const email = address("oa04");
    expect((await post("/v1/auth/email/register", { email, password: PASSWORD })).statusCode).toBe(201);
    const verify = await post("/v1/auth/email/verify", { token: tokenFor(email), password: PASSWORD });
    expect(verify.statusCode, verify.body).toBe(200);
    await harness.handlersSettled();
    const userId = (await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true } })).id;
    // The session exists …
    expect(await prisma.authenticatedSession.count({ where: { userId } })).toBe(1);
    // … and the roster shows the sign-in.
    const row = await person(email);
    expect(row?.lastLoginAt, "Last sign-in after signing in through the verification link").not.toBeNull();
  });

  it("journey: registration alone is not activity; verification signs in; a page view is activity; all three windows follow", async () => {
    const email = address("journey");
    const before = await dashboard("24h");

    // 1. REGISTER. A new account, nothing else.
    const reg = await post("/v1/auth/email/register", { email, password: PASSWORD, clientChannel: "web" });
    expect(reg.statusCode, reg.body).toBe(201);
    await harness.handlersSettled();

    const registered = await person(email);
    expect(registered).toMatchObject({
      accountStatus: "UNVERIFIED",
      registrationChannel: "web",
      lastSignInAt: null,
      lastLoginAt: null,
      lastActivityAt: null,
    });
    const afterRegister = await dashboard("24h");
    // OA-03 — registration alone does not make an account active …
    expect(afterRegister.activeUsers).toBe(before.activeUsers);
    // … but it IS a new registration, attributed to its channel.
    expect(afterRegister.activity.newRegistrations).toBe(before.activity.newRegistrations + 1);
    expect(afterRegister.activity.newRegistrationsByChannel.web).toBe(
      (before.activity.newRegistrationsByChannel.web ?? 0) + 1,
    );
    expect(afterRegister.unverifiedUsers).toBe(before.unverifiedUsers + 1);
    expect(afterRegister.registeredUsers).toBe(before.registeredUsers + 1);

    // 2. VERIFY — the link signs the person in (OA-04: this is a sign-in).
    const verify = await post("/v1/auth/email/verify", { token: tokenFor(email), password: PASSWORD });
    expect(verify.statusCode, verify.body).toBe(200);
    const sessionToken = (JSON.parse(verify.body) as { token: string }).token;
    expect(typeof sessionToken).toBe("string");
    await harness.handlersSettled();

    const verified = await person(email);
    expect(verified?.accountStatus).toBe("ACTIVE");
    expect(verified?.lastSignInAt, "the verification link's session is a sign-in").not.toBeNull();
    expect(verified?.lastLoginAt).toBe(verified?.lastSignInAt);
    // Signing in is not "activity": the person has done nothing yet, and the
    // roster must not show the sign-in a second time under Last activity.
    expect(verified?.lastActivityAt, "a sign-in alone is not Last activity").toBeNull();
    const signInAt = verified!.lastSignInAt as string;

    const afterVerify = await dashboard("24h");
    expect(afterVerify.activeUsers).toBe(before.activeUsers + 1);
    expect(afterVerify.activity.signedInAccounts).toBe(before.activity.signedInAccounts + 1);
    expect(afterVerify.unverifiedUsers).toBe(before.unverifiedUsers);
    // Still one registration: verifying is not registering again.
    expect(afterVerify.activity.newRegistrations).toBe(before.activity.newRegistrations + 1);

    // 3. ACTIVITY — a signed-in page view.
    const tracked = await post(
      "/v1/analytics/track",
      { eventType: "page_view", sessionId: `s-${tag}`, visitorId: `v-${tag}`, path: "/home" },
      { authorization: `Bearer ${sessionToken}` },
    );
    expect(tracked.statusCode, tracked.body).toBe(200);
    const active = await person(email);
    expect(active?.lastActivityAt).not.toBeNull();
    // Last sign-in and last activity are different facts and stay separate.
    expect(active?.lastSignInAt).toBe(signInAt);
    const afterActivity = await dashboard("24h");
    expect(afterActivity.activeUsers).toBe(before.activeUsers + 1); // distinct: still one account
    expect(afterActivity.activity.actedAccounts).toBe(before.activity.actedAccounts + 1);

    // 4. WHAT IS NOT A SIGN-IN: an ordinary request refreshing the session's
    // last-seen time, a session adopted from a legacy token, and an extension
    // token derived from the web session.
    const userId = active!.id as string;
    const later = new Date(Date.now() + 60 * 60 * 1000);
    await prisma.authenticatedSession.updateMany({ where: { userId }, data: { lastSeenAtUtc: later, lastHeartbeatAtUtc: later } });
    await prisma.authenticatedSession.create({
      data: { userId, sessionIdHash: `adopted-${randomUUID()}`.slice(0, 64), authMethod: "ADOPTED_LEGACY", issuedAtUtc: later, expiresAtUtc: new Date(later.getTime() + 3600_000) },
    });
    await prisma.authenticatedSession.create({
      data: { userId, sessionIdHash: `ext-${randomUUID()}`.slice(0, 64), parentSessionIdHash: "parent", issuedAtUtc: later, expiresAtUtc: new Date(later.getTime() + 3600_000) },
    });
    expect((await person(email))?.lastSignInAt).toBe(signInAt);

    // 5. A real second sign-in moves it.
    const login = await post("/v1/auth/email/login", { email, password: PASSWORD });
    expect(login.statusCode, login.body).toBe(200);
    await harness.handlersSettled();
    const relogged = await person(email);
    expect(new Date(relogged!.lastSignInAt as string).getTime()).toBeGreaterThanOrEqual(new Date(signInAt).getTime());
    expect(await prisma.authenticatedSession.count({ where: { userId, authMethod: "PASSWORD" } })).toBe(1);
    expect(await prisma.authenticatedSession.count({ where: { userId, authMethod: "MAGIC_LINK" } })).toBe(1);
  });

  it("OA-03 / OA-43: active accounts follow the selected window; all-time figures are labelled as such", async () => {
    // Three accounts whose only sign-in was 2, 10 and 40 days ago.
    const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 60 * 60 * 1000);
    const made: string[] = [];
    for (const d of [2, 10, 40]) {
      const email = address(`window-${d}d`);
      const u = await prisma.user.create({
        data: { email, provider: "EMAIL", providerUserId: email, emailVerifiedAt: daysAgo(d), createdAt: daysAgo(d) },
        select: { id: true },
      });
      made.push(u.id);
      await prisma.authenticatedSession.create({
        data: { userId: u.id, sessionIdHash: `w-${randomUUID()}`.slice(0, 64), authMethod: "PASSWORD", issuedAtUtc: daysAgo(d), expiresAtUtc: daysAgo(d - 30) },
      });
      // Its registration event — which used to make it "active" forever.
      await prisma.analyticsEvent.create({
        data: { eventType: "register_completed", userId: u.id, sessionId: "system_register_completed", visitorId: `system_${u.id}`, createdAt: daysAgo(d) },
      });
    }
    // A guest identity and a closed account with recent "activity": neither is
    // an account, so neither is active.
    const guestEmail = address("window-guest");
    const guest = await prisma.user.create({ data: { email: guestEmail, provider: "GUEST", providerUserId: `guest-${randomUUID()}` }, select: { id: true } });
    const closed = await prisma.user.create({ data: { provider: "EMAIL", providerUserId: "pending" }, select: { id: true } });
    await prisma.user.update({ where: { id: closed.id }, data: { providerUserId: `closed:${closed.id}` } });
    for (const id of [guest.id, closed.id]) {
      await prisma.analyticsEvent.create({
        data: { eventType: "page_view", userId: id, sessionId: `s-${id}`, visitorId: `v-${id}`, createdAt: daysAgo(1) },
      });
      await prisma.authenticatedSession.create({
        data: { userId: id, sessionIdHash: `c-${randomUUID()}`.slice(0, 64), authMethod: "PASSWORD", issuedAtUtc: daysAgo(1), expiresAtUtc: daysAgo(-29) },
      });
    }
    // Anonymous traffic.
    await prisma.analyticsEvent.create({ data: { eventType: "page_view", userId: null, sessionId: "anon", visitorId: "anon", createdAt: daysAgo(1) } });

    const [d1, d7, d30] = await Promise.all([dashboard("24h"), dashboard("7d"), dashboard("30d")]);

    // Compute what the three windows must contain, from the records themselves.
    const { readAccountActivity } = await import("../src/services/admin/account-activity.service.js");
    const end = new Date();
    const expect7 = await readAccountActivity({ start: daysAgo(7), end }, prisma as never);
    expect(d7.activeUsers).toBe(expect7.activeRegisteredAccounts);

    // The 2-day account is in 7d and 30d, not in 24h; the 10-day one only in
    // 30d; the 40-day one in none. So the windows differ by at least these.
    expect(d7.activeUsers).toBeGreaterThanOrEqual(d1.activeUsers + 1);
    expect(d30.activeUsers).toBeGreaterThanOrEqual(d7.activeUsers + 1);

    // Exactly which of this test's accounts each window counts.
    const activeIds = async (days: number) => {
      const rows = await prisma.authenticatedSession.findMany({
        where: { userId: { in: [...made, guest.id, closed.id] }, issuedAtUtc: { gte: daysAgo(days) } },
        select: { userId: true },
      });
      return new Set(rows.map((r) => r.userId));
    };
    expect([...(await activeIds(7))].filter((id) => made.includes(id))).toEqual([made[0]]);

    // New registrations use creation time: the 2-day account is new in 7d,
    // the 10-day one in 30d, the 40-day one in neither.
    expect(d30.activity.newRegistrations - d7.activity.newRegistrations).toBeGreaterThanOrEqual(1);
    expect(d7.activity.newRegistrations - d1.activity.newRegistrations).toBeGreaterThanOrEqual(1);

    // OA-43 — every figure says whether it follows the window.
    expect(d7.scope.window.key).toBe("7d");
    expect(d7.scope.windowed).toEqual(expect.arrayContaining(["activeUsers", "windowed.evidenceCreated", "windowed.reportsGenerated"]));
    expect(d7.scope.allTime).toEqual(expect.arrayContaining(["totalUsers", "totalEvidence", "reportsGenerated"]));
    // All-time figures do not move with the window.
    expect(d1.totalUsers).toBe(d30.totalUsers);
    expect(d1.totalEvidence).toBe(d30.totalEvidence);
    // The definition and the coverage of the records are part of the answer.
    expect(d7.activity.definition).toMatch(/registered accounts/i);
    expect(d7.activity.coverage.signInRecordsStartAtUtc).not.toBeNull();
    expect(d7.activity.coverage.limitations.length).toBeGreaterThan(0);

    // Guest and closed "activity" is in nobody's active count: removing those
    // two rows changes nothing.
    await prisma.authenticatedSession.deleteMany({ where: { userId: { in: [guest.id, closed.id] } } });
    await prisma.analyticsEvent.deleteMany({ where: { userId: { in: [guest.id, closed.id] } } });
    expect((await dashboard("7d")).activeUsers).toBe(d7.activeUsers);
  });

  it("OA-03 (owner decision 2A): a qualifying action counts without a sign-in in the period — and only a person's own action does", async () => {
    const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 60 * 60 * 1000);
    const team = harness.fixtures.teamA;
    const org = (await prisma.team.findUniqueOrThrow({ where: { id: team.teamId }, select: { organizationId: true } })).organizationId;
    const account = async (label: string, data: Record<string, unknown> = {}) => {
      const email = address(`act-${label}`);
      const u = await prisma.user.create({
        data: { email, provider: "EMAIL", providerUserId: email, emailVerifiedAt: daysAgo(60), createdAt: daysAgo(60), ...data } as never,
        select: { id: true },
      });
      // Its only sign-in was 40 days ago: outside every window.
      await prisma.authenticatedSession.create({
        data: { userId: u.id, sessionIdHash: `a-${randomUUID()}`.slice(0, 64), authMethod: "PASSWORD", issuedAtUtc: daysAgo(40), expiresAtUtc: daysAgo(10) },
      });
      return u.id;
    };
    const evidence = (createdByUserId: string | null, ownerUserId: string, mode: string, at: Date) =>
      prisma.evidence.create({
        data: {
          ownerUserId,
          teamId: team.teamId,
          organizationId: org,
          type: "DOCUMENT",
          status: "SIGNED",
          createdByUserId,
          acquisitionMode: mode,
          acquisitionModeSource: "RECORDED_AT_CREATION",
          createdAt: at,
        } as never,
        select: { id: true },
      });
    const reportRequest = (data: Record<string, unknown>, evidenceId: string, at: Date) =>
      prisma.reportGenerationRequest.create({
        data: { teamId: team.teamId, evidenceId, idempotencyKey: `r3-${randomUUID()}`, createdAtUtc: at, ...data } as never,
      });

    const before7 = await dashboard("7d");
    const before1 = await dashboard("24h");

    // 1. CAPTURE-ONLY: no sign-in in the period, captured evidence 2 days ago on a still-valid session.
    const capturer = await account("capture-only");
    const captured = await evidence(capturer, capturer, "PROOVRA_WEB_UPLOAD", daysAgo(2));
    // 2. REPORT-ONLY: asked for a report 3 days ago.
    const reporter = await account("report-only");
    await reportRequest({ requestedByUserId: reporter }, captured.id, daysAgo(3));
    // 3. REGISTRATION ONLY (inside the period): not active.
    const registrant = address("act-registered-only");
    await prisma.user.create({ data: { email: registrant, provider: "EMAIL", providerUserId: registrant, createdAt: daysAgo(1) } });
    // 4. TOKEN REFRESH / POLLING: an old session whose last-seen and heartbeat are now.
    const poller = await account("polling");
    await prisma.authenticatedSession.updateMany({ where: { userId: poller }, data: { lastSeenAtUtc: new Date(), lastHeartbeatAtUtc: new Date(), expiresAtUtc: daysAgo(-20) } });
    // 5. SERVICE-ATTRIBUTED ROWS on a member who did nothing:
    //    an outside party's intake submission recorded under the member, a
    //    report the anchoring worker asked for, and a request with no requester.
    const bystander = await account("service-rows");
    const intake = await evidence(bystander, bystander, "SECURE_INTAKE_LINK", daysAgo(1));
    await reportRequest({ requestedByUserId: bystander, requestedByMachineId: "ots-anchored-version" }, intake.id, daysAgo(1));
    await reportRequest({ requestedByUserId: null }, intake.id, daysAgo(1));
    // 6. GUEST identity that "captured": not an account.
    const guest = await prisma.user.create({ data: { email: address("act-guest"), provider: "GUEST", providerUserId: `guest-${randomUUID()}` }, select: { id: true } });
    await evidence(guest.id, guest.id, "PROOVRA_WEB_UPLOAD", daysAgo(1));
    // 7. CLOSED account that captured before it closed: not an account any more.
    const closed = await account("closed");
    await evidence(closed, closed, "PROOVRA_WEB_UPLOAD", daysAgo(1));
    await prisma.user.update({ where: { id: closed }, data: { providerUserId: `closed:${closed}`, email: null } });

    const after7 = await dashboard("7d");
    const after1 = await dashboard("24h");
    const by = (d: Awaited<ReturnType<typeof dashboard>>) =>
      (d.activity as unknown as { bySource: Record<string, number>; coverage: { sources: Array<{ source: string; startAtUtc: string | null }> } });

    // Exactly the capture-only and report-only accounts became active in 7 days.
    expect(after7.activeUsers - before7.activeUsers).toBe(2);
    expect(by(after7).bySource.evidenceCaptured - by(before7).bySource.evidenceCaptured).toBe(1);
    expect(by(after7).bySource.reportsRequested - by(before7).bySource.reportsRequested).toBe(1);
    expect(by(after7).bySource.signIns).toBe(by(before7).bySource.signIns); // nobody signed in
    expect(after7.activity.actedAccounts - before7.activity.actedAccounts).toBe(2);
    // Windowed: their actions were 2 and 3 days ago, so 24 hours does not move.
    expect(after1.activeUsers).toBe(before1.activeUsers);
    // The registration is a registration, not activity.
    expect(after7.activity.newRegistrations - before7.activity.newRegistrations).toBe(1);

    // Distinct: the capture-only account also signs in and requests a report — still one account.
    await prisma.authenticatedSession.create({
      data: { userId: capturer, sessionIdHash: `a-${randomUUID()}`.slice(0, 64), authMethod: "PASSWORD", issuedAtUtc: daysAgo(2), expiresAtUtc: daysAgo(-28) },
    });
    await reportRequest({ requestedByUserId: capturer }, captured.id, daysAgo(2));
    const again = await dashboard("7d");
    expect(again.activeUsers).toBe(after7.activeUsers);
    expect(by(again).bySource.signIns - by(after7).bySource.signIns).toBe(1);

    // Each source states where its records begin.
    const sources = by(again).coverage.sources;
    // PRA-A-19 — the legacy sign-in source is listed too; it has a start only
    // where sign-in events older than the session inventory exist.
    expect(sources.map((x) => x.source)).toEqual(["SIGN_IN", "LEGACY_SIGN_IN", "ACTIVITY_EVENT", "EVIDENCE_CAPTURED", "REPORT_REQUESTED"]);
    for (const src of sources) if (src.source !== "LEGACY_SIGN_IN") expect(src.startAtUtc, src.source).not.toBeNull();
  });

  it("OA-04 / OA-03: a row's Last activity follows the active definition — a capture-only account shows its capture time and is the account the count includes", async () => {
    const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 60 * 60 * 1000);
    const team = harness.fixtures.teamA;
    const org = (await prisma.team.findUniqueOrThrow({ where: { id: team.teamId }, select: { organizationId: true } })).organizationId;
    const mk = async (label: string, createdAt: Date) => {
      const email = address(`la-${label}`);
      const u = await prisma.user.create({
        data: { email, provider: "EMAIL", providerUserId: email, emailVerifiedAt: createdAt, createdAt },
        select: { id: true },
      });
      return { id: u.id, email };
    };
    const before = await dashboard("7d");

    // Capture-only: signed in 40 days ago, captured evidence 2 days ago, no analytics event at all.
    const capturer = await mk("capture-only", daysAgo(60));
    await prisma.authenticatedSession.create({
      data: { userId: capturer.id, sessionIdHash: `la-${randomUUID()}`.slice(0, 64), authMethod: "PASSWORD", issuedAtUtc: daysAgo(40), expiresAtUtc: daysAgo(10) },
    });
    const capturedAt = daysAgo(2);
    const ev = await prisma.evidence.create({
      data: { ownerUserId: capturer.id, teamId: team.teamId, organizationId: org, type: "DOCUMENT", status: "SIGNED", createdByUserId: capturer.id, acquisitionMode: "PROOVRA_WEB_UPLOAD", acquisitionModeSource: "RECORDED_AT_CREATION", createdAt: capturedAt } as never,
      select: { id: true },
    });
    // Report-only: asked for a report 3 days ago; an older page view exists too.
    const reporter = await mk("report-only", daysAgo(60));
    const requestedAt = daysAgo(3);
    await prisma.reportGenerationRequest.create({ data: { teamId: team.teamId, evidenceId: ev.id, idempotencyKey: `la-${randomUUID()}`, requestedByUserId: reporter.id, createdAtUtc: requestedAt } as never });
    await prisma.analyticsEvent.create({ data: { eventType: "page_view", userId: reporter.id, sessionId: "la", visitorId: "la", createdAt: daysAgo(20) } });
    // Registration-only: nothing but the account and its registration event.
    const registrant = await mk("registered-only", daysAgo(1));
    await prisma.analyticsEvent.create({ data: { eventType: "register_completed", userId: registrant.id, sessionId: "system_register_completed", visitorId: `system_${registrant.id}`, createdAt: daysAgo(1) } });
    // Service rows under a member who did nothing: an intake submission and a machine-requested report.
    const bystander = await mk("service-rows", daysAgo(60));
    const intake = await prisma.evidence.create({
      data: { ownerUserId: bystander.id, teamId: team.teamId, organizationId: org, type: "DOCUMENT", status: "SIGNED", createdByUserId: bystander.id, acquisitionMode: "SECURE_INTAKE_LINK", acquisitionModeSource: "RECORDED_AT_CREATION", createdAt: daysAgo(1) } as never,
      select: { id: true },
    });
    await prisma.reportGenerationRequest.create({ data: { teamId: team.teamId, evidenceId: intake.id, idempotencyKey: `la-${randomUUID()}`, requestedByUserId: bystander.id, requestedByMachineId: "ots-anchored-version", createdAtUtc: daysAgo(1) } as never });

    // The LIST: one page read holding all four (batched — not one read per row).
    const res = await adminGet(`/v1/admin/users?pageSize=100&search=${encodeURIComponent(`${tag}-la-`)}`);
    expect(res.statusCode, res.body).toBe(200);
    const rows = Object.fromEntries(((res.json().items as Json[]) ?? []).map((r) => [r.id as string, r]));

    expect(rows[capturer.id]!.lastActivityAt, "capture-only account: Last activity is its capture time").toBe(capturedAt.toISOString());
    // Sign-in stays its own fact.
    expect(Math.abs(new Date(rows[capturer.id]!.lastSignInAt as string).getTime() - daysAgo(40).getTime())).toBeLessThan(60_000);
    expect(rows[capturer.id]!.lastSignInAt).not.toBe(rows[capturer.id]!.lastActivityAt);
    // The newest of the sources wins: the report request, not the older page view.
    expect(rows[reporter.id]!.lastActivityAt).toBe(requestedAt.toISOString());
    // Registration alone is not activity; service-attributed rows are not the member's activity.
    expect(rows[registrant.id]!.lastActivityAt).toBeNull();
    expect(rows[bystander.id]!.lastActivityAt).toBeNull();

    // The COUNT includes exactly the accounts whose row shows activity in the window.
    const after = await dashboard("7d");
    expect(after.activeUsers - before.activeUsers).toBe(2);
    const shownActive = [capturer, reporter, registrant, bystander].filter((a) => {
      const at = rows[a.id]!.lastActivityAt as string | null;
      return at !== null && new Date(at).getTime() >= daysAgo(7).getTime();
    });
    expect(shownActive.map((a) => a.id).sort()).toEqual([capturer.id, reporter.id].sort());

    // The detail view reads the same projection.
    const detail = await adminGet(`/v1/admin/users/${capturer.id}`);
    expect(detail.json().lastActivityAt).toBe(capturedAt.toISOString());
  });

  // ===========================================================================
  // OA-05 — populations, status, management mode, MFA
  // ===========================================================================

  it("OA-05: the default list is non-closed registered accounts; guests and closed accounts have their own lists and totals", async () => {
    const verifiedEmail = address("pop-verified");
    const unverifiedEmail = address("pop-unverified");
    const guestEmail = address("pop-guest");
    const managedEmail = address("pop-managed");
    const scimEmail = address("pop-scim");
    const pendingMfaEmail = address("pop-mfa-pending");
    const activeMfaEmail = address("pop-mfa-active");

    const mk = (data: Record<string, unknown>) => prisma.user.create({ data: data as never, select: { id: true } });
    const verified = await mk({ email: verifiedEmail, provider: "EMAIL", providerUserId: verifiedEmail, emailVerifiedAt: new Date(), passwordHash: "x".repeat(60) });
    const unverified = await mk({ email: unverifiedEmail, provider: "EMAIL", providerUserId: unverifiedEmail, passwordHash: "x".repeat(60) });
    const guest = await mk({ email: guestEmail, provider: "GUEST", providerUserId: `guest-${randomUUID()}` });
    const org = await prisma.organization.findFirstOrThrow({ select: { id: true } });
    const managed = await mk({ email: managedEmail, provider: "EMAIL", providerUserId: `saml-${org.id}:${randomUUID()}`, identityMode: "MANAGED_ENTERPRISE", managingOrganizationId: org.id, managedIdentitySource: "SAML" });
    const scim = await mk({ email: scimEmail, provider: "EMAIL", providerUserId: `scim-${org.id}:${randomUUID()}` });
    const closed = await mk({ provider: "EMAIL", providerUserId: "pending", emailVerifiedAt: new Date() });
    await prisma.user.update({ where: { id: closed.id }, data: { providerUserId: `closed:${closed.id}`, email: null } });
    const pendingMfa = await mk({ email: pendingMfaEmail, provider: "EMAIL", providerUserId: pendingMfaEmail, emailVerifiedAt: new Date() });
    const activeMfa = await mk({ email: activeMfaEmail, provider: "EMAIL", providerUserId: activeMfaEmail, emailVerifiedAt: new Date() });
    const factor = (userId: string, status: "ENROLLING" | "ACTIVE") =>
      prisma.mfaFactor.create({
        data: { userId, kind: "TOTP", status, label: "r3", secretCiphertext: Buffer.from("c"), secretIv: Buffer.from("i"), secretAuthTag: Buffer.from("t"), secretKekId: "k", ...(status === "ACTIVE" ? { verifiedAtUtc: new Date(), enrolledAt: new Date() } : {}) } as never,
      });
    await factor(pendingMfa.id, "ENROLLING");
    await factor(activeMfa.id, "ACTIVE");

    const list = async (qs: string) => {
      const res = await adminGet(`/v1/admin/users?pageSize=100&search=${encodeURIComponent(tag)}${qs}`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as Json & { items: Json[]; total: number; population: string; populations: Record<string, number> };
    };
    const ids = (r: { items: Json[] }) => r.items.map((x) => x.id);

    // DEFAULT = registered, not closed.
    const def = await list("");
    expect(def.population).toBe("registered");
    expect(ids(def)).toEqual(expect.arrayContaining([verified.id, unverified.id, managed.id, scim.id, pendingMfa.id, activeMfa.id]));
    expect(ids(def)).not.toContain(guest.id);
    expect(ids(def)).not.toContain(closed.id);

    // Explicit populations.
    const guests = await list("&population=guest");
    expect(ids(guests)).toContain(guest.id);
    expect(ids(guests)).not.toContain(verified.id);
    const closedList = await adminGet(`/v1/admin/users?population=closed&pageSize=100`);
    const closedIds = ((closedList.json().items as Json[]) ?? []).map((x) => x.id);
    expect(closedIds).toContain(closed.id);
    expect(closedIds).not.toContain(verified.id);

    // Separate totals, and they add up: accounts + guests + closed = identities.
    const p = def.populations;
    expect(p.registeredAccounts + p.guestIdentities + p.closedAccounts).toBe(p.allIdentities);
    expect(p.registeredAccounts).toBe(await prisma.user.count({ where: { provider: { not: "GUEST" }, NOT: { providerUserId: { startsWith: "closed:" } } } }));
    expect(p.guestIdentities).toBeGreaterThanOrEqual(1);
    expect(p.closedAccounts).toBeGreaterThanOrEqual(1);
    expect(p.unverifiedAccounts).toBeGreaterThanOrEqual(1);
    // Memberships and workspaces are reported, and are not accounts.
    expect(p.workspaceMemberships).toBe(await prisma.teamMember.count());
    expect(typeof p.liveWorkspaces).toBe("number");

    // Every row says what it is.
    const row = (r: { items: Json[] }, id: string) => r.items.find((x) => x.id === id) as Json & { authentication: Json };
    expect(row(def, verified.id)).toMatchObject({ accountStatus: "ACTIVE", authentication: { methods: ["PASSWORD"], managed: false } });
    expect(row(def, unverified.id).accountStatus).toBe("UNVERIFIED");
    expect(row(guests, guest.id)).toMatchObject({ accountStatus: "GUEST", authentication: { methods: [] } });
    // OA-05 — a managed account used to read as "Email".
    expect(row(def, managed.id)).toMatchObject({
      accountStatus: "ACTIVE", // an IdP vouches for the address; it is not "unverified"
      provider: "EMAIL",
      authentication: { managed: true, managedSource: "SAML", provisionedBy: "SAML", managingOrganizationId: org.id, methods: ["SSO_SAML"] },
    });
    expect(row(def, scim.id)).toMatchObject({ authentication: { managed: true, provisionedBy: "SCIM" } });
    const closedRow = ((closedList.json().items as Json[]) ?? []).find((x) => x.id === closed.id) as Json & { authentication: Json };
    expect(closedRow).toMatchObject({ accountStatus: "CLOSED", email: null, authentication: { methods: [] } });

    // OA-05 — MFA is "enrolled" only after a completed enrolment.
    expect(row(def, pendingMfa.id)).toMatchObject({ mfaEnrolled: false, mfaEnrollmentPending: true });
    expect(row(def, activeMfa.id)).toMatchObject({ mfaEnrolled: true, mfaEnrollmentPending: false });

    // Filters.
    expect(ids(await list("&verification=unverified"))).toEqual(expect.arrayContaining([unverified.id]));
    expect(ids(await list("&verification=unverified"))).not.toContain(verified.id);
    expect(ids(await list("&verification=unverified"))).not.toContain(managed.id);
    expect(ids(await list("&management=managed")).sort()).toEqual([managed.id, scim.id].sort());
    expect(ids(await list("&mfa=enrolled"))).toEqual([activeMfa.id]);
    expect(ids(await list("&mfa=none"))).toContain(pendingMfa.id);

    // The roster never carries the stored subject or a credential.
    expect(def.items.every((x) => !("providerUserId" in x) && !("passwordHash" in x))).toBe(true);

    // The person DETAIL can still open a guest identity and a closed account.
    for (const id of [guest.id, closed.id]) {
      const detail = await adminGet(`/v1/admin/users/${id}`);
      expect(detail.statusCode, detail.body).toBe(200);
    }
    expect((await adminGet(`/v1/admin/users/${closed.id}`)).json().accountStatus).toBe("CLOSED");

    // Nothing was deleted, merged or rewritten by reading.
    expect(await prisma.user.count({ where: { id: { in: [verified.id, unverified.id, guest.id, managed.id, scim.id, closed.id] } } })).toBe(6);
  });

  it("OA-05 / OA-35: stable ordering and pagination — every account appears exactly once across the pages", async () => {
    const batch = `${tag}-page`;
    // 23 accounts, several sharing one creation instant (the tie the order must break).
    const sameInstant = new Date(Date.now() - 5 * 60 * 1000);
    for (let i = 0; i < 23; i++) {
      const email = `${batch}-${String(i).padStart(2, "0")}@test.proovra.local`;
      await prisma.user.create({
        data: { email, provider: "EMAIL", providerUserId: email, emailVerifiedAt: new Date(), createdAt: i < 9 ? sameInstant : new Date(Date.now() - i * 1000) },
      });
    }
    const seen: string[] = [];
    let totalPages = 0;
    for (let page = 1; page <= 5; page++) {
      const res = await adminGet(`/v1/admin/users?search=${encodeURIComponent(batch)}&pageSize=5&page=${page}`);
      const body = res.json() as { items: Array<{ id: string }>; total: number; totalPages: number; page: number };
      expect(body.total).toBe(23);
      expect(body.page).toBe(page);
      totalPages = body.totalPages;
      seen.push(...body.items.map((x) => x.id));
    }
    expect(totalPages).toBe(5);
    expect(seen).toHaveLength(23);
    expect(new Set(seen).size).toBe(23);

    // Asking again gives the same order.
    const again = await adminGet(`/v1/admin/users?search=${encodeURIComponent(batch)}&pageSize=5&page=2`);
    expect((again.json().items as Array<{ id: string }>).map((x) => x.id)).toEqual(seen.slice(5, 10));

    // A page past the end is an empty page of a non-empty list — it still
    // reports the real page count, never "of 0".
    const past = await adminGet(`/v1/admin/users?search=${encodeURIComponent(batch)}&pageSize=5&page=9`);
    expect(past.json()).toMatchObject({ items: [], total: 23, totalPages: 5 });
  });

  it("Overview, People and Traffic count the same populations", async () => {
    const [overview, people, traffic] = await Promise.all([
      adminGet("/v1/admin/overview"),
      adminGet("/v1/admin/users?pageSize=1"),
      dashboard("7d"),
    ]);
    expect(overview.statusCode, overview.body).toBe(200);
    const ov = (overview.json() as { people: Record<string, { metric: { value: number }; drillDown: string | null }> }).people;
    const p = (people.json() as { populations: Record<string, number>; total: number }).populations;

    expect(ov.registered.metric.value).toBe(p.registeredAccounts);
    expect(ov.guests.metric.value).toBe(p.guestIdentities);
    expect(ov.closed.metric.value).toBe(p.closedAccounts);
    expect(ov.unverified.metric.value).toBe(p.unverifiedAccounts);
    expect(ov.total.metric.value).toBe(p.allIdentities);
    expect(traffic.registeredUsers).toBe(p.registeredAccounts);
    expect(traffic.totalUsers).toBe(p.registeredAccounts);
    expect(traffic.guestUsers).toBe(p.guestIdentities);
    expect(traffic.closedUsers).toBe(p.closedAccounts);
    // The default People list IS the registered population.
    expect((people.json() as { total: number }).total).toBe(p.registeredAccounts);

    // Each Overview figure's drill-down opens the population it counted.
    const follow = async (href: string) => {
      const qs = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
      const res = await adminGet(`/v1/admin/users?pageSize=1${qs ? `&${qs}` : ""}`);
      expect(res.statusCode, href).toBe(200);
      return (res.json() as { total: number }).total;
    };
    expect(await follow(ov.registered.drillDown!)).toBe(ov.registered.metric.value);
    expect(await follow(ov.guests.drillDown!)).toBe(ov.guests.metric.value);
    expect(await follow(ov.closed.drillDown!)).toBe(ov.closed.metric.value);
    expect(await follow(ov.unverified.drillDown!)).toBe(ov.unverified.metric.value);
    expect(await follow(ov.total.drillDown!)).toBe(ov.total.metric.value);
  });

  // ===========================================================================
  // OA-06 — lifecycle requests
  // ===========================================================================

  it("OA-06: outstanding requests come oldest first, with totals and pages; nothing hides behind a newest-N cap", async () => {
    const owners: string[] = [];
    for (let i = 0; i < 6; i++) owners.push((await seedUser(deps, `lc-${i}`)).userId);
    const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000);
    const baseline = (await adminGet("/v1/admin/lifecycle-requests?pageSize=1")).json() as { totals: { outstanding: { total: number }; all: { total: number } } };

    // 130 outstanding closure requests (more than the old 100 cap), the OLDEST
    // of which is the one the old newest-first list hid.
    const oldest = await prisma.accountClosureRequest.create({
      data: { userId: owners[0]!, status: "BLOCKED", requestedAtUtc: hoursAgo(5000), blockersJson: "[]" },
    });
    await prisma.accountClosureRequest.createMany({
      data: Array.from({ length: 129 }, (_, i) => ({ userId: owners[i % owners.length]!, status: i % 2 ? "REQUESTED" : "SCHEDULED", requestedAtUtc: hoursAgo(4000 - i) })),
    });
    // 40 outstanding exports interleaved in time, and finished rows of both kinds.
    await prisma.accountDataExportRequest.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({ userId: owners[i % owners.length]!, status: i % 3 ? "REQUESTED" : "FAILED", requestedAtUtc: hoursAgo(4500 - i * 7) })),
    });
    await prisma.accountClosureRequest.createMany({
      data: Array.from({ length: 7 }, (_, i) => ({ userId: owners[i % owners.length]!, status: i % 2 ? "COMPLETED" : "CANCELLED", requestedAtUtc: hoursAgo(9000 + i) })),
    });
    await prisma.accountDataExportRequest.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({ userId: owners[i % owners.length]!, status: i % 2 ? "READY" : "EXPIRED", requestedAtUtc: hoursAgo(9500 + i) })),
    });

    type Page = {
      items: Array<{ kind: string; id: string; status: string; requestedAtUtc: string; outstanding: boolean }>;
      total: number;
      totalPages: number;
      order: string;
      view: string;
      totals: { outstanding: { closure: number; dataExport: number; total: number }; all: { total: number } };
      oldestOutstandingRequestedAtUtc: string | null;
      closure: unknown[];
      dataExport: unknown[];
    };
    const first = (await adminGet("/v1/admin/lifecycle-requests?pageSize=50")).json() as Page;
    expect(first.view).toBe("outstanding");
    expect(first.order).toBe("oldest_first");
    expect(first.totals.outstanding.total).toBe(baseline.totals.outstanding.total + 170);
    expect(first.totals.all.total).toBe(baseline.totals.all.total + 182);
    expect(first.total).toBe(first.totals.outstanding.total);
    // The longest-waiting request is FIRST — the one the old cap dropped.
    expect(first.items[0]).toMatchObject({ kind: "CLOSURE", id: oldest.id, status: "BLOCKED", outstanding: true });
    expect(first.oldestOutstandingRequestedAtUtc).toBe(oldest.requestedAtUtc.toISOString());
    // The older response shape is still there for an older console build.
    expect(first.closure.length + first.dataExport.length).toBe(first.items.length);

    // Walk every page: each outstanding request exactly once, in time order,
    // both kinds merged.
    const all: Page["items"] = [];
    for (let page = 1; page <= first.totalPages; page++) {
      const body = (await adminGet(`/v1/admin/lifecycle-requests?pageSize=50&page=${page}`)).json() as Page;
      all.push(...body.items);
    }
    expect(all).toHaveLength(first.total);
    expect(new Set(all.map((r) => `${r.kind}:${r.id}`)).size).toBe(first.total);
    expect(all.every((r) => r.outstanding)).toBe(true);
    const times = all.map((r) => r.requestedAtUtc);
    expect(times).toEqual([...times].sort());
    expect(new Set(all.map((r) => r.kind))).toEqual(new Set(["CLOSURE", "DATA_EXPORT"]));
    expect(all.some((r) => r.status === "FAILED")).toBe(true); // a failed export is still owed

    // Kind and view filters, with their own totals.
    const exportsOnly = (await adminGet("/v1/admin/lifecycle-requests?kind=DATA_EXPORT&pageSize=200")).json() as Page;
    expect(exportsOnly.items.every((r) => r.kind === "DATA_EXPORT")).toBe(true);
    expect(exportsOnly.total).toBe(first.totals.outstanding.dataExport);
    const finished = (await adminGet("/v1/admin/lifecycle-requests?view=finished&pageSize=200")).json() as Page;
    expect(finished.order).toBe("newest_first");
    expect(finished.items.every((r) => !r.outstanding)).toBe(true);
    expect(finished.total).toBe(first.totals.all.total - first.totals.outstanding.total);

    // The read changed nothing.
    expect((await prisma.accountClosureRequest.findUniqueOrThrow({ where: { id: oldest.id } })).status).toBe("BLOCKED");

    // Every status a closure request can WAIT in is outstanding — including
    // COOLING_OFF, the one an ordinary request from Settings holds for its
    // seven-day window, and every status the closure service calls active.
    const { ACTIVE_CLOSURE_STATUSES } = await import("../src/services/identity/account-closure.service.js");
    const { OUTSTANDING_CLOSURE_STATUSES } = await import("../src/services/admin/lifecycle-requests.service.js");
    for (const s of ACTIVE_CLOSURE_STATUSES) expect(OUTSTANDING_CLOSURE_STATUSES as readonly string[], s).toContain(s);
    const cooling = await prisma.accountClosureRequest.create({
      data: { userId: owners[1]!, status: "COOLING_OFF", requestedAtUtc: hoursAgo(1), coolingOffEndsAtUtc: new Date(Date.now() + 6 * 24 * 3600 * 1000) },
    });
    const withCooling = (await adminGet("/v1/admin/lifecycle-requests?pageSize=200&status=COOLING_OFF")).json() as Page;
    expect(withCooling.view).toBe("outstanding");
    expect(withCooling.items.map((r) => r.id)).toContain(cooling.id);
    expect(withCooling.items.find((r) => r.id === cooling.id)?.outstanding).toBe(true);
    const totalsNow = (await adminGet("/v1/admin/lifecycle-requests?pageSize=1")).json() as Page;
    expect(totalsNow.totals.outstanding.total).toBe(first.totals.outstanding.total + 1);
  });
});
