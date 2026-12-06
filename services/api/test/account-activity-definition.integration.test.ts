/**
 * ACCOUNT ACTIVITY DEFINITION — live PostgreSQL (PRA-A-05, A-06, A-07, A-17,
 * A-18, A-19, PRA-C-10). docs/architecture/account-activity-definition.md.
 *
 * Every assertion is about THIS file's accounts: membership in the sets the
 * period figures are the sizes of (`readActiveAccountSets`), and People rows
 * found by this file's tag. CI runs every integration suite on one database,
 * so no platform-wide total is compared. Rows this file writes that could move
 * another suite's reading (sessions, analytics events, report requests,
 * evidence) are removed afterwards.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { seedUser, type FixtureDeps, type SeededUser } from "./point7/product-fixtures.js";

type Json = Record<string, unknown>;
type Sets = Awaited<ReturnType<(typeof import("../src/services/admin/account-activity.service.js"))["readActiveAccountSets"]>>;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const RANGE_MS = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY } as const;

describe("account activity definition (live PostgreSQL 16)", () => {
  let harness: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let activity: typeof import("../src/services/admin/account-activity.service.js");
  let deps: FixtureDeps;
  let admin: SeededUser;
  let teamId: string;
  let orgId: string | null;
  const tag = `aad-${Date.now().toString(36)}`;
  const mine = new Set<string>();
  const evidenceIds: string[] = [];
  const requestIds: string[] = [];

  const ago = (ms: number) => new Date(Date.now() - ms);
  const adminGet = async (url: string) => {
    const res = await harness.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${admin.token}` } });
    expect(res.statusCode, res.body).toBe(200);
    return JSON.parse(res.body) as Json;
  };
  const peopleRow = async (userId: string) => {
    const body = await adminGet(`/v1/admin/users?population=all&pageSize=100&search=${encodeURIComponent(tag)}`);
    return ((body.items as Json[]) ?? []).find((r) => r.id === userId) ?? null;
  };
  const setsFor = (start: Date, end: Date): Promise<Sets> =>
    activity.readActiveAccountSets({ start, end }, prisma as never);
  const lastWindow = (key: keyof typeof RANGE_MS) => {
    const end = new Date();
    return setsFor(new Date(end.getTime() - RANGE_MS[key]), end);
  };

  /** A registered account with no session row (seeded directly). */
  const account = async (label: string, data: Record<string, unknown> = {}) => {
    const email = `${tag}-${label}-${randomUUID().slice(0, 6)}@test.proovra.local`;
    const u = await prisma.user.create({
      data: { email, provider: "EMAIL", providerUserId: email, emailVerifiedAt: ago(90 * DAY), createdAt: ago(90 * DAY), ...data } as never,
      select: { id: true },
    });
    mine.add(u.id);
    return { id: u.id, email };
  };
  /** A seeded account whose only session row is moved 40 days back (not a sign-in in any window). */
  const signedInLongAgo = async (label: string) => {
    const u = await seedUser(deps, `${tag}-${label}`);
    mine.add(u.userId);
    await prisma.authenticatedSession.updateMany({ where: { userId: u.userId }, data: { issuedAtUtc: ago(40 * DAY) } });
    return u;
  };
  const session = (userId: string, at: Date, authMethod: string | null = "PASSWORD") =>
    prisma.authenticatedSession.create({
      data: { userId, sessionIdHash: `aad-${randomUUID()}`.slice(0, 64), authMethod, issuedAtUtc: at, expiresAtUtc: new Date(at.getTime() + 30 * DAY) } as never,
    });
  const event = (eventType: string, userId: string | null, at: Date, extra: Record<string, unknown> = {}) =>
    prisma.analyticsEvent.create({
      data: { eventType, userId, sessionId: `system_${eventType}`, visitorId: `system_${userId ?? "anonymous"}`, createdAt: at, ...extra } as never,
    });
  const workerReportEvent = (ownerUserId: string, evidenceId: string, at: Date, trigger: "person" | "system", requestedByUserId: string | null) =>
    event("report_generated", ownerUserId, at, {
      sessionId: `system:report_generated:${ownerUserId}`,
      visitorId: `system:${ownerUserId}`,
      routeType: "api",
      device: "proovra-worker",
      browser: "proovra-worker",
      entityType: "evidence",
      entityId: evidenceId,
      metadata: { evidenceId, source: "worker", trigger, requestedByUserId },
    });
  const evidence = async (createdByUserId: string, mode: string, at: Date) => {
    const ev = await prisma.evidence.create({
      data: {
        ownerUserId: createdByUserId,
        teamId,
        organizationId: orgId,
        type: "DOCUMENT",
        status: "SIGNED",
        createdByUserId,
        acquisitionMode: mode,
        acquisitionModeSource: "RECORDED_AT_CREATION",
        createdAt: at,
      } as never,
      select: { id: true },
    });
    evidenceIds.push(ev.id);
    return ev.id;
  };
  const reportRequest = async (evidenceId: string, at: Date, by: { requestedByUserId?: string | null; requestedByMachineId?: string | null }) => {
    const r = await prisma.reportGenerationRequest.create({
      data: { teamId, evidenceId, idempotencyKey: `aad-${randomUUID()}`, createdAtUtc: at, ...by } as never,
      select: { id: true },
    });
    requestIds.push(r.id);
  };
  const waitFor = async (probe: () => Promise<boolean>, what: string) => {
    for (let i = 0; i < 50; i++) {
      if (await probe()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`timed out waiting for ${what}`);
  };

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    activity = await import("../src/services/admin/account-activity.service.js");
    const { signJwt } = await import("../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    deps = {
      prisma: prisma as never,
      tag,
      mintToken: (userId, email) =>
        signJwt(
          { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000), mfaAt: Math.floor(Date.now() / 1000) },
          secret,
          60 * 60,
        ),
    };
    admin = await seedUser(deps, `${tag}-admin`);
    mine.add(admin.userId);
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });
    teamId = harness.fixtures.teamA.teamId;
    orgId = (await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { organizationId: true } })).organizationId;
  }, 300_000);

  afterAll(async () => {
    if (prisma) {
      const ids = [...mine];
      await prisma.analyticsEvent.deleteMany({ where: { userId: { in: ids } } }).catch(() => null);
      await prisma.reportGenerationRequest.deleteMany({ where: { id: { in: requestIds } } }).catch(() => null);
      await prisma.evidence.deleteMany({ where: { id: { in: evidenceIds } } }).catch(() => null);
      await prisma.authenticatedSession.deleteMany({ where: { userId: { in: ids } } }).catch(() => null);
    }
    await harness?.cleanup();
  });

  it("sign-in-only account: signed in, not acted; People shows Last sign-in and no Last activity", async () => {
    const a = await account("signin-only");
    await session(a.id, ago(2 * HOUR));
    const d1 = await lastWindow("24h");
    expect(d1.signedIn.has(a.id)).toBe(true);
    expect(d1.acted.has(a.id)).toBe(false);
    expect(d1.active.has(a.id)).toBe(true);
    const row = await peopleRow(a.id);
    expect(row?.lastSignInAt).not.toBeNull();
    expect(row?.lastActivityAt).toBeNull();
  });

  it("PRA-A-06 / PRA-C-10: a native-shaped authenticated action counts as activity with no sign-in and no page view", async () => {
    const u = await signedInLongAgo("native");
    // The native app's request: bearer token in the header, no cookie, no
    // x-web-client, a mobile HTTP stack. It sends no analytics of its own.
    const res = await harness.app.inject({
      method: "GET",
      url: "/v1/cases",
      headers: { authorization: `Bearer ${u.token}`, "user-agent": "okhttp/4.12.0", accept: "application/json" },
    });
    expect(res.statusCode, res.body).toBe(200);
    await waitFor(
      async () => (await prisma.analyticsEvent.count({ where: { userId: u.userId, eventType: "case_list_viewed" } })) > 0,
      "case_list_viewed",
    );
    expect(await prisma.analyticsEvent.count({ where: { userId: u.userId, eventType: "page_view" } })).toBe(0);

    const d1 = await lastWindow("24h");
    expect(d1.acted.has(u.userId)).toBe(true);
    expect(d1.byEvent.has(u.userId)).toBe(true);
    expect(d1.signedIn.has(u.userId), "a session issued 40 days ago is not a sign-in today").toBe(false);
    expect(d1.active.has(u.userId)).toBe(true);
    const row = await peopleRow(u.userId);
    expect(row?.lastActivityAt).not.toBeNull();
    expect(Date.now() - new Date(row!.lastActivityAt as string).getTime()).toBeLessThan(HOUR);
    expect(Date.now() - new Date(row!.lastSignInAt as string).getTime()).toBeGreaterThan(39 * DAY);
  });

  it("automatic intake processing on behalf of an owner is not the owner's activity (PRA-A-07)", async () => {
    const owner = await signedInLongAgo("intake-owner");
    const at = ago(HOUR);
    // An outside party submitted through an intake link; the completion
    // fan-out asked for a report; the worker generated it and wrote its event
    // under the owner.
    const ev = await evidence(owner.userId, "SECURE_INTAKE_LINK", at);
    await reportRequest(ev, at, { requestedByUserId: null, requestedByMachineId: "api.evidence-complete" });
    await workerReportEvent(owner.userId, ev, at, "system", null);
    // A worker report_generated from before this change carries no trigger at all.
    await event("report_generated", owner.userId, at, { device: "proovra-worker", metadata: { source: "worker" } });

    for (const key of ["24h", "7d", "30d"] as const) {
      const s = await lastWindow(key);
      expect(s.active.has(owner.userId), key).toBe(false);
    }
    expect((await peopleRow(owner.userId))?.lastActivityAt).toBeNull();
  });

  it("a human-requested report is activity, counted once from the request (not again from the worker's event)", async () => {
    const person = await signedInLongAgo("report-human");
    const capturedAt = ago(10 * DAY);
    const ev = await evidence(person.userId, "PROOVRA_MOBILE_APP", capturedAt);
    const requestedAt = ago(3 * HOUR);
    await reportRequest(ev, requestedAt, { requestedByUserId: person.userId });
    await workerReportEvent(person.userId, ev, ago(2 * HOUR), "person", person.userId);

    const d1 = await lastWindow("24h");
    expect(d1.byReport.has(person.userId)).toBe(true);
    expect(d1.byEvent.has(person.userId), "the worker's report_generated is not read as activity").toBe(false);
    expect(d1.active.has(person.userId)).toBe(true);
    // Last activity is the person's request, not the worker's later write.
    expect((await peopleRow(person.userId))?.lastActivityAt).toBe(requestedAt.toISOString());
    // The native capture 10 days ago counts in 30d (evidence captured by the account).
    expect((await lastWindow("30d")).byEvidence.has(person.userId)).toBe(true);
  });

  it("PRA-A-17: 24h / 7d / 30d are rolling windows ending now, the same ones the dashboard route reads", async () => {
    const w2h = await account("w-2h");
    await session(w2h.id, ago(2 * HOUR));
    const w3d = await account("w-3d");
    await event("case_viewed", w3d.id, ago(3 * DAY));
    const w20d = await account("w-20d");
    await evidence(w20d.id, "PROOVRA_WEB_UPLOAD", ago(20 * DAY));
    const w40d = await account("w-40d");
    const ev40 = await evidence(w40d.id, "SECURE_INTAKE_LINK", ago(40 * DAY));
    await reportRequest(ev40, ago(40 * DAY), { requestedByUserId: w40d.id });

    const expected: Record<keyof typeof RANGE_MS, string[]> = {
      "24h": [w2h.id],
      "7d": [w2h.id, w3d.id],
      "30d": [w2h.id, w3d.id, w20d.id],
    };
    for (const key of ["24h", "7d", "30d"] as const) {
      const s = await lastWindow(key);
      const ours = [w2h.id, w3d.id, w20d.id, w40d.id].filter((id) => s.active.has(id));
      expect(ours.sort(), key).toEqual([...expected[key]].sort());
      // The route reads exactly this window: a span of the range, ending now.
      const summary = (await adminGet(`/v1/admin/analytics/dashboard?dateRange=${key}`)).summary as Json;
      const win = (summary.activity as Json).window as { startUtc: string; endUtc: string };
      expect(new Date(win.endUtc).getTime() - new Date(win.startUtc).getTime(), key).toBe(RANGE_MS[key]);
      expect(Math.abs(Date.now() - new Date(win.endUtc).getTime())).toBeLessThan(5 * 60 * 1000);
    }
  });

  it("PRA-A-17: a Europe/Berlin midnight boundary is two UTC instants an hour before midnight UTC, split exactly", async () => {
    const beforeMidnight = await account("berlin-2359");
    const afterMidnight = await account("berlin-0000");
    // 2001-12-05 23:59:59 and 2001-12-06 00:00:01 Berlin (CET, UTC+1).
    const t1 = new Date("2001-12-05T22:59:59.000Z");
    const t2 = new Date("2001-12-05T23:00:01.000Z");
    const berlin = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "medium" });
    expect(berlin.format(t1)).toBe("05/12/2001, 23:59:59");
    expect(berlin.format(t2)).toBe("06/12/2001, 00:00:01");
    await session(beforeMidnight.id, t1);
    await event("case_viewed", afterMidnight.id, t2);

    const berlinDec6 = await setsFor(new Date("2001-12-05T23:00:00.000Z"), new Date("2001-12-06T23:00:00.000Z"));
    expect(berlinDec6.active.has(afterMidnight.id)).toBe(true);
    expect(berlinDec6.active.has(beforeMidnight.id)).toBe(false);
    const berlinDec5 = await setsFor(new Date("2001-12-04T23:00:00.000Z"), new Date("2001-12-05T23:00:00.000Z"));
    expect(berlinDec5.active.has(beforeMidnight.id)).toBe(true);
    expect(berlinDec5.active.has(afterMidnight.id)).toBe(false);
    // Times leave the API in UTC; the viewer's zone is applied by the page.
    expect((await peopleRow(beforeMidnight.id))?.lastSignInAt).toBe(t1.toISOString());
    expect((await peopleRow(afterMidnight.id))?.lastActivityAt).toBe(t2.toISOString());
  });

  it("PRA-A-18: similar names and plus-addresses stay separate accounts; a guest is never active", async () => {
    const name = { displayName: "Alex Example", firstName: "Alex", lastName: "Example" };
    const plain = await account("alex", name);
    const plus = await account("alex+work", name);
    const dotted = await account("alex.2", name);
    await session(plain.id, ago(HOUR));
    await event("search_suggestions_requested", plus.id, ago(HOUR));
    const guest = await prisma.user.create({
      data: { email: `${tag}-guest@test.proovra.local`, provider: "GUEST", providerUserId: `guest-${randomUUID()}` },
      select: { id: true },
    });
    mine.add(guest.id);
    await session(guest.id, ago(HOUR));
    await event("case_list_viewed", guest.id, ago(HOUR));
    await evidence(guest.id, "PROOVRA_WEB_UPLOAD", ago(HOUR));

    const d1 = await lastWindow("24h");
    expect(d1.signedIn.has(plain.id) && !d1.acted.has(plain.id)).toBe(true);
    expect(d1.acted.has(plus.id) && !d1.signedIn.has(plus.id)).toBe(true);
    expect(d1.active.has(dotted.id)).toBe(false);
    expect(d1.active.has(guest.id)).toBe(false);

    const body = await adminGet(`/v1/admin/users?population=all&pageSize=100&search=${encodeURIComponent(`${tag}-alex`)}`);
    const rows = (body.items as Json[]).filter((r) => [plain.id, plus.id, dotted.id].includes(r.id as string));
    expect(new Set(rows.map((r) => r.id)).size).toBe(3);
    const byId = Object.fromEntries(rows.map((r) => [r.id as string, r]));
    expect(byId[plain.id]).toMatchObject({ lastActivityAt: null });
    expect(byId[plain.id]!.lastSignInAt).not.toBeNull();
    expect(byId[plus.id]).toMatchObject({ lastSignInAt: null });
    expect(byId[plus.id]!.lastActivityAt).not.toBeNull();
    expect(byId[dotted.id]).toMatchObject({ lastSignInAt: null, lastActivityAt: null });
  });

  it("PRA-A-19: People and the period figures read one sign-in definition — legacy login_completed only before the session inventory", async () => {
    // A session row exists (this file wrote several), so the inventory has begun.
    const inventoryStart = (await setsFor(ago(DAY), new Date())).inventoryStart;
    expect(inventoryStart).not.toBeNull();

    // Before the inventory: two legacy sign-in events and one action.
    const legacy = await account("legacy-1990");
    const legacyAt = new Date("1990-06-01T08:00:00.000Z");
    await event("login_completed", legacy.id, legacyAt);
    await event("login_completed", legacy.id, new Date("1990-06-01T09:00:00.000Z"));
    await event("case_viewed", legacy.id, new Date("1990-06-01T10:00:00.000Z"));
    // After the inventory began: a login_completed with no session row (an
    // event written while its session was refused, PRA-A-04) is NOT a sign-in.
    const orphan = await account("orphan-event");
    await event("login_completed", orphan.id, ago(HOUR));

    const window1990 = { start: new Date("1990-05-31T00:00:00.000Z"), end: new Date("1990-06-02T00:00:00.000Z") };
    const sets1990 = await setsFor(window1990.start, window1990.end);
    expect(sets1990.byLegacySignIn.has(legacy.id)).toBe(true);
    expect(sets1990.signedIn.has(legacy.id)).toBe(true);
    expect(sets1990.acted.has(legacy.id)).toBe(true);
    // Counted once however many records show it.
    const figures1990 = await activity.readAccountActivity(window1990, prisma as never);
    expect(figures1990.activeRegisteredAccounts).toBe(sets1990.active.size);

    const d1 = await lastWindow("24h");
    expect(d1.signedIn.has(orphan.id)).toBe(false);
    expect(d1.active.has(orphan.id)).toBe(false);

    // People reads the same boundary.
    expect((await peopleRow(legacy.id))?.lastSignInAt).toBe(new Date("1990-06-01T09:00:00.000Z").toISOString());
    expect((await peopleRow(orphan.id))?.lastSignInAt).toBeNull();

    // The boundary is part of the answer the page shows.
    const summary = (await adminGet("/v1/admin/analytics/dashboard?dateRange=24h")).summary as Json;
    const coverage = (summary.activity as Json).coverage as {
      sessionInventoryStartAtUtc: string | null;
      sources: Array<{ source: string; startAtUtc: string | null }>;
    };
    expect(coverage.sessionInventoryStartAtUtc).not.toBeNull();
    expect(new Date(coverage.sessionInventoryStartAtUtc!).getTime()).toBeLessThanOrEqual(inventoryStart!.getTime());
    const legacySource = coverage.sources.find((s) => s.source === "LEGACY_SIGN_IN");
    expect(legacySource?.startAtUtc).not.toBeNull();
    expect(new Date(legacySource!.startAtUtc!).getTime()).toBeLessThanOrEqual(legacyAt.getTime());
  });
});
