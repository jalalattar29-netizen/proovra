"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../../../providers";
import { apiFetch } from "../../../../lib/api";
import { formatUserDate } from "../../../../lib/date";
import { Skeleton } from "../../../../components/ui";
import { Button } from "../../../../components/ui/Button";
import { Card } from "../../../../components/ui/Card";
import { EmptyState } from "../../../../components/ui/EmptyState";
import DashboardShell from "../../../../components/dashboard/DashboardShell";
import { dashboardStyles } from "../../../../components/dashboard/styles";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { SurfaceGate } from "../../../../components/surface/SurfaceGate";

/** A null limit is no enforced limit: the page shows the count alone. */
interface Quotas {
  analyses: { limit: number | null; used: number; remaining: number | null; resetDate: string };
  batchJobs: { limit: number | null; used: number; remaining: number | null };
  apiKeys: { limit: number | null; used: number; remaining: number | null };
  /** Null limit: nothing bounds the workspace as a whole. */
  teamMembers: { limit: number | null; used: number; remaining: number | null };
}

interface UsageStats {
  dailyAnalyses: { today: number; thisWeek: number; thisMonth: number };
  /**
   * Free audit B6-F-49 — a legacy analytics figure multiplied by a fixed list
   * rate. Nothing is billed per analysis: the API now says so with
   * `costBasis: "ILLUSTRATIVE_LIST_RATE_ESTIMATE"` and `costIsCharged: false`
   * (an older API sends neither; the figure meant the same then). Optional so
   * a response without it renders no currency at all.
   */
  costBreakdown?: {
    totalCost: number;
    thisMonth: number;
    averagePerAnalysis: number;
  };
  costBasis?: string;
  costIsCharged?: boolean;
  topEvidenceTypes: Record<string, number>;
  activeApiKeys: number;
  activeBatches: number;
}

function quotaCard(q: { limit: number | null; used: number; remaining: number | null }) {
  return q.limit === null
    ? { value: String(q.used), sub: "No enforced limit" }
    : { value: `${q.used} / ${q.limit}`, sub: `${q.remaining ?? 0} remaining` };
}

type LoadState = "ok" | "failed" | "not_included" | "forbidden";

/**
 * PRA-B-12 — `apiFetch` raises an ApiError carrying `.code` for the API's
 * nested `{error:{code}}` refusal (enterprise.routes.ts PROFESSIONAL_SURFACES_REFUSAL).
 */
function classifyLoadFailure(err: unknown): Exclude<LoadState, "ok"> {
  const code = err && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
  if (code === "ENTITLEMENT_REQUIRED") return "not_included";
  if (code === "FORBIDDEN") return "forbidden";
  return "failed";
}

/**
 * The page-level state. A plan or role refusal on EITHER read decides the page
 * (both reads sit behind the same guard, so a refusal is never partial in
 * truth). Both reads failing is a page failure; one failing is "partial".
 */
function combinedPageState(
  quotasState: LoadState,
  statsState: LoadState,
): "ok" | "partial" | "failed" | "not_included" | "forbidden" {
  if (quotasState === "not_included" || statsState === "not_included") return "not_included";
  if (quotasState === "forbidden" || statsState === "forbidden") return "forbidden";
  if (quotasState === "failed" && statsState === "failed") return "failed";
  if (quotasState === "failed" || statsState === "failed") return "partial";
  return "ok";
}

function safePercent(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
}

// Phase 38.14 — wrap in canonical PageRouteGate.
// F-21 — and in the surface gate: the PROFESSIONAL tier rule was keyed to the
// retired /dashboard/quotas URL, so a Free account loaded this page.
export default function QuotasPage() {
  return (
    <SurfaceGate>
      <PageRouteGate routeId="dashboard.quotas">
        <QuotasPageInner />
      </PageRouteGate>
    </SurfaceGate>
  );
}

function QuotasPageInner() {
  const expansionCopy = useExpansionCopy();
  const { user } = useAuth();

  const [quotas, setQuotas] = useState<Quotas | null>(null);
  const [stats, setStats] = useState<UsageStats | null>(null);
  const [loading, setLoading] = useState(true);
  /**
   * PRA-B-12 — each of the two reads has its own outcome, stated on the page
   * (never only in a transient toast):
   *   - not_included: the API refused with ENTITLEMENT_REQUIRED — this
   *     workspace's plan lacks the surface. No retry can change that, so none
   *     is offered. A platform admin gets this too: the API grants admins no
   *     paid entitlement, and the page shows the plan's truth.
   *   - forbidden: a role refusal (FORBIDDEN) — not a plan answer.
   *   - failed: anything else (5xx, a lost answer) — with a working retry.
   * When one read succeeds and the other fails, what loaded is shown and the
   * part that did not is marked.
   */
  const [quotasState, setQuotasState] = useState<LoadState>("ok");
  const [statsState, setStatsState] = useState<LoadState>("ok");
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // The identity is part of the query key: a signed-in identity change must
  // refetch, and the previous identity's response must never land in the new
  // one's view.
  const userId = user?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      const [quotasResult, statsResult] = await Promise.allSettled([
        apiFetch("/v1/quotas"),
        apiFetch("/v1/usage-stats"),
      ]);
      if (cancelled) return;
      if (quotasResult.status === "fulfilled") {
        setQuotas(quotasResult.value?.data ?? null);
        setQuotasState("ok");
      } else {
        setQuotas(null);
        setQuotasState(classifyLoadFailure(quotasResult.reason));
      }
      if (statsResult.status === "fulfilled") {
        setStats(statsResult.value?.data ?? null);
        setStatsState("ok");
      } else {
        setStats(null);
        setStatsState(classifyLoadFailure(statsResult.reason));
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, attempt]);

  const pageState = combinedPageState(quotasState, statsState);

  const quotaCards = useMemo(() => {
    if (!quotas) return [];

    return [
      {
        label: "Analysis Calls",
        ...quotaCard(quotas.analyses),
        color: "var(--app-ink-heading)",
      },
      {
        // PRA-B-13 — the one per-person figure: the caller's own jobs in this workspace.
        label: "Your Batch Jobs",
        ...quotaCard(quotas.batchJobs),
        color: "var(--app-ink-heading)",
      },
      {
        label: "API Keys",
        ...quotaCard(quotas.apiKeys),
        color: "var(--app-ink-heading)",
      },
      {
        label: "Team Members",
        value:
          quotas.teamMembers.limit === null
            ? String(quotas.teamMembers.used)
            : `${quotas.teamMembers.used} / ${quotas.teamMembers.limit}`,
        sub:
          quotas.teamMembers.limit === null
            ? "No workspace-wide limit"
            : `${quotas.teamMembers.remaining} remaining`,
        color: "var(--app-ink-heading)",
      },
    ];
  }, [quotas]);

  const usageCards = useMemo(() => {
    if (!stats) return [];

    return [
      {
        label: "Today",
        value: stats.dailyAnalyses.today,
        sub: "Analyses processed today",
        color: "var(--app-ink-heading)",
      },
      {
        label: "This Week",
        value: stats.dailyAnalyses.thisWeek,
        sub: "Analyses processed this week",
        color: "var(--app-ink-heading)",
      },
      {
        label: "This Month",
        value: stats.dailyAnalyses.thisMonth,
        sub: "Analyses processed this month",
        color: "var(--app-ink-heading)",
      },
      ...(stats.costBreakdown
        ? [
            {
              label: "Illustrative list rate",
              value: `${stats.costBreakdown.averagePerAnalysis.toFixed(4)}`,
              sub: "Per analysis, an estimate. Not a charge",
              color: "var(--app-ink-heading)",
            },
          ]
        : []),
    ];
  }, [stats]);

  const renderQuotaBar = (
    label: string,
    used: number,
    limit: number,
    remaining: number
  ) => {
    const percent = safePercent(used, limit);

    const gradient =
      percent >= 90
        ? "var(--error)"
        : percent >= 70
        ? "var(--warning)"
        : "var(--accent-500)";

    return (
      <div className="dashboard-quotas-bar-row">
        <div className="dashboard-quotas-bar-top">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="dashboard-quotas-bar-label">{expansionCopy.text(label)}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="dashboard-quotas-bar-meta">
            {used}{expansionCopy.text(" / ")}{limit}{expansionCopy.text(" used · ")}{remaining}{expansionCopy.text(" remaining")}</span>
        </div>

        <div
          style={{
            width: "100%",
            height: 10,
            borderRadius: 999,
            background: "var(--surface-muted)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${percent}%`,
              height: "100%",
              background: gradient,
              borderRadius: 999,
              transition: "width 220ms ease",
            }}
          />
        </div>

        <div className="dashboard-quotas-bar-percent">{percent}{expansionCopy.text("% used")}</div>
      </div>
    );
  };

  return (
    <DashboardShell
      eyebrow={expansionCopy.text("Usage & Quotas")}
      /*
        PRA-B-13 — `/v1/quotas` and `/v1/usage-stats` answer for the WORKSPACE
        this request proved (enterprise.routes.ts getRealQuotas /
        getRealUsageStats): AI operations, record types, API keys and seats are
        the workspace's, everyone's activity in it included. Only the batch-job
        figures are the signed-in person's own jobs in this workspace. The copy
        said "your own … this account", which a Team member read as their own
        usage. It is still not a platform-wide view.
      */
      title={expansionCopy.text("Monitor this workspace's usage and")}
      highlight={expansionCopy.text("current limits.")}
      description={
        expansionCopy.text(<>{expansionCopy.text("Analysis activity, illustrative cost estimates and limits for the workspace you are working in, counting everyone's activity in it. Batch job figures are your own jobs in this workspace. It is not a platform-wide view.")}</>)
      }
    >
      <style jsx global>{`
        .dashboard-quotas-page {
          display: grid;
          gap: 16px;
        }

        .dashboard-quotas-page .dashboard-quotas-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
          gap: 16px;
        }

        .dashboard-quotas-page .dashboard-quotas-grid-wide {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
          gap: 16px;
        }

        .dashboard-quotas-page .dashboard-quotas-metric-label {
          font-size: 13px;
          color: var(--app-ink-secondary);
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-quotas-page .dashboard-quotas-metric-value-lg {
          font-size: 34px;
          font-weight: 800;
          margin-top: 8px;
          line-height: 1;
          letter-spacing: -0.04em;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-quotas-page .dashboard-quotas-metric-value-md {
          font-size: 28px;
          font-weight: 800;
          margin-top: 8px;
          line-height: 1.15;
          letter-spacing: -0.04em;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-quotas-page .dashboard-quotas-metric-sub {
          font-size: 12px;
          color: var(--app-ink-secondary);
          margin-top: 8px;
          line-height: 1.5;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-quotas-page .dashboard-quotas-card-title {
          font-size: 1.08rem;
          font-weight: 600;
          letter-spacing: -0.02em;
          color: var(--app-ink-heading);
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-quotas-page .dashboard-quotas-soft-grid {
          display: grid;
          gap: 14px;
          grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
          margin-top: 18px;
        }

        .dashboard-quotas-page .dashboard-quotas-bar-stack {
          display: grid;
          gap: 22px;
          margin-top: 18px;
        }

        .dashboard-quotas-page .dashboard-quotas-bar-row {
          display: grid;
          gap: 8px;
          min-width: 0;
        }

        .dashboard-quotas-page .dashboard-quotas-bar-top {
          display: flex;
          justify-content: space-between;
          gap: 12px;
          align-items: center;
          flex-wrap: wrap;
        }

        .dashboard-quotas-page .dashboard-quotas-bar-label {
          color: var(--app-ink-heading);
          font-weight: 700;
          font-size: 13px;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-quotas-page .dashboard-quotas-bar-meta,
        .dashboard-quotas-page .dashboard-quotas-bar-percent {
          font-size: 12px;
          color: var(--app-ink-secondary);
          line-height: 1.5;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-quotas-page .dashboard-quotas-reset-row {
          padding-top: 16px;
          border-top: 1px solid var(--border-default);
          font-size: 13px;
          color: var(--app-ink-secondary);
          line-height: 1.6;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        @media (max-width: 760px) {
          .dashboard-quotas-page .dashboard-quotas-soft-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>

      <div className="dashboard-quotas-page">
        {loading ? (
          <Card
            padding="none"
          >
            <div className="p-6">
              <Skeleton width="100%" height="280px" />
            </div>
          </Card>
        ) : pageState === "not_included" || pageState === "forbidden" || pageState === "failed" ? (
          <Card padding="none">
            <div className="p-6" data-quotas-load-state={pageState}>
              {expansionCopy.text(pageState === "not_included" ? (
                <EmptyState
                  title={expansionCopy.text("Quotas & usage is not included")}
                  purpose="Quotas & usage is not part of this workspace's plan."
                />
              ) : pageState === "forbidden" ? (
                <EmptyState
                  title={expansionCopy.text("Quotas & usage is not available to your role")}
                  purpose="Your role in this workspace cannot open quotas and usage. Ask a workspace admin if you need it."
                />
              ) : (
                <EmptyState
                  title={expansionCopy.text("Usage could not be loaded")}
                  purpose="This is not an empty page — the figures could not be read just now."
                  action={
                    <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="secondary" onClick={retry}>{expansionCopy.text("Try again")}</Button>
                  }
                />
              ))}
            </div>
          </Card>
        ) : (
          <>
            {expansionCopy.text(pageState === "partial" ? (
              <Card padding="none">
                <div className="p-6" data-quotas-load-state="partial" data-quotas-failed-part={quotasState === "failed" ? "quotas" : "usage"}>
                  <EmptyState
                    variant="inline"
                    title={expansionCopy.text(quotasState === "failed" ? "Limits could not be loaded" : "Usage activity could not be loaded")}
                    purpose={
                      quotasState === "failed"
                        ? "The usage activity below loaded; the limits and quota figures could not be read just now."
                        : "The limits below loaded; the usage activity, cost estimate and record types could not be read just now."
                    }
                    action={
                      <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="secondary" onClick={retry}>{expansionCopy.text("Try again")}</Button>
                    }
                  />
                </div>
              </Card>
            ) : null)}
            {usageCards.length > 0 && (
              <div className="dashboard-quotas-grid">
                {usageCards.map((item) => (
                  <Card
                    key={item.label}
                    padding="none"
                  >
                    <div className="p-6">
                      <div className="dashboard-quotas-metric-label">
                        {expansionCopy.text(item.label)}
                      </div>
                      <div
                        className="dashboard-quotas-metric-value-lg"
                        style={{ color: item.color }}
                      >
                        {item.value}
                      </div>
                      <div className="dashboard-quotas-metric-sub">{item.sub}</div>
                    </div>
                  </Card>
                ))}
              </div>
            )}

            {quotaCards.length > 0 && (
              <div className="dashboard-quotas-grid">
                {quotaCards.map((item) => (
                  <Card
                    key={item.label}
                    padding="none"
                  >
                    <div className="p-6">
                      <div className="dashboard-quotas-metric-label">
                        {expansionCopy.text(item.label)}
                      </div>
                      <div
                        className="dashboard-quotas-metric-value-md"
                        style={{ color: item.color }}
                      >
                        {item.value}
                      </div>
                      <div className="dashboard-quotas-metric-sub">{item.sub}</div>
                    </div>
                  </Card>
                ))}
              </div>
            )}

            {expansionCopy.text(quotas && (
              <Card
                padding="none"
              >
                <div className="p-6 md:p-7">
                  <div className="dashboard-quotas-card-title">{expansionCopy.text("Current Quotas")}</div>
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13, opacity: 0.8, marginTop: 4 }} data-testid="quotas-indicative-note">{expansionCopy.text("Team members follow your plan or contract. The other figures are indicative: Billing shows what your plan includes.")}</p>

                  <div className="dashboard-quotas-bar-stack">
                    {expansionCopy.text(quotas.analyses.limit === null ? null : renderQuotaBar(
                      "Analysis API Calls",
                      quotas.analyses.used,
                      quotas.analyses.limit,
                      quotas.analyses.remaining ?? 0
                    ))}

                    {expansionCopy.text(quotas.batchJobs.limit === null ? null : renderQuotaBar(
                      "Your Batch Jobs",
                      quotas.batchJobs.used,
                      quotas.batchJobs.limit,
                      quotas.batchJobs.remaining ?? 0
                    ))}

                    {expansionCopy.text(quotas.apiKeys.limit === null ? null : renderQuotaBar(
                      "API Keys",
                      quotas.apiKeys.used,
                      quotas.apiKeys.limit,
                      quotas.apiKeys.remaining ?? 0
                    ))}

                    {expansionCopy.text(quotas.teamMembers.limit === null ? null : renderQuotaBar(
                      "Team Members",
                      quotas.teamMembers.used,
                      quotas.teamMembers.limit,
                      quotas.teamMembers.remaining ?? 0
                    ))}

                    <div className="dashboard-quotas-reset-row">{expansionCopy.text("Quotas reset on")}{expansionCopy.text(" ")}
                      <strong style={{ color: "var(--app-ink-heading)" }}>
                        {formatUserDate(quotas.analyses.resetDate)}
                      </strong>
                    </div>
                  </div>
                </div>
              </Card>
            ))}

            {expansionCopy.text(stats && (
              <div className="dashboard-quotas-grid-wide">
                {expansionCopy.text(stats.costBreakdown ? (
                <Card
                  padding="none"
                >
                  <div className="p-6 md:p-7" data-quotas-cost-estimate={stats.costBasis ?? "ILLUSTRATIVE_LIST_RATE_ESTIMATE"}>
                    <div className="dashboard-quotas-card-title">{expansionCopy.text("Illustrative cost estimate")}</div>
                    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 12, color: "var(--app-ink-secondary)", margin: "0 0 12px" }}>{expansionCopy.text("An illustrative estimate at a fixed list rate. It is not a charge: nothing is billed per analysis.")}</p>

                    <div className="dashboard-quotas-soft-grid">
                      <div
                        style={{
                          ...dashboardStyles.softCard,
                          padding: 16,
                          borderRadius: 18,
                        }}
                      >
                        <div
                          style={{ fontSize: 12, color: "var(--app-ink-secondary)" }}
                        >{expansionCopy.text("Estimated total (list rate)")}</div>
                        <div
                          className="dashboard-quotas-metric-value-lg"
                          style={{ color: "var(--app-ink-heading)", marginTop: 6, fontSize: 30 }}
                        >{expansionCopy.text("$")}{expansionCopy.text(stats.costBreakdown.totalCost.toFixed(2))}
                        </div>
                      </div>

                      <div
                        style={{
                          ...dashboardStyles.softCard,
                          padding: 16,
                          borderRadius: 18,
                        }}
                      >
                        <div
                          style={{ fontSize: 12, color: "var(--app-ink-secondary)" }}
                        >{expansionCopy.text("Estimated this month (list rate)")}</div>
                        <div
                          className="dashboard-quotas-metric-value-lg"
                          style={{ color: "var(--app-ink-heading)", marginTop: 6, fontSize: 30 }}
                        >{expansionCopy.text("$")}{expansionCopy.text(stats.costBreakdown.thisMonth.toFixed(2))}
                        </div>
                      </div>
                    </div>
                  </div>
                </Card>
                ) : null)}

                <Card
                  padding="none"
                >
                  <div className="p-6 md:p-7">
                    <div className="dashboard-quotas-card-title">{expansionCopy.text("Active Services")}</div>

                    <div className="dashboard-quotas-soft-grid">
                      <div
                        style={{
                          ...dashboardStyles.softCard,
                          padding: 16,
                          borderRadius: 18,
                        }}
                      >
                        <div
                          style={{ fontSize: 12, color: "var(--app-ink-secondary)" }}
                        >{expansionCopy.text("Active API Keys")}</div>
                        <div
                          className="dashboard-quotas-metric-value-lg"
                          style={{ color: "var(--app-ink-heading)", marginTop: 6, fontSize: 30 }}
                        >
                          {stats.activeApiKeys}
                        </div>
                      </div>

                      <div
                        style={{
                          ...dashboardStyles.softCard,
                          padding: 16,
                          borderRadius: 18,
                        }}
                      >
                        <div
                          style={{ fontSize: 12, color: "var(--app-ink-secondary)" }}
                        >{expansionCopy.text("Your Active Batch Jobs")}</div>
                        <div
                          className="dashboard-quotas-metric-value-lg"
                          style={{ color: "var(--app-ink-heading)", marginTop: 6, fontSize: 30 }}
                        >
                          {stats.activeBatches}
                        </div>
                      </div>
                    </div>
                  </div>
                </Card>
              </div>
            ))}

            {expansionCopy.text(stats && Object.keys(stats.topEvidenceTypes).length > 0 && (
              <Card
                padding="none"
              >
                <div className="p-6 md:p-7">
                  <div className="dashboard-quotas-card-title">{expansionCopy.text("Evidence Types Analyzed")}</div>

                  <div
                    className="dashboard-quotas-soft-grid"
                    style={{ marginTop: 18 }}
                  >
                    {expansionCopy.text(Object.entries(stats.topEvidenceTypes).map(([type, count]) => (
                      <div
                        key={type}
                        style={{
                          ...dashboardStyles.softCard,
                          borderRadius: 18,
                          padding: 16,
                          textAlign: "center",
                        }}
                      >
                        <div
                          className="dashboard-quotas-metric-value-lg"
                          style={{ fontSize: 30, color: "var(--app-ink-heading)" }}
                        >
                          {count}
                        </div>
                        <div
                          style={{
                            fontSize: 13,
                            color: "var(--app-ink-secondary)",
                            marginTop: 6,
                            overflowWrap: "anywhere",
                            wordBreak: "break-word",
                          }}
                        >
                          {type}
                        </div>
                      </div>
                    )))}
                  </div>
                </div>
              </Card>
            ))}
          </>
        )}
      </div>
    </DashboardShell>
  );
}