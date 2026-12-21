"use client";
import { useAssuranceCopy as useExpansionCopy } from "../../../../lib/assurance-copy/use-assurance-copy";

/**
 * Phase 4A — Status Page.
 */

import { identifierLabel } from "@proovra/shared";
import { useCallback, useEffect, useState } from "react";

import type { StatusPageProjection } from "@proovra/shared";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import { LegalDocumentShell } from "../../../../components/legal/LegalDocumentShell";

export default function StatusPage() {
  return (
    <PageRouteGate routeId="workspace.trust_center">
      <Shell />
    </PageRouteGate>
  );
}

// Production fix — explicit load-state machine so the page never
// renders "Loading status…" indefinitely after a failed request.
// Previously: a fetch failure set status=null and busy=false, but
// the render condition `{status ? (...) : <Loading>}` couldn't
// distinguish "still loading", "loaded with no data", or "load
// failed" — so the user always saw "Loading status…" forever.
type LoadState =
  | { phase: "loading" }
  | { phase: "loaded"; status: StatusPageProjection }
  | { phase: "empty" }
  | { phase: "degraded"; reason: string }
  | { phase: "error"; message: string };

type StatusResponse = {
  status?: StatusPageProjection | null;
  degraded?: boolean;
  reason?: string | null;
};

function Shell() {
  const expansionCopy = useExpansionCopy();
  const [state, setState] = useState<LoadState>({ phase: "loading" });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    setState({ phase: "loading" });
    try {
      const res = (await apiFetch("/v1/trust/status", { method: "GET" })) as
        | StatusResponse
        | null;

      if (res?.degraded) {
        setState({
          phase: "degraded",
          reason: res.reason ?? "SCHEMA_NOT_READY",
        });
        return;
      }

      const projection = (res?.status ?? null) as StatusPageProjection | null;
      if (projection && Array.isArray(projection.components)) {
        setState({ phase: "loaded", status: projection });
      } else {
        // Service returned 200 but no projection payload — show
        // empty state with the same bounded vocabulary as the
        // "no components configured yet" case.
        setState({ phase: "empty" });
      }
    } catch {
      // Bounded operator-facing message. We never expose internal
      // error codes / env names / stack traces here. The retry
      // button below lets the user re-attempt.
      setState({
        phase: "error",
        message:
          "Status page could not be loaded. Press Retry to try again.",
      });
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const status = state.phase === "loaded" ? state.status : null;

  // 2026-07-18 canonical redesign — the status page keeps its OPERATIONAL
  // body (live health semantics are not policy prose — §16 exception) but
  // adopts the canonical legal/trust hero family and page background via
  // the shared shell's "operational" variant.
  return (
    <div data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined} data-status-page>
      <LegalDocumentShell
        label={expansionCopy.text("Trust documentation")}
        title={expansionCopy.text("Status Page")}
        summary={
          status
            ? `Operational health across PROOVRA components. Upstream: ${status.upstreamProvider}.`
            : "Operational health across PROOVRA components."
        }
        scope="ACCOUNT"
        backHref="/trust-center"
        backLabel="Back to Trust Center"
        variant="operational"
      >
      <div style={{ marginBottom: 12 }}>
        <button
          type="button"
          data-status-refresh
          onClick={() => void refresh()}
          disabled={busy}
          className="rounded-lg border border-[var(--btn-primary-border)] bg-[var(--btn-primary-bg)] px-3 py-1.5 text-[12px] font-semibold text-[var(--btn-primary-color)] hover:opacity-90 disabled:opacity-60"
        >
          {expansionCopy.text(busy
            ? "Loading…"
            : state.phase === "error"
              ? "Retry"
              : "Refresh")}
        </button>
      </div>

      {expansionCopy.text(state.phase === "loading" ? (
        <p
          data-status-phase="loading"
          style={{ color: "#475569", fontSize: 12 }}
        >{expansionCopy.text("Loading status…")}</p>
      ) : null)}

      {expansionCopy.text(state.phase === "error" ? (
        <div
          data-status-phase="error"
          style={{
            padding: 12,
            background: "rgba(185, 28, 28, 0.06)",
            border: "1px solid rgba(185, 28, 28, 0.20)",
            borderRadius: 8,
            color: "#7f1d1d",
            fontSize: 12,
          }}
        >
          {state.message}
        </div>
      ) : null)}

      {expansionCopy.text(state.phase === "degraded" ? (
        <div
          data-status-phase="degraded"
          style={{
            padding: 12,
            background: "rgba(251, 191, 36, 0.08)",
            border: "1px solid rgba(245, 158, 11, 0.20)",
            borderRadius: 8,
            color: "#92400e",
            fontSize: 12,
          }}
        >
          <strong>{expansionCopy.text("Status page is degraded.")}</strong>
          <p style={{ margin: "6px 0 0" }}>
            {state.reason}
          </p>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy}
            style={{
              marginTop: 10,
              padding: "6px 12px",
              border: "1px solid #92400e",
              background: "#92400e",
              color: "#fafafa",
              fontWeight: 600,
              fontSize: 12,
              borderRadius: 8,
              cursor: "pointer",
            }}
          >{expansionCopy.text("Retry")}</button>
        </div>
      ) : null)}

      {expansionCopy.text(state.phase === "empty" ? (
        <p
          data-status-phase="empty"
          style={{ color: "#475569", fontSize: 12 }}
        >{expansionCopy.text("No status components configured for this workspace yet.")}</p>
      ) : null)}

      {expansionCopy.text(status ? (
        <>
          <div
            data-status-overall
            data-status-overall-health={status.overallHealth}
            style={{
              padding: 12,
              background: overallBg(status.overallHealth),
              border: "1px solid rgba(15, 23, 42, 0.08)",
              borderRadius: 10,
              marginBottom: 12,
            }}
          >
            <strong style={{ fontSize: 14 }}>{expansionCopy.text("Overall health: ")}{status.overallHealth}</strong>
          </div>

          <section data-status-components style={{ marginBottom: 12 }}>
            <h2 style={{ fontSize: 14 }}>{expansionCopy.text("Components")}</h2>
            <table style={tableStyle}>
              <thead>
                <tr style={{ textAlign: "left", color: "#475569" }}>
                  <th style={th}>{expansionCopy.text("Component")}</th>
                  <th style={th}>{expansionCopy.text("Health")}</th>
                  <th style={th}>{expansionCopy.text("Description")}</th>
                  <th style={th}>{expansionCopy.text("Source")}</th>
                  <th style={th}>{expansionCopy.text("Updated")}</th>
                </tr>
              </thead>
              <tbody>
                {expansionCopy.text(status.components.map((c) => (
                  <tr key={c.key} data-status-component={c.key} data-status-component-health={c.health}>
                    <td style={td}>{c.label}</td>
                    <td style={td}><strong>{c.health}</strong></td>
                    <td style={td}>{c.description}</td>
                    <td style={td}><code>{c.upstreamSource}</code></td>
                    <td style={td}>{expansionCopy.text(formatUserDateTime(c.lastUpdatedUtc))}</td>
                  </tr>
                )))}
              </tbody>
            </table>
          </section>

          <section data-status-active-incidents style={{ marginBottom: 12 }}>
            <h2 style={{ fontSize: 14 }}>{expansionCopy.text("Active incidents · ")}{status.activeIncidents.length}</h2>
            <IncidentList incidents={status.activeIncidents} />
          </section>

          <section data-status-recent-incidents style={{ marginBottom: 12 }}>
            <h2 style={{ fontSize: 14 }}>{expansionCopy.text("Resolved incidents · ")}{status.recentIncidents.length}</h2>
            <IncidentList incidents={status.recentIncidents} />
          </section>

          <section data-status-maintenance style={{ marginBottom: 12 }}>
            <h2 style={{ fontSize: 14 }}>{expansionCopy.text("Maintenance windows · ")}{status.maintenanceWindows.length}</h2>
            {expansionCopy.text(status.maintenanceWindows.length === 0 ? (
              <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("None scheduled.")}</p>
            ) : (
              <table style={tableStyle}>
                <thead>
                  <tr style={{ textAlign: "left", color: "#475569" }}>
                    <th style={th}>{expansionCopy.text("Title")}</th>
                    <th style={th}>{expansionCopy.text("Components")}</th>
                    <th style={th}>{expansionCopy.text("Start")}</th>
                    <th style={th}>{expansionCopy.text("End")}</th>
                    <th style={th}>{expansionCopy.text("State")}</th>
                  </tr>
                </thead>
                <tbody>
                  {expansionCopy.text(status.maintenanceWindows.map((w) => (
                    <tr key={w.id} data-maintenance-window={w.id}>
                      <td style={td}>{w.title}</td>
                      <td style={td}>{expansionCopy.text(w.componentKeys.join(", "))}</td>
                      <td style={td}>{expansionCopy.text(formatUserDateTime(w.startsAtUtc))}</td>
                      <td style={td}>{expansionCopy.text(formatUserDateTime(w.endsAtUtc))}</td>
                      <td style={td}>{expansionCopy.text(identifierLabel(w.state))}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
            ))}
          </section>

          <footer
            data-status-limitations
            style={{
              marginTop: 12,
              padding: 10,
              background: "rgba(15, 23, 42, 0.04)",
              border: "1px dashed rgba(15, 23, 42, 0.18)",
              borderRadius: 8,
              fontSize: 11,
              color: "#475569",
            }}
          >
            <strong style={{ color: "#0f172a" }}>{expansionCopy.text("Limitations")}</strong>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {expansionCopy.text(status.limitations.map((l) => (
                <li key={l}><code>{l}</code></li>
              )))}
            </ul>
          </footer>
        </>
      ) : null)}
      </LegalDocumentShell>
    </div>
  );
}

function IncidentList({
  incidents,
}: {
  incidents: StatusPageProjection["activeIncidents"];
}) {
  const expansionCopy = useExpansionCopy();
  if (incidents.length === 0)
    return <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("None.")}</p>;
  return (
    <div data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined} style={{ display: "grid", gap: 8 }}>
      {expansionCopy.text(incidents.map((i) => (
        <article
          key={i.id}
          data-status-incident={i.id}
          data-status-incident-state={i.state}
          data-status-incident-severity={i.severity}
          style={{
            background: "#fff",
            border: "1px solid rgba(15, 23, 42, 0.08)",
            borderRadius: 8,
            padding: 10,
          }}
        >
          <header style={{ display: "flex", justifyContent: "space-between" }}>
            <strong style={{ fontSize: 14 }}>{i.title}</strong>
            <small>
              <span>{expansionCopy.text(identifierLabel(i.severity))}</span>{expansionCopy.text(" · ")}<span>{expansionCopy.text(identifierLabel(i.state))}</span>
            </small>
          </header>
          <p style={{ fontSize: 11, color: "#475569" }}>{expansionCopy.text("Components: ")}{expansionCopy.text(i.componentKeys.join(", "))}{expansionCopy.text(" · Started")}{expansionCopy.text(" ")}
            {expansionCopy.text(formatUserDateTime(i.startedAtUtc))}
            {expansionCopy.text(i.resolvedAtUtc ? (
              <>{expansionCopy.text(" · Resolved ")}{expansionCopy.text(formatUserDateTime(i.resolvedAtUtc))}</>
            ) : null)}
          </p>
          {expansionCopy.text(i.updates.length > 0 ? (
            <ul style={{ marginTop: 6, paddingLeft: 18 }}>
              {expansionCopy.text(i.updates.map((u) => (
                <li key={u.id} style={{ fontSize: 12 }}>
                  <span>{expansionCopy.text(identifierLabel(u.state))}</span>{expansionCopy.text(" · ")}{expansionCopy.text(formatUserDateTime(u.createdAtUtc))}{expansionCopy.text(" —")}{expansionCopy.text(" ")}
                  {u.body}
                </li>
              )))}
            </ul>
          ) : null)}
          {expansionCopy.text(i.postmortemUrl ? (
            <p style={{ marginTop: 6 }}>
              <a href={i.postmortemUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11 }}>{expansionCopy.text("Postmortem")}</a>
            </p>
          ) : null)}
        </article>
      )))}
    </div>
  );
}

function overallBg(h: string): string {
  if (h === "OPERATIONAL") return "rgba(21, 128, 61, 0.10)";
  if (h === "DEGRADED" || h === "MAINTENANCE") return "rgba(161, 98, 7, 0.10)";
  if (h === "PARTIAL_OUTAGE" || h === "MAJOR_OUTAGE") return "rgba(185, 28, 28, 0.10)";
  return "rgba(15, 23, 42, 0.04)";
}

const tableStyle = { width: "100%", borderCollapse: "collapse" as const, fontSize: 12 };
const th = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0" } as const;
const td = { padding: "6px 8px", borderBottom: "1px solid #f1f5f9" } as const;