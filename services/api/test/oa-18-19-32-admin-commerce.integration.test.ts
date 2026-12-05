/**
 * OA-18 / OA-19 / OA-32 — platform administration: commerce drill-downs, the
 * billing review queue, and the customer predicate. Live PostgreSQL 16.
 *
 * THE PROPERTIES UNDER TEST
 *   OA-18  A tile's link opens the population the tile counted — same
 *          predicate, same window — and the destination reports the same
 *          total. Compared tile-against-destination in ONE database state, so
 *          rows other suites left behind cannot make it pass or fail.
 *   OA-19  The review queue is returned with exact totals and the payer to
 *          link to, and never with a provider resource id.
 *   OA-32  One customer predicate: the roster, its filters, the detail read
 *          and the totals agree; `health=UNKNOWN` narrows (to nothing); a
 *          SYSTEM container is not a customer on the detail route.
 *
 * No payment provider is called anywhere in these reads.
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { bootIntegrationHarness } from "./integration-harness.js";
import {
  seedOrganizationTenant,
  seedPersonalTenant,
  seedUser,
  type FixtureDeps,
  type SeededUser,
} from "./point7/product-fixtures.js";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("OA-18 / OA-19 / OA-32 — admin commerce drill-downs and the customer predicate", () => {
  let harness: IntegrationHarness;
  let prisma: typeof import("../src/db.js")["prisma"];
  let deps: FixtureDeps;
  let admin: SeededUser;

  let payer: SeededUser;
  let systemContainerId: string;
  let onboardingOrgId: string;
  let onboardingOrgWorkspaceId: string;
  let bareOrgId: string;
  let recentFailedPaymentId: string;
  let oldFailedPaymentId: string;
  let pastDueSubscriptionId: string;
  let openReviewId: string;
  let openRefundReviewId: string;
  let resolvedReviewId: string;
  const reviewResource = `oa19-resource-${randomUUID()}`;

  async function get(url: string) {
    const res = await harness.app.inject({
      method: "GET",
      url,
      headers: { authorization: `Bearer ${admin.token}` },
    });
    return { statusCode: res.statusCode, body: res.body, json: () => JSON.parse(res.body) };
  }

  /** Every roster row for a filter (walks the pages). */
  async function roster(query: string): Promise<{ total: number; ids: string[]; rows: Array<Record<string, unknown>> }> {
    const rows: Array<Record<string, unknown>> = [];
    let total = 0;
    for (let page = 1; page < 200; page += 1) {
      const res = await get(`/v1/admin/customers?${query}&limit=100&page=${page}`);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      total = body.total;
      rows.push(...body.items);
      if (page >= body.totalPages) break;
    }
    return { total, ids: rows.map((r) => String(r.id)), rows };
  }

  beforeAll(async () => {
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    const { signJwt } = await import("../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    deps = {
      prisma: prisma as never,
      tag: `oa-commerce-${Date.now().toString(36)}`,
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

    admin = await seedUser(deps, "oa-commerce-admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });

    // A self-serve PRO account: its Organization row is a SYSTEM container.
    const pro = await seedPersonalTenant(deps, "PRO");
    payer = pro.owner;
    systemContainerId = pro.personalOrganizationId;

    // A customer that is ONBOARDING (pending enterprise seats) and healthy
    // enough not to be BLOCKED: it has a live workspace and an owner.
    const onboarding = await seedOrganizationTenant(deps, { contractStatus: "ACTIVE" });
    onboardingOrgId = onboarding.organizationId;
    onboardingOrgWorkspaceId = onboarding.workspaceId;
    await prisma.organization.update({
      where: { id: onboardingOrgId },
      data: { pendingEnterpriseSeats: 3 },
    });
    // An OWNED-kind live workspace hanging off the same organization — the
    // row the roster used to count and the detail page did not.
    await prisma.team.create({
      data: {
        name: `oa32-owned-under-customer-${deps.tag}`,
        ownerUserId: onboarding.owner.userId,
        billingOwnerUserId: onboarding.owner.userId,
        isPersonal: false,
        organizationId: onboardingOrgId,
        workspaceKind: "OWNED",
        billingPlan: "TEAM",
        billingStatus: "ACTIVE",
      },
    });

    // A customer with no workspace and no owner: BLOCKED, and NOT onboarding.
    bareOrgId = (
      await prisma.organization.create({
        data: { name: `oa18-bare-${deps.tag}`, kind: "CUSTOMER", status: "ACTIVE" },
        select: { id: true },
      })
    ).id;

    // Failed payments on either side of the 30-day window.
    recentFailedPaymentId = (
      await prisma.payment.create({
        data: {
          userId: payer.userId,
          provider: "STRIPE",
          providerPaymentId: `oa18-recent-${randomUUID()}`,
          amountCents: 1900,
          currency: "EUR",
          status: "FAILED",
          createdAt: new Date(Date.now() - 10 * DAY_MS),
        },
        select: { id: true },
      })
    ).id;
    oldFailedPaymentId = (
      await prisma.payment.create({
        data: {
          userId: payer.userId,
          provider: "STRIPE",
          providerPaymentId: `oa18-old-${randomUUID()}`,
          amountCents: 1900,
          currency: "EUR",
          status: "FAILED",
          createdAt: new Date(Date.now() - 60 * DAY_MS),
        },
        select: { id: true },
      })
    ).id;

    pastDueSubscriptionId = (
      await prisma.subscription.create({
        data: {
          userId: payer.userId,
          provider: "STRIPE",
          providerSubId: `oa18-pastdue-${randomUUID()}`,
          status: "PAST_DUE",
          plan: "PRO",
          currentPeriodEnd: new Date(Date.now() - 2 * DAY_MS),
        },
        select: { id: true },
      })
    ).id;

    const review = (reason: string, extra: Record<string, unknown>) =>
      prisma.billingReviewItem.create({
        data: {
          userId: payer.userId,
          provider: "PAYPAL",
          providerResourceId: reviewResource,
          product: "EVIDENCE_CREDIT",
          reason,
          ...extra,
        },
        select: { id: true },
      });
    // Raised long ago so they sit at the front of an oldest-first, capped list
    // whatever other suites left in the shared database.
    openReviewId = (await review("AMOUNT_MISMATCH", { createdAt: new Date("2001-01-01T00:00:00Z") })).id;
    openRefundReviewId = (
      await review("PARTIAL_REFUND", {
        refundReviewRequired: true,
        providerAction: "CANCELED_AT_PROVIDER",
        createdAt: new Date("2001-01-02T00:00:00Z"),
      })
    ).id;
    resolvedReviewId = (
      await review("UNPROVEN_PAYMENT", { status: "RESOLVED", createdAt: new Date("2001-01-03T00:00:00Z") })
    ).id;
  }, 240_000);

  afterAll(async () => {
    await harness?.cleanup();
  });

  // -------------------------------------------------------------------------
  // OA-18
  // -------------------------------------------------------------------------

  it("OA-18 — the Onboarding tile opens the customers it counted, not the BLOCKED ones", async () => {
    const overview = (await get("/v1/admin/overview")).json();
    const tile = overview.customers.onboarding;
    expect(tile.drillDown).toBe("/admin/customers?onboarding=true");

    const listed = await roster("onboarding=true");
    expect(tile.metric.state).toBe("VALUE");
    expect(listed.total).toBe(tile.metric.value);
    expect(listed.ids.length).toBe(listed.total);
    expect(listed.ids).toContain(onboardingOrgId);
    expect(listed.ids).not.toContain(bareOrgId);

    // The destination it USED to open is a different population: it contains
    // the customer with no workspace, and not the onboarding one.
    const blocked = await roster("health=BLOCKED");
    expect(blocked.ids).toContain(bareOrgId);
    expect(blocked.ids).not.toContain(onboardingOrgId);
  });

  it("OA-18 — the Failed payments (30d) tile opens a 30-day list with the same total", async () => {
    const overview = (await get("/v1/admin/overview")).json();
    const tile = overview.billing.failedPaymentsLast30d;
    expect(tile.drillDown).toBe("/admin/billing?paymentStatus=FAILED&paymentWindowDays=30");

    const windowed = (await get("/v1/admin/billing/detail?failedPaymentsWindowDays=30&attentionLimit=200")).json();
    expect(windowed.attention.failedPaymentsWindow.days).toBe(30);
    expect(typeof windowed.attention.failedPaymentsWindow.sinceUtc).toBe("string");
    expect(windowed.attention.totals.failedPayments).toBe(tile.metric.value);
    const windowedIds = windowed.attention.failedPayments.map((p: { id: string }) => p.id);
    expect(windowedIds).not.toContain(oldFailedPaymentId);
    for (const p of windowed.attention.failedPayments as Array<{ createdAt: string }>) {
      expect(Date.parse(p.createdAt)).toBeGreaterThanOrEqual(Date.parse(windowed.attention.failedPaymentsWindow.sinceUtc));
    }
    if (windowed.attention.totals.failedPayments <= 200) {
      expect(windowedIds).toContain(recentFailedPaymentId);
      expect(windowedIds.length).toBe(windowed.attention.totals.failedPayments);
    }

    // Without the window the list is all-time and says so; it is strictly larger.
    const allTime = (await get("/v1/admin/billing/detail?attentionLimit=200")).json();
    expect(allTime.attention.failedPaymentsWindow).toEqual({ days: null, sinceUtc: null });
    expect(allTime.attention.totals.failedPayments).toBeGreaterThan(windowed.attention.totals.failedPayments);
  });

  it("OA-18 — a subscription-status link returns the list behind the count", async () => {
    const overview = (await get("/v1/admin/overview")).json();
    expect(overview.billing.pastDueSubscriptions.drillDown).toBe("/admin/billing?subscriptionStatus=PAST_DUE");

    const detail = (await get("/v1/admin/billing/detail?subscriptionStatus=PAST_DUE&attentionLimit=200")).json();
    const list = detail.subscriptionList;
    expect(list.status).toBe("PAST_DUE");
    expect(list.total).toBe(overview.billing.pastDueSubscriptions.metric.value);
    const badge = detail.subscriptions.byStatus.find((s: { status: string }) => s.status === "PAST_DUE");
    expect(list.total).toBe(badge.count);
    expect(list.total).toBe(detail.attention.totals.pastDue);
    expect(list.truncated).toBe(list.total > list.rows.length);
    for (const row of list.rows as Array<{ status: string }>) expect(row.status).toBe("PAST_DUE");
    if (list.total <= 200) {
      expect(list.rows.map((r: { id: string }) => r.id)).toContain(pastDueSubscriptionId);
    }

    // No status asked → no list, and an unknown status is refused, not ignored.
    expect((await get("/v1/admin/billing/detail")).json().subscriptionList).toBeNull();
    expect((await get("/v1/admin/billing/detail?subscriptionStatus=EVERYTHING")).statusCode).toBe(400);
  });

  it("OA-18 — every attention bucket reports its exact size beside its capped rows", async () => {
    const capped = (await get("/v1/admin/billing/detail?attentionLimit=1")).json();
    const t = capped.attention.totals;
    expect(capped.attention.pastDue.length).toBeLessThanOrEqual(1);
    expect(t.pastDue).toBeGreaterThanOrEqual(1);
    expect(t.pendingCancellation).toBe(capped.subscriptions.pendingCancellation);
    expect(t.failedPayments).toBeGreaterThanOrEqual(2);
    expect(capped.attention.failedPayments.length).toBe(1);
  });

  // -------------------------------------------------------------------------
  // OA-19
  // -------------------------------------------------------------------------

  it("OA-19 — the review queue carries exact totals, the payer, and no provider handle", async () => {
    const res = await get("/v1/admin/billing/detail?attentionLimit=200");
    const queue = res.json().reviewQueue;
    expect(queue.state).toBe("VALUE");
    const value = queue.value;

    const openInDb = await prisma.billingReviewItem.count({ where: { status: "OPEN" } });
    const refundInDb = await prisma.billingReviewItem.count({
      where: { status: "OPEN", refundReviewRequired: true },
    });
    expect(value.open).toBe(openInDb);
    expect(value.refundReviewOpen).toBe(refundInDb);
    expect(value.byReason.reduce((n: number, g: { count: number }) => n + g.count, 0)).toBe(openInDb);
    expect(value.truncated).toBe(value.open > value.rows.length);
    expect(value.oldestOpenAtUtc).toBe("2001-01-01T00:00:00.000Z");

    const ids = value.rows.map((r: { id: string }) => r.id);
    expect(ids).toContain(openReviewId);
    expect(ids).toContain(openRefundReviewId);
    expect(ids).not.toContain(resolvedReviewId);
    const row = value.rows.find((r: { id: string }) => r.id === openRefundReviewId);
    expect(row).toMatchObject({
      userId: payer.userId,
      userEmail: payer.email,
      reason: "PARTIAL_REFUND",
      refundReviewRequired: true,
      providerAction: "CANCELED_AT_PROVIDER",
    });
    // Never the provider's resource id, in any field.
    expect(res.body).not.toContain(reviewResource);

    // MRR / ARR stay honestly not measured.
    expect(res.json().mrrCents.value ?? null).toBeNull();
    expect(res.json().arrCents.value ?? null).toBeNull();
  });

  // -------------------------------------------------------------------------
  // OA-32
  // -------------------------------------------------------------------------

  it("OA-32 — health=UNKNOWN narrows the roster instead of returning all of it", async () => {
    const all = await get("/v1/admin/customers?limit=1");
    expect(all.json().total).toBeGreaterThanOrEqual(2);
    const unknown = await get("/v1/admin/customers?health=UNKNOWN&limit=100");
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json().total).toBe(0);
    expect(unknown.json().items).toEqual([]);
  });

  it("OA-32 — a SYSTEM container is not a customer on the detail route; a customer is", async () => {
    const kind = await prisma.organization.findUnique({
      where: { id: systemContainerId },
      select: { kind: true },
    });
    expect(kind?.kind).toBe("SYSTEM");
    for (const path of ["/v1/admin/customers", "/v1/admin/organizations"]) {
      const container = await get(`${path}/${systemContainerId}`);
      expect(container.statusCode, path).toBe(404);
      expect(container.json().error.code).toBe("org_not_found");
    }
    // And it is not in the roster either — one predicate.
    const listed = await roster(`search=${encodeURIComponent(payer.email)}`);
    expect(listed.ids).not.toContain(systemContainerId);

    expect((await get(`/v1/admin/customers/${onboardingOrgId}`)).statusCode).toBe(200);
    expect((await get(`/v1/admin/customers/${bareOrgId}`)).statusCode).toBe(200);
    expect((await get(`/v1/admin/customers/${randomUUID()}`)).statusCode).toBe(404);
  });

  it("OA-32 — the roster and the detail page count the same workspaces", async () => {
    const listed = await roster("onboarding=true");
    const row = listed.rows.find((r) => r.id === onboardingOrgId) as { workspaceCount: number; onboardingStatus: string };
    const detail = (await get(`/v1/admin/customers/${onboardingOrgId}`)).json();
    const detailWorkspaceIds = (detail.workspaces as Array<{ id: string }>).map((w) => w.id);
    // The OWNED workspace under the organization is in neither.
    expect(detailWorkspaceIds).toEqual([onboardingOrgWorkspaceId]);
    expect(row.workspaceCount).toBe(detailWorkspaceIds.length);
  });

  it("OA-32 — an organization whose only live workspace is not an ORGANIZATION workspace has none, in list and filter alike", async () => {
    const owner = await seedUser(deps, "oa32-owned-only-owner");
    const org = await prisma.organization.create({
      data: { name: `oa32-owned-only-${deps.tag}`, kind: "CUSTOMER", status: "ACTIVE" },
      select: { id: true },
    });
    await prisma.organizationMembership.create({
      data: { organizationId: org.id, userId: owner.userId, role: "ORG_OWNER" },
    });
    await prisma.team.create({
      data: {
        name: `oa32-owned-only-ws-${deps.tag}`,
        ownerUserId: owner.userId,
        billingOwnerUserId: owner.userId,
        isPersonal: false,
        organizationId: org.id,
        workspaceKind: "OWNED",
        billingPlan: "TEAM",
        billingStatus: "ACTIVE",
      },
    });
    const blocked = await roster("health=BLOCKED");
    expect(blocked.ids).toContain(org.id);
    const row = blocked.rows.find((r) => r.id === org.id) as { workspaceCount: number; onboardingStatus: string };
    expect(row.workspaceCount).toBe(0);
    expect(row.onboardingStatus).toBe("BLOCKED");
    const detail = (await get(`/v1/admin/customers/${org.id}`)).json();
    expect(detail.workspaces).toEqual([]);
    // The plan filter reads the same workspaces.
    expect((await roster("plan=TEAM")).ids).not.toContain(org.id);
  });
});
