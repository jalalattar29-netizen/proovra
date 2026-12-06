/**
 * MOBILE-002 — Enterprise SSO sign-in for the native app, end to end, against a
 * local stand-in OIDC provider (the same kind of stand-in as
 * oidc-sign-in-local-idp.integration.test.ts: a loopback HTTP server that checks
 * the client secret and the PKCE proof and signs a real id_token). No real IdP
 * is exercised.
 *
 * The browser callback sets a cookie the phone app cannot use, so an
 * SSO-required member could not sign in on it. A native attempt now records the
 * app's PKCE challenge at initiate; the callback verifies the IdP answer exactly
 * as for the web and then redirects to proovra://sso/complete with a single-use
 * code instead of setting a cookie; the app redeems the code with its verifier.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { seedOrganizationTenant, type FixtureDeps, type OrganizationTenant } from "./point7/product-fixtures.js";

const CLIENT_ID = "local-native-client";
const CLIENT_SECRET = "local-native-client-secret";

class LocalIdp {
  server!: Server;
  base = "";
  subject = "subject-1";
  email = "person@example.test";
  privateKey!: CryptoKey;
  jwk!: JWK;
  pending: { nonce: string; challenge: string } | null = null;
  tokenCalls = 0;

  async start() {
    const keys = await generateKeyPair("RS256", { extractable: true });
    this.privateKey = keys.privateKey as CryptoKey;
    this.jwk = { ...(await exportJWK(keys.publicKey)), alg: "RS256", use: "sig", kid: "k1" };
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop() {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private json(res: import("node:http").ServerResponse, body: unknown, status = 200) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  }

  private async handle(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
    const url = new URL(req.url ?? "/", this.base);
    if (url.pathname === "/.well-known/openid-configuration") {
      return this.json(res, {
        issuer: this.base,
        authorization_endpoint: `${this.base}/authorize`,
        token_endpoint: `${this.base}/token`,
        userinfo_endpoint: `${this.base}/userinfo`,
        jwks_uri: `${this.base}/jwks`,
      });
    }
    if (url.pathname === "/jwks") return this.json(res, { keys: [this.jwk] });
    if (url.pathname === "/userinfo") return this.json(res, { sub: this.subject, email: this.email, name: "Person" });
    if (url.pathname === "/token") {
      let raw = "";
      for await (const chunk of req) raw += String(chunk);
      const form = new URLSearchParams(raw);
      this.tokenCalls += 1;
      const verifier = form.get("code_verifier");
      const proof = verifier ? createHash("sha256").update(verifier, "ascii").digest("base64url") : null;
      if (form.get("client_secret") !== CLIENT_SECRET) return this.json(res, { error: "invalid_client" }, 401);
      if (!this.pending || proof !== this.pending.challenge) return this.json(res, { error: "invalid_grant" }, 400);
      const now = Math.floor(Date.now() / 1000);
      const idToken = await new SignJWT({ nonce: this.pending.nonce })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(this.base)
        .setAudience(CLIENT_ID)
        .setSubject(this.subject)
        .setIssuedAt(now)
        .setExpirationTime(now + 300)
        .sign(this.privateKey);
      return this.json(res, { id_token: idToken, access_token: "access", token_type: "Bearer" });
    }
    return this.json(res, { error: "not_found" }, 404);
  }
}

/** What the app does: a random verifier and its S256 challenge (RFC 7636). */
function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier, "ascii").digest("base64url") };
}

describe("MOBILE-002 — native SSO sign-in through a single-use, PKCE-bound hand-off (live PostgreSQL)", () => {
  let harness: IntegrationHarness;
  let prisma: typeof import("../src/db.js")["prisma"];
  let signJwt: typeof import("../src/services/jwt.js")["signJwt"];
  let sso: typeof import("../src/services/access-control/sso.service.js");
  let policySvc: typeof import("../src/services/identity/org-security-policy.service.js");
  let clearAllRateLimitBuckets: typeof import("../src/services/rate-limit.js").clearAllRateLimitBuckets;
  let deps: FixtureDeps;
  const idp = new LocalIdp();
  const tag = `ssonative-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
  const originalLoopback = process.env.AUTOMATION_WEBHOOK_ALLOW_LOOPBACK;
  const originalWeb = process.env.WEB_BASE_URL;

  const mint = (userId: string, email: string) =>
    signJwt(
      { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000) } as never,
      process.env.AUTH_JWT_SECRET!,
      60 * 60,
    );

  async function activeConnection(org: OrganizationTenant) {
    // IDENT-013 / PRO-025 (auth-identity batch) — JIT creates an account only
    // in a domain the Organization has proved, so each connection gets its own
    // verified domain and the stand-in IdP asserts an address in it.
    const domain = `${randomUUID().slice(0, 8)}.native-verified.example`;
    await prisma.organizationDomain.create({
      data: {
        organizationId: org.organizationId,
        domain,
        verifiedAt: new Date(),
        verificationToken: randomUUID(),
        createdByUserId: org.owner.userId,
      } as never,
    });
    idp.email = `person-${randomUUID().slice(0, 8)}@${domain}`;
    const created = await sso.createSsoConnection({
      teamId: org.workspaceId,
      provider: "GENERIC_OIDC",
      displayName: "Local OIDC",
      issuerUrl: "https://placeholder.example.test/.well-known/openid-configuration",
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      allowedEmailDomains: [domain],
      jitDefaultRole: "MEMBER",
      actorUserId: org.owner.userId,
    } as never);
    const id = created.projection.id;
    await prisma.ssoConnection.update({ where: { id }, data: { issuerUrl: `${idp.base}/.well-known/openid-configuration` } });
    await sso.transitionSsoConnection({ teamId: org.workspaceId, id, nextStatus: "ACTIVE", actorUserId: org.owner.userId });
    return id;
  }

  function cookies(res: { headers: Record<string, unknown> }): string {
    const raw = res.headers["set-cookie"];
    const list = Array.isArray(raw) ? (raw as string[]) : raw ? [String(raw)] : [];
    return list
      .filter((c) => !/Expires=Thu, 01 Jan 1970/i.test(c) && !/Max-Age=0/i.test(c))
      .map((c) => c.split(";")[0])
      .join("; ");
  }

  /** The system browser opens the initiate URL the app built. */
  async function initiate(connectionId: string, challenge: string | null) {
    const url = `/v1/auth/sso/${connectionId}/initiate${challenge ? `?native=1&codeChallenge=${challenge}` : ""}`;
    const res = await harness.app.inject({ method: "GET", url });
    expect(res.statusCode, res.body).toBe(302);
    const target = new URL(String(res.headers.location));
    expect(target.origin).toBe(idp.base);
    idp.pending = { nonce: target.searchParams.get("nonce")!, challenge: target.searchParams.get("code_challenge")! };
    return { state: target.searchParams.get("state")!, cookie: cookies(res) };
  }

  const callback = (state: string, cookie: string) =>
    harness.app.inject({
      method: "GET",
      url: `/v1/auth/sso/callback?state=${encodeURIComponent(state)}&code=auth-code-12345`,
      headers: { cookie },
    });

  const exchange = (payload: unknown) =>
    harness.app.inject({ method: "POST", url: "/v1/auth/sso/native/exchange", payload: payload as never });

  /** The full native leg up to the app redirect; returns the code from proovra://sso/complete. */
  async function nativeCode(connectionId: string, challenge: string) {
    const { state, cookie } = await initiate(connectionId, challenge);
    const res = await callback(state, cookie);
    expect(res.statusCode, res.body).toBe(302);
    const location = String(res.headers.location);
    expect(location.startsWith("proovra://sso/complete?"), location).toBe(true);
    expect(cookies(res)).not.toContain("proovra_session=");
    return new URL(location).searchParams.get("code")!;
  }

  beforeAll(async () => {
    process.env.AUTOMATION_WEBHOOK_ALLOW_LOOPBACK = "1";
    process.env.WEB_BASE_URL = "https://web.example.test";
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    ({ signJwt } = await import("../src/services/jwt.js"));
    sso = await import("../src/services/access-control/sso.service.js");
    policySvc = await import("../src/services/identity/org-security-policy.service.js");
    ({ clearAllRateLimitBuckets } = await import("../src/services/rate-limit.js"));
    deps = { prisma: prisma as never, tag, mintToken: mint };
    await idp.start();
  }, 180_000);

  afterAll(async () => {
    await idp.stop();
    if (originalLoopback === undefined) delete process.env.AUTOMATION_WEBHOOK_ALLOW_LOOPBACK;
    else process.env.AUTOMATION_WEBHOOK_ALLOW_LOOPBACK = originalLoopback;
    if (originalWeb === undefined) delete process.env.WEB_BASE_URL;
    else process.env.WEB_BASE_URL = originalWeb;
    await harness?.cleanup();
  });

  beforeEach(async () => {
    // Each case is measured on its own. The file drives many sign-ins from the
    // one injected client address, and the per-IP initiate limit (30 a minute,
    // fixed window) carried earlier cases' attempts into later ones: on a fast
    // runner the OA-02 cases were refused 429 by the cases before them. This
    // changes no limit or window (as the write-route sweep does).
    await clearAllRateLimitBuckets();
    idp.subject = `subject-${randomUUID()}`;
    idp.email = `person-${randomUUID().slice(0, 8)}@example.test`;
    idp.pending = null;
    idp.tokenCalls = 0;
  });

  it("the app gets a single-use code, not a cookie or a token, and redeems it for a session with its verifier", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const { verifier, challenge } = pkce();
    const code = await nativeCode(id, challenge);
    expect(code.length).toBeGreaterThanOrEqual(32);

    const user = await prisma.user.findFirstOrThrow({ where: { email: idp.email }, select: { id: true } });
    expect(await prisma.authenticatedSession.count({ where: { userId: user.id } })).toBe(0);

    const res = await exchange({ code, codeVerifier: verifier });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { token: string; user: { id: string; email: string } };
    expect(body.user).toMatchObject({ id: user.id, email: idp.email });
    expect(cookies(res)).not.toContain("proovra_session=");

    const me = await harness.app.inject({ method: "GET", url: "/v1/auth/me", headers: { authorization: `Bearer ${body.token}` } });
    expect(me.statusCode, me.body).toBe(200);
    expect((me.json() as { user: { id: string } }).user.id).toBe(user.id);

    const session = await prisma.authenticatedSession.findFirstOrThrow({ where: { userId: user.id } });
    expect(session.ssoConnectionId).toBe(id);
    expect(session.authMethod).toBe("OIDC");
    const handoff = await prisma.ssoNativeHandoff.findFirstOrThrow({ where: { userId: user.id } });
    expect(handoff.usedAtUtc).not.toBeNull();
    expect(JSON.stringify(handoff)).not.toContain(body.token);
  });

  it("a code is spent once: a replay is refused and mints nothing", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const { verifier, challenge } = pkce();
    const code = await nativeCode(id, challenge);
    expect((await exchange({ code, codeVerifier: verifier })).statusCode).toBe(200);
    const replay = await exchange({ code, codeVerifier: verifier });
    expect(replay.statusCode).toBe(400);
    expect((replay.json() as { error: { code: string } }).error.code).toBe("SSO_NATIVE_CODE_INVALID");
    const user = await prisma.user.findFirstOrThrow({ where: { email: idp.email }, select: { id: true } });
    expect(await prisma.authenticatedSession.count({ where: { userId: user.id } })).toBe(1);
  });

  it("another app that intercepts the redirect cannot use the code without the verifier, and the real app still can", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const { verifier, challenge } = pkce();
    const code = await nativeCode(id, challenge);

    const stolen = await exchange({ code, codeVerifier: pkce().verifier });
    expect(stolen.statusCode).toBe(400);
    expect(stolen.body).not.toContain("token\":");
    const user = await prisma.user.findFirstOrThrow({ where: { email: idp.email }, select: { id: true } });
    expect(await prisma.authenticatedSession.count({ where: { userId: user.id } })).toBe(0);

    expect((await exchange({ code, codeVerifier: verifier })).statusCode).toBe(200);
  });

  it("an expired code is refused", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const { verifier, challenge } = pkce();
    const code = await nativeCode(id, challenge);
    await prisma.ssoNativeHandoff.updateMany({ where: { codeChallenge: challenge }, data: { codeExpiresAtUtc: new Date(Date.now() - 1000) } });
    expect((await exchange({ code, codeVerifier: verifier })).statusCode).toBe(400);
  });

  it("a native initiate without a valid S256 challenge is refused before anything is written", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const before = await prisma.ssoCallbackAttempt.count({ where: { ssoConnectionId: id } });
    const res = await harness.app.inject({ method: "GET", url: `/v1/auth/sso/${id}/initiate?native=1&codeChallenge=short` });
    expect(res.statusCode).toBe(400);
    expect(await prisma.ssoCallbackAttempt.count({ where: { ssoConnectionId: id } })).toBe(before);
  });

  it("a refused native attempt reports to the app, not to the web sign-in page", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const { state } = await initiate(id, pkce().challenge);
    // The callback arrives in a browser that did not start it (login CSRF guard).
    const res = await callback(state, "");
    expect(String(res.headers.location)).toBe("proovra://sso/complete?error=sso_browser_mismatch");
    expect(idp.tokenCalls).toBe(0);
  });

  it("control: the browser sign-in is unchanged — cookie, web redirect, no hand-off row", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const { state, cookie } = await initiate(id, null);
    const res = await callback(state, cookie);
    expect(String(res.headers.location)).toBe("https://web.example.test/home");
    expect(cookies(res)).toContain("proovra_session=");
    const user = await prisma.user.findFirstOrThrow({ where: { email: idp.email }, select: { id: true } });
    expect(await prisma.ssoNativeHandoff.count({ where: { userId: user.id } })).toBe(0);
  });

  it("a native initiate on an unavailable connection goes back to the app, not to the web sign-in page in its browser", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    await prisma.ssoConnection.update({ where: { id }, data: { status: "DISABLED" } });
    const res = await harness.app.inject({ method: "GET", url: `/v1/auth/sso/${id}/initiate?native=1&codeChallenge=${pkce().challenge}` });
    expect(res.statusCode).toBe(302);
    expect(String(res.headers.location)).toBe("proovra://sso/complete?error=sso_connection_unavailable");
    // Control: the browser initiate is unchanged.
    const web = await harness.app.inject({ method: "GET", url: `/v1/auth/sso/${id}/initiate` });
    expect(String(web.headers.location)).toContain("https://web.example.test/login?sso_error=sso_connection_unavailable");
  });

  it("no caller-chosen redirect: the IdP returns to the API's own callback, and a foreign redirectAfter is refused back to the fixed app URL", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const ok = await harness.app.inject({ method: "GET", url: `/v1/auth/sso/${id}/initiate?native=1&codeChallenge=${pkce().challenge}` });
    expect(new URL(String(ok.headers.location)).searchParams.get("redirect_uri")).toMatch(/\/v1\/auth\/sso\/callback$/);

    const { challenge } = pkce();
    const res = await harness.app.inject({
      method: "GET",
      url: `/v1/auth/sso/${id}/initiate?native=1&codeChallenge=${challenge}&redirectAfter=${encodeURIComponent("https://evil.example/steal")}`,
    });
    const location = String(res.headers.location);
    expect(location.startsWith("proovra://sso/complete?error="), location).toBe(true);
    expect(location).not.toContain("evil");
    expect(await prisma.ssoNativeHandoff.count({ where: { codeChallenge: challenge } })).toBe(0);
  });

  it("a connection disabled between the callback and the exchange signs nobody in", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const { verifier, challenge } = pkce();
    const code = await nativeCode(id, challenge);
    await prisma.ssoConnection.update({ where: { id }, data: { status: "DISABLED" } });
    const res = await exchange({ code, codeVerifier: verifier });
    expect(res.statusCode, res.body).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: "SSO_SIGN_IN_REFUSED", reason: "sso_connection_unavailable" } });
    const user = await prisma.user.findFirstOrThrow({ where: { email: idp.email }, select: { id: true } });
    expect(await prisma.authenticatedSession.count({ where: { userId: user.id } })).toBe(0);
  });

  it("an SSO-required Organization's member signs in on the phone, and the session carries the SSO proof", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    await policySvc.applySecurityPolicyPatch({
      organizationId: org.organizationId,
      actorUserId: org.owner.userId,
      patch: { ssoRequired: true },
    });
    const { verifier, challenge } = pkce();
    const res = await exchange({ code: await nativeCode(id, challenge), codeVerifier: verifier });
    expect(res.statusCode, res.body).toBe(200);
    const { token } = res.json() as { token: string };
    const [, payload] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as { authMethod: string; ssoConnId: string };
    expect(claims).toMatchObject({ authMethod: "OIDC", ssoConnId: id });
    const me = await harness.app.inject({ method: "GET", url: "/v1/auth/me", headers: { authorization: `Bearer ${token}` } });
    expect(me.statusCode, me.body).toBe(200);
  });

  // ===========================================================================
  // OA-02 — REGISTRATION CHANNEL THROUGH OIDC JIT (owner administration, 2026-12-06)
  //
  // A first OIDC sign-in creates the account. The channel recorded on it is
  // what the ATTEMPT says: the app's hand-off row (native), or the channel the
  // browser client reported when it started the attempt (web | extension).
  // Nothing reported is "unknown" — never a guess — and a later sign-in never
  // rewrites it. Driven through the real initiate and callback routes against
  // the stand-in IdP.
  // ===========================================================================

  /** A browser attempt: initiate (optionally reporting a channel), IdP, callback. */
  async function browserSignIn(connectionId: string, query = "", cookieOverride?: (own: string) => string) {
    const res = await harness.app.inject({ method: "GET", url: `/v1/auth/sso/${connectionId}/initiate${query}` });
    expect(res.statusCode, res.body).toBe(302);
    const target = new URL(String(res.headers.location));
    idp.pending = { nonce: target.searchParams.get("nonce")!, challenge: target.searchParams.get("code_challenge")! };
    const own = cookies(res);
    const done = await callback(target.searchParams.get("state")!, cookieOverride ? cookieOverride(own) : own);
    expect(done.statusCode, done.body).toBe(302);
    expect(String(done.headers.location).startsWith("proovra://"), String(done.headers.location)).toBe(false);
    return { setCookies: own };
  }
  const channelOf = async (email: string) =>
    (await prisma.user.findFirstOrThrow({ where: { email }, select: { registrationChannel: true, provider: true } }));

  it("OA-02 OIDC JIT: a browser attempt that reports web creates the account as web; a later native sign-in never rewrites it", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const email = idp.email;
    await browserSignIn(id, "?clientChannel=web");
    expect(await channelOf(email)).toEqual({ registrationChannel: "web", provider: "EMAIL" });
    const created = await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true, createdAt: true } });

    // The same person signs in again from the app.
    const { verifier, challenge } = pkce();
    const code = await nativeCode(id, challenge);
    expect((await exchange({ code, codeVerifier: verifier })).statusCode).toBe(200);
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    expect((await channelOf(email)).registrationChannel).toBe("web");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: created.id }, select: { createdAt: true } })).createdAt.getTime()).toBe(created.createdAt.getTime());
  });

  it("OA-02 OIDC JIT: a native attempt creates the account as native; a later browser sign-in reporting web never rewrites it", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    const email = idp.email;
    const { challenge } = pkce();
    await nativeCode(id, challenge); // JIT happens at the callback, before the exchange
    expect((await channelOf(email)).registrationChannel).toBe("native");

    await browserSignIn(id, "?clientChannel=web");
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    expect((await channelOf(email)).registrationChannel).toBe("native");
  });

  it("OA-02 OIDC JIT: a sign-up started by the extension's connect flow is recorded as extension", async () => {
    const org = await seedOrganizationTenant(deps, {});
    const id = await activeConnection(org);
    await browserSignIn(id, "?clientChannel=extension");
    expect((await channelOf(idp.email)).registrationChannel).toBe("extension");
  });

  it("OA-02 OIDC JIT: an attempt that reports nothing, or something unrecognised, stores unknown — and another attempt's cookie cannot speak for it", async () => {
    // Nothing reported.
    const orgA = await seedOrganizationTenant(deps, {});
    const idA = await activeConnection(orgA);
    const emailA = idp.email;
    await browserSignIn(idA);
    expect((await channelOf(emailA)).registrationChannel).toBe("unknown");

    // Something the API does not recognise (including a client claiming "native" without the hand-off).
    for (const claimed of ["admin", "native", "WEB%20", ""]) {
      const org = await seedOrganizationTenant(deps, {});
      const id = await activeConnection(org);
      idp.subject = `subject-${randomUUID()}`;
      const email = idp.email;
      await browserSignIn(id, `?clientChannel=${claimed}`);
      const expected = claimed === "WEB%20" ? "web" : "unknown"; // trimmed and lower-cased is still "web"
      expect((await channelOf(email)).registrationChannel, claimed).toBe(expected);
    }

    // A channel cookie minted for ANOTHER attempt is presented with an attempt that reported nothing.
    const orgB = await seedOrganizationTenant(deps, {});
    const idB = await activeConnection(orgB);
    const other = await harness.app.inject({ method: "GET", url: `/v1/auth/sso/${idB}/initiate?clientChannel=web` });
    const stale = cookies(other).split("; ").find((c) => c.startsWith("proovra_sso_channel="))!;
    expect(stale).toMatch(/^proovra_sso_channel=web\./);
    idp.subject = `subject-${randomUUID()}`;
    const emailB = idp.email;
    await browserSignIn(idB, "", (own) => `${own}; ${stale}`);
    expect((await channelOf(emailB)).registrationChannel).toBe("unknown");
  });

});
