/**
 * POST-RELEASE REMEDIATION W2 — the owner can see who signed in, and who acted.
 * Live PostgreSQL 16, through the real routes (`harness.app.inject`).
 *
 *   PRA-A-11  GET /v1/admin/users/:id/sign-ins — platform admin on a recently
 *             second-factor-verified session; cursor paging over (issuedAt,
 *             id); interactive sign-ins told apart from extension-derived and
 *             adopted-legacy sessions; no session hash, token or parent hash in
 *             the payload; every read audited.
 *   PRA-A-08  Recent platform activity names the account of each row in one
 *             batched read; rows without an account say so.
 *   PRA-A-09  a security event's actor comes only from the request's verified
 *             principal; the subject is stored apart; system writes are SYSTEM.
 *   PRA-D-08  the Global timeline has a sign-in source and hides system rows by
 *             default, counting them.
 *   PRA-D-02  a People search for an address that is a lead, not an account,
 *             says so (booleans only).
 *
 * CI runs every integration suite on ONE database: every assertion is scoped to
 * rows this file created, and those rows are removed afterwards.
 */
import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { seedUser, type FixtureDeps, type SeededUser } from "./point7/product-fixtures.js";

type Json = Record<string, unknown>;

describe("PRA W2 — owner sign-in visibility and security-event attribution (live PostgreSQL 16)", () => {
  let harness: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let emitSecurityEvent: (typeof import("../src/services/security/security-event.service.js"))["emitSecurityEvent"];
  let clearAllRateLimitBuckets: (typeof import("../src/services/rate-limit.js"))["clearAllRateLimitBuckets"];
  let deps: FixtureDeps;
  let admin: SeededUser;
  let member: SeededUser;
  let adminWithoutMfaToken: string;
  const tag = `praw2-${Date.now().toString(36)}`;
  const t0 = new Date();
  const createdSessionIds: string[] = [];
  const leadAddress = `${tag}-lead@lead.example`;
  const secretHashes: string[] = [];
  const RAW_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36 PRAW2-MARKER";

  const get = async (url: string, token?: string) => {
    const res = await harness.app.inject({
      method: "GET",
      url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    return { statusCode: res.statusCode, body: res.body, json: () => JSON.parse(res.body) as Json };
  };

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    ({ emitSecurityEvent } = await import("../src/services/security/security-event.service.js"));
    ({ clearAllRateLimitBuckets } = await import("../src/services/rate-limit.js"));
    const { signJwt } = await import("../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    const mint = (userId: string, email: string, withMfa: boolean) =>
      signJwt(
        {
          sub: userId,
          provider: "EMAIL",
          email,
          authMethod: "PASSWORD",
          authAt: Math.floor(Date.now() / 1000),
          ...(withMfa ? { mfaAt: Math.floor(Date.now() / 1000) } : {}),
        },
        secret,
        60 * 60,
      );
    deps = { prisma: prisma as never, tag, mintToken: (userId, email) => mint(userId, email, true) };
    admin = await seedUser(deps, "w2-admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });
    member = await seedUser(deps, "w2-member");
    adminWithoutMfaToken = mint(admin.userId, admin.email, false);

    // The member's session inventory, one row per shape the panel must tell
    // apart. issuedAtUtc is second-precision, as the writer stores it.
    const base = Math.floor(Date.now() / 1000) * 1000;
    const at = (minutesAgo: number) => new Date(base - minutesAgo * 60_000);
    const hash = () => {
      const h = createHash("sha256").update(randomUUID()).digest("hex");
      secretHashes.push(h);
      return h;
    };
    const rows = [
      { authMethod: "PASSWORD", issuedAtUtc: at(5), ipPreview: "203.0.113.•••", uaPreview: RAW_UA, countryCode: "DE" },
      { authMethod: "OIDC", issuedAtUtc: at(10), ipPreview: "203.0.113.77", uaPreview: RAW_UA },
      { authMethod: null, issuedAtUtc: at(15) },
      { authMethod: null, issuedAtUtc: at(20), parentSessionIdHash: hash() },
      { authMethod: "ADOPTED_LEGACY", issuedAtUtc: at(25) },
      {
        authMethod: "SOCIAL_OAUTH",
        issuedAtUtc: at(30),
        revokedAtUtc: at(29),
        revokedReason: "USER_SIGN_OUT",
      },
      // Same second as the next row: the id breaks the tie.
      { authMethod: "MAGIC_LINK", issuedAtUtc: at(40), expiresAtUtc: at(1) },
      { authMethod: "SAML", issuedAtUtc: at(40), quarantinedAtUtc: at(39), quarantineReason: "RISK_REVIEW" },
    ];
    for (const r of rows) {
      const created = await prisma.authenticatedSession.create({
        data: {
          userId: member.userId,
          sessionIdHash: hash(),
          deviceIdHash: hash(),
          expiresAtUtc: new Date(base + 86_400_000),
          lastSeenAtUtc: r.issuedAtUtc,
          ...r,
        },
        select: { id: true },
      });
      createdSessionIds.push(created.id);
    }

    await prisma.contactSalesRequest.create({
      data: {
        fullName: "W2 Lead",
        workEmail: leadAddress,
        organization: tag,
        discussionTopic: "enterprise_rollout",
        stage: "evaluating",
        currentChallenge: "People search hint fixture.",
      },
    });
  }, 300_000);

  beforeEach(async () => {
    await clearAllRateLimitBuckets?.();
  });

  afterAll(async () => {
    if (prisma) {
      const users = [admin?.userId, member?.userId].filter(Boolean) as string[];
      await prisma.securityEvent
        .deleteMany({
          where: {
            OR: [
              { actorUserId: { in: users } },
              { subjectUserId: { in: users } },
              { producer: tag },
            ],
          },
        })
        .catch(() => null);
      await prisma.analyticsEvent.deleteMany({ where: { sessionId: { startsWith: tag } } }).catch(() => null);
      await prisma.contactSalesRequest.deleteMany({ where: { organization: tag } }).catch(() => null);
      await prisma.authenticatedSession.deleteMany({ where: { id: { in: createdSessionIds } } }).catch(() => null);
    }
    await harness?.cleanup();
  });

  // ===========================================================================
  // PRA-A-11 — the sign-ins route
  // ===========================================================================

  it("refuses anonymous callers, non-admins and an admin session without a verified second factor", async () => {
    const url = `/v1/admin/users/${member.userId}/sign-ins`;
    expect((await get(url)).statusCode).toBe(401);
    expect((await get(url, member.token)).statusCode).toBe(403);
    const noMfa = await get(url, adminWithoutMfaToken);
    expect(noMfa.statusCode, noMfa.body).toBe(403);
    expect(noMfa.body).toMatch(/PLATFORM_ADMIN_MFA_REQUIRED/);
    expect(noMfa.body).not.toMatch(/issuedAtUtc/);
  });

  it("answers 404 for an unknown account and 400 for a malformed cursor", async () => {
    expect((await get(`/v1/admin/users/${randomUUID()}/sign-ins`, admin.token)).statusCode).toBe(404);
    expect((await get(`/v1/admin/users/${member.userId}/sign-ins?cursor=%%%`, admin.token)).statusCode).toBe(400);
  });

  it("pages over (issuedAt, id) newest first with no row lost or repeated", async () => {
    const all = await prisma.authenticatedSession.findMany({
      where: { userId: member.userId },
      orderBy: [{ issuedAtUtc: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await get(
        `/v1/admin/users/${member.userId}/sign-ins?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        admin.token,
      );
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json() as { items: Array<{ id: string }>; nextCursor: string | null; hasMore: boolean };
      expect(body.items.length).toBeLessThanOrEqual(3);
      seen.push(...body.items.map((i) => i.id));
      expect(body.hasMore).toBe(body.nextCursor !== null);
      cursor = body.nextCursor;
      pages += 1;
    } while (cursor && pages < 20);
    expect(seen).toEqual(all.map((r) => r.id));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("tells sign-ins from extension and adopted sessions, states recorded state, and returns no secret", async () => {
    const res = await get(`/v1/admin/users/${member.userId}/sign-ins?limit=100`, admin.token);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as {
      account: { id: string; createdAtUtc: string; population: string };
      items: Array<Json & { id: string }>;
      definitions: Json;
    };
    expect(body.account.id).toBe(member.userId);
    expect(body.account.population).toBe("registered");
    expect(typeof body.account.createdAtUtc).toBe("string");
    const byId = new Map(body.items.map((i) => [i.id, i]));
    const row = (n: number) => byId.get(createdSessionIds[n])!;

    expect(row(0)).toMatchObject({ kind: "INTERACTIVE_SIGN_IN", authMethod: "PASSWORD", state: "ACTIVE", extensionDerived: false });
    expect(row(0).client).toEqual({ browser: "Chrome", os: "Windows" });
    expect(row(0).ipPreview).toBe("203.0.113.•••");
    expect(row(0).countryCode).toBe("DE");
    // An unmasked preview is withheld, never returned.
    expect(row(1).ipPreview).toBeNull();
    expect(row(2)).toMatchObject({ kind: "INTERACTIVE_SIGN_IN", authMethod: null });
    expect(row(3)).toMatchObject({ kind: "EXTENSION_DERIVED", extensionDerived: true });
    expect(row(4)).toMatchObject({ kind: "ADOPTED_LEGACY" });
    expect(row(5)).toMatchObject({ state: "REVOKED", revokedReason: "USER_SIGN_OUT" });
    expect(row(6)).toMatchObject({ state: "EXPIRED" });
    expect(row(7)).toMatchObject({ quarantined: true, quarantineReason: "RISK_REVIEW", state: "ACTIVE" });

    // No secret field, no secret value, no raw user-agent.
    for (const item of body.items) {
      for (const k of ["sessionIdHash", "parentSessionIdHash", "deviceIdHash", "uaPreview", "token", "jti"]) {
        expect(Object.keys(item)).not.toContain(k);
      }
    }
    for (const h of secretHashes) expect(res.body).not.toContain(h);
    expect(res.body).not.toContain("PRAW2-MARKER");
    expect(res.body).not.toContain("203.0.113.77");
    // The definitions say it is NOT presence; no row claims "online".
    expect(JSON.stringify(body.items)).not.toMatch(/online/i);

    const interactive = await get(`/v1/admin/users/${member.userId}/sign-ins?view=interactive&limit=100`, admin.token);
    const ids = new Set((interactive.json().items as Array<{ id: string; kind: string }>).map((i) => i.id));
    expect(ids.has(createdSessionIds[0])).toBe(true);
    expect(ids.has(createdSessionIds[2])).toBe(true);
    expect(ids.has(createdSessionIds[3])).toBe(false);
    expect(ids.has(createdSessionIds[4])).toBe(false);
  });

  it("records every read in the platform audit trail", async () => {
    const before = await prisma.adminAuditLog.count({
      where: { action: "admin.user_sign_ins_viewed", resourceId: member.userId },
    });
    expect((await get(`/v1/admin/users/${member.userId}/sign-ins`, admin.token)).statusCode).toBe(200);
    const after = await prisma.adminAuditLog.count({
      where: { action: "admin.user_sign_ins_viewed", resourceId: member.userId },
    });
    expect(after).toBe(before + 1);
  });

  // ===========================================================================
  // PRA-A-09 — attribution
  // ===========================================================================

  it("a signed-in requester is the actor; metadata never makes one", async () => {
    const res = await get("/v1/users/me/sessions", member.token);
    expect(res.statusCode).toBe(410);
    await expect
      .poll(
        async () =>
          prisma.securityEvent.findFirst({
            where: { eventType: "high_risk_action_blocked", actorUserId: member.userId, createdAt: { gte: t0 } },
            select: { actorKind: true, actorUserId: true, producer: true },
          }),
        { timeout: 10_000 },
      )
      .toMatchObject({ actorKind: "PERSON", actorUserId: member.userId, producer: null });

    // A system process that names the member in metadata: the member is the
    // SUBJECT, never the actor.
    const row = await emitSecurityEvent({
      teamId: null,
      eventType: "session_revoked",
      severity: "INFO",
      producer: tag,
      details: { subjectUserId: member.userId, actorUserId: member.userId },
    });
    expect(row).toMatchObject({ actorKind: "SYSTEM", actorUserId: null, subjectUserId: member.userId, producer: tag });
  });

  it("a request with no verified session is UNAUTHENTICATED_REQUEST, outside a request it is SYSTEM", async () => {
    const res = await harness.app.inject({
      method: "POST",
      url: "/v1/auth/mfa/verify",
      remoteAddress: "198.51.100.231",
      headers: { "content-type": "application/json" },
      payload: { mfaPendingToken: "x".repeat(40), code: "123456" },
    });
    expect(res.statusCode).toBe(401);
    await expect
      .poll(
        async () =>
          prisma.securityEvent.findMany({
            where: { eventType: "auth_login_failed", createdAt: { gte: t0 } },
            select: { actorKind: true, actorUserId: true },
          }),
        { timeout: 10_000 },
      )
      .not.toHaveLength(0);
    const failed = await prisma.securityEvent.findMany({
      where: { eventType: "auth_login_failed", createdAt: { gte: t0 } },
      select: { actorKind: true, actorUserId: true },
    });
    for (const f of failed) {
      expect(f.actorKind).toBe("UNAUTHENTICATED_REQUEST");
      expect(f.actorUserId).toBeNull();
    }

    const background = await emitSecurityEvent({
      teamId: null,
      eventType: "reviewer_reconcile_run",
      severity: "INFO",
      subjectUserId: member.userId,
    });
    expect(background).toMatchObject({ actorKind: "SYSTEM", producer: "Reviewer reconcile sweep", actorUserId: null });
  });

  // ===========================================================================
  // PRA-D-08 / PRA-A-10 — Global timeline
  // ===========================================================================

  it("hides system security events by default, counts them, and shows them on request", async () => {
    const sys = await emitSecurityEvent({
      teamId: null,
      eventType: "reviewer_reconcile_run",
      severity: "INFO",
      subjectUserId: member.userId,
    });
    expect(sys).not.toBeNull();

    const hidden = await get("/v1/admin/timeline?source=security_event&limit=100", admin.token);
    expect(hidden.statusCode, hidden.body).toBe(200);
    const hb = hidden.json() as { items: Array<Json>; hiddenSystemEvents: number | null };
    expect(hb.items.some((i) => i.system === true)).toBe(false);
    expect(hb.items.some((i) => i.eventType === "reviewer_reconcile_run")).toBe(false);
    expect(hb.hiddenSystemEvents).toBeGreaterThanOrEqual(1);

    const shown = await get("/v1/admin/timeline?source=security_event&limit=100&includeSystem=true", admin.token);
    const sb = shown.json() as { items: Array<Json & { subject?: { userId: string; email: string | null } }>; hiddenSystemEvents: number | null };
    expect(sb.hiddenSystemEvents).toBeNull();
    const mine = sb.items.find(
      (i) => i.eventType === "reviewer_reconcile_run" && i.subject?.userId === member.userId && i.at === sys!.createdAt.toISOString(),
    );
    expect(mine).toBeDefined();
    expect(mine).toMatchObject({ actorType: "SYSTEM", actorDisplay: "System (Reviewer reconcile sweep)", actor: null, system: true });
    expect(mine!.subject!.email).toBe(member.email);

    // The person's own event names the person.
    const person = sb.items.find((i) => i.eventType === "high_risk_action_blocked" && i.actor === member.userId);
    expect(person).toMatchObject({ actorType: "HUMAN", actorDisplay: member.email });
  });

  it("the sign-in source lists interactive sign-ins with the account named, never extension sessions", async () => {
    const res = await get("/v1/admin/timeline?source=sign_in&limit=100", admin.token);
    expect(res.statusCode, res.body).toBe(200);
    const items = res.json().items as Array<Json>;
    const mine = items.filter((i) => i.actor === member.userId);
    expect(mine.length).toBeGreaterThan(0);
    for (const i of mine) {
      expect(i).toMatchObject({ source: "sign_in", actorType: "HUMAN", actorDisplay: member.email, href: `/admin/users/${member.userId}` });
    }
    // The extension-derived and adopted rows are not sign-ins.
    const extensionAt = (
      await prisma.authenticatedSession.findUniqueOrThrow({ where: { id: createdSessionIds[3] }, select: { issuedAtUtc: true } })
    ).issuedAtUtc.toISOString();
    expect(mine.some((i) => i.at === extensionAt)).toBe(false);
    expect(JSON.stringify(items)).not.toMatch(/sessionIdHash|parentSessionIdHash/);
  });

  // ===========================================================================
  // PRA-A-08 — Recent platform activity
  // ===========================================================================

  it("recent platform activity names the account, and says when there is none", async () => {
    await prisma.analyticsEvent.createMany({
      data: [
        { eventType: "login_completed", userId: member.userId, sessionId: `${tag}-a`, visitorId: `${tag}-v` },
        { eventType: "page_view", userId: null, sessionId: `${tag}-b`, visitorId: `${tag}-v`, path: "/pricing" },
      ],
    });
    const res = await get("/v1/admin/analytics/dashboard?dateRange=24h", admin.token);
    expect(res.statusCode, res.body).toBe(200);
    const recent = res.json().recent as Array<Json & { sessionId: string; account: Json | null }>;
    const login = recent.find((r) => r.sessionId === `${tag}-a`);
    const anon = recent.find((r) => r.sessionId === `${tag}-b`);
    expect(login?.account).toEqual({ kind: "ACCOUNT", email: member.email, href: `/admin/users/${member.userId}` });
    expect(anon?.account).toBeNull();
  });

  // ===========================================================================
  // PRA-D-02 — People empty-search hint
  // ===========================================================================

  it("a People search for a lead's address says it is a lead, not an account", async () => {
    const res = await get(`/v1/admin/users?search=${encodeURIComponent(leadAddress.toUpperCase())}`, admin.token);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { total: number; nonAccountMatches?: Json };
    expect(body.total).toBe(0);
    expect(body.nonAccountMatches).toEqual({ contactSales: true, demoRequest: false, invitation: false });

    // A search that finds an account carries no hint; a non-address search is not looked up.
    const found = await get(`/v1/admin/users?search=${encodeURIComponent(member.email)}`, admin.token);
    expect(found.json().nonAccountMatches).toBeUndefined();
    const name = await get(`/v1/admin/users?search=${encodeURIComponent(`${tag}-nobody`)}`, admin.token);
    expect(name.json().nonAccountMatches).toBeUndefined();
  });
});
