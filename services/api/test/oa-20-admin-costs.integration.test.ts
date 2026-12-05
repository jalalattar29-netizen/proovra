/**
 * OA-20 — /v1/admin/costs: the AI assistant ledger is included, nothing is
 * counted twice, local execution is not a provider charge, and an unknown
 * price is not free. Live PostgreSQL 16.
 *
 * The integration database is shared with other suites, so every assertion is
 * a DELTA: the dashboard is read before and after this suite's rows are
 * written, and the difference must be exactly what those rows are worth.
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { bootIntegrationHarness } from "./integration-harness.js";
import { seedPersonalTenant, seedUser, type FixtureDeps, type SeededUser } from "./point7/product-fixtures.js";

type Dashboard = {
  totals: Record<string, number>;
  basis: {
    providerInvoices: { available: boolean; reason: string };
    measuredUsage: { costUsdMicros: number };
    estimates: { costUsdMicros: number };
  };
  perProvider: Array<{
    provider: string;
    execution: string;
    costUsdMicros: number | null;
    costUsd: number | null;
    operationCount: number;
    unpricedOperationCount: number;
  }>;
  topOperations: Array<{ provider: string; operation: string; execution: string; costUsdMicros: number | null; costUsd: number | null; unpricedCount: number }>;
  aiAssistant: {
    connected: boolean;
    operations: { total: number; completed: number; inFlight: number; failed: number };
    measuredUsage: { operationCount: number; costUsdMicros: number };
    estimateOnly: { operationCount: number; costUsdMicros: number };
    totalCostUsdMicros: number;
    byFeature: Array<{ feature: string; operations: number; measuredOperations: number; costUsdMicros: number }>;
  };
  notConnectedCategories: Array<{ category: string }>;
};

describe("OA-20 — the cost dashboard's ledgers, basis and unknowns", () => {
  let harness: IntegrationHarness;
  let prisma: typeof import("../src/db.js")["prisma"];
  let admin: SeededUser;
  let before: Dashboard;
  let after: Dashboard;
  const tag = randomUUID().slice(0, 8);
  // Provider ids unique to this run, so per-provider rows are exactly ours.
  const PAID = `OA20_PAID_${tag}`.toUpperCase();
  const UNPRICED = `OA20_UNPRICED_${tag}`.toUpperCase();
  const MIXED = `OA20_MIXED_${tag}`.toUpperCase();
  const LOCAL = `LOCAL_OA20_${tag}`.toUpperCase();
  const FEATURE = `OA20_${tag}`.toUpperCase();

  async function read(): Promise<Dashboard> {
    const res = await harness.app.inject({
      method: "GET",
      url: "/v1/admin/costs?windowDays=30",
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(res.statusCode).toBe(200);
    return JSON.parse(res.body) as Dashboard;
  }

  beforeAll(async () => {
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    const { signJwt } = await import("../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    const deps: FixtureDeps = {
      prisma: prisma as never,
      tag: `oa20-${Date.now().toString(36)}`,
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
    admin = await seedUser(deps, "oa20-admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });
    const tenant = await seedPersonalTenant(deps, "PRO");
    const teamId = tenant.personalTeamId;
    const userId = tenant.owner.userId;

    before = await read();

    const usage = (provider: string, costMicros: number, units: number, extra: Record<string, unknown> = {}) =>
      prisma.providerUsageEvent.create({
        data: {
          teamId,
          provider,
          operation: "OCR_DOCUMENT",
          unit: "PAGE",
          units,
          estimatedCostUsdMicros: BigInt(costMicros),
          ...extra,
        },
      });
    // A priced provider: 2 operations, 30 000 micros.
    await usage(PAID, 10_000, 1);
    await usage(PAID, 20_000, 2);
    // A provider that did work with NO price on record.
    await usage(UNPRICED, 0, 5);
    await usage(UNPRICED, 0, 7);
    // A provider with one priced and one unpriced operation.
    await usage(MIXED, 4_000, 1);
    await usage(MIXED, 0, 3);
    // A refusal (no units, BLOCK) is not unpriced work.
    await usage(MIXED, 0, 0, { decision: "BLOCK", failureReason: "budget" });
    // Local execution: a current zero row and a historical priced row.
    await usage(LOCAL, 0, 100);
    await usage(LOCAL, 9_000, 100);
    // Outside the 30-day window: counted nowhere.
    await usage(PAID, 1_000_000, 1, { occurredAtUtc: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000) });

    const ai = (status: string, estimate: number, actual: number | null, extra: Record<string, unknown> = {}) =>
      prisma.aiUsageEvent.create({
        data: {
          workspaceId: teamId,
          userId,
          feature: FEATURE,
          provider: "openai",
          model: "test-model",
          requestId: `oa20:${randomUUID()}`,
          estimatedCostUsdMicros: BigInt(estimate),
          actualCostUsdMicros: actual === null ? null : BigInt(actual),
          status,
          ...extra,
        },
      });
    await ai("completed", 100_000, 1_234); // measured usage
    await ai("completed", 100_000, 766); // measured usage
    await ai("completed", 100_000, null); // estimate only
    await ai("reserved", 100_000, null); // in flight: estimate only
    await ai("failed", 100_000, null); // costs nothing
    await ai("completed", 100_000, 5_000_000, { reservedAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000) }); // outside

    after = await read();
  }, 240_000);

  afterAll(async () => {
    await harness?.cleanup();
  });

  const delta = (key: string) => after.totals[key] - before.totals[key];
  const row = (provider: string) => after.perProvider.find((p) => p.provider === provider);

  it("the AI assistant ledger is on the dashboard, split into measured usage and estimate", () => {
    const d = (pick: (x: Dashboard) => number) => pick(after) - pick(before);
    expect(after.aiAssistant.connected).toBe(true);
    expect(d((x) => x.aiAssistant.operations.total)).toBe(5);
    expect(d((x) => x.aiAssistant.operations.completed)).toBe(3);
    expect(d((x) => x.aiAssistant.operations.inFlight)).toBe(1);
    expect(d((x) => x.aiAssistant.operations.failed)).toBe(1);
    expect(d((x) => x.aiAssistant.measuredUsage.operationCount)).toBe(2);
    expect(d((x) => x.aiAssistant.measuredUsage.costUsdMicros)).toBe(2_000);
    expect(d((x) => x.aiAssistant.estimateOnly.operationCount)).toBe(2);
    expect(d((x) => x.aiAssistant.estimateOnly.costUsdMicros)).toBe(200_000);
    // A failed operation costs nothing; total = measured + estimate-only.
    expect(d((x) => x.aiAssistant.totalCostUsdMicros)).toBe(202_000);
    expect(delta("aiAssistantCostUsdMicros")).toBe(202_000);

    const feature = after.aiAssistant.byFeature.find((f) => f.feature === FEATURE);
    expect(feature).toEqual({
      feature: FEATURE,
      operations: 4,
      measuredOperations: 2,
      costUsdMicros: 202_000,
      costUsd: 0.202,
    });
  });

  it("the two ledgers are added once each: combined = provider + assistant, nothing twice", () => {
    // Provider rows: PAID 30 000 + MIXED 4 000. LOCAL and the 45-day-old row excluded.
    expect(delta("estimatedCostUsdMicros")).toBe(34_000);
    expect(delta("combinedCostUsdMicros")).toBe(34_000 + 202_000);
    expect(after.totals.combinedCostUsdMicros).toBe(
      after.totals.estimatedCostUsdMicros + after.totals.aiAssistantCostUsdMicros,
    );
    // The assistant's "openai" spend did not appear as a provider row.
    expect(after.perProvider.some((p) => p.provider.toLowerCase() === "openai")).toBe(
      before.perProvider.some((p) => p.provider.toLowerCase() === "openai"),
    );
    // Basis: measured + estimates = combined; invoices are stated as absent.
    expect(after.basis.providerInvoices.available).toBe(false);
    expect(after.basis.providerInvoices.reason).toMatch(/No provider invoice is imported/);
    expect(after.basis.measuredUsage.costUsdMicros + after.basis.estimates.costUsdMicros).toBe(
      after.totals.combinedCostUsdMicros,
    );
    expect(after.basis.measuredUsage.costUsdMicros - before.basis.measuredUsage.costUsdMicros).toBe(2_000);
  });

  it("local execution is reported and is not provider spend", () => {
    const local = row(LOCAL);
    expect(local).toMatchObject({
      execution: "LOCAL",
      operationCount: 2,
      costUsdMicros: 9_000,
      unpricedOperationCount: 0,
    });
    expect(delta("localExecutionRecordedUsdMicros")).toBe(9_000);
    expect(delta("localExecutionOperationCount")).toBe(2);
    // Not a provider: neither in the provider count nor in the provider total.
    expect(delta("providerCount")).toBe(3);
    const op = after.topOperations.find((o) => o.provider === LOCAL);
    if (op) expect(op.execution).toBe("LOCAL");
    expect(row(PAID)).toMatchObject({ execution: "PROVIDER", costUsdMicros: 30_000, operationCount: 2, unpricedOperationCount: 0 });
  });

  it("work with no price on record is unknown, not free", () => {
    expect(row(UNPRICED)).toMatchObject({
      execution: "PROVIDER",
      costUsdMicros: null,
      costUsd: null,
      operationCount: 2,
      unpricedOperationCount: 2,
    });
    // A partly priced provider keeps its known amount and names the gap; the
    // refused (BLOCK, zero-unit) row is not unpriced work.
    expect(row(MIXED)).toMatchObject({ costUsdMicros: 4_000, operationCount: 3, unpricedOperationCount: 1 });
    expect(delta("unpricedOperationCount")).toBe(3);
  });

  it("top operations follow the same rules: unknown is null, local is marked and sorted after provider spend", () => {
    const op = (provider: string) => after.topOperations.find((o) => o.provider === provider);
    // Found in the browser: this table printed "$0.00" for an operation with no
    // price on record, and a plain dollar figure for one that ran locally.
    expect(op(UNPRICED)).toMatchObject({ execution: "PROVIDER", costUsdMicros: null, costUsd: null, unpricedCount: 2 });
    expect(op(PAID)).toMatchObject({ execution: "PROVIDER", costUsdMicros: 30_000, unpricedCount: 0 });
    expect(op(MIXED)).toMatchObject({ execution: "PROVIDER", costUsdMicros: 4_000, unpricedCount: 1 });
    expect(op(LOCAL)).toMatchObject({ execution: "LOCAL", costUsdMicros: 9_000, unpricedCount: 0 });
    // Order: priced provider operations, then unknown-priced, then local.
    const rank = (o: { execution: string; costUsdMicros: number | null }) => (o.execution === "LOCAL" ? 2 : o.costUsdMicros === null ? 1 : 0);
    const ranks = after.topOperations.map(rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    const priced = after.topOperations.filter((o) => rank(o) === 0).map((o) => o.costUsdMicros as number);
    expect(priced).toEqual([...priced].sort((a, b) => b - a));
  });

  it("the assistant is no longer silently absent: it is neither missing nor listed as unmetered", () => {
    expect(after.aiAssistant).toBeDefined();
    expect(after.notConnectedCategories.some((c) => /assistant/i.test(c.category))).toBe(false);
  });
});
