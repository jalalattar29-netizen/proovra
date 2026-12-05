import { prisma } from "../../db.js";

/**
 * Platform Control Center — Cost Dashboard aggregate (item G).
 *
 * READ-ONLY aggregation over EXISTING provider-cost models. This service
 * touches NO metering / budget-enforcement / entitlement logic. It reads and
 * projects, over a bounded window (default 30d):
 *   - ProviderUsageEvent   → total estimated cost + per-provider breakdown
 *                            (cost + units + operation count) + top operations.
 *   - ProviderBudget       → soft / hard limits + state (budget posture).
 *   - ProviderBudgetAlert  → recent threshold breaches.
 *   - SemanticUsageDaily   → embeddings / semantic spend (eurSpentMicros).
 *   - EntitlementUsage     → entitlement consumption per key.
 *
 * HONESTY CONTRACT:
 *   - All costs are ESTIMATED — sourced from
 *     `ProviderUsageEvent.estimatedCostUsdMicros`, which is an estimate at
 *     metering time, NOT a billed invoice amount. The response labels this
 *     explicitly (`estimated: true`).
 *   - Provider costs are USD micros. Semantic/embeddings spend is EUR micros
 *     (`SemanticUsageDaily.eurSpentMicros`) — a DIFFERENT currency — so it is
 *     returned under its own EUR-labelled block and NEVER summed into the USD
 *     total.
 *   - Cost categories that are NOT metered by any model in this window
 *     (storage bytes $, bandwidth/egress, Cloudflare/Vercel infra, email,
 *     SMS) are returned as explicit `notConnected: true` entries with a
 *     reason. NO number is invented for them.
 *   - Empty tables collapse to honest zeros / nulls, never errors.
 *   - NO API keys, secrets, tokens, or env values are ever read or returned.
 *     Only aggregate cost/usage counters + coarse identifiers are projected.
 *
 * OA-20 (2026-12-05) — THREE KINDS OF FIGURE, NEVER MIXED UNDER ONE WORD.
 *   - PROVIDER INVOICE: what a vendor billed. This system imports none, and
 *     says so (`basis.providerInvoices.available: false`). Nothing here is one.
 *   - MEASURED USAGE: a cost computed from usage the provider REPORTED for the
 *     call (AI assistant: `AiUsageEvent.actualCostUsdMicros`). Still priced by
 *     PROOVRA's own rate table — not an invoice.
 *   - ESTIMATE: a cost computed from PROOVRA's own unit count and rate table
 *     (`ProviderUsageEvent.estimatedCostUsdMicros`), or a flat reserve-time
 *     figure (`AiUsageEvent.estimatedCostUsdMicros`).
 *
 * TWO LEDGERS, DISJOINT. `ProviderUsageEvent` is written by media intelligence
 * and redaction detection; `AiUsageEvent` by the AI assistant routes. No call
 * writes both, so adding them counts nothing twice (pinned by a source test).
 * The assistant ledger was read by nothing on this page and was not listed as
 * unmetered either: its spend was simply absent.
 *
 * LOCAL EXECUTION IS NOT A PROVIDER CHARGE. An operation run in-process
 * (`ProviderAdapter.local`) calls no vendor. Its rows are reported, marked
 * LOCAL, and any amount recorded against them is kept OUT of the provider
 * total.
 *
 * UNKNOWN PRICE IS NOT FREE. A provider operation that consumed units and
 * recorded a zero estimate has no price on record; it is counted as
 * `unpricedOperationCount` and the row's cost is `null` when nothing in it is
 * priced — never `0`.
 */

const MICROS_PER_UNIT = 1_000_000;

function microsToUsd(micros: bigint | number | null | undefined): number {
  if (micros == null) return 0;
  const n = typeof micros === "bigint" ? Number(micros) : micros;
  if (!Number.isFinite(n)) return 0;
  return n / MICROS_PER_UNIT;
}

function bigToNumber(value: bigint | number | null | undefined): number {
  if (value == null) return 0;
  const n = typeof value === "bigint" ? Number(value) : value;
  return Number.isFinite(n) ? n : 0;
}

/** Where an operation ran. LOCAL = in-process, no vendor called. */
export type CostExecution = "PROVIDER" | "LOCAL";

export type ProviderCost = {
  provider: string;
  /** OA-20 — LOCAL rows are not provider spend and are excluded from totals. */
  execution: CostExecution;
  /**
   * The ESTIMATE recorded for this provider. `null` when the provider did
   * work in the window and none of it carries a price (unknown, not free).
   */
  costUsdMicros: number | null;
  costUsd: number | null;
  units: number;
  operationCount: number;
  /**
   * OA-20 — operations that consumed units, were allowed, and recorded a zero
   * estimate: work with no price on record. Always 0 for LOCAL rows, whose
   * zero is the truth (nothing was charged).
   */
  unpricedOperationCount: number;
};

/** OA-20 — the AI assistant's own ledger (`AiUsageEvent`), over the window. */
export type AiAssistantCost = {
  ledger: "AI_USAGE_EVENT";
  /** False when the ledger has no row in the window (real zero, measured). */
  connected: boolean;
  operations: { total: number; completed: number; inFlight: number; failed: number };
  /**
   * MEASURED USAGE — completed operations whose cost was computed from the
   * usage the provider reported for the call.
   */
  measuredUsage: { operationCount: number; costUsdMicros: number; costUsd: number };
  /**
   * ESTIMATE ONLY — completed operations the provider reported no usage for,
   * and operations still in flight: the flat reserve-time figure stands.
   */
  estimateOnly: { operationCount: number; costUsdMicros: number; costUsd: number };
  /** measuredUsage + estimateOnly. Failed operations cost nothing. */
  totalCostUsdMicros: number;
  totalCostUsd: number;
  byFeature: Array<{
    feature: string;
    operations: number;
    measuredOperations: number;
    costUsdMicros: number;
    costUsd: number;
  }>;
  note: string;
};

export type TopOperation = {
  provider: string;
  operation: string;
  /** `null` = this operation did work and none of it carries a price. */
  costUsdMicros: number | null;
  costUsd: number | null;
  units: number;
  count: number;
  /** Events of this operation with no price on record (0 for LOCAL). */
  unpricedCount: number;
  /** OA-20 — LOCAL = ran in-process; the amount is not a provider charge. */
  execution: CostExecution;
};

export type BudgetPosture = {
  id: string;
  provider: string | null;
  scope: string;
  period: string;
  state: string;
  softLimitUsdMicros: number;
  softLimitUsd: number;
  hardLimitUsdMicros: number;
  hardLimitUsd: number;
  atRisk: boolean;
  recentAlerts: Array<{
    threshold: string;
    consumedUsdMicros: number;
    consumedUsd: number;
    occurredAtUtc: string;
  }>;
};

export type EntitlementConsumption = {
  key: string;
  consumed: number;
  periodStartUtc: string | null;
};

export type NotConnectedCategory = {
  category: string;
  notConnected: true;
  reason: string;
};

export type CostDashboard = {
  windowDays: number;
  windowStartUtc: string;
  windowEndUtc: string;
  estimated: true;
  currency: "USD";
  totals: {
    /**
     * The PROVIDER ledger's estimate. OA-20: excludes LOCAL execution (not a
     * provider charge) and excludes the AI assistant (its own block below).
     */
    estimatedCostUsdMicros: number;
    estimatedCostUsd: number;
    providerCount: number;
    eventCount: number;
    budgetsAtRisk: number;
    /** OA-20 — the AI assistant ledger's total (measured + estimate-only). */
    aiAssistantCostUsdMicros: number;
    aiAssistantCostUsd: number;
    /**
     * OA-20 — provider ledger + AI assistant ledger. The two are disjoint, so
     * this counts no operation twice. Still not an invoice.
     */
    combinedCostUsdMicros: number;
    combinedCostUsd: number;
    /** Amount recorded against LOCAL execution — reported, never totalled. */
    localExecutionRecordedUsdMicros: number;
    localExecutionRecordedUsd: number;
    localExecutionOperationCount: number;
    /** Provider operations with no price on record. Unknown, not free. */
    unpricedOperationCount: number;
  };
  /** OA-20 — what kind of figure each number on this page is. */
  basis: {
    providerInvoices: { available: false; reason: string };
    measuredUsage: { costUsdMicros: number; costUsd: number; source: string };
    estimates: { costUsdMicros: number; costUsd: number; source: string };
  };
  aiAssistant: AiAssistantCost;
  perProvider: ProviderCost[];
  topOperations: TopOperation[];
  budgets: BudgetPosture[];
  semanticSpend: {
    currency: "EUR";
    note: string;
    eurSpentMicros: number;
    eurSpent: number;
    chunksEmbedded: number;
    tokensConsumed: number;
    dayCount: number;
    connected: boolean;
  };
  entitlements: EntitlementConsumption[];
  /** The row cap the entitlement rows were read under. */
  entitlementsCap: number;
  notConnectedCategories: NotConnectedCategory[];
};

/**
 * The entitlement-usage row cap.
 *
 * Named so it can travel to the surface. As a bare 200 it could not, and the
 * page showed the newest 200 period rows as the whole consumption picture.
 */
const ENTITLEMENT_ROW_CAP = 200;

/**
 * OA-20 — providers whose operations run IN-PROCESS. No vendor is called and
 * nothing is charged. These are the two adapters declared `local: true`
 * (services/intelligence/providers/openai-adapter.ts); the prefix is the
 * naming rule those ids follow, so a future local adapter named the same way
 * is not priced as a vendor by default. A source test pins the list to the
 * adapters' own `local` flag.
 */
export const LOCAL_EXECUTION_PROVIDERS: ReadonlySet<string> = new Set([
  "LOCAL_ENTITY_EXTRACTION",
  "LOCAL_DOCUMENT_SUMMARY",
]);

export function costExecutionOf(provider: string): CostExecution {
  return LOCAL_EXECUTION_PROVIDERS.has(provider) || provider.startsWith("LOCAL_")
    ? "LOCAL"
    : "PROVIDER";
}

// Cost categories that no model in this window meters. Returned as honest
// not-connected entries so the UI states "no usage recorded" rather than a
// fabricated $0 that reads as "measured and free".
const UNMETERED_CATEGORIES: ReadonlyArray<{ category: string; reason: string }> = [
  {
    category: "Storage ($ for stored bytes)",
    reason:
      "No storage-cost meter exists. Object bytes are tracked for quota, but no per-byte dollar cost is recorded in any usage model.",
  },
  {
    category: "Bandwidth / egress",
    reason:
      "No egress-cost usage rows are recorded. Bandwidth cost is billed by the infrastructure provider outside this system.",
  },
  {
    category: "Cloudflare / Vercel infrastructure",
    reason:
      "Platform infrastructure spend is billed directly by the vendor and is not metered as ProviderUsageEvent rows.",
  },
  {
    category: "Email delivery",
    reason:
      "No email-cost usage rows are recorded. Transactional email cost is not metered in this system.",
  },
  {
    category: "SMS delivery",
    reason:
      "No SMS-cost usage rows are recorded. SMS cost is not metered in this system.",
  },
];

/**
 * Build the read-only cost dashboard over the given window.
 *
 * @param windowDays  Look-back window in days (bounded by the caller).
 */
export async function getCostDashboard(
  windowDays: number
): Promise<CostDashboard> {
  const now = new Date();
  const windowStart = new Date(
    now.getTime() - windowDays * 24 * 60 * 60 * 1000
  );

  const [
    providerGroups,
    operationGroups,
    eventTotal,
    budgets,
    recentAlerts,
    semanticAgg,
    semanticDayCount,
    entitlementRows,
    unpricedGroups,
    aiStatusGroups,
    aiMeasuredAgg,
    aiFeatureGroups,
    aiFeatureMeasuredGroups,
  ] = await Promise.all([
    // Per-provider: cost + units + operation-event count.
    prisma.providerUsageEvent.groupBy({
      by: ["provider"],
      where: { occurredAtUtc: { gte: windowStart } },
      _sum: { estimatedCostUsdMicros: true, units: true },
      _count: { _all: true },
    }),
    // Per provider+operation: cost + units + count → top operations by cost.
    prisma.providerUsageEvent.groupBy({
      by: ["provider", "operation"],
      where: { occurredAtUtc: { gte: windowStart } },
      _sum: { estimatedCostUsdMicros: true, units: true },
      _count: { _all: true },
    }),
    prisma.providerUsageEvent.aggregate({
      where: { occurredAtUtc: { gte: windowStart } },
      _sum: { estimatedCostUsdMicros: true },
      _count: { _all: true },
    }),
    // Budget posture — active (non-archived) budgets only.
    prisma.providerBudget.findMany({
      where: { archivedAt: null },
      orderBy: [{ createdAt: "desc" }],
      take: 200,
      select: {
        id: true,
        provider: true,
        scope: true,
        period: true,
        state: true,
        softLimitUsdMicros: true,
        hardLimitUsdMicros: true,
      },
    }),
    // Recent alerts across all budgets in the window.
    prisma.providerBudgetAlert.findMany({
      where: { occurredAtUtc: { gte: windowStart } },
      orderBy: [{ occurredAtUtc: "desc" }],
      take: 200,
      select: {
        budgetId: true,
        threshold: true,
        consumedUsdMicros: true,
        occurredAtUtc: true,
      },
    }),
    // Embeddings / semantic spend — EUR micros (kept separate from USD total).
    prisma.semanticUsageDaily.aggregate({
      where: { dateUtc: { gte: windowStart } },
      _sum: {
        eurSpentMicros: true,
        chunksEmbedded: true,
        tokensConsumed: true,
      },
    }),
    prisma.semanticUsageDaily.count({
      where: { dateUtc: { gte: windowStart } },
    }),
    // Entitlement consumption per key (most-recent period rows).
    prisma.entitlementUsage.findMany({
      orderBy: [{ periodStartUtc: "desc" }],
      take: ENTITLEMENT_ROW_CAP,
      select: { key: true, consumed: true, periodStartUtc: true },
    }),
    // OA-20 — allowed work that consumed units and carries no price.
    // Grouped by provider AND operation, so the top-operations rows can say
    // "unknown" exactly as the provider rows do; the per-provider figure is
    // the sum of its operations.
    prisma.providerUsageEvent.groupBy({
      by: ["provider", "operation"],
      where: {
        occurredAtUtc: { gte: windowStart },
        decision: { not: "BLOCK" },
        units: { gt: 0 },
        estimatedCostUsdMicros: 0,
      },
      _count: { _all: true },
    }),
    // OA-20 — the AI assistant ledger, by status, over the SAME window.
    prisma.aiUsageEvent.groupBy({
      by: ["status"],
      where: { reservedAt: { gte: windowStart } },
      _sum: { estimatedCostUsdMicros: true },
      _count: { _all: true },
    }),
    // Completed operations whose cost came from provider-reported usage.
    prisma.aiUsageEvent.aggregate({
      where: {
        reservedAt: { gte: windowStart },
        status: "completed",
        actualCostUsdMicros: { not: null },
      },
      _sum: { actualCostUsdMicros: true, estimatedCostUsdMicros: true },
      _count: { _all: true },
    }),
    prisma.aiUsageEvent.groupBy({
      by: ["feature"],
      where: { reservedAt: { gte: windowStart }, status: { not: "failed" } },
      _sum: { estimatedCostUsdMicros: true },
      _count: { _all: true },
    }),
    prisma.aiUsageEvent.groupBy({
      by: ["feature"],
      where: {
        reservedAt: { gte: windowStart },
        status: "completed",
        actualCostUsdMicros: { not: null },
      },
      _sum: { actualCostUsdMicros: true, estimatedCostUsdMicros: true },
      _count: { _all: true },
    }),
  ]);

  // ---- Per-provider breakdown (real) ------------------------------------
  const unpricedByProvider = new Map<string, number>();
  const unpricedByOperation = new Map<string, number>();
  for (const g of unpricedGroups) {
    unpricedByProvider.set(g.provider, (unpricedByProvider.get(g.provider) ?? 0) + g._count._all);
    unpricedByOperation.set(`${g.provider}\u0000${g.operation}`, g._count._all);
  }
  const perProvider: ProviderCost[] = providerGroups
    .map((g) => {
      const micros = bigToNumber(g._sum.estimatedCostUsdMicros);
      const execution = costExecutionOf(g.provider);
      // A LOCAL row's zero is the truth; only a PROVIDER row can be unpriced.
      const unpriced = execution === "LOCAL" ? 0 : unpricedByProvider.get(g.provider) ?? 0;
      // Work was done, none of it priced: the cost is UNKNOWN, not zero.
      const unknown = execution === "PROVIDER" && micros === 0 && unpriced > 0;
      return {
        provider: g.provider,
        execution,
        costUsdMicros: unknown ? null : micros,
        costUsd: unknown ? null : microsToUsd(micros),
        units: g._sum.units ?? 0,
        operationCount: g._count._all,
        unpricedOperationCount: unpriced,
      };
    })
    .sort((a, b) => (b.costUsdMicros ?? 0) - (a.costUsdMicros ?? 0));

  // ---- OA-20 — provider spend excludes LOCAL execution ------------------
  const providerRows = perProvider.filter((p) => p.execution === "PROVIDER");
  const localRows = perProvider.filter((p) => p.execution === "LOCAL");
  const providerEstimateMicros = providerRows.reduce((n, p) => n + (p.costUsdMicros ?? 0), 0);
  const localRecordedMicros = localRows.reduce((n, p) => n + (p.costUsdMicros ?? 0), 0);
  const localOperationCount = localRows.reduce((n, p) => n + p.operationCount, 0);
  const unpricedOperationCount = providerRows.reduce((n, p) => n + p.unpricedOperationCount, 0);

  // ---- OA-20 — the AI assistant ledger ----------------------------------
  const aiStatus = new Map(
    aiStatusGroups.map(
      (g) =>
        [
          String(g.status).toLowerCase(),
          { count: g._count._all, estimateMicros: bigToNumber(g._sum.estimatedCostUsdMicros) },
        ] as const,
    ),
  );
  const aiCompleted = aiStatus.get("completed") ?? { count: 0, estimateMicros: 0 };
  const aiInFlight = aiStatus.get("reserved") ?? { count: 0, estimateMicros: 0 };
  const aiFailed = aiStatus.get("failed") ?? { count: 0, estimateMicros: 0 };
  const aiMeasuredCount = aiMeasuredAgg._count._all;
  const aiMeasuredMicros = bigToNumber(aiMeasuredAgg._sum.actualCostUsdMicros);
  // Completed-without-usage keep their reserve estimate; so do in-flight ones.
  const aiEstimateOnlyMicros =
    aiCompleted.estimateMicros -
    bigToNumber(aiMeasuredAgg._sum.estimatedCostUsdMicros) +
    aiInFlight.estimateMicros;
  const aiEstimateOnlyCount = aiCompleted.count - aiMeasuredCount + aiInFlight.count;
  const aiTotalMicros = aiMeasuredMicros + aiEstimateOnlyMicros;
  const aiOperationsTotal = Array.from(aiStatus.values()).reduce((n, s) => n + s.count, 0);
  const measuredByFeature = new Map(
    aiFeatureMeasuredGroups.map(
      (g) =>
        [
          g.feature,
          {
            count: g._count._all,
            actualMicros: bigToNumber(g._sum.actualCostUsdMicros),
            estimateMicros: bigToNumber(g._sum.estimatedCostUsdMicros),
          },
        ] as const,
    ),
  );
  const aiAssistant: AiAssistantCost = {
    ledger: "AI_USAGE_EVENT",
    connected: aiOperationsTotal > 0,
    operations: {
      total: aiOperationsTotal,
      completed: aiCompleted.count,
      inFlight: aiInFlight.count,
      failed: aiFailed.count,
    },
    measuredUsage: {
      operationCount: aiMeasuredCount,
      costUsdMicros: aiMeasuredMicros,
      costUsd: microsToUsd(aiMeasuredMicros),
    },
    estimateOnly: {
      operationCount: aiEstimateOnlyCount,
      costUsdMicros: aiEstimateOnlyMicros,
      costUsd: microsToUsd(aiEstimateOnlyMicros),
    },
    totalCostUsdMicros: aiTotalMicros,
    totalCostUsd: microsToUsd(aiTotalMicros),
    byFeature: aiFeatureGroups
      .map((g) => {
        const measured = measuredByFeature.get(g.feature);
        // Replace the reserve estimate with the measured cost where one exists.
        const micros =
          bigToNumber(g._sum.estimatedCostUsdMicros) -
          (measured?.estimateMicros ?? 0) +
          (measured?.actualMicros ?? 0);
        return {
          feature: g.feature,
          operations: g._count._all,
          measuredOperations: measured?.count ?? 0,
          costUsdMicros: micros,
          costUsd: microsToUsd(micros),
        };
      })
      .sort((a, b) => b.costUsdMicros - a.costUsdMicros),
    note:
      "AI assistant operations (support chat, capture, case, evidence and reviewer assistance) are metered in their own ledger (AiUsageEvent), separate from the provider ledger above; no operation is in both. A completed operation the provider reported usage for is MEASURED USAGE; the rest carry the flat reserve-time ESTIMATE. Failed operations cost nothing. None of this is a provider invoice.",
  };

  // ---- Top operations by cost (real) ------------------------------------
  const topOperations: TopOperation[] = operationGroups
    .map((g) => {
      const micros = bigToNumber(g._sum.estimatedCostUsdMicros);
      const execution = costExecutionOf(g.provider);
      // The same two rules the provider rows follow: a LOCAL operation's zero
      // is the truth; a PROVIDER operation that did work with no price on
      // record is UNKNOWN (null), never 0. This table printed "$0.00" for the
      // second and a dollar "estimated cost" for the first.
      const unpriced =
        execution === "LOCAL" ? 0 : unpricedByOperation.get(`${g.provider}\u0000${g.operation}`) ?? 0;
      const unknown = execution === "PROVIDER" && micros === 0 && unpriced > 0;
      return {
        provider: g.provider,
        operation: g.operation,
        execution,
        costUsdMicros: unknown ? null : micros,
        costUsd: unknown ? null : microsToUsd(micros),
        units: g._sum.units ?? 0,
        count: g._count._all,
        unpricedCount: unpriced,
      };
    })
    // Provider spend first, by cost; then operations whose price is unknown;
    // local execution last — it is not spend, whatever was recorded against it.
    .sort((a, b) => {
      const rank = (r: TopOperation) => (r.execution === "LOCAL" ? 2 : r.costUsdMicros === null ? 1 : 0);
      return rank(a) - rank(b) || (b.costUsdMicros ?? 0) - (a.costUsdMicros ?? 0);
    })
    .slice(0, 25);

  // ---- Budget posture (real) --------------------------------------------
  const alertsByBudget = new Map<
    string,
    Array<{
      threshold: string;
      consumedUsdMicros: number;
      consumedUsd: number;
      occurredAtUtc: string;
    }>
  >();
  for (const a of recentAlerts) {
    const micros = bigToNumber(a.consumedUsdMicros);
    const list = alertsByBudget.get(a.budgetId) ?? [];
    list.push({
      threshold: a.threshold,
      consumedUsdMicros: micros,
      consumedUsd: microsToUsd(micros),
      occurredAtUtc: a.occurredAtUtc.toISOString(),
    });
    alertsByBudget.set(a.budgetId, list);
  }

  const budgetPosture: BudgetPosture[] = budgets.map((b) => {
    const budgetAlerts = alertsByBudget.get(b.id) ?? [];
    const soft = bigToNumber(b.softLimitUsdMicros);
    const hard = bigToNumber(b.hardLimitUsdMicros);
    // "At risk" = the budget has a recent alert in the window, or its state has
    // been driven to EXHAUSTED. Purely derived from real rows — no estimate.
    const stateUpper = String(b.state).toUpperCase();
    const atRisk = budgetAlerts.length > 0 || stateUpper === "EXHAUSTED";
    return {
      id: b.id,
      provider: b.provider,
      scope: b.scope,
      period: b.period,
      state: b.state,
      softLimitUsdMicros: soft,
      softLimitUsd: microsToUsd(soft),
      hardLimitUsdMicros: hard,
      hardLimitUsd: microsToUsd(hard),
      atRisk,
      recentAlerts: budgetAlerts.slice(0, 10),
    };
  });

  const budgetsAtRisk = budgetPosture.filter((b) => b.atRisk).length;

  // ---- Semantic / embeddings spend (real, EUR — kept separate) ----------
  const eurMicros = bigToNumber(semanticAgg._sum.eurSpentMicros);
  const semanticSpend = {
    currency: "EUR" as const,
    note:
      "Embeddings / semantic spend is recorded in EUR micros (SemanticUsageDaily.eurSpentMicros). It is a different currency from the USD provider costs above and is NOT summed into the USD total.",
    eurSpentMicros: eurMicros,
    eurSpent: microsToUsd(eurMicros),
    chunksEmbedded: bigToNumber(semanticAgg._sum.chunksEmbedded),
    tokensConsumed: bigToNumber(semanticAgg._sum.tokensConsumed),
    dayCount: semanticDayCount,
    connected: semanticDayCount > 0,
  };

  // ---- Entitlement consumption (real) -----------------------------------
  const entitlements: EntitlementConsumption[] = entitlementRows.map((e) => ({
    key: e.key,
    consumed: bigToNumber(e.consumed),
    periodStartUtc: e.periodStartUtc ? e.periodStartUtc.toISOString() : null,
  }));

  // ---- Not-connected categories (honest — no fabricated numbers) --------
  const notConnectedCategories: NotConnectedCategory[] =
    UNMETERED_CATEGORIES.map((c) => ({
      category: c.category,
      notConnected: true as const,
      reason: c.reason,
    }));

  // ---- Totals (USD only — semantic EUR excluded) ------------------------
  // OA-20 — the provider total is the PROVIDER rows only. `eventTotal` (every
  // row, LOCAL included) still supplies the event count.
  const totalMicros = providerEstimateMicros;
  const combinedMicros = providerEstimateMicros + aiTotalMicros;

  return {
    windowDays,
    windowStartUtc: windowStart.toISOString(),
    windowEndUtc: now.toISOString(),
    estimated: true,
    currency: "USD",
    totals: {
      estimatedCostUsdMicros: totalMicros,
      estimatedCostUsd: microsToUsd(totalMicros),
      // Providers, not local engines.
      providerCount: providerRows.length,
      eventCount: eventTotal._count._all,
      budgetsAtRisk,
      aiAssistantCostUsdMicros: aiTotalMicros,
      aiAssistantCostUsd: microsToUsd(aiTotalMicros),
      combinedCostUsdMicros: combinedMicros,
      combinedCostUsd: microsToUsd(combinedMicros),
      localExecutionRecordedUsdMicros: localRecordedMicros,
      localExecutionRecordedUsd: microsToUsd(localRecordedMicros),
      localExecutionOperationCount: localOperationCount,
      unpricedOperationCount,
    },
    basis: {
      providerInvoices: {
        available: false,
        reason:
          "No provider invoice is imported into this system. Every figure on this page is PROOVRA's own metering, not an amount a vendor billed.",
      },
      measuredUsage: {
        costUsdMicros: aiMeasuredMicros,
        costUsd: microsToUsd(aiMeasuredMicros),
        source:
          "AI assistant operations whose cost was computed from the usage the provider reported for the call.",
      },
      estimates: {
        costUsdMicros: providerEstimateMicros + aiEstimateOnlyMicros,
        costUsd: microsToUsd(providerEstimateMicros + aiEstimateOnlyMicros),
        source:
          "Provider operations priced from PROOVRA's unit counts and rate table, plus AI assistant operations still carrying their reserve-time figure.",
      },
    },
    aiAssistant,
    entitlementsCap: ENTITLEMENT_ROW_CAP,
    perProvider,
    topOperations,
    budgets: budgetPosture,
    semanticSpend,
    entitlements,
    notConnectedCategories,
  };
}
