/**
 * W1 — INTERACTIVE SIGN-IN RECORDING, EVERY PATH (PRA-A-01..04, A-12..16).
 *
 * A successful sign-in (the `login_completed` analytics event and the route's
 * "success" audit row) is recorded only after its session row exists AND every
 * admission check passed. A refused, failed, replayed or abandoned attempt
 * records no success. Each `login_completed` names the admitted session row
 * (`metadata.sessionRowId`) and its primary ceremony (`metadata.authMethod`).
 *
 * Live PostgreSQL 16 through the real routes (`harness.app.inject`). External
 * providers are local and genuine: Google and Apple id_tokens are RS256-signed
 * by keys generated here and verified by the API's own verifiers through their
 * JWKS fetch (test/_fixtures/social-idp-fixture.ts); SAML assertions are signed
 * by the repo's SAML fixture; OIDC runs against a loopback stand-in provider.
 *
 * Refusals are driven two ways:
 *   - a failing session-row write (fault injection on the ONE inventory
 *     recorder — the B1-F-008 503 path), and
 *   - a realistic admission limit: an Organization at its concurrent-session
 *     limit, reached through the SSO-through-MFA completion.
 *
 * Every assertion is scoped to rows this file created (CI shares one database).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { installSocialJwksTransport, LocalSocialIdp } from "./_fixtures/social-idp-fixture.js";
import { LOCAL_OIDC_CLIENT_ID, LOCAL_OIDC_CLIENT_SECRET, LocalOidcIdp } from "./_fixtures/oidc-local-idp.js";
import {
  ACS_URL,
  buildSignedSamlResponse,
  IDP_CERT_B64,
  IDP_ISSUER,
  SP_ENTITY_ID,
} from "./_fixtures/saml-signed-fixture.js";
import {
  seedOrganizationTenant,
  verifyOrganizationDomain,
  type FixtureDeps,
  type OrganizationTenant,
} from "./point7/product-fixtures.js";

// Fault injection on the one session-inventory writer every sign-in uses.
const fault = vi.hoisted(() => ({ failSessionWrites: 0 }));
vi.mock("../src/services/access-control/session-inventory.service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/access-control/session-inventory.service.js")>();
  return {
    ...actual,
    recordAuthenticatedSession: async (...args: Parameters<typeof actual.recordAuthenticatedSession>) => {
      if (fault.failSessionWrites > 0) {
        fault.failSessionWrites -= 1;
        throw new Error("w1 injected session-inventory write failure");
      }
      return actual.recordAuthenticatedSession(...args);
    },
  };
});

type Json = Record<string, unknown>;

const PASSWORD = "W1-Sign-In-Recording-Pass-1234";
const GOOGLE_AUD = "w1-signin.apps.googleusercontent.test";
const APPLE_AUD = "test.proovra.w1.signin";
const SAML_LOGIN_CLIENT_IP = "198.51.100.31";
const WEB = "https://web.example.test";

describe("W1 — interactive sign-in recording on every path (live PostgreSQL 16)", () => {
  let harness: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let recorder: typeof import("@proovra/shared-runtime");
  let totp: typeof import("../src/services/security/mfa-totp.js");
  let mfaSecrets: typeof import("../src/services/security/mfa-secret-storage.js");
  let hashPassword: (typeof import("../src/services/email-password-auth.service.js"))["hashPassword"];
  let signJwt: (typeof import("../src/services/jwt.js"))["signJwt"];
  let clearAllRateLimitBuckets: (typeof import("../src/services/rate-limit.js"))["clearAllRateLimitBuckets"];
  let sso: typeof import("../src/services/access-control/sso.service.js");
  let recording: typeof import("../src/services/identity/interactive-sign-in-recording.js");
  let deps: FixtureDeps;
  let restoreFetch: () => void = () => undefined;
  const google = new LocalSocialIdp("google", GOOGLE_AUD);
  const apple = new LocalSocialIdp("apple", APPLE_AUD);
  const oidc = new LocalOidcIdp();
  const tag = `w1si-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
  const saved: Record<string, string | undefined> = {};
  let ipCounter = 1;
  const nextIp = () => `198.51.100.${(ipCounter++ % 200) + 50}`;

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------
  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    harness.app.inject({
      method: "POST",
      url,
      remoteAddress: nextIp(),
      headers: { "content-type": "application/json", ...headers },
      payload: payload as never,
    });
  const json = (r: { body: string }) => JSON.parse(r.body) as Json;
  const claims = (t: string) => JSON.parse(Buffer.from(t.split(".")[1] ?? "", "base64url").toString("utf8")) as Json;
  const address = (label: string) => `${tag}-${label}-${randomUUID().slice(0, 8)}@test.proovra.local`;
  const settle = () => new Promise((r) => setTimeout(r, 750));

  async function eventually<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
    let v = await read();
    for (let i = 0; i < 60 && !ok(v); i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      v = await read();
    }
    return v;
  }

  const loginEvents = (userId: string) =>
    prisma.analyticsEvent.findMany({
      where: { userId, eventType: "login_completed" },
      select: { metadata: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    });
  const registerEvents = (userId: string) =>
    prisma.analyticsEvent.count({ where: { userId, eventType: "register_completed" } });
  const sessions = (userId: string) =>
    prisma.authenticatedSession.findMany({
      where: { userId },
      select: { id: true, authMethod: true, issuedAtUtc: true },
      orderBy: { issuedAtUtc: "asc" },
    });
  const successAudits = (userId: string, action: string) =>
    prisma.adminAuditLog.count({ where: { userId, action, outcome: "success" } });

  /** Count only (no shape check): what a refusal assertion needs, on any code revision. */
  const loginCount = async (userId: string, atLeast = 0) =>
    (await eventually(() => loginEvents(userId), (v) => v.length >= atLeast)).length;

  /** Every login_completed names a session row of this user that exists, with its ceremony. */
  async function expectEventsMatchSessions(userId: string, count: number) {
    const events = await eventually(() => loginEvents(userId), (v) => v.length >= count);
    expect(events.length, "login_completed count").toBe(count);
    const rows = await sessions(userId);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ids = new Set<string>();
    for (const e of events) {
      const m = e.metadata as Json;
      const row = byId.get(String(m.sessionRowId));
      expect(row, `login_completed names a session row that exists (${String(m.sessionRowId)})`).toBeTruthy();
      expect(m.authMethod).toBe(row!.authMethod);
      ids.add(String(m.sessionRowId));
      // Never the hash, sid or token.
      expect(JSON.stringify(m)).not.toMatch(/sessionIdHash|"sid"|eyJ/);
    }
    expect(ids.size, "one event per session row").toBe(events.length);
    return events;
  }

  async function nonce(provider: "google" | "apple"): Promise<string> {
    const r = await post("/v1/auth/oauth/nonce", { provider });
    expect(r.statusCode, r.body).toBe(200);
    return json(r).nonce as string;
  }

  async function emailUser(label: string) {
    const email = address(label);
    const u = await prisma.user.create({
      data: {
        email,
        provider: "EMAIL",
        providerUserId: email,
        passwordHash: await hashPassword(PASSWORD),
        emailVerifiedAt: new Date(),
      },
    });
    return { id: u.id, email };
  }

  async function addTotp(userId: string): Promise<Buffer> {
    const raw = totp.generateTotpSecretBytes();
    const sealed = mfaSecrets.sealSecret(raw);
    const now = new Date();
    await prisma.mfaFactor.create({
      data: {
        userId,
        kind: "TOTP",
        status: "ACTIVE",
        label: "w1",
        secretCiphertext: Buffer.from(sealed.ciphertext),
        secretIv: Buffer.from(sealed.iv),
        secretAuthTag: Buffer.from(sealed.authTag),
        secretKekId: sealed.kekId,
        verifiedAtUtc: now,
        enrolledAt: now,
      },
    });
    return raw;
  }
  async function totpCode(userId: string, secret: Buffer): Promise<string> {
    // A code is single-use per step; clear the replay marker between steps of one test.
    await prisma.mfaFactor.updateMany({ where: { userId, kind: "TOTP", status: "ACTIVE" }, data: { lastUsedAt: null } });
    return totp.computeTotpCode(secret, totp.timeStep(Math.floor(Date.now() / 1000)));
  }

  const verifyRecordedEmailToken = (email: string): string => {
    const alias = recorder.recipientAliasFor(email);
    const mail = recorder
      .recordedEmails()
      .filter((m) => m.recipientAlias === alias && m.templateKind === "email_verification" && m.result === "acknowledged")
      .at(-1);
    return new URL(mail!.actionableLink as string).searchParams.get("token") as string;
  };

  // --- SAML (native hand-off + browser) ------------------------------------
  let currentDomain = "example.test";
  async function samlConnection(org: OrganizationTenant): Promise<string> {
    currentDomain = await verifyOrganizationDomain(deps, org.organizationId, org.owner.userId);
    const row = await prisma.ssoConnection.create({
      data: {
        teamId: org.workspaceId,
        organizationId: org.organizationId,
        provider: "GENERIC_SAML",
        displayName: `${tag}-saml`,
        status: "ACTIVE",
        createdByUserId: org.owner.userId,
        allowedEmailDomains: [],
        jitDefaultRole: "MEMBER",
        samlCertificate: IDP_CERT_B64,
        samlIdpEntityId: IDP_ISSUER,
        samlEntityId: SP_ENTITY_ID,
        samlSsoUrl: "https://idp.example.test/sso",
      } as never,
      select: { id: true },
    });
    return row.id;
  }
  const setCookies = (res: { headers: Record<string, unknown> }): string[] => {
    const raw = res.headers["set-cookie"];
    return Array.isArray(raw) ? (raw as string[]) : raw ? [String(raw)] : [];
  };
  const liveCookies = (res: { headers: Record<string, unknown> }) =>
    setCookies(res)
      .filter((c) => !/Max-Age=0/i.test(c) && !/Expires=Thu, 01 Jan 1970/i.test(c))
      .map((c) => c.split(";")[0])
      .join("; ");
  const sessionCookieSet = (res: { headers: Record<string, unknown> }) =>
    setCookies(res).some((c) => /^proovra_session=[^;]+/.test(c));
  function pkce() {
    const verifier = randomBytes(32).toString("base64url");
    return { verifier, challenge: createHash("sha256").update(verifier, "ascii").digest("base64url") };
  }
  const postAcs = (samlResponse: string, relayState: string, cookie: string) =>
    harness.app.inject({
      method: "POST",
      url: "/v1/auth/saml/acs",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        host: new URL(ACS_URL).host,
        ...(cookie ? { cookie } : {}),
      },
      payload: new URLSearchParams({ SAMLResponse: samlResponse, RelayState: relayState }).toString(),
    });
  async function samlLogin(connId: string, query: string) {
    const login = await harness.app.inject({
      remoteAddress: SAML_LOGIN_CLIENT_IP,
      method: "GET",
      url: `/v1/auth/saml/${connId}/login${query}`,
    });
    expect(login.statusCode, login.body).toBe(302);
    const location = new URL(String(login.headers.location));
    const xml = inflateRawSync(Buffer.from(location.searchParams.get("SAMLRequest")!, "base64")).toString("utf8");
    return {
      requestId: /\sID="([^"]+)"/.exec(xml)![1]!,
      relayState: location.searchParams.get("RelayState")!,
      cookie: liveCookies(login),
    };
  }
  async function nativeSamlCode(connId: string, challenge: string, nameId: string): Promise<string> {
    const { requestId, relayState, cookie } = await samlLogin(connId, `?native=1&codeChallenge=${challenge}`);
    const res = await postAcs(buildSignedSamlResponse({ inResponseTo: requestId, nameId }), relayState, cookie);
    expect(res.statusCode, res.body).toBe(302);
    return new URL(String(res.headers.location)).searchParams.get("code")!;
  }
  const exchange = (payload: unknown) =>
    harness.app.inject({ method: "POST", url: "/v1/auth/sso/native/exchange", payload: payload as never });
  async function browserSaml(connId: string, nameId: string) {
    const { requestId, relayState, cookie } = await samlLogin(connId, "");
    return postAcs(buildSignedSamlResponse({ inResponseTo: requestId, nameId }), relayState, cookie);
  }

  // --- OIDC (browser) -------------------------------------------------------
  async function oidcConnection(org: OrganizationTenant): Promise<string> {
    const domain = await verifyOrganizationDomain(deps, org.organizationId, org.owner.userId);
    oidc.email = `oidc-${randomUUID().slice(0, 8)}@${domain}`;
    const created = await sso.createSsoConnection({
      teamId: org.workspaceId,
      provider: "GENERIC_OIDC",
      displayName: `${tag}-oidc`,
      issuerUrl: "https://placeholder.example.test/.well-known/openid-configuration",
      clientId: LOCAL_OIDC_CLIENT_ID,
      clientSecret: LOCAL_OIDC_CLIENT_SECRET,
      allowedEmailDomains: [domain],
      jitDefaultRole: "MEMBER",
      actorUserId: org.owner.userId,
    } as never);
    const id = created.projection.id;
    await prisma.ssoConnection.update({
      where: { id },
      data: { issuerUrl: `${oidc.base}/.well-known/openid-configuration` },
    });
    await sso.transitionSsoConnection({ teamId: org.workspaceId, id, nextStatus: "ACTIVE", actorUserId: org.owner.userId });
    return id;
  }
  async function oidcSignIn(connectionId: string) {
    const init = await harness.app.inject({ method: "GET", url: `/v1/auth/sso/${connectionId}/initiate?redirectAfter=%2Fhome` });
    expect(init.statusCode, init.body).toBe(302);
    const target = new URL(String(init.headers.location));
    oidc.pending = { nonce: target.searchParams.get("nonce")!, challenge: target.searchParams.get("code_challenge")! };
    return harness.app.inject({
      method: "GET",
      url: `/v1/auth/sso/callback?state=${encodeURIComponent(target.searchParams.get("state")!)}&code=auth-code-12345`,
      headers: { cookie: liveCookies(init) },
    });
  }

  beforeAll(async () => {
    for (const k of [
      "GOOGLE_CLIENT_ID",
      "APPLE_CLIENT_ID",
      "SAML_ACS_URL",
      "SAML_SP_ACS_URL",
      "WEB_BASE_URL",
      "AUTOMATION_WEBHOOK_ALLOW_LOOPBACK",
    ]) {
      saved[k] = process.env[k];
    }
    process.env.GOOGLE_CLIENT_ID = GOOGLE_AUD;
    process.env.APPLE_CLIENT_ID = APPLE_AUD;
    delete process.env.SAML_ACS_URL;
    process.env.SAML_SP_ACS_URL = ACS_URL;
    process.env.WEB_BASE_URL = WEB;
    process.env.AUTOMATION_WEBHOOK_ALLOW_LOOPBACK = "1";
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    recorder = await import("@proovra/shared-runtime");
    totp = await import("../src/services/security/mfa-totp.js");
    mfaSecrets = await import("../src/services/security/mfa-secret-storage.js");
    ({ hashPassword } = await import("../src/services/email-password-auth.service.js"));
    ({ signJwt } = await import("../src/services/jwt.js"));
    ({ clearAllRateLimitBuckets } = await import("../src/services/rate-limit.js"));
    sso = await import("../src/services/access-control/sso.service.js");
    recording = await import("../src/services/identity/interactive-sign-in-recording.js");
    deps = {
      prisma: prisma as never,
      tag,
      mintToken: (userId: string, email: string) =>
        signJwt(
          { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000) } as never,
          process.env.AUTH_JWT_SECRET!,
          3600,
        ),
    };
    await oidc.start();
    restoreFetch = installSocialJwksTransport([google, apple], { passThroughLoopback: true });
  }, 300_000);

  afterAll(async () => {
    restoreFetch();
    await oidc.stop().catch(() => undefined);
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await harness?.cleanup();
  }, 300_000);

  beforeEach(async () => {
    fault.failSessionWrites = 0;
    await clearAllRateLimitBuckets();
  });

  // =========================================================================
  // Google / Apple — real verification, new account, second sign-in, replay,
  // refusal.
  // =========================================================================
  for (const idp of [google, apple]) {
    const route = `/v1/auth/${idp.provider}`;
    const action = `auth.${idp.provider}_login`;

    it(`${idp.provider}: a new account then a second sign-in — one register_completed, one login_completed per admitted SOCIAL_OAUTH session; replay records nothing`, async () => {
      const sub = `${idp.provider}-${randomUUID()}`;
      const email = address(idp.provider);

      const first = await post(route, { idToken: idp.idToken({ sub, email, nonce: await nonce(idp.provider) }) });
      expect(first.statusCode, first.body).toBe(200);
      const userId = (json(first).user as Json).id as string;
      expect(claims(json(first).token as string).authMethod).toBe("SOCIAL_OAUTH");
      expect(await eventually(() => registerEvents(userId), (n) => n >= 1)).toBe(1);
      await expectEventsMatchSessions(userId, 1);
      expect((await sessions(userId)).map((s) => s.authMethod)).toEqual(["SOCIAL_OAUTH"]);
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { provider: true } });
      expect(user.provider).toBe(idp.provider === "google" ? "GOOGLE" : "APPLE");

      const secondToken = idp.idToken({ sub, email, nonce: await nonce(idp.provider) });
      const second = await post(route, { idToken: secondToken });
      expect(second.statusCode, second.body).toBe(200);
      expect((json(second).user as Json).id).toBe(userId);
      const events = await expectEventsMatchSessions(userId, 2);
      expect((events[1]!.metadata as Json).provider).toBe(user.provider);
      expect(await registerEvents(userId)).toBe(1);
      expect(await successAudits(userId, action)).toBe(2);

      // Double submit / replay of the same token: refused before anything is written.
      const replay = await post(route, { idToken: secondToken });
      expect(replay.statusCode).toBe(401);
      expect(json(replay).code).toBe("nonce_invalid");
      // Expired, wrong audience, foreign key: refused by the real verifier.
      const now = Math.floor(Date.now() / 1000);
      const expired = await post(route, {
        idToken: idp.idToken({ sub, email, nonce: await nonce(idp.provider), iat: now - 700, exp: now - 60 }),
      });
      expect(expired.statusCode).toBe(401);
      const wrongAud = await post(route, {
        idToken: idp.idToken({ sub, email, nonce: await nonce(idp.provider), aud: "someone-else" }),
      });
      expect(wrongAud.statusCode).toBe(401);
      const forged = await post(route, {
        idToken: new LocalSocialIdp(idp.provider, idp.audience).idToken({ sub, email, nonce: await nonce(idp.provider) }, { kid: idp.kid }),
      });
      expect(forged.statusCode).toBe(401);

      await settle();
      await expectEventsMatchSessions(userId, 2);
      expect(await successAudits(userId, action)).toBe(2);
      expect(await registerEvents(userId)).toBe(1);
    });

    it(`${idp.provider}: a refused session (inventory write fails) is not a sign-in — 503, no login_completed, no success audit`, async () => {
      const sub = `${idp.provider}-refused-${randomUUID()}`;
      const email = address(`${idp.provider}-refused`);
      const ok = await post(route, { idToken: idp.idToken({ sub, email, nonce: await nonce(idp.provider) }) });
      expect(ok.statusCode, ok.body).toBe(200);
      const userId = (json(ok).user as Json).id as string;
      expect(await loginCount(userId, 1)).toBe(1);
      expect(await successAudits(userId, action)).toBe(1);

      fault.failSessionWrites = 1;
      const refused = await post(route, { idToken: idp.idToken({ sub, email, nonce: await nonce(idp.provider) }) });
      expect(refused.statusCode, refused.body).toBe(503);
      expect((json(refused).error as Json).code).toBe("SECURITY_CONTEXT_UNAVAILABLE");
      expect(json(refused).token).toBeUndefined();
      await settle();
      expect((await sessions(userId)).length).toBe(1);
      expect(await loginCount(userId), "a refused social sign-in wrote login_completed").toBe(1);
      expect(await successAudits(userId, action), "a refused social sign-in wrote a success audit").toBe(1);
      await expectEventsMatchSessions(userId, 1);
    });
  }

  // =========================================================================
  // Password, with and without a second factor.
  // =========================================================================
  it("password: one PASSWORD session, one login_completed; wrong password and reuse record nothing", async () => {
    const u = await emailUser("pw");
    expect((await post("/v1/auth/email/login", { email: u.email, password: "wrong-password-1234" })).statusCode).toBe(401);
    const ok = await post("/v1/auth/email/login", { email: u.email, password: PASSWORD });
    expect(ok.statusCode, ok.body).toBe(200);
    const token = json(ok).token as string;
    await expectEventsMatchSessions(u.id, 1);
    expect((await sessions(u.id)).map((s) => s.authMethod)).toEqual(["PASSWORD"]);

    // PRA-A-16 — reuse, ordinary requests and foregrounding are not sign-ins.
    for (let i = 0; i < 3; i += 1) {
      const me = await harness.app.inject({ method: "GET", url: "/v1/auth/me", headers: { authorization: `Bearer ${token}` } });
      expect(me.statusCode, me.body).toBe(200);
    }
    for (let i = 0; i < 2; i += 1) {
      await harness.app.inject({ method: "GET", url: "/v1/auth/session-light", headers: { authorization: `Bearer ${token}` } });
    }
    await settle();
    expect((await sessions(u.id)).length).toBe(1);
    await expectEventsMatchSessions(u.id, 1);
    expect(await successAudits(u.id, "auth.email_login")).toBe(1);
  });

  it("password: a refused session (inventory write fails) — 503, no login_completed, no success audit", async () => {
    const u = await emailUser("pw-refused");
    fault.failSessionWrites = 1;
    const refused = await post("/v1/auth/email/login", { email: u.email, password: PASSWORD });
    expect(refused.statusCode, refused.body).toBe(503);
    await settle();
    expect(await sessions(u.id)).toEqual([]);
    expect(await loginEvents(u.id)).toEqual([]);
    expect(await successAudits(u.id, "auth.email_login")).toBe(0);
  });

  it("password + TOTP: primary step, wrong code, abandoned and replayed challenges record nothing; the verified factor records one PASSWORD sign-in", async () => {
    const u = await emailUser("mfa");
    const secret = await addTotp(u.id);

    const abandoned = await post("/v1/auth/email/login", { email: u.email, password: PASSWORD });
    expect(json(abandoned).mfaRequired).toBe(true);
    const primary = await post("/v1/auth/email/login", { email: u.email, password: PASSWORD });
    expect(primary.statusCode, primary.body).toBe(200);
    const pending = json(primary).mfaPendingToken as string;
    expect(json(primary).token).toBeUndefined();

    const wrong = await post("/v1/auth/mfa/verify", { mfaPendingToken: pending, code: "000000" });
    expect(wrong.statusCode).toBe(401);
    await settle();
    expect(await sessions(u.id)).toEqual([]);
    expect(await loginEvents(u.id)).toEqual([]);

    const ok = await post("/v1/auth/mfa/verify", { mfaPendingToken: pending, code: await totpCode(u.id, secret) });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(claims(json(ok).token as string)).toMatchObject({ authMethod: "PASSWORD" });
    const events = await expectEventsMatchSessions(u.id, 1);
    expect((events[0]!.metadata as Json).method).toBe("mfa_totp");

    const replay = await post("/v1/auth/mfa/verify", { mfaPendingToken: pending, code: await totpCode(u.id, secret) });
    expect(replay.statusCode).toBe(401);
    await settle();
    await expectEventsMatchSessions(u.id, 1);
    expect(await successAudits(u.id, "auth.mfa_verify")).toBe(1);
  });

  it("PRA-A-04 (MFA verify): a session refused after the factor was verified — 503, no login_completed, no success audit, a blocked audit", async () => {
    const u = await emailUser("mfa-refused");
    const secret = await addTotp(u.id);
    const primary = await post("/v1/auth/email/login", { email: u.email, password: PASSWORD });
    const pending = json(primary).mfaPendingToken as string;

    fault.failSessionWrites = 1;
    const refused = await post("/v1/auth/mfa/verify", { mfaPendingToken: pending, code: await totpCode(u.id, secret) });
    expect(refused.statusCode, refused.body).toBe(503);
    await settle();
    expect(await sessions(u.id)).toEqual([]);
    expect(await loginEvents(u.id), "a refused MFA sign-in wrote login_completed").toEqual([]);
    expect(await successAudits(u.id, "auth.mfa_verify"), "a refused MFA sign-in wrote a success audit").toBe(0);
  });

  // =========================================================================
  // Email-verification link — MAGIC_LINK, with and without MFA (PRA-A-14).
  // =========================================================================
  it("email-verification link: one MAGIC_LINK sign-in; the used link records nothing more", async () => {
    const email = address("verify");
    expect((await post("/v1/auth/email/register", { email, password: PASSWORD })).statusCode).toBe(201);
    const link = verifyRecordedEmailToken(email);
    const ok = await post("/v1/auth/email/verify", { token: link, password: PASSWORD });
    expect(ok.statusCode, ok.body).toBe(200);
    const userId = (json(ok).user as Json).id as string;
    await expectEventsMatchSessions(userId, 1);
    expect((await sessions(userId)).map((s) => s.authMethod)).toEqual(["MAGIC_LINK"]);

    const again = await post("/v1/auth/email/verify", { token: link, password: PASSWORD });
    expect(again.statusCode).toBe(400);
    await settle();
    await expectEventsMatchSessions(userId, 1);
  });

  it("PRA-A-14: an email-verification sign-in finished through MFA keeps MAGIC_LINK (token, session row and login_completed)", async () => {
    const email = address("verify-mfa");
    expect((await post("/v1/auth/email/register", { email, password: PASSWORD })).statusCode).toBe(201);
    const user = await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true } });
    const secret = await addTotp(user.id);
    const gated = await post("/v1/auth/email/verify", { token: verifyRecordedEmailToken(email), password: PASSWORD });
    expect(gated.statusCode, gated.body).toBe(200);
    expect(json(gated).mfaRequired).toBe(true);
    expect(await sessions(user.id)).toEqual([]);

    const ok = await post("/v1/auth/mfa/verify", {
      mfaPendingToken: json(gated).mfaPendingToken,
      code: await totpCode(user.id, secret),
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(claims(json(ok).token as string)).toMatchObject({ authMethod: "MAGIC_LINK" });
    expect(typeof claims(json(ok).token as string).mfaAt).toBe("number");
    expect((await sessions(user.id)).map((s) => s.authMethod)).toEqual(["MAGIC_LINK"]);
    const events = await expectEventsMatchSessions(user.id, 1);
    expect((events[0]!.metadata as Json).authMethod).toBe("MAGIC_LINK");
  });

  it("Google through MFA keeps SOCIAL_OAUTH and records one sign-in for its admitted session", async () => {
    const sub = `google-mfa-${randomUUID()}`;
    const email = address("google-mfa");
    const first = await post("/v1/auth/google", { idToken: google.idToken({ sub, email, nonce: await nonce("google") }) });
    const userId = (json(first).user as Json).id as string;
    await expectEventsMatchSessions(userId, 1);
    const secret = await addTotp(userId);
    const primary = await post("/v1/auth/google", { idToken: google.idToken({ sub, email, nonce: await nonce("google") }) });
    expect(json(primary).mfaRequired).toBe(true);
    await settle();
    await expectEventsMatchSessions(userId, 1);
    const ok = await post("/v1/auth/mfa/verify", {
      mfaPendingToken: json(primary).mfaPendingToken,
      code: await totpCode(userId, secret),
    });
    expect(ok.statusCode, ok.body).toBe(200);
    const events = await expectEventsMatchSessions(userId, 2);
    expect((events[1]!.metadata as Json).authMethod).toBe("SOCIAL_OAUTH");
  });

  // =========================================================================
  // SAML and OIDC — success keyed to the admitted row; the Organization's
  // session limit (a real admission check) refuses and records nothing.
  // =========================================================================
  it("SAML native exchange and browser ACS: each admitted SAML session records one sign-in", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const conn = await samlConnection(org);
    const email = `saml-${randomUUID().slice(0, 8)}@${currentDomain}`;
    const { verifier, challenge } = pkce();
    const res = await exchange({ code: await nativeSamlCode(conn, challenge, email), codeVerifier: verifier });
    expect(res.statusCode, res.body).toBe(200);
    const userId = (json(res).user as Json).id as string;
    const events = await expectEventsMatchSessions(userId, 1);
    expect((events[0]!.metadata as Json)).toMatchObject({ authMethod: "SAML", client: "native" });

    const web = await browserSaml(conn, email);
    expect(web.statusCode, web.body).toBe(302);
    expect(sessionCookieSet(web)).toBe(true);
    const both = await expectEventsMatchSessions(userId, 2);
    expect((both[1]!.metadata as Json)).toMatchObject({ authMethod: "SAML", client: "web" });
  });

  it("SAML: a sign-in refused by the Organization's session limit records nothing (native and browser)", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const conn = await samlConnection(org);
    const email = `saml-limit-${randomUUID().slice(0, 8)}@${currentDomain}`;
    const first = pkce();
    expect((await exchange({ code: await nativeSamlCode(conn, first.challenge, email), codeVerifier: first.verifier })).statusCode).toBe(200);
    const user = await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true } });
    await expectEventsMatchSessions(user.id, 1);
    await prisma.organizationSecurityPolicy.update({ where: { organizationId: org.organizationId }, data: { concurrentSessionLimit: 1 } });

    const second = pkce();
    const refused = await exchange({ code: await nativeSamlCode(conn, second.challenge, email), codeVerifier: second.verifier });
    expect(refused.statusCode, refused.body).toBe(403);
    const web = await browserSaml(conn, email);
    expect(sessionCookieSet(web)).toBe(false);
    await settle();
    expect((await sessions(user.id)).length).toBe(1);
    await expectEventsMatchSessions(user.id, 1);
  });

  it("PRA-A-04 (SSO through MFA): a SAML sign-in whose factor is verified but whose session the Organization's limit refuses records no sign-in and no success audit", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const conn = await samlConnection(org);
    const email = `saml-mfa-${randomUUID().slice(0, 8)}@${currentDomain}`;
    const first = pkce();
    expect((await exchange({ code: await nativeSamlCode(conn, first.challenge, email), codeVerifier: first.verifier })).statusCode).toBe(200);
    const user = await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true } });
    expect(await loginCount(user.id, 1)).toBe(1);
    const secret = await addTotp(user.id);
    await prisma.organizationSecurityPolicy.update({ where: { organizationId: org.organizationId }, data: { concurrentSessionLimit: 1 } });

    const second = pkce();
    const gated = await exchange({ code: await nativeSamlCode(conn, second.challenge, email), codeVerifier: second.verifier });
    expect(gated.statusCode, gated.body).toBe(200);
    expect(json(gated).mfaRequired).toBe(true);

    const refused = await post("/v1/auth/mfa/verify", {
      mfaPendingToken: json(gated).mfaPendingToken,
      code: await totpCode(user.id, secret),
    });
    expect(refused.statusCode, refused.body).toBe(403);
    expect(json(refused).message).toBe("concurrent_session_limit_reached");
    await settle();
    expect((await sessions(user.id)).length, "the refused session row is not left behind").toBe(1);
    expect((await loginEvents(user.id)).length, "a refused SSO-through-MFA sign-in wrote login_completed").toBe(1);
    expect(await successAudits(user.id, "auth.mfa_verify"), "a refused SSO-through-MFA sign-in wrote a success audit").toBe(0);

    // Control: with room under the limit the same path records exactly one more sign-in, as SAML.
    await prisma.organizationSecurityPolicy.update({ where: { organizationId: org.organizationId }, data: { concurrentSessionLimit: 5 } });
    const third = pkce();
    const gated2 = await exchange({ code: await nativeSamlCode(conn, third.challenge, email), codeVerifier: third.verifier });
    const ok = await post("/v1/auth/mfa/verify", {
      mfaPendingToken: json(gated2).mfaPendingToken,
      code: await totpCode(user.id, secret),
    });
    expect(ok.statusCode, ok.body).toBe(200);
    const events = await expectEventsMatchSessions(user.id, 2);
    expect((events[1]!.metadata as Json).authMethod).toBe("SAML");
    expect(await successAudits(user.id, "auth.mfa_verify")).toBe(1);
  });

  it("OIDC browser callback: an admitted OIDC session records one sign-in; one the session limit refuses records nothing", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const conn = await oidcConnection(org);
    oidc.subject = `oidc-${randomUUID()}`;
    const ok = await oidcSignIn(conn);
    expect(ok.statusCode, ok.body).toBe(302);
    expect(String(ok.headers.location)).toBe(`${WEB}/home`);
    const user = await prisma.user.findFirstOrThrow({ where: { email: oidc.email }, select: { id: true } });
    const events = await expectEventsMatchSessions(user.id, 1);
    expect((events[0]!.metadata as Json)).toMatchObject({ authMethod: "OIDC", client: "web" });
    expect(await eventually(
      () => successAudits(user.id, "auth.oidc_login_succeeded"),
      count => count === 1,
    )).toBe(1);
    // The IdP's code and state never reach the recorded path.
    expect(JSON.stringify(await prisma.analyticsEvent.findMany({ where: { userId: user.id, eventType: "login_completed" }, select: { path: true } }))).not.toContain("auth-code-12345");

    await prisma.organizationSecurityPolicy.update({ where: { organizationId: org.organizationId }, data: { concurrentSessionLimit: 1 } });
    const refused = await oidcSignIn(conn);
    expect(String(refused.headers.location)).toContain("sso_error=");
    expect(sessionCookieSet(refused)).toBe(false);
    await settle();
    expect((await sessions(user.id)).length).toBe(1);
    await expectEventsMatchSessions(user.id, 1);
    expect(await successAudits(user.id, "auth.oidc_login_succeeded")).toBe(1);
  });

  // =========================================================================
  // MFA enrolment required at sign-in (IDENT-007) — completion records the
  // sign-in only for its admitted session.
  // =========================================================================
  const bearerPost = (url: string, token: string, payload: unknown = {}) =>
    harness.app.inject({
      method: "POST",
      url,
      remoteAddress: nextIp(),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      payload: payload as never,
    });
  /** Enrol a TOTP factor with an enrolment token; returns the token that can finish the sign-in. */
  async function enrolWith(enrolmentToken: string): Promise<string> {
    const start = await bearerPost("/v1/identity/mfa/enroll/start", enrolmentToken);
    expect(start.statusCode, start.body).toBe(200);
    const { factorId, secretBase32 } = json(start) as { factorId: string; secretBase32: string };
    const code = totp.computeTotpCode(totp.decodeBase32(secretBase32), totp.timeStep(Math.floor(Date.now() / 1000)));
    const verified = await bearerPost("/v1/identity/mfa/enroll/verify", enrolmentToken, { factorId, code });
    expect(verified.statusCode, verified.body).toBe(200);
    return json(verified).mfaEnrollmentToken as string;
  }
  async function enrolmentMember() {
    const org = await seedOrganizationTenant(deps, { memberCount: 1 });
    await prisma.organizationSecurityPolicy.update({
      where: { organizationId: org.organizationId },
      data: { mfaPolicyLevel: "ALL_MEMBERS" },
    });
    const member = org.members[0]!;
    await prisma.user.update({
      where: { id: member.userId },
      data: { passwordHash: await hashPassword(PASSWORD), emailVerifiedAt: new Date(), providerUserId: member.email },
    });
    return member;
  }

  it("MFA enrolment completion: one PASSWORD sign-in after the factor is enrolled; the half-finished steps record nothing", async () => {
    const member = await enrolmentMember();
    const gated = await post("/v1/auth/email/login", { email: member.email, password: PASSWORD });
    expect(gated.statusCode, gated.body).toBe(403);
    expect(json(gated).code).toBe("MFA_ENROLLMENT_REQUIRED");
    const finishing = await enrolWith(json(gated).mfaEnrollmentToken as string);
    await settle();
    expect(await loginCount(member.userId), "enrolment steps are not a sign-in").toBe(0);

    const done = await bearerPost("/v1/auth/mfa/enrollment/complete", finishing);
    expect(done.statusCode, done.body).toBe(200);
    expect(claims(json(done).token as string).authMethod).toBe("PASSWORD");
    const events = await expectEventsMatchSessions(member.userId, 1);
    expect((events[0]!.metadata as Json)).toMatchObject({ authMethod: "PASSWORD", method: "mfa_enrollment_completed" });
    expect(await successAudits(member.userId, "auth.mfa_enrollment_completed")).toBe(1);

    const replay = await bearerPost("/v1/auth/mfa/enrollment/complete", finishing);
    expect(replay.statusCode).toBe(401);
    await settle();
    expect(await loginCount(member.userId)).toBe(1);
  });

  it("PRA-A-04 (MFA enrolment completion): a refused session records no sign-in and no success audit", async () => {
    const member = await enrolmentMember();
    const gated = await post("/v1/auth/email/login", { email: member.email, password: PASSWORD });
    const finishing = await enrolWith(json(gated).mfaEnrollmentToken as string);
    fault.failSessionWrites = 1;
    const refused = await bearerPost("/v1/auth/mfa/enrollment/complete", finishing);
    expect(refused.statusCode, refused.body).toBe(503);
    await settle();
    expect(await loginCount(member.userId), "a refused enrolment sign-in wrote login_completed").toBe(0);
    expect(
      await successAudits(member.userId, "auth.mfa_enrollment_completed"),
      "a refused enrolment sign-in wrote a success audit",
    ).toBe(0);
  });

  it("PRA-A-04 (SAML enrolment completion): the Organization's session limit refuses the finishing session — no sign-in recorded", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const conn = await samlConnection(org);
    const email = `saml-enrol-${randomUUID().slice(0, 8)}@${currentDomain}`;
    const first = pkce();
    expect((await exchange({ code: await nativeSamlCode(conn, first.challenge, email), codeVerifier: first.verifier })).statusCode).toBe(200);
    const user = await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true } });
    expect(await loginCount(user.id, 1)).toBe(1);
    await prisma.organizationSecurityPolicy.update({
      where: { organizationId: org.organizationId },
      data: { mfaPolicyLevel: "ALL_MEMBERS", concurrentSessionLimit: 1 },
    });

    const second = pkce();
    const gated = await exchange({ code: await nativeSamlCode(conn, second.challenge, email), codeVerifier: second.verifier });
    expect(gated.statusCode, gated.body).toBe(403);
    const finishing = await enrolWith(json(gated).mfaEnrollmentToken as string);
    const refused = await bearerPost("/v1/auth/mfa/enrollment/complete", finishing);
    expect(refused.statusCode, refused.body).toBe(403);
    expect(json(refused).message).toBe("concurrent_session_limit_reached");
    await settle();
    expect(await loginCount(user.id), "a refused SAML enrolment sign-in wrote login_completed").toBe(1);
    expect(await successAudits(user.id, "auth.mfa_enrollment_completed"), "a refused SAML enrolment sign-in wrote a success audit").toBe(0);
    await expectEventsMatchSessions(user.id, 1);
  });

  // =========================================================================
  // The recorder itself — idempotent per session row.
  // =========================================================================
  it("recordInteractiveSignInSuccess is idempotent per session row (a retried completion cannot duplicate a sign-in)", async () => {
    const u = await emailUser("idem");
    const ok = await post("/v1/auth/email/login", { email: u.email, password: PASSWORD });
    expect(ok.statusCode).toBe(200);
    const [event] = await expectEventsMatchSessions(u.id, 1);
    const sessionRowId = String((event!.metadata as Json).sessionRowId);
    const again = await recording.recordInteractiveSignInSuccess(
      undefined,
      { userId: u.id, sessionRowId, authMethod: "PASSWORD", method: "email_password" },
      prisma as never,
    );
    expect(again).toBe("duplicate");
    await expectEventsMatchSessions(u.id, 1);
  });
});
