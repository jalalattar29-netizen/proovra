"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../../lib/advanced-copy/use-advanced-copy";

/**
 * PROOVRA Phase 3B Enterprise Closure — Intelligence Quality Dashboard.
 *
 * Surfaces provider / reviewer / team quality analytics. Bounded
 * counts + bands + rank only — never raw extraction text.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  EXECUTIVE_METRICS_RANGES,
  identifierLabel,
  type ExecutiveMetricsRange,
  type ProviderQualityProjection,
  type ProviderQualityRow,
  type ReviewerQualityProjection,
  type ReviewerQualityRow,
  type TeamQualityProjection,
  type TeamQualityRow,
} from "@proovra/shared";

import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../lib/api";
import { intelligenceProviderLabel } from "../../../lib/labels/workspaceOpsLabels";
import { IntelligenceRecordsPanel } from "./_sections/IntelligenceRecordsPanel";

export default function IntelligenceQualityPage() {
  return (
    <PageRouteGate routeId="workspace.intelligence_quality">
      <Shell />
    </PageRouteGate>
  );
}

function Shell() {
  const expansionCopy = useExpansionCopy();
  const [range, setRange] = useState<ExecutiveMetricsRange>("7d");
  const [providers, setProviders] = useState<ProviderQualityProjection | null>(null);
  const [reviewers, setReviewers] = useState<ReviewerQualityProjection | null>(null);
  const [teams, setTeams] = useState<TeamQualityProjection | null>(null);
  const [busy, setBusy] = useState(false);
  // PRO-AI1Z-05 — a refused or failed read is said as such (the jobs table's
  // denied/failed convention, B6-F-48), never "no activity"; a slow response
  // for an earlier range cannot overwrite a newer one.
  const [failure, setFailure] = useState<"denied" | "failed" | null>(null);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++generation.current;
    setBusy(true);
    try {
      const [p, r, t] = await Promise.all([
        apiFetch(`/v1/intelligence/quality/providers?range=${range}`, { method: "GET" }),
        apiFetch(`/v1/intelligence/quality/reviewers?range=${range}`, { method: "GET" }),
        apiFetch(`/v1/intelligence/quality/teams?range=${range}`, { method: "GET" }),
      ]);
      if (mine !== generation.current) return;
      setProviders((p?.projection ?? null) as ProviderQualityProjection | null);
      setReviewers((r?.projection ?? null) as ReviewerQualityProjection | null);
      setTeams((t?.projection ?? null) as TeamQualityProjection | null);
      setFailure(null);
    } catch (err) {
      if (mine !== generation.current) return;
      setProviders(null);
      setReviewers(null);
      setTeams(null);
      const status = (err as { statusCode?: number } | null)?.statusCode;
      setFailure(status === 401 || status === 403 || status === 404 ? "denied" : "failed");
    } finally {
      if (mine === generation.current) setBusy(false);
    }
  }, [range]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div
      data-intelligence-quality
      style={{
        padding: 20,
        maxWidth: 1320,
        margin: "0 auto",
        color: "#0f172a",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <header style={{ marginBottom: 14 }}>
        <h1 style={{ fontSize: 22, marginTop: 0 }}>{expansionCopy.text("Intelligence Quality")}</h1>
        <p style={{ color: "#475569", fontSize: 13, marginTop: 0 }}>{expansionCopy.text("Provider · reviewer · team correction analytics. Aggregate-only · NEVER raw extraction.")}</p>
      </header>

      <div
        data-intelligence-quality-range-bar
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
            data-intelligence-quality-range={r}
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
          data-intelligence-quality-refresh
          disabled={busy}
          onClick={() => void refresh()}
          style={primaryButton}
        >
          {busy ? expansionCopy.text("Loading…") : expansionCopy.text("Refresh")}
        </button>
      </div>

      {failure ? (
        <p role="alert" data-intelligence-quality-failure={failure} style={{ color: "#b91c1c", fontSize: 13 }}>
          {failure === "denied"
            ? expansionCopy.text("Your role cannot read intelligence quality in this workspace.")
            : expansionCopy.text("Intelligence quality could not be loaded. The tables below are empty because of that, not because there was no activity. Use Refresh to try again.")}
        </p>
      ) : null}

      <section data-intelligence-quality-providers style={section}>
        <h2 style={{ fontSize: 14, marginTop: 0 }}>{expansionCopy.text("Provider quality ranking")}</h2>
        <ProviderTable rows={providers?.rows ?? []} />
      </section>

      <section data-intelligence-quality-reviewers style={section}>
        <h2 style={{ fontSize: 14, marginTop: 0 }}>{expansionCopy.text("Reviewer quality")}</h2>
        <ReviewerTable rows={reviewers?.rows ?? []} />
      </section>

      <section data-intelligence-quality-teams style={section}>
        <h2 style={{ fontSize: 14, marginTop: 0 }}>{expansionCopy.text("Workspace + case quality")}</h2>
        <TeamTable rows={teams?.rows ?? []} />
      </section>

      {/* PHASE 12 — VERTICAL B. Record-level inspection + the immutable
          correction chain. Mounted HERE, on the restricted governance
          surface, rather than on a general reviewer page: a correction
          rewrites what the platform believes an extraction says, and the
          chain behind it is an audit artefact. */}
      <IntelligenceRecordsPanel />
    </div>
  );
}

function ProviderTable({ rows }: { rows: ReadonlyArray<ProviderQualityRow> }) {
  const expansionCopy = useExpansionCopy();
  if (rows.length === 0) {
    return <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No provider activity in window.")}</p>;
  }
  return (
    <table data-intelligence-quality-provider-table style={tableStyle}>
      <thead>
        <tr style={{ textAlign: "left", color: "#475569" }}>
          <th style={th}>{expansionCopy.text("Rank")}</th>
          <th style={th}>{expansionCopy.text("Provider")}</th>
          <th style={th}>{expansionCopy.text("Calls")}</th>
          <th style={th}>{expansionCopy.text("Failure %")}</th>
          <th style={th}>{expansionCopy.text("Records")}</th>
          <th style={th}>{expansionCopy.text("Correction %")}</th>
          <th style={th}>{expansionCopy.text("Revert %")}</th>
          <th style={th}>{expansionCopy.text("Confidence accuracy")}</th>
          <th style={th}>{expansionCopy.text("Score")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.provider} data-intelligence-quality-provider-row={r.provider}>
            <td style={td}>{expansionCopy.text("#")}{r.rank}</td>
            <td style={td}>
              {expansionCopy.text(intelligenceProviderLabel(r.provider))}
              <code
                data-identifier
                style={{ display: "block", fontSize: 11, color: "var(--ink-muted)" }}
              >
                {r.provider}
              </code>
            </td>
            <td style={td}>{r.callCount}</td>
            <td style={td}>{r.failureRatePct}{expansionCopy.text("%")}</td>
            <td style={td}>{r.recordCount}</td>
            <td style={td}>{r.correctionRatePct}{expansionCopy.text("%")}</td>
            <td style={td}>{r.revertRatePct}{expansionCopy.text("%")}</td>
            <td style={td}>{(r.confidenceAccuracy * 100).toFixed(0)}{expansionCopy.text("%")}</td>
            <td style={td}>{(r.rankingScore * 100).toFixed(0)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReviewerTable({ rows }: { rows: ReadonlyArray<ReviewerQualityRow> }) {
  const expansionCopy = useExpansionCopy();
  if (rows.length === 0) {
    return <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No reviewer activity in window.")}</p>;
  }
  return (
    <table data-intelligence-quality-reviewer-table style={tableStyle}>
      <thead>
        <tr style={{ textAlign: "left", color: "#475569" }}>
          <th style={th}>{expansionCopy.text("Reviewer")}</th>
          <th style={th}>{expansionCopy.text("Authored")}</th>
          <th style={th}>{expansionCopy.text("Accepted")}</th>
          <th style={th}>{expansionCopy.text("Reverted")}</th>
          <th style={th}>{expansionCopy.text("Acceptance %")}</th>
          <th style={th}>{expansionCopy.text("Revert %")}</th>
          <th style={th}>{expansionCopy.text("Agreement %")}</th>
          <th style={th}>{expansionCopy.text("Median latency ms")}</th>
          <th style={th}>{expansionCopy.text("Quality score")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.reviewerUserId} data-intelligence-quality-reviewer-row={r.reviewerUserId}>
            <td style={td}><code>{r.reviewerUserId.slice(0, 8)}{expansionCopy.text("…")}</code></td>
            <td style={td}>{r.correctionsAuthored}</td>
            <td style={td}>{r.correctionsAccepted}</td>
            <td style={td}>{r.correctionsReverted}</td>
            <td style={td}>{r.acceptanceRatePct}{expansionCopy.text("%")}</td>
            <td style={td}>{r.revertRatePct}{expansionCopy.text("%")}</td>
            <td style={td}>{r.agreementRatePct}{expansionCopy.text("%")}</td>
            <td style={td}>{r.medianAcceptLatencyMs}</td>
            <td style={td}>{r.qualityScore}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * PV-LANG-003 — a TEAM row aggregates the workspace itself (its target is the
 * workspace id; intelligence-quality.service), so it reads as "Workspace".
 */
function qualityScopeLabel(scope: TeamQualityRow["scope"]): string {
  if (scope === "TEAM" || scope === "WORKSPACE") return "Workspace";
  return identifierLabel(scope);
}

function TeamTable({ rows }: { rows: ReadonlyArray<TeamQualityRow> }) {
  const expansionCopy = useExpansionCopy();
  if (rows.length === 0) {
    return <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No team data in window.")}</p>;
  }
  return (
    <table data-intelligence-quality-team-table style={tableStyle}>
      <thead>
        <tr style={{ textAlign: "left", color: "#475569" }}>
          <th style={th}>{expansionCopy.text("Scope")}</th>
          <th style={th}>{expansionCopy.text("Target")}</th>
          <th style={th}>{expansionCopy.text("Records")}</th>
          <th style={th}>{expansionCopy.text("Corrections")}</th>
          <th style={th}>{expansionCopy.text("Density")}</th>
          <th style={th}>{expansionCopy.text("Accepted")}</th>
          <th style={th}>{expansionCopy.text("Rejected")}</th>
          <th style={th}>{expansionCopy.text("Avg confidence")}</th>
          <th style={th}>{expansionCopy.text("Quality score")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={`${r.scope}:${r.scopeTargetId}`}
            data-intelligence-quality-team-row={`${r.scope}:${r.scopeTargetId}`}
          >
            <td style={td}>{expansionCopy.text(qualityScopeLabel(r.scope))}</td>
            <td style={td}><code>{r.scopeTargetId.slice(0, 8)}{expansionCopy.text("…")}</code></td>
            <td style={td}>{r.recordCount}</td>
            <td style={td}>{r.correctionCount}</td>
            <td style={td}>{r.correctionDensity}{expansionCopy.text("%")}</td>
            <td style={td}>{r.acceptedCount}</td>
            <td style={td}>{r.rejectedCount}</td>
            <td style={td}>{r.averageProviderConfidence}</td>
            <td style={td}>{r.reviewQualityScore}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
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
const section = {
  background: "#fff",
  border: "1px solid rgba(15, 23, 42, 0.08)",
  borderRadius: 10,
  padding: 12,
  marginBottom: 12,
  overflowX: "auto" as const,
};
const tableStyle = { width: "100%", borderCollapse: "collapse" as const, fontSize: 12 };
const th = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0" } as const;
const td = { padding: "6px 8px", borderBottom: "1px solid #f1f5f9" } as const;
