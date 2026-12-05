"use client";

/**
 * Platform Control Center — Cost Dashboard (item G).
 *
 * READ-ONLY aggregation over EXISTING provider-cost models. Renders:
 *   - metric Cards: total ESTIMATED spend (USD), provider count, budgets at
 *     risk,
 *   - a per-provider cost DataTable (cost + units + operation count),
 *   - top operations by cost,
 *   - budget posture (soft / hard limits + state + recent alerts),
 *   - embeddings / semantic spend labelled honestly as EUR (a different
 *     currency — never summed into the USD total),
 *   - entitlement consumption,
 *   - honest "Not connected — no usage recorded for this category" states for
 *     unmetered categories (storage $, bandwidth, infra, email, SMS).
 *
 * Costs are ESTIMATED (from ProviderUsageEvent.estimatedCostUsdMicros), never
 * billed invoice amounts. Wrapped in the `platform.admin` PageRouteGate.
 * Errors surface via toSafeUserError. No API keys / secrets are surfaced.
 */

import { identifierLabel } from "@proovra/shared";
import { useCallback, useEffect, useMemo, useState } from "react";

import { PageShell, PageHeader, PageSection, DataTable } from "../../../../components/ui";
import type { DataTableColumn } from "../../../../components/ui";
import { Card } from "../../../../components/ui/Card";
import { Badge } from "../../../../components/ui/Badge";
import type { BadgeTone } from "../../../../components/ui/Badge";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ResultCount } from "../../../../components/ui/ResultCount";
import { Button } from "../../../../components/ui/Button";
import { useToast } from "../../../../components/ui";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import {
  ADMIN_EMPTY_COPY,
  ADMIN_FAILURE_COPY,
  classifyAdminReadFailure,
  type AdminReadFailure,
} from "../../../../lib/admin/read-state";
import { AdmReadFailure } from "../../../../components/admin/AdminSurfaces";
import { formatUserDateTime } from "../../../../lib/date";

type ProviderCost = {
  provider: string;
  /** OA-20 — LOCAL ran in-process: not a provider charge. Absent on an older API. */
  execution?: "PROVIDER" | "LOCAL";
  /** `null` = work was done and none of it carries a price: unknown, not free. */
  costUsdMicros: number | null;
  costUsd: number | null;
  units: number;
  operationCount: number;
  unpricedOperationCount?: number;
};

type TopOperation = {
  provider: string;
  operation: string;
  execution?: "PROVIDER" | "LOCAL";
  /** `null` = work with no price on record: unknown, not free. */
  costUsdMicros: number | null;
  costUsd: number | null;
  units: number;
  count: number;
  unpricedCount?: number;
};

/** OA-20 — the AI assistant's own ledger. */
type AiAssistantCost = {
  connected: boolean;
  operations: { total: number; completed: number; inFlight: number; failed: number };
  measuredUsage: { operationCount: number; costUsd: number };
  estimateOnly: { operationCount: number; costUsd: number };
  totalCostUsd: number;
  byFeature: Array<{
    feature: string;
    operations: number;
    measuredOperations: number;
    costUsd: number;
  }>;
  note: string;
};

type BudgetPosture = {
  id: string;
  provider: string | null;
  scope: string;
  period: string;
  state: string;
  softLimitUsd: number;
  hardLimitUsd: number;
  atRisk: boolean;
  recentAlerts: Array<{
    threshold: string;
    consumedUsd: number;
    occurredAtUtc: string;
  }>;
};

type EntitlementConsumption = {
  key: string;
  consumed: number;
  periodStartUtc: string | null;
};

type NotConnectedCategory = {
  category: string;
  notConnected: true;
  reason: string;
};

type CostDashboard = {
  windowDays: number;
  windowStartUtc: string;
  windowEndUtc: string;
  estimated: true;
  currency: "USD";
  totals: {
    estimatedCostUsd: number;
    providerCount: number;
    eventCount: number;
    budgetsAtRisk: number;
    // OA-20 — absent on an API that predates the fields.
    aiAssistantCostUsd?: number;
    combinedCostUsd?: number;
    localExecutionRecordedUsd?: number;
    localExecutionOperationCount?: number;
    unpricedOperationCount?: number;
  };
  basis?: {
    providerInvoices: { available: boolean; reason: string };
    measuredUsage: { costUsd: number; source: string };
    estimates: { costUsd: number; source: string };
  };
  aiAssistant?: AiAssistantCost;
  perProvider: ProviderCost[];
  topOperations: TopOperation[];
  budgets: BudgetPosture[];
  semanticSpend: {
    currency: "EUR";
    note: string;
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
 * A FIGURE THAT WAS NOT MEASURED IS NOT ZERO, AND IS NOT AN EM DASH EITHER.
 *
 * `formatCount` returned the string "0" for null. On a cost console that is
 * the worst substitution available: null means the platform has no usage
 * record for that provider in this window — it did not ask, or the meter is
 * not connected — and "0" says it asked and the answer was nothing. An
 * operator reading "0 usage events" for a provider that is quietly billing
 * has been told the opposite of the truth by a formatter.
 *
 * `formatMoney` returned "—", which is better only in that it is not a lie;
 * it still leaves the reader to guess between "nothing spent", "not billed"
 * and "we don't know". Both now return one sentinel that says which, and the
 * tile renders it as prose rather than as a number.
 */
const NOT_MEASURED = "Not measured";

function formatMoney(value: number | null | undefined, currency: string) {
  if (value == null || Number.isNaN(value)) return NOT_MEASURED;
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatCount(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return NOT_MEASURED;
  return new Intl.NumberFormat().format(value);
}

function formatTimestamp(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return formatUserDateTime(value);
}

function budgetStateTone(state: string, atRisk: boolean): BadgeTone {
  if (atRisk) return "risk";
  const v = state.toUpperCase();
  if (v === "DISABLED") return "neutral";
  if (v === "EXHAUSTED") return "risk";
  return "verified";
}

function MetricTile({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: string;
}) {
  return (
    <Card padding="comfortable" style={{ minWidth: 0 }}>
      <div
        style={{
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: "var(--ink-muted)",
        }}
      >
        {label}
      </div>
      {/* An unmeasured figure is set as prose, not as a 30px number: it is
          not a value, and typography that says otherwise is the same claim
          the old "0" made, made quietly. */}
      {value === NOT_MEASURED ? (
        <div
          data-cost-tile-not-measured
          style={{
            marginTop: 10,
            fontSize: 15,
            lineHeight: 1.4,
            fontWeight: 600,
            color: "var(--ink-muted)",
          }}
        >
          Not measured — this platform has no usage record for it in this
          window.
        </div>
      ) : (
        <div
          style={{
            marginTop: 10,
            fontSize: 30,
            lineHeight: 1.05,
            fontWeight: 750,
            letterSpacing: "-0.02em",
            color: accent ?? "var(--ink-primary)",
            overflowWrap: "anywhere",
          }}
        >
          {value}
        </div>
      )}
      <div
        style={{
          marginTop: 8,
          fontSize: 12.5,
          lineHeight: 1.5,
          color: "var(--ink-secondary)",
        }}
      >
        {sub ?? ""}
      </div>
    </Card>
  );
}

function AdminCostsInner() {
  const { addToast } = useToast();
  const [data, setData] = useState<CostDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  /**
   * ADM-P2-002 — a failed read used to be stored as the same value a
   * successful empty response produces, and both rendered through the branch
   * below, whose copy asserts absence. Measured live against an aborted read,
   * this page claimed the platform had no records.
   */
  const [failure, setFailure] = useState<AdminReadFailure | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiFetch(`/v1/admin/costs?windowDays=30`);
      setData(res ?? null);
      // OA-21 — a read that SUCCEEDED is no longer a failure. This line was
      // missing, and the render below tests `failure` before `data`: after one
      // failed read, Retry fetched the figures, stored them, and the page kept
      // showing the failure panel until a full reload.
      setFailure(null);
    } catch (err) {
      const classified = classifyAdminReadFailure(
        err,
        ADMIN_FAILURE_COPY["/admin/costs"],
        toSafeUserError,
      );
      setFailure(classified);
      addToast(classified.message, "error");
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(() => {
    if (!data) return [];
    const unpriced = data.totals.unpricedOperationCount ?? 0;
    return [
      {
        // OA-20 — "Total estimated spend" was neither total (the AI assistant
        // ledger was absent) nor only provider spend (local execution was in
        // it). It is the provider ledger's estimate, and says so.
        label: "Provider estimate",
        value: formatMoney(data.totals.estimatedCostUsd, "USD"),
        sub:
          `${formatCount(data.totals.eventCount)} usage events · last ${data.windowDays} days · estimate, not an invoice` +
          (unpriced > 0
            ? ` · ${formatCount(unpriced)} operation${unpriced === 1 ? "" : "s"} with no price on record are not in this figure`
            : ""),
        accent: "var(--ink-primary)",
      },
      ...(data.aiAssistant
        ? [
            {
              label: "AI assistant",
              value: formatMoney(data.totals.aiAssistantCostUsd, "USD"),
              sub: `${formatCount(data.aiAssistant.operations.total)} operations · ${formatCount(data.aiAssistant.measuredUsage.operationCount)} priced from measured usage, the rest estimated`,
              accent: "var(--ink-primary)",
            },
            {
              label: "Combined estimate",
              value: formatMoney(data.totals.combinedCostUsd, "USD"),
              sub: "Provider estimate + AI assistant. Two separate ledgers; no operation is in both. Not an invoice.",
              accent: "var(--ink-primary)",
            },
          ]
        : []),
      {
        label: "Providers with usage",
        value: formatCount(data.totals.providerCount),
        sub: "Providers that recorded metered usage in the window",
        accent: "var(--ink-primary)",
      },
      {
        label: "Budgets at risk",
        value: formatCount(data.totals.budgetsAtRisk),
        sub: "Budgets with a recent alert or in an exhausted state",
        accent: data.totals.budgetsAtRisk > 0 ? "var(--danger-strong)" : "var(--ink-primary)",
      },
    ];
  }, [data]);

  const providerColumns: DataTableColumn<ProviderCost>[] = [
    {
      key: "provider",
      header: "Provider",
      render: (r) => (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontWeight: 650 }}>{identifierLabel(r.provider)}</span>
          {r.execution === "LOCAL" ? (
            <Badge
              tone="neutral"
              subtle
              title="Ran in-process. No provider was called, so nothing was charged."
              data-cost-execution="LOCAL"
            >
              Local — not a provider charge
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: "costUsd",
      header: "Estimated cost",
      align: "right",
      nowrap: true,
      render: (r) =>
        r.execution === "LOCAL" ? (
          // OA-20 — an in-process operation incurs no provider charge. Any
          // amount recorded against it is shown as a record, not as spend.
          <span data-cost-cell="LOCAL" style={{ color: "var(--ink-muted)" }}>
            No charge
            {(r.costUsd ?? 0) > 0
              ? ` (${formatMoney(r.costUsd, "USD")} recorded, not incurred)`
              : ""}
          </span>
        ) : r.costUsd == null ? (
          // OA-20 — work with no price on record. Unknown is not $0.00.
          <span data-cost-cell="UNKNOWN" style={{ fontWeight: 600, color: "var(--ink-muted)" }}>
            Unknown — no price on record
          </span>
        ) : (
          <span data-cost-cell="ESTIMATE" style={{ fontWeight: 600 }}>
            {formatMoney(r.costUsd, "USD")}
            {(r.unpricedOperationCount ?? 0) > 0 ? (
              <span
                style={{ display: "block", fontSize: 12, fontWeight: 400, color: "var(--ink-muted)" }}
              >
                + {formatCount(r.unpricedOperationCount)} unpriced
              </span>
            ) : null}
          </span>
        ),
    },
    {
      key: "units",
      header: "Units",
      align: "right",
      render: (r) => formatCount(r.units),
    },
    {
      key: "operationCount",
      header: "Operations",
      align: "right",
      render: (r) => formatCount(r.operationCount),
    },
  ];

  const operationColumns: DataTableColumn<TopOperation>[] = [
    {
      key: "operation",
      header: "Operation",
      render: (r) => (
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{identifierLabel(r.operation)}</div>
          <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
            {identifierLabel(r.provider)}
            {r.execution === "LOCAL" ? " · local, not a provider charge" : ""}
          </div>
        </div>
      ),
    },
    {
      key: "costUsd",
      header: "Estimated cost",
      align: "right",
      nowrap: true,
      // The same three readings as the provider table above: this column used
      // to print "$0.00" for an operation with no price on record and a plain
      // dollar figure for one that ran locally.
      render: (r) =>
        r.execution === "LOCAL" ? (
          <span data-op-cost-cell="LOCAL" style={{ color: "var(--ink-muted)" }}>
            No charge
            {(r.costUsd ?? 0) > 0 ? ` (${formatMoney(r.costUsd, "USD")} recorded, not incurred)` : ""}
          </span>
        ) : r.costUsd == null ? (
          <span data-op-cost-cell="UNKNOWN" style={{ fontWeight: 600, color: "var(--ink-muted)" }}>
            Unknown — no price on record
          </span>
        ) : (
          <span data-op-cost-cell="ESTIMATE" style={{ fontWeight: 600 }}>
            {formatMoney(r.costUsd, "USD")}
            {(r.unpricedCount ?? 0) > 0 ? (
              <span style={{ display: "block", fontSize: 12, fontWeight: 400, color: "var(--ink-muted)" }}>
                + {formatCount(r.unpricedCount)} unpriced
              </span>
            ) : null}
          </span>
        ),
    },
    {
      key: "count",
      header: "Events",
      align: "right",
      render: (r) => formatCount(r.count),
    },
  ];

  const entitlementColumns: DataTableColumn<EntitlementConsumption>[] = [
    {
      key: "key",
      header: "Entitlement",
      render: (r) => <span style={{ fontWeight: 600 }}>{r.key}</span>,
    },
    {
      key: "consumed",
      header: "Consumed",
      align: "right",
      render: (r) => formatCount(r.consumed),
    },
    {
      key: "periodStartUtc",
      header: "Period start",
      nowrap: true,
      render: (r) => (
        <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
          {r.periodStartUtc ? formatTimestamp(r.periodStartUtc) : "—"}
        </span>
      ),
    },
  ];

  return (
    <PageShell width="full">
      <PageHeader
        eyebrow="Platform admin"
        title="Cost Dashboard"
        subtitle="Read-only view of metered cost across every workspace: the provider ledger and the AI assistant ledger. Nothing here is a provider invoice — figures are estimates from PROOVRA's own metering, or measured usage where the provider reported it. Operations that ran locally are not provider charges; operations with no price on record are shown as unknown, not as free. Provider costs are USD; embeddings spend is EUR and is shown separately, never summed into the USD total. No API keys or provider secrets are surfaced. Unmetered categories are shown honestly as “Not connected”, never as a fabricated number."
        secondaryActions={
          <Button variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
        }
      />


      {loading ? (
        <PageSection>
          <div
            style={{
              display: "grid",
              gap: 16,
              gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
            }}
          >
            {Array.from({ length: 3 }).map((_, i) => (
              <Card key={i} padding="comfortable" data-testid="admin-costs-loading-tile">
                <div
                  aria-hidden="true"
                  style={{
                    height: 76,
                    borderRadius: 10,
                    background: "var(--surface-muted)",
                  }}
                />
              </Card>
            ))}
          </div>
        </PageSection>
      ) : failure ? (
        <PageSection>
          <Card variant="empty" padding="none">
            <AdmReadFailure failure={failure} onRetry={() => void load()} />
          </Card>
        </PageSection>
      ) : !data ? (
        <PageSection>
          <Card variant="empty" padding="none">
            <EmptyState variant="inline"
              framed
              title={ADMIN_EMPTY_COPY["/admin/costs"].title}
              purpose={ADMIN_EMPTY_COPY["/admin/costs"].body}
              data-testid="admin-costs-empty"
            />
          </Card>
        </PageSection>
      ) : (
        <div data-testid="admin-costs">
          <PageSection
            title="Estimated cost metrics"
            description="Every value is read live from the cost aggregate. Costs are estimated from recorded provider usage — not billed invoice amounts."
          >
            <div
              style={{
                display: "grid",
                gap: 16,
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              }}
            >
              {metrics.map((m) => (
                <MetricTile
                  key={m.label}
                  label={m.label}
                  value={m.value}
                  sub={m.sub}
                  accent={m.accent}
                />
              ))}
            </div>
            <div style={{ marginTop: 12, fontSize: 12.5, color: "var(--ink-muted)" }}>
              Costs are ESTIMATED (from estimatedCostUsdMicros) and shown in USD.
              Embeddings / semantic spend is reported in EUR below and is a
              different currency — it is never summed into the USD total.
            </div>
          </PageSection>

          {/*
            OA-20 — WHAT KIND OF NUMBER EACH FIGURE IS.
            The page called everything "estimated" and stopped there. There are
            three different things a cost figure can be, and an operator
            comparing this page with a vendor bill needs to know which one they
            are looking at — including that the third kind is not here at all.
          */}
          {data.basis ? (
            <PageSection
              title="What these figures are"
              description="Three different things can be called a cost. This page has two of them."
            >
              <dl
                data-testid="admin-costs-basis"
                style={{
                  display: "grid",
                  gap: 12,
                  gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
                  margin: 0,
                }}
              >
                <Card padding="comfortable">
                  <dt style={{ fontWeight: 700 }}>Estimates</dt>
                  <dd style={{ margin: "6px 0 0" }} data-cost-basis="ESTIMATE">
                    <strong>{formatMoney(data.basis.estimates.costUsd, "USD")}</strong>
                    <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginTop: 4 }}>
                      {data.basis.estimates.source}
                    </div>
                  </dd>
                </Card>
                <Card padding="comfortable">
                  <dt style={{ fontWeight: 700 }}>Measured usage</dt>
                  <dd style={{ margin: "6px 0 0" }} data-cost-basis="MEASURED">
                    <strong>{formatMoney(data.basis.measuredUsage.costUsd, "USD")}</strong>
                    <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginTop: 4 }}>
                      {data.basis.measuredUsage.source} Priced by PROOVRA&apos;s rate table — still
                      not an invoice.
                    </div>
                  </dd>
                </Card>
                <Card padding="comfortable">
                  <dt style={{ fontWeight: 700 }}>Provider invoices</dt>
                  <dd style={{ margin: "6px 0 0" }} data-cost-basis="INVOICE">
                    <strong style={{ color: "var(--ink-muted)" }}>Not available</strong>
                    <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginTop: 4 }}>
                      {data.basis.providerInvoices.reason}
                    </div>
                  </dd>
                </Card>
              </dl>
              {(data.totals.localExecutionOperationCount ?? 0) > 0 ? (
                <p
                  data-testid="admin-costs-local-note"
                  style={{ marginTop: 12, fontSize: 12.5, color: "var(--ink-muted)" }}
                >
                  {formatCount(data.totals.localExecutionOperationCount)} operation
                  {data.totals.localExecutionOperationCount === 1 ? "" : "s"} ran locally in this
                  window. No provider was called for them, so they are not in any total above
                  {(data.totals.localExecutionRecordedUsd ?? 0) > 0
                    ? ` (${formatMoney(data.totals.localExecutionRecordedUsd, "USD")} was recorded against them and is not counted as spend)`
                    : ""}
                  .
                </p>
              ) : null}
            </PageSection>
          ) : null}

          {/*
            OA-20 — THE AI ASSISTANT LEDGER. It meters into its own tables,
            which this page never read and did not list as unmetered either.
          */}
          {data.aiAssistant ? (
            <PageSection
              title="AI assistant"
              description={data.aiAssistant.note}
            >
              {!data.aiAssistant.connected ? (
                <Card variant="empty" padding="none">
                  <EmptyState variant="inline"
                    framed
                    title="No AI assistant operations recorded"
                    purpose="The assistant ledger was read and holds no operation in this window. This is a real zero."
                    data-testid="admin-costs-ai-empty"
                  />
                </Card>
              ) : (
                <div data-testid="admin-costs-ai">
                  <div
                    style={{
                      display: "grid",
                      gap: 16,
                      gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                    }}
                  >
                    <MetricTile
                      label="Measured usage"
                      value={formatMoney(data.aiAssistant.measuredUsage.costUsd, "USD")}
                      sub={`${formatCount(data.aiAssistant.measuredUsage.operationCount)} completed operations priced from the usage the provider reported`}
                    />
                    <MetricTile
                      label="Estimate only"
                      value={formatMoney(data.aiAssistant.estimateOnly.costUsd, "USD")}
                      sub={`${formatCount(data.aiAssistant.estimateOnly.operationCount)} operations carrying the flat reserve-time figure (${formatCount(data.aiAssistant.operations.inFlight)} still in flight)`}
                    />
                    <MetricTile
                      label="Failed operations"
                      value={formatCount(data.aiAssistant.operations.failed)}
                      sub="A failed operation costs nothing and is in no total"
                    />
                  </div>
                  {data.aiAssistant.byFeature.length > 0 ? (
                    <div style={{ marginTop: 16 }}>
                      <DataTable
                        ariaLabel="AI assistant cost by feature"
                        columns={[
                          {
                            key: "feature",
                            header: "Feature",
                            render: (r) => (
                              <span style={{ fontWeight: 600 }}>{identifierLabel(r.feature)}</span>
                            ),
                          },
                          {
                            key: "costUsd",
                            header: "Cost",
                            align: "right",
                            nowrap: true,
                            render: (r) => formatMoney(r.costUsd, "USD"),
                          },
                          {
                            key: "operations",
                            header: "Operations",
                            align: "right",
                            render: (r) => formatCount(r.operations),
                          },
                          {
                            key: "measuredOperations",
                            header: "Measured",
                            align: "right",
                            render: (r) => `${formatCount(r.measuredOperations)} of ${formatCount(r.operations)}`,
                          },
                        ]}
                        rows={data.aiAssistant.byFeature}
                        getRowId={(r) => r.feature}
                      />
                    </div>
                  ) : null}
                </div>
              )}
            </PageSection>
          ) : null}

          <PageSection
            title="Per-provider estimated cost"
            description="Estimated USD cost, units, and operation count per provider over the window (real recorded usage)."
          >
            <DataTable
              columns={providerColumns}
              rows={data.perProvider}
              getRowId={(r) => r.provider}
              ariaLabel="Per-provider estimated cost"
              emptyState={
                <EmptyState variant="inline"
                  title="No provider usage recorded"
                  purpose="No provider usage events were recorded in this window. Once usage is metered, per-provider estimated costs appear here."
                  data-testid="admin-costs-providers-empty"
                />
              }
            />
          </PageSection>

          <PageSection
            title="Top operations by estimated cost"
            description="The most expensive operations across all providers in the window (real recorded usage)."
          >
            <DataTable
              columns={operationColumns}
              rows={data.topOperations}
              getRowId={(r) => `${r.provider}:${r.operation}`}
              ariaLabel="Top operations by estimated cost"
              emptyState={
                <EmptyState variant="inline"
                  title="No operations recorded"
                  purpose="No operations were recorded in this window."
                  data-testid="admin-costs-operations-empty"
                />
              }
            />
          </PageSection>

          <PageSection
            title="Budget posture"
            description="Soft / hard budget limits and state. A budget is flagged at risk when it has a recent alert or is exhausted."
          >
            {data.budgets.length === 0 ? (
              <Card variant="empty" padding="none">
                <EmptyState variant="inline"
                  framed
                  title="No budgets configured"
                  purpose="No provider budgets are configured. Once budgets exist, their limits, state and recent alerts appear here."
                  data-testid="admin-costs-budgets-empty"
                />
              </Card>
            ) : (
              <div
                style={{
                  display: "grid",
                  gap: 12,
                  gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
                }}
              >
                {data.budgets.map((b) => (
                  <Card
                    key={b.id}
                    padding="comfortable"
                    title={identifierLabel(b.provider ?? "All providers")}
                    headerAction={
                      <Badge tone={budgetStateTone(b.state, b.atRisk)} dot>
                        {b.atRisk ? "At risk" : identifierLabel(b.state)}
                      </Badge>
                    }
                  >
                    <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
                      <div style={{ color: "var(--ink-secondary)" }}>
                        Scope: {identifierLabel(b.scope)} · {b.period}
                      </div>
                      <div style={{ color: "var(--ink-primary)" }}>
                        Soft limit: {formatMoney(b.softLimitUsd, "USD")}
                      </div>
                      <div style={{ color: "var(--ink-primary)" }}>
                        Hard limit: {formatMoney(b.hardLimitUsd, "USD")}
                      </div>
                      {b.recentAlerts.length > 0 ? (
                        <div style={{ color: "var(--ink-muted)", fontSize: 12 }}>
                          {formatCount(b.recentAlerts.length)} recent alert
                          {b.recentAlerts.length === 1 ? "" : "s"} · latest{" "}
                          {b.recentAlerts[0]?.threshold}
                        </div>
                      ) : (
                        <div style={{ color: "var(--ink-muted)", fontSize: 12 }}>
                          No alerts in window
                        </div>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </PageSection>

          <PageSection
            title="Embeddings / semantic spend (EUR)"
            description="Semantic-index spend is recorded in EUR — a different currency from the USD provider costs above. It is reported separately and never summed into the USD total."
          >
            {data.semanticSpend.connected ? (
              <div
                style={{
                  display: "grid",
                  gap: 16,
                  gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                }}
              >
                <MetricTile
                  label="Semantic spend (EUR)"
                  value={formatMoney(data.semanticSpend.eurSpent, "EUR")}
                  sub={`${formatCount(data.semanticSpend.dayCount)} days recorded`}
                  accent="var(--ink-primary)"
                />
                <MetricTile
                  label="Chunks embedded"
                  value={formatCount(data.semanticSpend.chunksEmbedded)}
                  sub="Total chunks embedded in the window"
                />
                <MetricTile
                  label="Tokens consumed"
                  value={formatCount(data.semanticSpend.tokensConsumed)}
                  sub="Embedding tokens consumed in the window"
                />
              </div>
            ) : (
              <Card variant="empty" padding="none">
                <EmptyState variant="inline"
                  framed
                  title="Not connected — no embeddings spend recorded"
                  purpose="No semantic-usage rows were recorded in this window. Once the semantic index records activity, EUR spend appears here."
                  data-testid="admin-costs-semantic-not-connected"
                />
              </Card>
            )}
          </PageSection>

          <PageSection
            title="Entitlement consumption"
            description="Consumption per entitlement key for the recorded billing periods (real counters)."
          >
            <DataTable
              columns={entitlementColumns}
              rows={data.entitlements}
              getRowId={(r) => `${r.key}:${r.periodStartUtc ?? "none"}`}
              ariaLabel="Entitlement consumption"
              emptyState={
                <EmptyState variant="inline"
                  title="No entitlement usage recorded"
                  purpose="No entitlement consumption has been recorded. Once metered features are used, consumption appears here."
                  data-testid="admin-costs-entitlements-empty"
                />
              }
            />
            {/* The newest N period rows, not every one. A cost page read to
                decide whether spend is under control should not present a
                window as the whole picture. */}
            <ResultCount
              shown={data.entitlements.length}
              cap={data.entitlementsCap}
              noun="entitlement"
              data-testid="admin-costs-entitlements-count"
            />
          </PageSection>

          <PageSection
            title="Unmetered cost categories"
            description="These cost categories are not metered by any usage model in this system. They are shown honestly as “Not connected” — never as a fabricated number."
          >
            <div
              style={{
                display: "grid",
                gap: 12,
                gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
              }}
            >
              {data.notConnectedCategories.map((c) => (
                <Card
                  key={c.category}
                  padding="comfortable"
                  title={identifierLabel(c.category)}
                  headerAction={<Badge tone="neutral">Not connected</Badge>}
                >
                  <div style={{ fontSize: 13, color: "var(--ink-secondary)" }}>
                    Not connected — no usage recorded for this category.
                  </div>
                  <div style={{ marginTop: 6, fontSize: 12, color: "var(--ink-muted)" }}>
                    {c.reason}
                  </div>
                </Card>
              ))}
            </div>
          </PageSection>
        </div>
      )}
    </PageShell>
  );
}

export default function AdminCostsPage() {
  return (
    <PageRouteGate routeId="platform.costs">
      <AdminCostsInner />
    </PageRouteGate>
  );
}
