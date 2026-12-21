"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../../lib/advanced-copy/use-advanced-copy";

/**
 * PROOVRA Phase 3B — Executive Dashboard.
 *
 * Phase 3B Enterprise Closure: snapshot tiles are replaced by trend
 * cards, with a bounded range selector (24h / 7d / 30d / 90d / 12m).
 * Every numeric metric shows current value, previous-period value,
 * delta % and trend direction.
 *
 * Hard rules:
 *   * NEVER per-user / per-document detail.
 *   * Standing limitations rendered in the footer.
 *   * Reads round-trip through `/v1/executive/trends` —
 *     the UI never reconstructs trends client-side.
 */

import { useCallback, useEffect, useState } from "react";

import {
  EXECUTIVE_METRICS_RANGES,
  type ExecutiveMetricsProjection,
  type ExecutiveMetricsRange,
  type ExecutiveTrendsProjection,
  type TrendDirection,
  type TrendMetric, identifierLabel } from "@proovra/shared";

import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../lib/api";
import { formatUserDateTime } from "../../../lib/date";
import { TREND_TONE_COLOR, trendTone, trendToneLabel } from "../../../lib/executive/trendTone";

export default function ExecutiveDashboardPage() {
  return (
    <PageRouteGate routeId="workspace.executive">
      <ExecutiveDashboardShell />
    </PageRouteGate>
  );
}

function ExecutiveDashboardShell() {
  const expansionCopy = useExpansionCopy();
  const [trends, setTrends] = useState<ExecutiveTrendsProjection | null>(null);
  // PHASE 12 — VERTICAL B. The point-in-time snapshot (`/v1/executive/
  // metrics`) alongside the trend view. Trends answer "which way is it
  // moving"; the snapshot answers "where does it stand right now",
  // including the standing limitations the platform publishes with it.
  const [snapshot, setSnapshot] = useState<ExecutiveMetricsProjection | null>(
    null,
  );
  const [range, setRange] = useState<ExecutiveMetricsRange>("7d");
  const [busy, setBusy] = useState(false);
  /**
   * OA-28 — WHAT THE TRENDS READ ENDED AS.
   *
   * There was one state for three different things: `trends === null` meant
   * "still loading", "the read failed" and "the server sent no trends", and
   * all three rendered "Loading executive trends…". A failed read therefore
   * said it was loading, forever, with nothing to press.
   */
  const [trendsState, setTrendsState] = useState<"loading" | "ready" | "failed" | "empty">(
    "loading",
  );
  /** The snapshot is a separate read; its failure is said, not hidden. */
  const [snapshotFailed, setSnapshotFailed] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    setTrendsState("loading");
    try {
      let metricsFailed = false;
      const [trendRes, metricRes] = await Promise.all([
        apiFetch(`/v1/executive/trends?range=${range}`, { method: "GET" }),
        apiFetch(`/v1/executive/metrics`, { method: "GET" }).catch(() => {
          metricsFailed = true;
          return null;
        }),
      ]);
      const nextTrends = (trendRes?.trends ?? null) as ExecutiveTrendsProjection | null;
      setTrends(nextTrends);
      setTrendsState(nextTrends ? "ready" : "empty");
      setSnapshot(
        (metricRes?.metrics ?? null) as ExecutiveMetricsProjection | null,
      );
      setSnapshotFailed(metricsFailed);
    } catch {
      setTrends(null);
      setSnapshot(null);
      setTrendsState("failed");
    } finally {
      setBusy(false);
    }
  }, [range]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div
      data-executive-dashboard
      style={{
        padding: 20,
        maxWidth: 1320,
        margin: "0 auto",
        color: "#0f172a",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <header style={{ marginBottom: 14 }}>
        <h1 style={{ fontSize: 22, marginTop: 0 }}>{expansionCopy.text("Executive Dashboard")}</h1>
        <p style={{ color: "#475569", fontSize: 13, marginTop: 0 }}>{expansionCopy.text("Cross-domain enterprise metrics with historical trend. Aggregates only, never personal data.")}</p>
      </header>

      <div
        data-executive-range-bar
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          marginBottom: 14,
          padding: 8,
          background: "#fff",
          border: "1px solid rgba(15, 23, 42, 0.08)",
          borderRadius: 8,
        }}
      >
        <span style={{ fontSize: 11, color: "#475569" }}>{expansionCopy.text("Range")}</span>
        {EXECUTIVE_METRICS_RANGES.map((r) => (
          <button
            type="button"
            key={r}
            data-executive-range-button={r}
            data-active={r === range ? "true" : "false"}
            onClick={() => setRange(r)}
            style={{
              padding: "4px 10px",
              borderRadius: 6,
              border:
                r === range
                  ? "1px solid #0f172a"
                  : "1px solid rgba(15, 23, 42, 0.18)",
              background: r === range ? "#0f172a" : "#fff",
              color: r === range ? "#fafafa" : "#0f172a",
              fontWeight: 600,
              fontSize: 11,
              cursor: "pointer",
            }}
          >
            {r}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-executive-refresh
          disabled={busy}
          onClick={() => void refresh()}
          style={primaryButton}
        >
          {busy ? expansionCopy.text("Loading…") : expansionCopy.text("Refresh")}
        </button>
      </div>

      {/* PHASE 12 — VERTICAL B. Current-state snapshot. Metrics the
          platform cannot compute honestly render as "Not measured" —
          never as a zero or a placeholder percentage. */}
      {snapshot ? (
        <section data-executive-snapshot style={snapshotSection}>
          <h2 style={{ fontSize: 14, margin: "0 0 2px" }}>{expansionCopy.text("Current snapshot")}</h2>
          <p style={{ color: "#475569", fontSize: 11, margin: "0 0 10px" }}>{expansionCopy.text("Generated ")}{formatUserDateTime(snapshot.generatedAtUtc)}{expansionCopy.text(" · aggregate only, never PII.")}</p>
          <div style={snapshotGrid}>
            <SnapshotTile
              label={expansionCopy.text("Total evidence")}
              value={snapshot.evidence.totalEvidence}
            />
            <SnapshotTile
              label={expansionCopy.text("Storage (bytes)")}
              value={snapshot.evidence.storageBytes}
            />
            <SnapshotTile
              label={expansionCopy.text("Verifications · 7d")}
              value={snapshot.verification.verificationsLast7d}
            />
            <SnapshotTile
              label={expansionCopy.text("Public verify views · 7d")}
              value={snapshot.verification.publicVerifyViewsLast7d}
            />
            <SnapshotTile
              label={expansionCopy.text("Verification success %")}
              value={snapshot.verification.successRatePct}
              suffix="%"
            />
            <SnapshotTile
              label={expansionCopy.text("Provider calls · 7d")}
              value={snapshot.ai.providerCallsLast7d}
            />
            <SnapshotTile
              label={expansionCopy.text("Corrections · 7d")}
              value={snapshot.ai.correctionsLast7d}
            />
            <SnapshotTile
              label={expansionCopy.text("Job failure rate %")}
              value={snapshot.sla.jobFailureRatePct}
              suffix="%"
            />
            <SnapshotTile
              label={expansionCopy.text("Provider availability %")}
              value={snapshot.sla.providerAvailabilityPct}
              suffix="%"
            />
          </div>
          {snapshot.limitations.length > 0 ? (
            <ul style={limitationList} data-executive-snapshot-limitations>
              {snapshot.limitations.map((l) => (
                <li key={l}>{expansionCopy.text(identifierLabel(l))}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {snapshotFailed && trendsState !== "failed" ? (
        <p role="status" data-executive-snapshot-failed style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("The current snapshot could not be loaded. The trends below are unaffected; press Refresh to try the snapshot again.")}</p>
      ) : null}

      {trendsState === "failed" ? (
        /* OA-28 — a failure is said, with the action that recovers it. */
        <div
          role="alert"
          data-executive-trends-state="failed"
          style={{
            padding: 14,
            background: "#fff",
            border: "1px solid rgba(185, 28, 28, 0.35)",
            borderRadius: 10,
          }}
        >
          <strong style={{ display: "block", fontSize: 14 }}>{expansionCopy.text("Executive trends could not be loaded")}</strong>
          <p style={{ color: "#475569", fontSize: 13, margin: "6px 0 10px" }}>{expansionCopy.text("The request failed. Nothing is shown because nothing was read — this is not an empty dashboard. Check your connection and try again.")}</p>
          <button
            type="button"
            data-executive-trends-retry
            disabled={busy}
            onClick={() => void refresh()}
            style={primaryButton}
          >
            {busy ? expansionCopy.text("Trying again…") : expansionCopy.text("Try again")}
          </button>
        </div>
      ) : trendsState === "empty" ? (
        <div role="status" data-executive-trends-state="empty" style={{ color: "#475569" }}>
          <p style={{ margin: "0 0 8px" }}>{expansionCopy.text("The server answered without trend data for this range.")}</p>
          <button
            type="button"
            data-executive-trends-retry
            disabled={busy}
            onClick={() => void refresh()}
            style={primaryButton}
          >
            {busy ? expansionCopy.text("Trying again…") : expansionCopy.text("Try again")}
          </button>
        </div>
      ) : !trends ? (
        <p role="status" data-executive-trends-state="loading" style={{ color: "#475569" }}>{expansionCopy.text("Loading executive trends…")}</p>
      ) : (
        <>
          <p style={{ color: "#475569", fontSize: 11, margin: "0 0 10px" }}>{expansionCopy.text("Current window ")}{formatUserDateTime(trends.windowStartUtc)}{expansionCopy.text(" →")}{" "}
            {formatUserDateTime(trends.windowEndUtc)}{expansionCopy.text(" · Comparison window ")}{formatUserDateTime(trends.previousWindowStartUtc)}{expansionCopy.text(" →")}{" "}
            {formatUserDateTime(trends.previousWindowEndUtc)}
          </p>

          <div style={{ display: "grid", gap: 12 }}>
            <Family title={expansionCopy.text("Capture")} data-attr="data-executive-capture">
              <TrendTile label={expansionCopy.text("Captures")} metric={trends.capture.captures} />
              <TrendTile
                label={expansionCopy.text("Capture success rate %")}
                metric={trends.capture.captureSuccessRatePct}
                suffix="%"
              />
              {/* UC-0: mobile-app submission is a CHANNEL, not a trust level.
                  These tiles report how many captures arrived via the mobile
                  app and reached a sealed fingerprint — never "trust". */}
              <TrendTile
                label={expansionCopy.text("Mobile-app sealed %")}
                metric={trends.capture.mobileSignedRatio}
                suffix="%"
              />
              <TrendTile
                label={expansionCopy.text("Mobile-app captures")}
                metric={trends.capture.mobileAppSealedCount}
              />
            </Family>

            <Family title={expansionCopy.text("Review")} data-attr="data-executive-review">
              <TrendTile label={expansionCopy.text("Reviewed")} metric={trends.review.reviewed} />
              <TrendTile
                label={expansionCopy.text("Approval rate %")}
                metric={trends.review.approvalRatePct}
                suffix="%"
              />
              <TrendTile
                label={expansionCopy.text("QC accuracy %")}
                metric={trends.review.qcAccuracyPct}
                suffix="%"
              />
              <TrendTile
                label={expansionCopy.text("Avg review duration ms")}
                metric={trends.review.averageReviewDurationMs}
              />
            </Family>

            <Family title={expansionCopy.text("Evidence")} data-attr="data-executive-evidence">
              <TrendTile
                label={expansionCopy.text("Total evidence")}
                metric={trends.evidence.totalEvidence}
              />
              <TrendTile
                label={expansionCopy.text("Storage bytes")}
                metric={trends.evidence.storageBytes}
              />
            </Family>

            <Family
              title={expansionCopy.text("Verification")}
              data-attr="data-executive-verification"
            >
              <TrendTile
                label={expansionCopy.text("Verifications")}
                metric={trends.verification.verifications}
              />
              <TrendTile
                label={expansionCopy.text("Public verify views")}
                metric={trends.verification.publicVerifyViews}
              />
              <TrendTile
                label={expansionCopy.text("Success rate %")}
                metric={trends.verification.successRatePct}
                suffix="%"
              />
            </Family>

            <Family title={expansionCopy.text("AI Intelligence")} data-attr="data-executive-ai">
              <TrendTile
                label={expansionCopy.text("Provider calls")}
                metric={trends.ai.providerCalls}
              />
              <TrendTile
                label={expansionCopy.text("Estimated cost USD")}
                metric={trends.ai.estimatedCostUsd}
                prefix="$"
                budgetBreached={(trends.cost.budgetBreaches?.current ?? 0) > 0}
              />
              <TrendTile
                label={expansionCopy.text("Corrections")}
                metric={trends.ai.corrections}
              />
              <TrendTile
                label={expansionCopy.text("Avg provider confidence")}
                metric={trends.ai.averageProviderConfidence}
              />
            </Family>

            <Family title={expansionCopy.text("SLA / Reliability")} data-attr="data-executive-sla">
              <TrendTile
                label={expansionCopy.text("Job failure rate %")}
                metric={trends.sla.jobFailureRatePct}
                suffix="%"
              />
              <TrendTile
                label={expansionCopy.text("Provider availability %")}
                metric={trends.sla.providerAvailabilityPct}
                suffix="%"
              />
            </Family>

            <Family title={expansionCopy.text("Cost Governance")} data-attr="data-executive-cost">
              <TrendTile
                label={expansionCopy.text("Total cost USD")}
                metric={trends.cost.totalCostUsd}
                prefix="$"
                budgetBreached={(trends.cost.budgetBreaches?.current ?? 0) > 0}
              />
              <TrendTile
                label={expansionCopy.text("Blocked calls")}
                metric={trends.cost.blockedCalls}
              />
              <TrendTile
                label={expansionCopy.text("Budget breaches")}
                metric={trends.cost.budgetBreaches}
              />
            </Family>

            <Family
              title={expansionCopy.text("Correction Lifecycle")}
              data-attr="data-executive-corrections"
            >
              <TrendTile
                label={expansionCopy.text("Created")}
                metric={trends.corrections.created}
              />
              <TrendTile
                label={expansionCopy.text("Accepted")}
                metric={trends.corrections.accepted}
              />
              <TrendTile
                label={expansionCopy.text("Reverted")}
                metric={trends.corrections.reverted}
              />
              <TrendTile
                label={expansionCopy.text("Superseded")}
                metric={trends.corrections.superseded}
              />
            </Family>
          </div>

          <footer
            data-executive-limitations
            style={{
              marginTop: 18,
              padding: 10,
              background: "rgba(15, 23, 42, 0.04)",
              border: "1px dashed rgba(15, 23, 42, 0.18)",
              borderRadius: 8,
              fontSize: 11,
              color: "#475569",
            }}
          >
            <strong style={{ color: "#0f172a" }}>{expansionCopy.text("Standing limitations")}</strong>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {trends.limitations.map((l) => (
                <li key={l}>
                  {expansionCopy.text(identifierLabel(l))}
                </li>
              ))}
            </ul>
          </footer>
        </>
      )}
    </div>
  );
}

function Family({
  title,
  "data-attr": dataAttr,
  children,
}: {
  title: string;
  "data-attr": string;
  children: React.ReactNode;
}) {
  return (
    <section
      {...({ [dataAttr]: "" } as Record<string, string>)}
      style={{
        padding: 12,
        background: "rgba(15, 23, 42, 0.03)",
        border: "1px solid rgba(15, 23, 42, 0.06)",
        borderRadius: 10,
      }}
    >
      <strong style={{ fontSize: 14, display: "block", marginBottom: 6 }}>
        {title}
      </strong>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
          gap: 10,
        }}
      >
        {children}
      </div>
    </section>
  );
}

function TrendTile({
  label,
  metric,
  prefix,
  suffix,
  budgetBreached,
}: {
  label: string;
  metric: TrendMetric | null;
  prefix?: string;
  suffix?: string;
  /** OA-28 — budget context for a cost tile: breaches in the current window. */
  budgetBreached?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  // Honest null rendering: a metric with no real data source (or no
  // denominator) arrives as null. Show "Not measured" / "—", never a
  // fabricated 0 / 100.
  if (metric === null) {
    return (
      <div
        data-executive-trend-tile={label}
        data-trend-not-measured="true"
        style={{
          background: "#fff",
          border: "1px solid rgba(15, 23, 42, 0.08)",
          borderRadius: 10,
          padding: 10,
        }}
      >
        <small style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
          {label}
        </small>
        <strong
          style={{
            fontSize: 22,
            display: "block",
            marginTop: 4,
            color: "#94a3b8",
          }}
        >{expansionCopy.text("—")}</strong>
        <div style={{ marginTop: 4, fontSize: 11, color: "#94a3b8" }}>{expansionCopy.text("Not measured")}</div>
      </div>
    );
  }
  const arrow = directionArrow(metric.direction);
  // OA-28 — the colour follows what the movement MEANS for this metric, not
  // which way the arrow points. A rising failure rate is not green; a rising
  // cost is neutral unless a budget is breached.
  const tone = trendTone({ label, direction: metric.direction, budgetBreached });
  const color = TREND_TONE_COLOR[tone];
  const toneLabel = trendToneLabel(tone, metric.direction);
  return (
    <div
      data-executive-trend-tile={label}
      data-trend-direction={metric.direction}
      data-trend-tone={tone}
      style={{
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 10,
        padding: 10,
      }}
    >
      <small style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
        {label}
      </small>
      <strong style={{ fontSize: 22, display: "block", marginTop: 4 }}>
        {prefix ?? ""}
        {formatValue(metric.current)}
        {suffix ?? ""}
      </strong>
      <div style={{ marginTop: 4, fontSize: 11, color }}>
        <span data-executive-trend-arrow={metric.direction} aria-hidden="true">
          {arrow}
        </span>{" "}
        {/* The meaning in words: the tone must not depend on colour alone. */}
        <span data-executive-trend-tone-label={label} style={{ fontWeight: 600 }}>
          {toneLabel}
        </span>{" "}
        <span data-executive-trend-delta={label}>
          {metric.delta >= 0 ? "+" : ""}
          {formatValue(metric.delta)}
          {suffix ?? ""}
        </span>{" "}
        <span data-executive-trend-pct={label}>{expansionCopy.text("(")}{metric.deltaPct >= 0 ? "+" : ""}
          {metric.deltaPct.toFixed(1)}{expansionCopy.text("%)")}</span>
      </div>
      <div style={{ marginTop: 2, fontSize: 10, color: "#94a3b8" }}>{expansionCopy.text("prev: ")}{prefix ?? ""}
        {formatValue(metric.previous)}
        {suffix ?? ""}
      </div>
    </div>
  );
}

function directionArrow(d: TrendDirection): string {
  if (d === "UP") return "▲";
  if (d === "DOWN") return "▼";
  return "■";
}

function formatValue(n: number): string {
  if (Math.abs(n) >= 1_000_000)
    return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return `${Math.round(n * 100) / 100}`;
}

const primaryButton = {
  padding: "6px 12px",
  border: "1px solid var(--btn-primary-border)",
  background: "var(--btn-primary-bg)",
  color: "#fafafa",
  fontWeight: 600,
  fontSize: 12,
  borderRadius: 8,
  cursor: "pointer",
} as const;

// ---------------------------------------------------------------------------
// PHASE 12 — VERTICAL B. Current-snapshot tiles.
// ---------------------------------------------------------------------------

/**
 * A metric the platform cannot compute honestly arrives as `null` and
 * renders as "Not measured". It never degrades into a 0 or a 100 — a
 * fabricated figure on an executive dashboard is worse than a gap.
 */
function SnapshotTile({
  label,
  value,
  suffix,
}: {
  label: string;
  value: number | null;
  suffix?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const measured = value !== null && value !== undefined;
  return (
    <div
      style={snapshotTile}
      data-executive-snapshot-tile={label}
      data-executive-snapshot-measured={measured ? "true" : "false"}
    >
      <div style={{ fontSize: 18, fontWeight: 700 }}>
        {measured ? `${value.toLocaleString()}${suffix ?? ""}` : expansionCopy.text("Not measured")}
      </div>
      <div style={{ fontSize: 11, color: "#475569" }}>{label}</div>
    </div>
  );
}

const snapshotSection = {
  background: "#fff",
  border: "1px solid rgba(15, 23, 42, 0.08)",
  borderRadius: 10,
  padding: 12,
  marginBottom: 14,
} as const;
const snapshotGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
  gap: 10,
} as const;
const snapshotTile = {
  border: "1px solid #e2e8f0",
  borderRadius: 8,
  padding: 10,
} as const;
const limitationList = {
  margin: "10px 0 0",
  paddingLeft: 18,
  color: "#94a3b8",
  fontSize: 10,
} as const;
