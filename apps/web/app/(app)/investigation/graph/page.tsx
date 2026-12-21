"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../../../lib/advanced-copy/use-advanced-copy";
/**
 * Phase 31.18 — Graph Navigation Explorer (workspace-wide).
 *
 * The case-graph page (`/investigation/cases/[caseId]/graph`) is
 * scoped to one case. This page is the workspace-wide entry point —
 * lists recent seed nodes operators can open a graph view from.
 *
 * Consumes `/v1/graph/seeds` which returns up to 25 nodes per kind
 * across CASE, INCIDENT, REPORT, and EVIDENCE.
 *
 * Hard rules:
 *   * Tone is operational only. No forbidden vocabulary
 *     (tampered/forged/fake/authentic/admissible/proves/confirms/
 *     manipulated/doctored).
 *   * No storage internals, no signed URLs, no internal IDs leaking.
 *   * Bounded polling — 60s, paused when the tab is hidden.
 *   * Each seed pivots to the appropriate downstream surface (case
 *     graph for CASE, evidence detail for EVIDENCE, etc.).
 */

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { identifierLabel, identifierTextLabel } from "@proovra/shared";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { apiFetch } from "../../../../lib/api";
import { useCan, useTeamId } from "../../../../lib/platform-context";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { useHealthDestination } from "../../../../lib/navigation/healthDestination";
import { OperationalEmptyState } from "../../../../components/operational/OperationalEmptyState";
import { classifyInvestigationEmptyState } from "../../../../lib/empty-state/classifier";
import { formatUserDateTime } from "../../../../lib/date";
import { GraphCurationPanel } from "./_sections/GraphCurationPanel";
import { relationshipInspectorHref } from "../relationships/href";
type GraphSeedKind = "CASE" | "INCIDENT" | "REPORT" | "EVIDENCE";

type GraphSeed = {
  id: string;
  nodeKind: GraphSeedKind;
  externalId: string;
  safeLabel: string | null;
  updatedAtUtc: string;
};

type SeedsResponse = {
  nodes: GraphSeed[];
};

const SEED_KIND_LABELS: Record<GraphSeedKind, string> = {
  CASE: "Cases",
  INCIDENT: "Incidents",
  REPORT: "Reports",
  EVIDENCE: "Recent evidence",
};

// Singular human-readable labels used in section-level empty-state copy.
// Replaces the prior `kind.toLowerCase()` leak that surfaced enum
// identifiers ("case", "incident", "report", "evidence") directly to the
// operator. Keep both maps in sync if a new GraphSeedKind is added.
const SEED_KIND_SINGULAR_LABELS: Record<GraphSeedKind, string> = {
  CASE: "case",
  INCIDENT: "incident",
  REPORT: "report",
  EVIDENCE: "evidence",
};

const FILTER_OPTIONS: Array<{ value: GraphSeedKind | "ALL"; label: string }> = [
  { value: "ALL", label: "All seeds" },
  { value: "CASE", label: "Cases only" },
  { value: "INCIDENT", label: "Incidents only" },
  { value: "REPORT", label: "Reports only" },
  { value: "EVIDENCE", label: "Evidence only" },
];

// Phase 38.13 — wrap in canonical PageRouteGate.
export default function GraphExplorerPage() {
  return (
    <PageRouteGate routeId="investigation.graph">
      <GraphExplorerPageInner />
    </PageRouteGate>
  );
}

function GraphExplorerPageInner() {
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  // Wave 2 Phase 4 — diagnostics + admin-action gate.
  // ADM-013 PHASE 1 — `useHealthDestination()` is the ONE authority for where
  // "check the health" goes for THIS actor: Platform Observability for platform
  // staff, workspace health for a tenant operator, and null for an actor with
  // neither authority. It returns the label with the href so the link text can
  // never disagree with the destination.
  const healthDestination = useHealthDestination();
  const canDiagnostics = Boolean(healthDestination);
  // Wave 2 Phase 6 — graph mutation actions gated by EVIDENCE_MANAGE.
  const canMutate = useCan("EVIDENCE_MANAGE");
  const [seeds, setSeeds] = useState<GraphSeed[] | null>(null);
  const [filter, setFilter] = useState<GraphSeedKind | "ALL">("ALL");
  const [error, setError] = useState<string | null>(null);
  // Wave 2 Phase 4 — capture the underlying error for classifier resolution.
  const [fetchError, setFetchError] = useState<Error | null>(null);
  const [lastFetchAt, setLastFetchAt] = useState<number | null>(null);
  // Wave 2 Phase 6 — refresh + export action state.
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [reconcileMessage, setReconcileMessage] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  
useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const load = async () => {
      try {
        const res = (await apiFetch(
          `/v1/graph/seeds?teamId=${encodeURIComponent(teamId)}&perKindLimit=25`,
          { method: "GET" },
        )) as SeedsResponse;
        if (cancelled) return;
        setSeeds(res.nodes ?? []);
        setLastFetchAt(Date.now());
        setError(null);
        // Wave 2 Phase 4 — clear classifier fetch-error on success.
        setFetchError(null);
      } catch (err) {
        if (!cancelled) {
          setError("graph_seeds_unavailable");
          setFetchError(
            err instanceof Error ? err : new Error("graph_seeds_unavailable"),
          );
        }
      }
    };

    void load();
    timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void load();
    }, 60_000);
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [teamId]);

  const grouped = useMemo(() => {
    if (!seeds) return null;
    const buckets: Record<GraphSeedKind, GraphSeed[]> = {
      CASE: [],
      INCIDENT: [],
      REPORT: [],
      EVIDENCE: [],
    };
    for (const s of seeds) {
      if (filter !== "ALL" && s.nodeKind !== filter) continue;
      if (buckets[s.nodeKind]) {
        buckets[s.nodeKind].push(s);
      }
    }
    return buckets;
  }, [seeds, filter]);

  const ageSeconds = useMemo(() => {
    if (!lastFetchAt) return null;
    return Math.floor((Date.now() - lastFetchAt) / 1000);
  }, [lastFetchAt]);

  const kindOrder: GraphSeedKind[] = ["CASE", "INCIDENT", "REPORT", "EVIDENCE"];

  // Wave 2 Phase 6 — graph reconcile action (canonical
  // POST /v1/graph/reconcile, Wave 1).
  const handleReconcile = async () => {
    if (!teamId || reconcileBusy) return;
    setReconcileBusy(true);
    setReconcileMessage(null);
    try {
      await apiFetch(
        `/v1/graph/reconcile?teamId=${encodeURIComponent(teamId)}`,
        {
          method: "POST",
          body: JSON.stringify({ reason: "operator_refresh" }),
          headers: { "Content-Type": "application/json" },
        },
      );
      setReconcileMessage("Reconcile queued.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setReconcileMessage(
        /403|forbidden/i.test(msg)
          ? "You do not have permission to refresh the graph."
          : "Unable to queue reconcile. Try again.",
      );
    } finally {
      setReconcileBusy(false);
    }
  };

  // Wave 2 Phase 6 — graph JSON export. Downloads as an attachment.
  const handleExport = async () => {
    if (!teamId || exportBusy) return;
    setExportBusy(true);
    setExportError(null);
    try {
      const res = (await apiFetch("/v1/graph/export", {
        method: "POST",
        body: JSON.stringify({ teamId }),
        headers: { "Content-Type": "application/json" },
      })) as { nodes: unknown[]; edges: unknown[]; generatedAtUtc: string };
      // Trigger browser download.
      if (typeof window !== "undefined") {
        const blob = new Blob([JSON.stringify(res, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `investigation-graph-${res.generatedAtUtc.slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setExportError(
        /403|forbidden/i.test(msg)
          ? "You do not have permission to export the graph."
          : "Unable to generate export. Try again.",
      );
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <div style={pageStyle}>
      <header style={headerStyle}>
        <div>
          <h1 style={titleStyle}>{expansionCopy.text("Investigation graph explorer")}</h1>
          <p style={subtitleStyle}>{expansionCopy.text("Workspace-wide entry point for the investigation graph. Each row is a graph seed — open one to inspect its connected evidence, review tasks, escalations, exports, reports, and verification packages.")}</p>
        </div>
        <div style={headerRightStyle}>
          <span style={freshnessPillStyle(error, ageSeconds, teamId)}>
            {error
              ? expansionCopy.text("Graph unavailable — retrying")
              : !teamId
                ? expansionCopy.text("loading workspace…")
                : ageSeconds == null
                  ? expansionCopy.text("loading…")
                  : expansionCopy.text(`updated ${ageSeconds}s ago`)}
          </span>
          <Link href="/investigation" style={pivotLinkStyle}>{expansionCopy.text("← Investigation overview")}</Link>
        </div>
      </header>

      {/* PHASE 12 — VERTICAL B. Graph curation lives on the explorer,
          next to the seeds it operates on, rather than as a separate
          product. Diagnostics, search, evidence neighbourhood, and
          operator-asserted relationships (with provenance + duplicate
          idempotency) are all here. */}
      <GraphCurationPanel
        teamId={teamId}
        canCurate={canMutate}
        canViewDiagnostics={canDiagnostics}
      />

      <section style={controlsRowStyle}>
        <span id="graph-seed-kind-label" style={controlsLabelStyle}>{expansionCopy.text("Seed kind")}</span>
        <AppListbox
          ariaLabelledby="graph-seed-kind-label"
          value={filter}
          options={[
            ...FILTER_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
          ]}
          onChange={(next) => setFilter(next as GraphSeedKind | "ALL")}
        />
        <Link
          href="/investigation/duplicates"
          style={pivotLinkSecondaryStyle}
        >{expansionCopy.text("→ Duplicate review")}</Link>
        <Link href="/investigation/timeline" style={pivotLinkSecondaryStyle}>{expansionCopy.text("→ Timeline")}</Link>
        <Link href="/investigation/reviewers" style={pivotLinkSecondaryStyle}>{expansionCopy.text("→ Reviewers")}</Link>
        {/* Wave 2 Phase 6 — graph refresh + export actions. */}
        {canMutate ? (
          <button
            type="button"
            data-action="run-graph-refresh"
            onClick={() => void handleReconcile()}
            disabled={reconcileBusy || !teamId}
            style={actionPrimaryStyle(reconcileBusy)}
          >
            {reconcileBusy ? expansionCopy.text("Refreshing…") : expansionCopy.text("Run graph refresh")}
          </button>
        ) : null}
        <button
          type="button"
          data-action="export-graph"
          onClick={() => void handleExport()}
          disabled={exportBusy || !teamId}
          style={actionSecondaryStyle(exportBusy)}
        >
          {exportBusy ? expansionCopy.text("Exporting…") : expansionCopy.text("Export graph")}
        </button>
        {reconcileMessage ? (
          <span style={actionMessageStyle}>{reconcileMessage}</span>
        ) : null}
        {exportError ? (
          <span style={actionErrorStyle}>{exportError}</span>
        ) : null}
      </section>

      {grouped == null ? (
        <p style={emptyStyle}>{expansionCopy.text("Loading…")}</p>
      ) : (
        <div style={sectionsStyle}>
          {(seeds?.length ?? 0) === 0 ? (
            // Wave 2 Phase 4 — classifier-driven empty state.
            (() => {
              const { classification, reason } =
                classifyInvestigationEmptyState(
                  {
                    data: seeds,
                    fetchError,
                    permission: "allowed",
                  },
                  "graph",
                );
              return (
                <OperationalEmptyState
                  classification={classification}
                  reason={reason}
                  nextAction={{ label: "Capture evidence", href: "/capture" }}
                  adminAction={{ label: "Open cases", href: "/cases" }}
                  diagnosticsLink={healthDestination?.href}
                  diagnosticsLabel={healthDestination?.label}
                  isAdmin={canDiagnostics}
                />
              );
            })()
          ) : (
            kindOrder.map((kind) => {
              const bucket = grouped[kind];
              if (filter !== "ALL" && kind !== filter) return null;
              return (
                <SeedSection
                  key={kind}
                  kind={kind}
                  title={expansionCopy.text(SEED_KIND_LABELS[kind])}
                  seeds={bucket}
                />
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

function SeedSection({
  kind,
  title,
  seeds,
}: {
  kind: GraphSeedKind;
  title: string;
  seeds: GraphSeed[];
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <section style={sectionStyle}>
      <div style={sectionHeaderStyle}>
        <h2 style={sectionTitleStyle}>{title}</h2>
        <span style={sectionCountStyle}>
          {seeds.length} {seeds.length === 1 ? expansionCopy.text("seed") : expansionCopy.text("seeds")}
        </span>
      </div>
      {seeds.length === 0 ? (
        <p style={sectionEmptyStyle}>{expansionCopy.text("No ")}{expansionCopy.text(SEED_KIND_SINGULAR_LABELS[kind])}{expansionCopy.text(" entries in the workspace map yet.")}</p>
      ) : (
        <ul style={listStyle}>
          {seeds.map((s) => (
            <SeedRow key={s.id} seed={s} />
          ))}
        </ul>
      )}
    </section>
  );
}

function SeedRow({ seed }: { seed: GraphSeed }) {
  const expansionCopy = useExpansionCopy();
  const href = pivotHref(seed);
  // Phase 14 — when the seed is an ENTITY-kind node (extracted person /
  // location / organization), expose a "Search for this entity"
  // affordance that pivots into the canonical /search surface. The
  // current /v1/graph/seeds projection does not include ENTITY rows;
  // the check is a runtime guard so the affordance is ready the
  // moment the projection is widened, without coupling the UI to a
  // schema migration.
  const isEntity = String(seed.nodeKind).toUpperCase() === "ENTITY";
  const searchLabel = seed.safeLabel ?? "";
  return (
    <li style={rowStyle}>
      <div style={rowMainStyle}>
        <div style={kindBadgeStyle(seed.nodeKind)}>{expansionCopy.text(identifierLabel(seed.nodeKind))}</div>
        <div style={rowBodyStyle}>
          <div style={labelStyle}>
            {seed.safeLabel ? identifierTextLabel(seed.safeLabel) : expansionCopy.text(identifierLabel(seed.nodeKind))}
          </div>
          <div style={mutedRowStyle}>{expansionCopy.text("updated ")}{formatDateTime(seed.updatedAtUtc)}
          </div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        {isEntity && searchLabel ? (
          <Link
            href={`/search?q=${encodeURIComponent(searchLabel)}`}
            style={pivotLinkSmallStyle}
          >{expansionCopy.text("Search for this entity")}</Link>
        ) : null}
        {href ? (
          <Link href={href} style={pivotLinkSmallStyle}>{expansionCopy.text("Open")}</Link>
        ) : null}
      </div>
    </li>
  );
}

function pivotHref(seed: GraphSeed): string | null {
  switch (seed.nodeKind) {
    case "CASE":
      return `/investigation/cases/${seed.externalId}/graph`;
    case "EVIDENCE":
      return `/evidence/${seed.externalId}`;
    default:
      // PRO-K1C-06 — the inspector needs a case; a seed that does not name
      // one (INCIDENT / REPORT / future kinds) has no inspector link.
      return relationshipInspectorHref({ caseId: (seed as { caseId?: string | null }).caseId ?? null, nodeId: seed.id });
  }
}

function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return formatUserDateTime(iso);
  } catch {
    return iso;
  }
}

const pageStyle: React.CSSProperties = {
  padding: 24,
  maxWidth: 1280,
  margin: "0 auto",
  fontFamily:
    "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  color: "#0f172a",
};

const headerStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: 16,
  marginBottom: 20,
};

const headerRightStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-end",
  gap: 6,
};

const titleStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 22,
  fontWeight: 700,
};

const subtitleStyle: React.CSSProperties = {
  margin: "4px 0 0 0",
  fontSize: 13,
  color: "#64748b",
  maxWidth: 760,
  lineHeight: 1.5,
};

const pivotLinkStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "#1e40af",
  textDecoration: "none",
};

const pivotLinkSecondaryStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: "#1e40af",
  textDecoration: "none",
  background: "#eff6ff",
  border: "1px solid #bfdbfe",
  borderRadius: 999,
  padding: "3px 10px",
};

const pivotLinkSmallStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: "#1e40af",
  textDecoration: "none",
  background: "#eff6ff",
  border: "1px solid #bfdbfe",
  borderRadius: 6,
  padding: "3px 10px",
  whiteSpace: "nowrap",
};

function freshnessPillStyle(
  err: string | null,
  ageSeconds: number | null,
  teamId: string | null,
): React.CSSProperties {
  let bg = "#eff6ff";
  let border = "#bfdbfe";
  let color = "#1e40af";
  if (err) {
    bg = "#fef2f2";
    border = "#fca5a5";
    color = "#991b1b";
  } else if (!teamId || ageSeconds == null) {
    bg = "#f1f5f9";
    border = "#cbd5e1";
    color = "#334155";
  } else if (ageSeconds > 180) {
    bg = "#fffbeb";
    border = "#fcd34d";
    color = "#92400e";
  }
  return {
    padding: "4px 12px",
    fontSize: 11,
    fontWeight: 600,
    background: bg,
    border: `1px solid ${border}`,
    color,
    borderRadius: 999,
    whiteSpace: "nowrap",
  };
}

function actionPrimaryStyle(busy: boolean): React.CSSProperties {
  return {
    fontSize: 11,
    fontWeight: 600,
    color: "#ffffff",
    background: busy ? "#1e3a8a" : "#1e40af",
    border: "1px solid #1e3a8a",
    borderRadius: 6,
    padding: "5px 12px",
    cursor: busy ? "wait" : "pointer",
    whiteSpace: "nowrap",
  };
}

function actionSecondaryStyle(busy: boolean): React.CSSProperties {
  return {
    fontSize: 11,
    fontWeight: 600,
    color: "#1e40af",
    background: busy ? "#dbeafe" : "#eff6ff",
    border: "1px solid #bfdbfe",
    borderRadius: 6,
    padding: "5px 12px",
    cursor: busy ? "wait" : "pointer",
    whiteSpace: "nowrap",
  };
}

const actionMessageStyle: React.CSSProperties = {
  fontSize: 11,
  color: "#166534",
  background: "#ecfdf5",
  border: "1px solid #bbf7d0",
  borderRadius: 6,
  padding: "3px 8px",
};

const actionErrorStyle: React.CSSProperties = {
  fontSize: 11,
  color: "#991b1b",
  background: "#fef2f2",
  border: "1px solid #fca5a5",
  borderRadius: 6,
  padding: "3px 8px",
};

const controlsRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  flexWrap: "wrap",
  marginBottom: 20,
  padding: 12,
  background: "#f8fafc",
  border: "1px solid #e2e8f0",
  borderRadius: 8,
};

const controlsLabelStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "#475569",
};

const emptyStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "#64748b",
  lineHeight: 1.5,
  background: "#f8fafc",
  border: "1px solid #e5e7eb",
  borderRadius: 8,
  padding: 14,
};

const sectionsStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 18,
};

const sectionStyle: React.CSSProperties = {
  background: "#ffffff",
  border: "1px solid #e5e7eb",
  borderRadius: 8,
  overflow: "hidden",
};

const sectionHeaderStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  padding: "10px 14px",
  background: "#f1f5f9",
  borderBottom: "1px solid #e2e8f0",
};

const sectionTitleStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 13,
  fontWeight: 700,
  color: "#0f172a",
};

const sectionCountStyle: React.CSSProperties = {
  fontSize: 11,
  color: "#64748b",
  fontWeight: 500,
};

const sectionEmptyStyle: React.CSSProperties = {
  margin: 0,
  padding: 14,
  fontSize: 12,
  color: "#64748b",
};

const listStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: 0,
};

const rowStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  padding: "10px 14px",
  borderBottom: "1px solid #f1f5f9",
};

const rowMainStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
  flex: 1,
};

const rowBodyStyle: React.CSSProperties = {
  minWidth: 0,
};

const labelStyle: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: "#0f172a",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const mutedRowStyle: React.CSSProperties = {
  fontSize: 11,
  color: "#64748b",
  marginTop: 2,
};

function kindBadgeStyle(k: GraphSeedKind): React.CSSProperties {
  const palette: Record<GraphSeedKind, [string, string, string]> = {
    CASE: ["#eff6ff", "#bfdbfe", "#1e40af"],
    INCIDENT: ["#fef2f2", "#fca5a5", "#991b1b"],
    REPORT: ["#f5f3ff", "#ddd6fe", "#5b21b6"],
    EVIDENCE: ["#ecfdf5", "#bbf7d0", "#166534"],
  };
  const [bg, border, color] = palette[k];
  return {
    padding: "3px 9px",
    fontSize: 10,
    fontWeight: 700,
    background: bg,
    border: `1px solid ${border}`,
    color,
    borderRadius: 999,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    whiteSpace: "nowrap",
  };
}
