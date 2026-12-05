"use client";

/**
 * PROOVRA Platform Admin — Executive Dashboard (READ-ONLY).
 *
 * Honest platform KPIs in one glance. Every value is read live from
 * `/v1/admin/executive`. The whole point of this surface is honesty:
 *
 *   REAL cards (measured from live rows):
 *     - Gross revenue (all-time + this-month vs last-month)
 *     - Active customers (organizations + billing teams)
 *     - Enterprise customers
 *     - Leads (demo + contact-sales)
 *     - Evidence / Reports / Packages this-month vs last-month
 *     - Top customers by usage (DataTable)
 *     - At-risk customers (DataTable, labelled rule)
 *     - Failed operations
 *
 *   HONEST "Not measured" cards (NEVER fabricated):
 *     - Growth rate %  — no MRR/ARR baseline is modelled
 *     - MRR            — Subscription carries no amount column
 *     - ARR            — follows from MRR
 *
 * Gated by the shared `platform.admin` PageRouteGate (from admin/layout.tsx)
 * AND its own PageRouteGate wrapper here. Errors surface via
 * `toSafeUserError`. Uses only shared UI primitives — no legacy hero/page
 * chrome classes.
 */

import { planLabel } from "../../../../lib/labels/adminPlatformLabels";
import { useCallback, useEffect, useMemo, useState } from "react";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import {
  PageShell,
  PageHeader,
  PageSection,
  DataTable,
  useToast,
} from "../../../../components/ui";
import type { DataTableColumn } from "../../../../components/ui";
import { Card } from "../../../../components/ui/Card";
import { Badge } from "../../../../components/ui/Badge";
import type { BadgeTone } from "../../../../components/ui/Badge";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ResultCount } from "../../../../components/ui/ResultCount";
import { Button } from "../../../../components/ui/Button";
import {
  AdmCard,
  AdmFacts,
} from "../../../../components/admin/AdminSurfaces";
import { apiFetch } from "../../../../lib/api";
import {
  describeComparisonWindows,
  revenueRowsByCurrency,
  type ExecutivePeriods,
} from "../../../../lib/admin/executivePeriods";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import {
  ADMIN_EMPTY_COPY,
  ADMIN_FAILURE_COPY,
  classifyAdminReadFailure,
  type AdminReadFailure,
} from "../../../../lib/admin/read-state";
import { AdmReadFailure } from "../../../../components/admin/AdminSurfaces";

type NotMeasured = { value: null; notMeasured: string };

type PeriodCount = { thisMonth: number; lastMonth: number };

type TopCustomer = {
  teamId: string;
  name: string;
  plan: string;
  billingStatus: string;
  evidenceCount: number;
};

type AtRiskCustomer = {
  teamId: string;
  name: string;
  plan: string;
  billingStatus: string;
  reasons: string[];
};

/** A money total in exactly ONE currency. Never aggregated across currencies. */
type CurrencyTotal = {
  currency: string;
  amountCents: number;
  payments: number;
};


type ExecutiveDashboard = {
  generatedAtUtc: string;
  periods?: ExecutivePeriods;
  // ADM-012 — the top-level `currency` constant is GONE. It asserted a
  // denomination for a cross-currency sum, which is the shape of the defect.
  // Currency now travels with each amount.
  revenue: {
    allTimeByCurrency: CurrencyTotal[];
    thisMonthByCurrency: CurrencyTotal[];
    lastMonthByCurrency: CurrencyTotal[];
    successfulPaymentsAllTime: number;
    growthRatePct: NotMeasured;
  };
  mrrCents: NotMeasured;
  arrCents: NotMeasured;
  renewalRiskCents: NotMeasured;
  customers: {
    /** CUSTOMER organizations with status ACTIVE (ADM-002). */
    activeCustomers: number;
    /** LIVE workspaces with billingStatus ACTIVE (ADM-004). */
    activeBillingWorkspaces: number;
    /** EnterpriseContract rows with status ACTIVE (ADM-003). */
    enterpriseContracts: number;
  };
  leads: {
    demoRequestsByStatus: Record<string, number>;
    demoRequestsTotal: number;
    contactSalesByStatus: Record<string, number>;
    contactSalesTotal: number;
  };
  usage: {
    evidence: PeriodCount;
    reports: PeriodCount;
    packages: PeriodCount;
  };
  topCustomers: TopCustomer[];
  atRisk: {
    rule: string;
    items: AtRiskCustomer[];
    /** The slice bound on `items` — the worst N by reason count. */
    limit: number;
  };
  failedOperations: {
    evidenceHashMismatch: number;
    evidenceVerificationFailed: number;
    reportGenerationFailures: NotMeasured;
  };
};


function formatMoneyCents(cents: number | null | undefined, currency = "EUR") {
  if (cents == null) return null;
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

/**
 * WHAT A SUB-LINE SAYS WHEN IT WAS NOT GIVEN A NUMBER.
 *
 * ADM-P3-010. `formatCount` returns null for a null or NaN input and the tile
 * VALUE renders that as "Not measured" — the page's own contract, stated in its
 * header: it never estimates. Five supporting sub-lines then wrote
 * `${formatCount(x) ?? 0}`, so the same missing figure that made the value
 * honest printed the character 0 underneath it.
 *
 * The worst instance was on the Failed operations tile: "0 hash-mismatch · 0
 * verification FAILED" is a fabricated all-clear about evidence integrity. The
 * branch is latent — the service types these fields as non-nullable — and the
 * condition that reaches it is a web/API deployment skew, which is exactly when
 * an operator is most likely to be reading this page.
 */
const UNMEASURED = "—";

function formatCount(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return null;
  return new Intl.NumberFormat().format(value);
}

/**
 * OA-22 — "this month" is the month SO FAR; "last month" is a WHOLE month.
 * The sub-line says which is which, so 40 against 310 on the 5th is not read
 * as a collapse.
 */
function momSub(period: PeriodCount): string {
  return `${formatCount(period.thisMonth) ?? UNMEASURED} this month to date · ${formatCount(period.lastMonth) ?? UNMEASURED} last month (full month)`;
}


// A metric tile — `value === null` renders an honest "Not measured" using
// the supplied reason. Never estimates.
function MetricTile({
  label,
  value,
  sub,
  notMeasuredReason,
  accent,
  testId,
}: {
  label: string;
  value: string | null;
  sub?: string;
  notMeasuredReason?: string;
  accent?: string;
  testId?: string;
}) {
  const measured = value != null;
  return (
    <Card padding="comfortable" style={{ minWidth: 0 }} data-testid={testId}>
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
      {/*
        A NON-VALUE IS RENDERED AS WORDS, NOT AS A NUMERAL.

        "Not measured" was set at 30px/750 in the same slot as the figures, and
        six of this page's sixteen tiles are non-values — two in the top-line
        row and a whole section of four. The result was that the largest, most
        emphatic text on the Executive Dashboard said "Not measured", six
        times, while "Active customers 2" sat beside it at the same weight.

        The honesty was already right and is untouched: the state is still
        stated, still unestimated, still carries its reason. What changes is
        that a 15px sentence and a 30px numeral no longer read as the same kind
        of thing — which is the point of distinguishing them at all. This is
        the same treatment `.adm-kpi__value[data-state]` applies across the
        rest of the console.
      */}
      <div
        data-state={measured ? undefined : "NOT_MEASURED"}
        style={{
          marginTop: 10,
          fontSize: measured ? 30 : 15,
          lineHeight: measured ? 1.05 : 1.4,
          fontWeight: measured ? 750 : 600,
          letterSpacing: measured ? "-0.02em" : 0,
          color: measured ? accent ?? "var(--ink-primary)" : "var(--ink-muted)",
          overflowWrap: "anywhere",
        }}
      >
        {measured ? value : "Not measured"}
      </div>
      <div
        style={{
          marginTop: 8,
          fontSize: 12.5,
          lineHeight: 1.5,
          color: measured ? "var(--ink-secondary)" : "var(--ink-muted)",
        }}
      >
        {measured
          ? sub ?? ""
          : notMeasuredReason ?? "Not safely derivable from the schema."}
      </div>
    </Card>
  );
}

function planTone(plan: string): BadgeTone {
  const v = plan.toUpperCase();
  if (v === "ENTERPRISE") return "governance";
  if (v === "TEAM") return "info";
  if (v === "PRO") return "verified";
  return "neutral";
}

function billingTone(status: string): BadgeTone {
  const v = status.toUpperCase();
  if (v === "ACTIVE") return "verified";
  if (v === "PAST_DUE") return "risk";
  if (v === "CANCELED") return "neutral";
  return "pending";
}

function ExecutiveDashboardBody() {
  const { addToast } = useToast();
  const [data, setData] = useState<ExecutiveDashboard | null>(null);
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
      const res = await apiFetch(`/v1/admin/executive`);
      setData(res ?? null);
      setFailure(null);
    } catch (err) {
      const classified = classifyAdminReadFailure(
        err,
        ADMIN_FAILURE_COPY["/admin/executive"],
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

  /**
   * ADM-012 — revenue is reported per currency.
   *
   * The headline tiles show the LARGEST currency by volume and say so; the full
   * per-currency breakdown is rendered underneath. Picking one silently, or
   * summing them, is the defect this replaced.
   */
  const primaryRevenue = data?.revenue.allTimeByCurrency[0] ?? null;

  const revenueMetrics = useMemo(() => {
    if (!data) return [];
    return [
      {
        label: primaryRevenue
          ? `Gross revenue (all-time, ${primaryRevenue.currency})`
          : "Gross revenue (all-time)",
        value: primaryRevenue
          ? formatMoneyCents(primaryRevenue.amountCents, primaryRevenue.currency)
          : null,
        sub: `${formatCount(data.revenue.successfulPaymentsAllTime) ?? UNMEASURED} successful payments${
          data.revenue.allTimeByCurrency.length > 1
            ? ` across ${data.revenue.allTimeByCurrency.length} currencies — this tile is ${primaryRevenue?.currency ?? "one currency"} only; every currency is listed below`
            : ""
        }`,
        accent: "var(--ink-primary)",
        testId: "admin-executive-revenue-all-time",
      },
      {
        // OA-22 — month TO DATE, against a COMPLETE last month.
        label: primaryRevenue
          ? `Gross revenue (month to date, ${primaryRevenue.currency})`
          : "Gross revenue (month to date)",
        value: (() => {
          if (!primaryRevenue) return null;
          const row = data.revenue.thisMonthByCurrency.find(
            (r) => r.currency === primaryRevenue.currency,
          );
          return formatMoneyCents(row?.amountCents ?? 0, primaryRevenue.currency);
        })(),
        sub: (() => {
          if (!primaryRevenue) return "—";
          const row = data.revenue.lastMonthByCurrency.find(
            (r) => r.currency === primaryRevenue.currency,
          );
          return `${formatMoneyCents(row?.amountCents ?? 0, primaryRevenue.currency) ?? "—"} last month (full month) · not like-for-like`;
        })(),
        accent: "var(--ink-primary)",
        testId: "admin-executive-revenue-mom",
      },
      {
        label: "Active customers",
        value: formatCount(data.customers.activeCustomers),
        sub: `${formatCount(data.customers.activeBillingWorkspaces) ?? UNMEASURED} live workspaces billing ACTIVE`,
        accent: "var(--ink-primary)",
        testId: "admin-executive-active-customers",
      },
      {
        label: "Enterprise customers",
        value: formatCount(data.customers.enterpriseContracts),
        // ADM-003 — the contract, not a plan string.
        sub: "Customers holding an ACTIVE enterprise contract",
        accent: "var(--ink-primary)",
        testId: "admin-executive-enterprise",
      },
      {
        label: "Leads",
        value: formatCount(
          data.leads.demoRequestsTotal + data.leads.contactSalesTotal
        ),
        sub: `${formatCount(data.leads.demoRequestsTotal) ?? UNMEASURED} demo · ${formatCount(data.leads.contactSalesTotal) ?? UNMEASURED} contact-sales`,
        accent: "var(--ink-primary)",
        testId: "admin-executive-leads",
      },
    ];
  }, [data, primaryRevenue]);

  const usageMetrics = useMemo(() => {
    if (!data) return [];
    /* Computed once, so the tone below and the value cannot disagree about
       whether there is anything to be alarmed about. */
    const failedOperationsCount =
      data.failedOperations.evidenceHashMismatch +
      data.failedOperations.evidenceVerificationFailed;
    return [
      {
        label: "Evidence",
        value: formatCount(data.usage.evidence.thisMonth),
        sub: momSub(data.usage.evidence),
        accent: "var(--ink-primary)",
        testId: "admin-executive-usage-evidence",
      },
      {
        label: "Reports",
        value: formatCount(data.usage.reports.thisMonth),
        sub: momSub(data.usage.reports),
        accent: "var(--ink-primary)",
        testId: "admin-executive-usage-reports",
      },
      {
        label: "Packages",
        value: formatCount(data.usage.packages.thisMonth),
        sub: momSub(data.usage.packages),
        accent: "var(--ink-primary)",
        testId: "admin-executive-usage-packages",
      },
      {
        label: "Failed operations",
        value: formatCount(
          data.failedOperations.evidenceHashMismatch +
            data.failedOperations.evidenceVerificationFailed
        ),
        sub: `${formatCount(data.failedOperations.evidenceHashMismatch) ?? UNMEASURED} hash-mismatch · ${formatCount(data.failedOperations.evidenceVerificationFailed) ?? UNMEASURED} verification FAILED`,
        /*
         * RED IS EARNED BY THE VALUE, NOT BY THE LABEL.
         *
         * This carried `--danger-strong` unconditionally, so "Failed
         * operations 0" — the good state, and the one an operator most wants
         * to be able to trust at a glance — rendered in red. A console that
         * paints zero failures red is a console whose red stops meaning
         * anything, and then the one figure that IS a failure gets missed.
         */
        accent: failedOperationsCount > 0 ? "var(--danger-strong)" : undefined,
        testId: "admin-executive-failed-ops",
      },
    ];
  }, [data]);

  // Honest "Not measured" cards — growth, MRR, ARR. These NEVER carry a value.
  const notMeasuredCards = useMemo(() => {
    if (!data) return [];
    return [
      {
        label: "Growth rate",
        reason: data.revenue.growthRatePct.notMeasured,
        testId: "admin-executive-growth-not-measured",
      },
      {
        label: "MRR",
        reason: data.mrrCents.notMeasured,
        testId: "admin-executive-mrr-not-measured",
      },
      {
        label: "ARR",
        reason: data.arrCents.notMeasured,
        testId: "admin-executive-arr-not-measured",
      },
      {
        label: "Renewal risk",
        reason: data.renewalRiskCents.notMeasured,
        testId: "admin-executive-renewal-risk-not-measured",
      },
    ];
  }, [data]);

  const topColumns: DataTableColumn<TopCustomer>[] = [
    {
      key: "name",
      header: "Customer",
      render: (r) => (
        <span style={{ fontWeight: 650, overflowWrap: "anywhere" }}>
          {r.name}
        </span>
      ),
    },
    {
      key: "plan",
      header: "Plan",
      render: (r) => <Badge tone={planTone(r.plan)}>{planLabel(r.plan)}</Badge>,
    },
    {
      key: "billingStatus",
      header: "Billing",
      render: (r) => <Badge tone={billingTone(r.billingStatus)}>{r.billingStatus}</Badge>,
    },
    {
      key: "evidenceCount",
      header: "Evidence",
      align: "right",
      nowrap: true,
      render: (r) => (
        <span style={{ fontWeight: 600 }}>{formatCount(r.evidenceCount)}</span>
      ),
    },
  ];

  const atRiskColumns: DataTableColumn<AtRiskCustomer>[] = [
    {
      key: "name",
      header: "Customer",
      render: (r) => (
        <span style={{ fontWeight: 650, overflowWrap: "anywhere" }}>
          {r.name}
        </span>
      ),
    },
    {
      key: "plan",
      header: "Plan",
      render: (r) => <Badge tone={planTone(r.plan)}>{planLabel(r.plan)}</Badge>,
    },
    {
      key: "billingStatus",
      header: "Billing",
      render: (r) => <Badge tone={billingTone(r.billingStatus)}>{r.billingStatus}</Badge>,
    },
    {
      key: "reasons",
      header: "Why at risk",
      render: (r) => (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {r.reasons.map((reason) => (
            <Badge key={reason} tone="risk" subtle>
              {reason}
            </Badge>
          ))}
        </div>
      ),
    },
  ];

  return (
    <PageShell width="full" data-testid="admin-executive">
      <PageHeader
        eyebrow="Platform admin"
        title="Executive Dashboard"
        subtitle="Read-only, honest platform KPIs. Gross revenue, customers, leads and usage are read live from real records. Growth rate, MRR, ARR and renewal-risk that are not safely derivable from the schema are shown as “Not measured” — never estimated."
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
            {Array.from({ length: 5 }).map((_, i) => (
              <Card
                key={i}
                padding="comfortable"
                data-testid="admin-executive-loading-tile"
              >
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
              title={ADMIN_EMPTY_COPY["/admin/executive"].title}
              purpose={ADMIN_EMPTY_COPY["/admin/executive"].body}
              data-testid="admin-executive-empty"
            />
          </Card>
        </PageSection>
      ) : (
        <>
          <PageSection
            title="Top-line KPIs"
            description="Revenue, customers and leads — every value read live from real records."
          >
            <div
              data-testid="admin-executive-kpi-grid"
              style={{
                display: "grid",
                gap: 16,
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              }}
            >
              {revenueMetrics.map((m) => (
                <MetricTile
                  key={m.label}
                  label={m.label}
                  value={m.value}
                  sub={m.sub}
                  accent={m.accent}
                  testId={m.testId}
                />
              ))}
            </div>
          </PageSection>

          {/*
            OA-22 — EVERY CURRENCY, NOT THE LARGEST ONE.
            The tiles above show one currency; the comment beside them promised
            "the full per-currency breakdown is rendered underneath" and nothing
            was. A platform taking EUR and USD showed its EUR and no trace of
            the USD. One row per currency, each in its own denomination; no
            total across them, because no conversion rate exists here.
          */}
          <PageSection
            title="Gross revenue by currency"
            description="Succeeded payments, one row per currency. No exchange rate is applied and no cross-currency total is shown: this platform has no documented conversion."
          >
            {(() => {
              const rows = revenueRowsByCurrency(data.revenue);
              if (rows.length === 0) {
                return (
                  <Card variant="empty" padding="none">
                    <EmptyState variant="inline"
                      framed
                      title="No payments recorded"
                      purpose="No succeeded payment exists in any currency. This is a real zero."
                      data-testid="admin-executive-revenue-currency-empty"
                    />
                  </Card>
                );
              }
              return (
                <>
                  <DataTable
                    ariaLabel="Gross revenue by currency"
                    columns={[
                      {
                        key: "currency",
                        header: "Currency",
                        render: (r) => <span style={{ fontWeight: 650 }}>{r.currency}</span>,
                      },
                      {
                        key: "allTime",
                        header: "All time",
                        align: "right",
                        nowrap: true,
                        render: (r) => (
                          <span>
                            {formatMoneyCents(r.allTimeCents, r.currency) ?? UNMEASURED}
                            <span style={{ display: "block", fontSize: 12, color: "var(--ink-muted)" }}>
                              {formatCount(r.allTimePayments) ?? UNMEASURED}{" "}
                              {r.allTimePayments === 1 ? "payment" : "payments"}
                            </span>
                          </span>
                        ),
                      },
                      {
                        key: "thisMonth",
                        header: "Month to date",
                        align: "right",
                        nowrap: true,
                        render: (r) => formatMoneyCents(r.thisMonthCents, r.currency) ?? UNMEASURED,
                      },
                      {
                        key: "lastMonth",
                        header: "Last month (full)",
                        align: "right",
                        nowrap: true,
                        render: (r) => formatMoneyCents(r.lastMonthCents, r.currency) ?? UNMEASURED,
                      },
                    ]}
                    rows={rows}
                    getRowId={(r) => r.currency}
                  />
                  <p
                    data-testid="admin-executive-period-note"
                    style={{ marginTop: 10, fontSize: 12.5, color: "var(--ink-muted)" }}
                  >
                    {describeComparisonWindows(data.periods)}
                  </p>
                </>
              );
            })()}
          </PageSection>

          <PageSection
            title="Usage — month to date vs last full month"
            description={`Evidence, reports and verification packages by real createdAt / generatedAtUtc, plus failed operations. ${describeComparisonWindows(data.periods)}`}
          >
            <div
              style={{
                display: "grid",
                gap: 16,
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              }}
            >
              {usageMetrics.map((m) => (
                <MetricTile
                  key={m.label}
                  label={m.label}
                  value={m.value}
                  sub={m.sub}
                  accent={m.accent}
                  testId={m.testId}
                />
              ))}
            </div>
          </PageSection>

          <PageSection
            title="Not measured — honestly"
            description="These are NOT computable from the current schema. They are shown as “Not measured” with the reason — they are never fabricated or estimated."
          >
            {/*
              A LIST, NOT FOUR TILES.

              These four are STRUCTURALLY unmeasurable — the schema carries no
              billed-amount column and no renewal-opportunity model, so none of
              them can ever become a number. As four 210px metric tiles they
              occupied a whole screen band at the same visual weight as the
              revenue and customer figures above, which inverts what the page
              is for: an executive dashboard whose most prominent section is a
              list of things it cannot tell you.

              Every reason is preserved verbatim and each keeps its own test id,
              because "we do not fabricate this, and here is why" is a claim
              this page should keep making. It simply does not need four cards
              to make it.
            */}
            <AdmCard pad="compact" data-testid="admin-executive-not-measured-grid">
              <AdmFacts
                items={notMeasuredCards.map((c) => ({
                  key: c.label,
                  label: c.label,
                  value: (
                    <span data-testid={c.testId}>
                      <strong style={{ fontWeight: 650, color: "var(--ink-muted)" }}>
                        Not measured
                      </strong>
                      {c.reason ? (
                        <span
                          className="adm-secondary"
                          style={{ fontSize: 12.5, marginInlineStart: 8 }}
                        >
                          {c.reason}
                        </span>
                      ) : null}
                    </span>
                  ),
                }))}
              />
            </AdmCard>
          </PageSection>

          <PageSection
            title="Top customers by usage"
            description="Top workspaces ranked by live evidence count (real join via evidence teamId)."
          >
            <DataTable
              columns={topColumns}
              rows={data.topCustomers}
              getRowId={(r) => r.teamId}
              ariaLabel="Top customers by usage"
              emptyState={
                <EmptyState variant="inline"
                  title="No customer usage yet"
                  purpose="Once teams accumulate evidence, the highest-usage customers appear here."
                  data-testid="admin-executive-top-empty"
                />
              }
            />
          </PageSection>

          <PageSection
            title="At-risk customers"
            description={data.atRisk.rule}
          >
            <DataTable
              columns={atRiskColumns}
              rows={data.atRisk.items}
              getRowId={(r) => r.teamId}
              ariaLabel="At-risk customers"
              emptyState={
                <EmptyState variant="inline"
                  title="No at-risk customers"
                  purpose="No team currently matches the at-risk rule (PAST_DUE billing, unresolved SSO outage, or a recent failed payment)."
                  data-testid="admin-executive-at-risk-empty"
                />
              }
            />
            {/* The worst N by reason count. "No at-risk customers" and "none
                in the worst 25" are the same screen otherwise. */}
            <ResultCount
              shown={data.atRisk.items.length}
              cap={data.atRisk.limit}
              noun="at-risk customer"
              data-testid="admin-executive-at-risk-count"
            />
          </PageSection>
        </>
      )}
    </PageShell>
  );
}

export default function AdminExecutivePage() {
  return (
    <PageRouteGate routeId="platform.executive">
      <ExecutiveDashboardBody />
    </PageRouteGate>
  );
}
