/**
 * OWNER ADMINISTRATION REMEDIATION — lead inboxes (OA-14, OA-16). Live
 * PostgreSQL 16; the email transport is the local recording provider, with
 * provider refusals and timeouts scripted on it, so the real create path runs
 * and receives the same outcome kinds the production transport returns. The
 * "webhook" target is a closed local port: no request leaves the machine.
 *
 * OA-14  "Email sent" was stamped whatever the provider answered.
 *        - accepted  → PROVIDER_ACCEPTED, sent time stamped
 *        - refused   → FAILED, NO sent time, the lead is kept, the visitor's
 *                      request still succeeds
 *        - no answer → UNKNOWN, NO sent time
 *        - spam      → SUPPRESSED (deliberate), not a failure
 *        - the owner-facing failure view lists the refused and unanswered ones
 *          and says what each channel cannot know
 * OA-16  Tiles were counted over the loaded page and older leads were
 *        unreachable.
 *        - server totals, independent of the page and of the filters
 *        - every lead reachable by paging, exactly once, in a stable order
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { seedUser, type FixtureDeps, type SeededUser } from "./point7/product-fixtures.js";

type Json = Record<string, unknown>;

describe("OWNER ADMIN R3 — lead inboxes: notification truth, totals and paging (live PostgreSQL 16)", () => {
  let harness: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let recorder: typeof import("@proovra/shared-runtime");
  let demoService: typeof import("../src/services/demo-request.service.js");
  let contactService: typeof import("../src/services/contact-sales.service.js");
  let admin: SeededUser;
  let member: SeededUser;
  const tag = `oar3l${Date.now().toString(36)}`;
  let ipCounter = 1;
  const nextIp = () => `192.0.2.${(ipCounter++ % 250) + 1}`;
  const savedEnv: Record<string, string | undefined> = {};

  const get = async (url: string, token = admin.token) => {
    const res = await harness.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
    return { statusCode: res.statusCode, body: res.body, json: () => JSON.parse(res.body) as Json };
  };

  const demoInput = (label: string) => ({
    fullName: `Dana ${label}`,
    workEmail: `dana.${label}.${randomUUID().slice(0, 6)}@${tag}-northwind-legal.com`,
    organization: `Northwind Legal ${tag}`,
    jobTitle: "Head of Litigation",
    country: "Germany",
    teamSize: "51-200",
    useCase: "We need verifiable evidence capture for client disputes across several offices.",
    sourcePath: "/request-demo",
  });
  const contactInput = (label: string) => ({
    fullName: `Kai ${label}`,
    workEmail: `kai.${label}.${randomUUID().slice(0, 6)}@${tag}-contoso-claims.com`,
    organization: `Contoso Claims ${tag}`,
    discussionTopic: "enterprise_rollout",
    stage: "evaluating",
    currentChallenge: "Our adjusters collect photo evidence with no way to prove when it was taken.",
    sourcePath: "/contact-sales",
  });
  const demoRow = (id: string) => prisma.demoRequest.findUniqueOrThrow({ where: { id } });
  const contactRow = (id: string) => prisma.contactSalesRequest.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    recorder = await import("@proovra/shared-runtime");
    demoService = await import("../src/services/demo-request.service.js");
    contactService = await import("../src/services/contact-sales.service.js");
    const { signJwt } = await import("../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    const deps: FixtureDeps = {
      prisma: prisma as never,
      tag,
      mintToken: (userId, email) =>
        signJwt(
          { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000), mfaAt: Math.floor(Date.now() / 1000) },
          secret,
          60 * 60,
        ),
    };
    admin = await seedUser(deps, "r3l-admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });
    member = await seedUser(deps, "r3l-member");
    for (const k of ["DEMO_REQUEST_WEBHOOK_URL", "CONTACT_SALES_WEBHOOK_URL", "DEMO_REQUEST_AUTO_REPLY_ENABLED", "CONTACT_SALES_AUTO_REPLY_ENABLED"]) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  }, 300_000);

  afterAll(async () => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    recorder?.scriptRecordingProviderFailure(null);
    await harness?.cleanup();
  });

  it("the lead surfaces refuse anonymous callers and non-admins", async () => {
    for (const url of ["/v1/admin/demo-requests", "/v1/admin/contact-sales", "/v1/admin/lead-notifications"]) {
      expect((await harness.app.inject({ method: "GET", url })).statusCode, url).toBe(401);
      expect((await get(url, member.token)).statusCode, url).toBe(403);
    }
  });

  // ===========================================================================
  // OA-14 — notification truth
  // ===========================================================================

  it("OA-14 demo request: accepted by the provider → PROVIDER_ACCEPTED and a sent time; no webhook configured is not a failure", async () => {
    recorder.scriptRecordingProviderFailure(null);
    const res = await demoService.createDemoRequest(demoInput("ok"), { ipAddress: nextIp() });
    const row = await demoRow(res.data.id);
    expect(row.isSpam).toBe(false);
    expect(row).toMatchObject({
      notificationEmailStatus: "PROVIDER_ACCEPTED",
      notificationEmailErrorCode: null,
      autoReplyStatus: "PROVIDER_ACCEPTED",
      webhookStatus: "SUPPRESSED",
      webhookErrorCode: "not_configured",
    });
    expect(row.emailSentAt).not.toBeNull();
    expect(row.autoReplySentAt).not.toBeNull();
    expect(row.notificationEmailAttemptedAt).not.toBeNull();
    expect(row.webhookSentAt).toBeNull();
  });

  it("OA-14 demo request: the provider REFUSES the owner notification → FAILED, no sent time, the lead is kept and the visitor is not failed", async () => {
    recorder.scriptRecordingProviderFailure({ kind: "permanent", errorCode: "invalid_recipient", httpStatus: 422 });
    const res = await demoService.createDemoRequest(demoInput("refused"), { ipAddress: nextIp() });
    // The visitor's request succeeded …
    expect(res.ok).toBe(true);
    // … the lead exists …
    const row = await demoRow(res.data.id);
    expect(row.fullName).toBe("Dana refused");
    // … and the console no longer says "Email sent".
    expect(row.notificationEmailStatus).toBe("FAILED");
    expect(row.notificationEmailErrorCode).toBe("invalid_recipient");
    expect(row.emailSentAt, "a refused notification must not read as sent").toBeNull();
    // The auto-reply is a separate message with its own answer.
    expect(row.autoReplyStatus).toBe("PROVIDER_ACCEPTED");
  });

  it("OA-14 demo request: NO ANSWER from the provider → UNKNOWN (neither sent nor failed), no sent time", async () => {
    recorder.scriptRecordingProviderFailure({ kind: "ambiguous", errorCode: "provider_timeout" });
    const res = await demoService.createDemoRequest(demoInput("timeout"), { ipAddress: nextIp() });
    const row = await demoRow(res.data.id);
    expect(row.notificationEmailStatus).toBe("UNKNOWN");
    expect(row.emailSentAt).toBeNull();
  });

  it("OA-14 demo request: a 'not now' refusal is a failure to notify (there is no retry behind a lead)", async () => {
    recorder.scriptRecordingProviderFailure({ kind: "retryable", errorCode: "provider_unavailable", httpStatus: 503 });
    const res = await demoService.createDemoRequest(demoInput("unavailable"), { ipAddress: nextIp() });
    const row = await demoRow(res.data.id);
    expect(row.notificationEmailStatus).toBe("FAILED");
    expect(row.notificationEmailErrorCode).toBe("provider_unavailable");
    expect(row.emailSentAt).toBeNull();
  });

  it("OA-14 demo request: a spam-scored lead is kept and its notifications are SUPPRESSED, which is not a failure", async () => {
    recorder.scriptRecordingProviderFailure(null);
    const res = await demoService.createDemoRequest({ ...demoInput("spam"), website: "https://spam.example" }, { ipAddress: nextIp() });
    const row = await demoRow(res.data.id);
    expect(row.isSpam).toBe(true);
    expect(row).toMatchObject({ notificationEmailStatus: "SUPPRESSED", notificationEmailErrorCode: "spam_scored", webhookStatus: "SUPPRESSED" });
    expect(row.emailSentAt).toBeNull();
  });

  it("OA-14 demo request: a webhook that cannot be reached is recorded as FAILED; the lead and the email are unaffected", async () => {
    recorder.scriptRecordingProviderFailure(null);
    process.env.DEMO_REQUEST_WEBHOOK_URL = "http://127.0.0.1:1/r3-closed-port";
    try {
      const res = await demoService.createDemoRequest(demoInput("webhook-down"), { ipAddress: nextIp() });
      const row = await demoRow(res.data.id);
      expect(row.webhookStatus).toBe("FAILED");
      expect(row.webhookErrorCode).toBe("request_failed");
      expect(row.webhookSentAt).toBeNull();
      expect(row.notificationEmailStatus).toBe("PROVIDER_ACCEPTED");
    } finally {
      delete process.env.DEMO_REQUEST_WEBHOOK_URL;
    }
  });

  it("OA-14 contact sales: the same truth — accepted, refused, unanswered", async () => {
    recorder.scriptRecordingProviderFailure(null);
    const ok = await contactService.createContactSalesRequest(contactInput("ok"), { ipAddress: nextIp() });
    const okRow = await contactRow(ok.data.id);
    expect(okRow.isSpam).toBe(false);
    expect(okRow.notificationEmailStatus).toBe("PROVIDER_ACCEPTED");
    expect(okRow.emailSentAt).not.toBeNull();
    expect(ok.data.emailDispatched).toBe(true);

    recorder.scriptRecordingProviderFailure({ kind: "permanent", errorCode: "invalid_recipient", httpStatus: 422 });
    const refused = await contactService.createContactSalesRequest(contactInput("refused"), { ipAddress: nextIp() });
    const refusedRow = await contactRow(refused.data.id);
    expect(refused.ok).toBe(true);
    expect(refusedRow.notificationEmailStatus).toBe("FAILED");
    expect(refusedRow.emailSentAt).toBeNull();
    expect(refused.data.emailDispatched).toBe(false);

    recorder.scriptRecordingProviderFailure({ kind: "ambiguous", errorCode: "provider_timeout" });
    const unknown = await contactService.createContactSalesRequest(contactInput("timeout"), { ipAddress: nextIp() });
    const unknownRow = await contactRow(unknown.data.id);
    expect(unknownRow.notificationEmailStatus).toBe("UNKNOWN");
    expect(unknownRow.emailSentAt).toBeNull();
    recorder.scriptRecordingProviderFailure(null);
  });

  it("OA-14: the owner-facing failure view lists exactly the leads whose notification needs a look, and discloses what is not instrumented", async () => {
    // A lead whose attempt was queued and never recorded an answer (the process stopped mid-send).
    const stale = await prisma.demoRequest.create({
      data: { ...demoInput("stale-queued"), notificationEmailStatus: "QUEUED", notificationEmailAttemptedAt: new Date(Date.now() - 30 * 60 * 1000) },
    });
    // One still inside its send: NOT a problem yet.
    const fresh = await prisma.demoRequest.create({
      data: { ...demoInput("fresh-queued"), notificationEmailStatus: "QUEUED", notificationEmailAttemptedAt: new Date() },
    });
    // A legacy lead (before outcomes were kept): its old "sent" time is not a failure and not a success.
    const legacy = await prisma.demoRequest.create({ data: { ...demoInput("legacy"), emailSentAt: new Date() } });

    const res = await get("/v1/admin/lead-notifications?pageSize=100");
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as {
      items: Array<{ source: string; leadId: string; leadName: string | null; channel: string; state: string; errorCode: string | null; href: string | null }>;
      total: number;
      totals: { demoRequests: number; contactSales: number; demoFollowUps: number };
      instrumentation: Array<{ channel: string; records: string[]; notRecorded: string[]; note: string }>;
    };
    const mine = body.items.filter((i) => i.leadName?.startsWith("Dana ") || i.leadName?.startsWith("Kai "));
    const byName = Object.fromEntries(mine.map((i) => [i.leadName, i]));

    expect(byName["Dana refused"]).toMatchObject({ source: "DEMO_REQUEST", channel: "OWNER_EMAIL", state: "failed", errorCode: "invalid_recipient" });
    expect(byName["Dana unavailable"]).toMatchObject({ state: "failed", errorCode: "provider_unavailable" });
    expect(byName["Dana timeout"]).toMatchObject({ channel: "OWNER_EMAIL", state: "unknown" });
    expect(byName["Dana webhook-down"]).toMatchObject({ channel: "WEBHOOK", state: "failed", errorCode: "request_failed" });
    expect(byName["Dana stale-queued"]).toMatchObject({ state: "queued" });
    expect(byName["Kai refused"]).toMatchObject({ source: "CONTACT_SALES", state: "failed" });
    expect(byName["Kai timeout"]).toMatchObject({ source: "CONTACT_SALES", state: "unknown" });
    expect(byName["Dana refused"]!.href).toMatch(/^\/admin\/demo-requests\//);
    // Not problems: accepted, suppressed for spam, still in flight, legacy.
    for (const name of ["Dana ok", "Dana spam", "Dana fresh-queued", "Dana legacy", "Kai ok"]) {
      expect(byName[name], name).toBeUndefined();
    }
    expect(body.total).toBe(body.totals.demoRequests + body.totals.contactSales + body.totals.demoFollowUps);

    // No channel claims delivery, and the legacy rows are disclosed.
    for (const ch of body.instrumentation) expect(ch.records).not.toContain("delivered");
    expect(body.instrumentation.find((c) => c.channel === "OWNER_EMAIL")!.notRecorded).toContain("delivered");
    expect(body.instrumentation.some((c) => c.channel === "LEGACY")).toBe(true);

    // The inbox filter and its tile count the same leads as the failure view.
    const inbox = (await get("/v1/admin/demo-requests?notification=attention&limit=100")).json() as {
      items: Array<{ id: string; notificationEmailStatus: string | null }>;
      total: number;
      totals: { notificationAttention: number };
    };
    expect(inbox.total).toBe(body.totals.demoRequests);
    expect(inbox.totals.notificationAttention).toBe(body.totals.demoRequests);
    expect(inbox.items.map((i) => i.id)).toContain(stale.id);
    expect(inbox.items.map((i) => i.id)).not.toContain(fresh.id);
    expect(inbox.items.map((i) => i.id)).not.toContain(legacy.id);

    // The detail read carries the outcome too.
    const detail = (await get(`/v1/admin/demo-requests/${stale.id}`)).json() as Json;
    const item = (detail.item ?? detail) as Json;
    expect(JSON.stringify(item)).toContain("notificationEmailStatus");
  });

  // ===========================================================================
  // OA-16 — server totals and paging
  // ===========================================================================

  it("OA-16 demo requests: tiles are platform totals, and every lead is reachable by paging exactly once", async () => {
    const before = (await get("/v1/admin/demo-requests?limit=1")).json() as { totals: Record<string, number>; total: number };
    const batch = `${tag}batch`;
    // 137 leads — more than two pages of the largest page size and far past the old 50-row view.
    await prisma.demoRequest.createMany({
      data: Array.from({ length: 137 }, (_, i) => ({
        fullName: `Batch ${batch} ${String(i).padStart(3, "0")}`,
        workEmail: `b${i}@${batch}.example`,
        useCase: "Paging fixture for the demo inbox.",
        organization: batch,
        // Many share one instant: the order must still be total.
        createdAt: new Date(Date.now() - (i < 40 ? 3_600_000 : i * 1000)),
        followUpStatus: i % 3 === 0 ? ("ACTIVE" as const) : ("COMPLETED" as const),
        leadTrack: i % 5 === 0 ? ("ENTERPRISE" as const) : ("SALES" as const),
        isSpam: i % 10 === 0,
        status: i % 4 === 0 ? ("CONTACTED" as const) : ("NEW" as const),
      })),
    });
    const expectAdded = {
      all: 137,
      activeFollowUp: Array.from({ length: 137 }, (_, i) => i).filter((i) => i % 3 === 0).length,
      enterpriseTrack: Array.from({ length: 137 }, (_, i) => i).filter((i) => i % 5 === 0).length,
      spamFlagged: Array.from({ length: 137 }, (_, i) => i).filter((i) => i % 10 === 0).length,
    };

    type Page = { items: Array<{ id: string; leadTrack: string }>; total: number; totalPages: number; page: number; pageSize: number; totals: Record<string, number>; summary: Record<string, number> };
    const page1 = (await get(`/v1/admin/demo-requests?limit=50&search=${batch}`)).json() as Page;
    expect(page1.total).toBe(137);
    expect(page1.totalPages).toBe(3);
    expect(page1.items).toHaveLength(50);

    // OA-16 — the tiles are platform totals: they do not depend on the page
    // that is loaded, nor on the filter in force.
    for (const key of ["all", "activeFollowUp", "enterpriseTrack", "spamFlagged"] as const) {
      expect(page1.totals[key], key).toBe(before.totals[key]! + expectAdded[key]);
    }
    // What the old page computed from its 50 loaded rows was a different, smaller number.
    expect(page1.items.filter((i) => i.leadTrack === "ENTERPRISE").length).toBeLessThan(expectAdded.enterpriseTrack);
    const filtered = (await get(`/v1/admin/demo-requests?limit=5&leadTrack=ENTERPRISE&search=${batch}`)).json() as Page;
    expect(filtered.total).toBe(expectAdded.enterpriseTrack);
    expect(filtered.totals.enterpriseTrack).toBe(page1.totals.enterpriseTrack);
    expect(filtered.totals.all).toBe(page1.totals.all);

    // Walk all pages.
    const seen: string[] = [...page1.items.map((i) => i.id)];
    for (let p = 2; p <= page1.totalPages; p++) {
      const body = (await get(`/v1/admin/demo-requests?limit=50&page=${p}&search=${batch}`)).json() as Page;
      expect(body.page).toBe(p);
      seen.push(...body.items.map((i) => i.id));
    }
    expect(seen).toHaveLength(137);
    expect(new Set(seen).size).toBe(137);
    // The same page asked twice is the same page.
    const again = (await get(`/v1/admin/demo-requests?limit=50&page=2&search=${batch}`)).json() as Page;
    expect(again.items.map((i) => i.id)).toEqual(seen.slice(50, 100));
    // Past the end: empty, with the real page count.
    const past = (await get(`/v1/admin/demo-requests?limit=50&page=9&search=${batch}`)).json() as Page;
    expect(past).toMatchObject({ items: [], total: 137, totalPages: 3 });
  });

  it("OA-16 contact sales: the total was known but nothing past the first page was reachable", async () => {
    const batch = `${tag}cs`;
    await prisma.contactSalesRequest.createMany({
      data: Array.from({ length: 121 }, (_, i) => ({
        fullName: `CS ${batch} ${String(i).padStart(3, "0")}`,
        workEmail: `c${i}@${batch}.example`,
        organization: batch,
        discussionTopic: "enterprise_rollout",
        stage: "evaluating",
        currentChallenge: "Paging fixture for the contact-sales inbox.",
        createdAt: new Date(Date.now() - (i < 30 ? 7_200_000 : i * 1000)),
        isSpam: i % 11 === 0,
      })),
    });
    type Page = { ok: boolean; data: { items: Array<{ id: string }>; total: number; totalPages: number; page: number; totals: Record<string, number> } };
    const first = (await get(`/v1/admin/contact-sales?limit=50&search=${batch}`)).json() as unknown as Page;
    expect(first.data.total).toBe(121);
    expect(first.data.totalPages).toBe(3);
    const seen = [...first.data.items.map((i) => i.id)];
    for (let p = 2; p <= 3; p++) {
      const body = (await get(`/v1/admin/contact-sales?limit=50&page=${p}&search=${batch}`)).json() as unknown as Page;
      seen.push(...body.data.items.map((i) => i.id));
    }
    expect(seen).toHaveLength(121);
    expect(new Set(seen).size).toBe(121);
    expect(first.data.totals.spamFlagged).toBe(await prisma.contactSalesRequest.count({ where: { isSpam: true } }));
    expect(first.data.totals.all).toBe(await prisma.contactSalesRequest.count());
  });
});
