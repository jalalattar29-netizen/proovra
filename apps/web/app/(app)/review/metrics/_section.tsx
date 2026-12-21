"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

/**
 * PROOVRA Phase 2A — Reviewer metrics, now Monitoring → Metrics (stage D,
 * T-078). `/review/metrics` redirects to `/reviewer-ops/sla?section=metrics`.
 *
 * Bounded team-wide metric ribbon. Per-reviewer metrics surface on
 * the workspace ribbon; this page is the supervisor/ops view of
 * aggregate throughput + accuracy.
 *
 * PHASE 4 hardening — Phase 0 identified that this page stuck on
 * "Loading metrics…" forever when the backend returned a 403 (catch
 * was absent and metrics stayed null). It also failed to distinguish
 * EMPTY (all-zero metrics, e.g. workspace has no activity) from a
 * generic failure.
 *
 * The page now models four bounded states and never leaks any data
 * when the user is FORBIDDEN:
 *
 *   - LOADING  — initial fetch in flight.
 *   - FORBIDDEN — 403 NOT_PERMITTED. Render explanation panel only.
 *   - ERROR    — network error / 500 / parse error. Retry control.
 *   - READY    — 200 response. May be EMPTY (all-zero) — surfaced via
 *                an empty-state line above the metric grid.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { formatUserDateTime } from "../../../../lib/date";
import { useActiveSpaceId } from "../../../../lib/platform-context";
import { fetchReviewerMetrics } from "../../../../lib/reviewer-workspace/reviewer-api";
import { inboxHref } from "../../../../lib/reviewer-workspace/inbox-views";
import { monitoringHref } from "../../../../lib/reviewer-workspace/monitoring-sections";
import { CanonicalActionButton } from "../../../../components/external-review/CanonicalActionButton";

/**
 * T-056 (stage C) — rates are per review and null when there is nothing to
 * divide by; null renders "No data", never 0 % or "0s".
 */
import { formatMetricDuration, formatMetricPct } from "../../../../lib/reviewer-workspace/metric-format";
import type { ReviewerMetricsSamples } from "../../../../lib/reviewer-workspace/reviewer-api";
import { MonitoringCard } from "../../../../components/reviewer-experience/MonitoringCard";
import { MONITORING_CARD_IDENTITY as ID } from "../../../../lib/reviewer-workspace/monitoring-card-identity";

type Metrics = {
  throughput7d: number;
  approvalRate7dPct: number | null;
  escalationRate7dPct: number | null;
  disagreementRate7dPct: number | null;
  qcFailureRate7dPct: number | null;
  avgReviewDurationMs7d: number | null;
  samples?: ReviewerMetricsSamples;
};

type FetchState =
  | { kind: "LOADING" }
  | { kind: "FORBIDDEN" }
  | { kind: "ERROR" }
  | { kind: "READY"; metrics: Metrics };

// A metric response is considered EMPTY when every numeric / pct
// metric is exactly zero. This matches "no reviewer activity in the
// last 7 days for this workspace" rather than a 403 (which is
// modelled as FORBIDDEN, never a fake empty grid).
function isMetricsEmpty(m: Metrics): boolean {
  const none = (v: number | null) => v === null || v === 0;
  return (
    m.throughput7d === 0 &&
    none(m.approvalRate7dPct) &&
    none(m.escalationRate7dPct) &&
    none(m.disagreementRate7dPct) &&
    none(m.qcFailureRate7dPct) &&
    none(m.avgReviewDurationMs7d)
  );
}

/** Monitoring → Metrics (gated by the Monitoring page on `workspace.review_metrics`). */
export function MetricsSection() {
  const expansionCopy = useExpansionCopy();
  const teamId = useActiveSpaceId();
  const [state, setState] = useState<FetchState>({ kind: "LOADING" });
  const [loadedAt, setLoadedAt] = useState<string | null>(null);

  // `isStale` lets the effect below discard a response that arrived after the
  // workspace changed (or the page unmounted) — without it, a slow request for
  // the PREVIOUS workspace would paint its metrics under the new one.
  const load = useCallback(async (isStale?: () => boolean) => {
    // Closure 2026-11-29 (UX-12) — no workspace yet = the context is loading.
    if (!teamId) return;
    setState({ kind: "LOADING" });
    try {
      const m = await fetchReviewerMetrics(teamId);
      if (isStale?.()) return;
      setState({ kind: "READY", metrics: m });
      setLoadedAt(new Date().toISOString());
    } catch (err) {
      // Structured warn — silent failure is forbidden.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const status = (err as any)?.statusCode ?? 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const code = ((err as any)?.code ?? "UNKNOWN") as string;
      // eslint-disable-next-line no-console
      console.warn("[reviewer-workspace] metrics fetch failed", {
        status,
        code,
      });
      if (isStale?.()) return;
      if (status === 403 || code === "NOT_PERMITTED" || code === "FORBIDDEN") {
        setState({ kind: "FORBIDDEN" });
      } else {
        setState({ kind: "ERROR" });
      }
    }
  }, [teamId]);

  useEffect(() => {
    let cancelled = false;
    void load(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [load]);

  if (!teamId) {
    return (
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" className="app-field-help" data-workspace-loading>{expansionCopy.text("Loading workspace…")}</p>
    );
  }

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="review-monitoring-section"
      data-reviewer-metrics-page
      data-reviewer-metrics-state={state.kind}
      data-monitoring-section-body="metrics"
    >
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-help" data-reviewer-metrics-scope>{expansionCopy.text("Workspace-wide reviewer activity over the last 7 days · updated")}{expansionCopy.text(" ")}
        {expansionCopy.text(loadedAt ? formatUserDateTime(loadedAt) : "when loaded")}{expansionCopy.text(". Operational figures, not statements about the evidence.")}</p>
      {expansionCopy.text(state.kind === "LOADING" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" className="app-field-help" data-reviewer-metrics-loading>{expansionCopy.text("Loading reviewer metrics…")}</p>
      ) : null)}

      {expansionCopy.text(state.kind === "FORBIDDEN" ? (
        <section className="app-panel" data-reviewer-metrics-forbidden>
          <div className="app-panel__body">{expansionCopy.text("You do not have permission to view team-wide reviewer metrics. Ask a workspace administrator or supervisor.")}</div>
        </section>
      ) : null)}

      {expansionCopy.text(state.kind === "ERROR" ? (
        <section className="app-panel" data-reviewer-metrics-error>
          <div
            className="app-panel__body"
            style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}
          >
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" className="app-field-error" style={{ margin: 0, flex: "1 1 220px", minWidth: 0 }}>{expansionCopy.text("Could not load reviewer metrics — please retry.")}</p>
            <CanonicalActionButton
              variant="secondary"
              data-reviewer-metrics-retry
              onClick={() => void load()}
            >{expansionCopy.text("Retry")}</CanonicalActionButton>
          </div>
        </section>
      ) : null)}

      {expansionCopy.text(state.kind === "READY" ? (
        <>
          {expansionCopy.text(isMetricsEmpty(state.metrics) ? (
            <section className="app-panel" data-reviewer-metrics-empty>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-panel__body app-field-help" style={{ margin: 0 }}>{expansionCopy.text("No reviewer activity in the last 7 days. Rates appear once reviews are decided.")}{expansionCopy.text(" ")}
              <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href={inboxHref("UNASSIGNED")}>{expansionCopy.text("Open the Inbox")}</Link>{expansionCopy.text(" ")}{expansionCopy.text("or")}{expansionCopy.text(" ")}
              <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href={monitoringHref("deadlines")}>{expansionCopy.text("see deadline pressure")}</Link>{expansionCopy.text(".")}</p>
            </section>
          ) : null)}
          <MetricsGrid metrics={state.metrics} />
        </>
      ) : null)}
    </div>
  );
}

/**
 * Closure 2026-11-29 (UX-07, UX-08, IR-E4) — the Metrics cards use the shared
 * MonitoringCard with a fixed category colour (MONITORING_CARD_IDENTITY). The
 * PR #14 rate thresholds (escalation 20/50 %, disagreement 10/30 %, QC 5/20 %)
 * are removed: no approved product rule backs them, and a 100 % escalation rate
 * over one review read as an alarm. A missing figure says WHY it is missing and
 * every rate shows its sample size, so a small denominator is visible.
 */
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function MetricsGrid({ metrics }: { metrics: Metrics }) {
  const expansionCopy = useExpansionCopy();
  const s = metrics.samples;
  const ofReviews = (n: number | undefined) => (typeof n === "number" ? `Of ${plural(n, "review", "reviews")} · 7 days` : "Last 7 days");
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="review-metric-grid" data-reviewer-metrics-grid>
      <MonitoringCard
        identity={ID.reviewsDecided}
        dataKey="Reviews decided"
        metricKey="Reviews decided"
        label={expansionCopy.text("Reviews decided")}
        value={metrics.throughput7d}
        meta="Reviews with a decision · 7 days"
      />
      <MonitoringCard
        identity={ID.approvalRate}
        dataKey="Approval rate (of reviews)"
        metricKey="Approval rate (of reviews)"
        label={expansionCopy.text("Approval rate (of reviews)")}
        value={metrics.approvalRate7dPct === null ? null : formatMetricPct(metrics.approvalRate7dPct)}
        meta={ofReviews(s?.reviewsDecided)}
        emptyText="No review was decided in the last 7 days."
      />
      <MonitoringCard
        identity={ID.escalationRate}
        dataKey="Escalation rate (of reviews)"
        metricKey="Escalation rate (of reviews)"
        label={expansionCopy.text("Escalation rate (of reviews)")}
        value={metrics.escalationRate7dPct === null ? null : formatMetricPct(metrics.escalationRate7dPct)}
        meta={
          s
            ? `${plural(s.reviewsEscalated, "review", "reviews")} escalated of ${s.reviewsTouched} decided or escalated · 7 days`
            : "Last 7 days"
        }
        emptyText="No review was decided or escalated in the last 7 days."
      />
      <MonitoringCard
        identity={ID.disagreementRate}
        dataKey="Disagreement rate (of reviews)"
        metricKey="Disagreement rate (of reviews)"
        label={expansionCopy.text("Disagreement rate (of reviews)")}
        value={metrics.disagreementRate7dPct === null ? null : formatMetricPct(metrics.disagreementRate7dPct)}
        meta={ofReviews(s?.reviewsDecided)}
        emptyText="No review was decided in the last 7 days."
      />
      <MonitoringCard
        identity={ID.qcFailureRate}
        dataKey="QC failure rate (of QC samples)"
        metricKey="QC failure rate (of QC samples)"
        label={expansionCopy.text("QC failure rate (of QC samples)")}
        value={metrics.qcFailureRate7dPct === null ? null : formatMetricPct(metrics.qcFailureRate7dPct)}
        meta={typeof s?.qcSamples === "number" ? `Of ${plural(s.qcSamples, "QC sample", "QC samples")} · 7 days` : "Last 7 days"}
        emptyText="No QC samples yet in the last 7 days."
      />
      <MonitoringCard
        identity={ID.avgDuration}
        dataKey="Avg review duration"
        metricKey="Avg review duration"
        label={expansionCopy.text("Average review duration")}
        value={metrics.avgReviewDurationMs7d === null || metrics.avgReviewDurationMs7d <= 0 ? null : formatMetricDuration(metrics.avgReviewDurationMs7d)}
        meta={typeof s?.completedWithDuration === "number" ? `Over ${plural(s.completedWithDuration, "completed review", "completed reviews")} · 7 days` : "Last 7 days"}
        emptyText="No review was completed in the last 7 days."
      />
    </div>
  );
}
