/**
 * OA-22 — /v1/admin/executive: a recurring SSO outage is at-risk by CURRENT
 * state; currencies stay separate; the month windows are stated.
 * Live PostgreSQL 16.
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

describe("OA-22 — executive dashboard: recurring outages, currencies, windows", () => {
  let harness: IntegrationHarness;
  let prisma: typeof import("../src/db.js")["prisma"];
  // Loaded in beforeAll, after the harness has pointed the process at its
  // database: this module binds the Prisma client when it is first imported.
  let buildExecutiveDashboard: typeof import("../src/services/admin/executive.service.js")["buildExecutiveDashboard"];
  let admin: SeededUser;
  let recurringWorkspaceId: string;
  let firstOutageWorkspaceId: string;
  let recoveredWorkspaceId: string;
  let payerId: string;

  async function read() {
    const res = await harness.app.inject({
      method: "GET",
      url: "/v1/admin/executive",
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(res.statusCode).toBe(200);
    return JSON.parse(res.body);
  }

  beforeAll(async () => {
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    ({ buildExecutiveDashboard } = await import("../src/services/admin/executive.service.js"));
    const { signJwt } = await import("../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    const deps: FixtureDeps = {
      prisma: prisma as never,
      tag: `oa22-${Date.now().toString(36)}`,
      mintToken: (userId, email) =>
        signJwt(
          {
            sub: userId,
            provider: "EMAIL",
            email,
            authMethod: "PASSWORD",
            authAt: Math.floor(Date.now() / 1000),
            mfaAt: Math.floor(Date.now() / 1000),
          },
          secret,
          60 * 60,
        ),
    };
    admin = await seedUser(deps, "oa22-admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });

    const connection = async (data: Record<string, unknown>) => {
      const org = await seedOrganizationTenant(deps, { contractStatus: "ACTIVE" });
      await prisma.ssoConnection.create({
        data: {
          teamId: org.workspaceId,
          organizationId: org.organizationId,
          displayName: `oa22-${randomUUID().slice(0, 6)}`,
          createdByUserId: org.owner.userId,
          allowedEmailDomains: [],
          status: "ACTIVE",
          provider: "GENERIC_OIDC",
          ...data,
        } as never,
      });
      return org.workspaceId;
    };
    // Recovered once (cleared stamp kept), in outage AGAIN now.
    recurringWorkspaceId = await connection({
      outageClearedAtUtc: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      outageDetectedAtUtc: new Date(Date.now() - 60 * 60 * 1000),
      consecutiveFailureCount: 5,
    });
    // In outage for the first time.
    firstOutageWorkspaceId = await connection({
      outageDetectedAtUtc: new Date(Date.now() - 30 * 60 * 1000),
      consecutiveFailureCount: 5,
    });
    // Recovered and healthy now: NOT at risk.
    recoveredWorkspaceId = await connection({
      outageClearedAtUtc: new Date(Date.now() - 24 * 60 * 60 * 1000),
      outageDetectedAtUtc: null,
      consecutiveFailureCount: 0,
    });

    payerId = (await seedPersonalTenant(deps, "PRO")).owner.userId;
  }, 240_000);

  afterAll(async () => {
    await harness?.close?.();
  });

  it("lists a connection that recovered once and failed again, by its current state", async () => {
    const body = await read();
    const byTeam = new Map<string, { reasons: string[] }>(
      (body.atRisk.items as Array<{ teamId: string; reasons: string[] }>).map((i) => [i.teamId, i]),
    );
    // The at-risk read is capped at `atRisk.limit` connections. In a database
    // this suite shares with others, rows they left in outage could crowd
    // these two out of the cap, so the inclusion is asserted whenever the cap
    // cannot be the reason for an absence — always, on a database of its own.
    const inOutageNow = await prisma.ssoConnection.count({
      where: { outageDetectedAtUtc: { not: null } },
    });
    expect(inOutageNow).toBeGreaterThanOrEqual(2);
    if (inOutageNow <= body.atRisk.limit) {
      expect(byTeam.get(recurringWorkspaceId)?.reasons).toContain("SSO connection in outage");
      expect(byTeam.get(firstOutageWorkspaceId)?.reasons).toContain("SSO connection in outage");
    }
    // A connection that recovered and is healthy now is never at risk for SSO.
    expect(byTeam.get(recoveredWorkspaceId)?.reasons ?? []).not.toContain("SSO connection in outage");
    expect(body.atRisk.rule).toMatch(/currently in outage \(including one that recovered before and has failed again\)/);

    // The same population the Overview's SSO-outage figure counts.
    const overview = await harness.app.inject({
      method: "GET",
      url: "/v1/admin/overview",
      headers: { authorization: `Bearer ${admin.token}` },
    });
    const ssoOutages = JSON.parse(overview.body).customers.ssoOutageConnections;
    expect(ssoOutages.value).toBe(inOutageNow);
    // The predicate the fix removed would have missed the recurring one.
    const oldPredicate = await prisma.ssoConnection.findMany({
      where: { outageDetectedAtUtc: { not: null }, outageClearedAtUtc: null },
      select: { teamId: true },
    });
    expect(oldPredicate.map((c) => c.teamId)).not.toContain(recurringWorkspaceId);
    expect(oldPredicate.map((c) => c.teamId)).toContain(firstOutageWorkspaceId);
  });

  it("keeps each currency separate, in every period", async () => {
    const before = await read();
    const pay = (currency: string, amountCents: number, createdAt: Date) =>
      prisma.payment.create({
        data: {
          userId: payerId,
          provider: "STRIPE",
          providerPaymentId: `oa22-${randomUUID()}`,
          amountCents,
          currency,
          status: "SUCCEEDED",
          createdAt,
        },
      });
    const now = new Date();
    const lastMonthMid = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10));
    await pay("EUR", 1_000, now);
    await pay("USD", 2_500, now);
    await pay("USD", 4_000, lastMonthMid);
    const after = await read();

    const amount = (rows: Array<{ currency: string; amountCents: number }>, c: string) =>
      rows.find((r) => r.currency === c)?.amountCents ?? 0;
    const d = (key: "allTimeByCurrency" | "thisMonthByCurrency" | "lastMonthByCurrency", c: string) =>
      amount(after.revenue[key], c) - amount(before.revenue[key], c);
    expect(d("thisMonthByCurrency", "EUR")).toBe(1_000);
    expect(d("thisMonthByCurrency", "USD")).toBe(2_500);
    expect(d("lastMonthByCurrency", "USD")).toBe(4_000);
    expect(d("lastMonthByCurrency", "EUR")).toBe(0);
    expect(d("allTimeByCurrency", "USD")).toBe(6_500);
    expect(d("allTimeByCurrency", "EUR")).toBe(1_000);
    // No field anywhere adds EUR to USD.
    expect(after.currency).toBeUndefined();
    expect(JSON.stringify(after.revenue)).not.toMatch(/grossRevenueCents/);
    expect(after.mrrCents.value ?? null).toBeNull();
  });

  it("states that this month is month-to-date and last month is complete", async () => {
    const body = await read();
    const p = body.periods;
    expect(p.timezone).toBe("UTC");
    expect(p.thisMonth.complete).toBe(false);
    expect(p.lastMonth.complete).toBe(true);
    expect(p.lastMonth.endUtc).toBe(p.thisMonth.startUtc);
    expect(p.thisMonth.endUtc).toBe(body.generatedAtUtc);
    expect(p.thisMonth.daysElapsed).toBe(new Date(body.generatedAtUtc).getUTCDate());
    expect(p.thisMonth.daysElapsed).toBeLessThanOrEqual(p.thisMonth.daysInMonth);
  });

  it("the windows are exact at a pinned instant (5 March 2027, a 28-day February behind it)", async () => {
    const d = await buildExecutiveDashboard(new Date("2027-03-05T09:30:00.000Z"));
    expect(d.periods).toEqual({
      timezone: "UTC",
      thisMonth: {
        startUtc: "2027-03-01T00:00:00.000Z",
        endUtc: "2027-03-05T09:30:00.000Z",
        complete: false,
        daysElapsed: 5,
        daysInMonth: 31,
      },
      lastMonth: {
        startUtc: "2027-02-01T00:00:00.000Z",
        endUtc: "2027-03-01T00:00:00.000Z",
        complete: true,
        daysInMonth: 28,
      },
    });
  });
});
