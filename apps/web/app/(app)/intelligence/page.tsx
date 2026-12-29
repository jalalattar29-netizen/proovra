"use client";
import { catalogOptionLabel } from "../../../lib/catalog-option-copy";
import { filterOptionLabel } from "../../../lib/filter-option-copy";
import {useAdvancedCopy as useExpansionCopy} from "../../../lib/advanced-copy/use-advanced-copy";

/**
 * Phase 15 — Intelligence operations console.
 *
 * Reviewer-and-above visibility into:
 *   - keyword search across title / filename / OCR / transcript /
 *     extracted entity values (governance-scoped)
 *   - extraction job queue (OCR / transcript / entity / similarity)
 *   - active provider configuration
 *   - semantic search availability
 *
 * Wording: every result region is operational. We NEVER claim
 * "authentic", "verified", "fake", "manipulated", or legal status.
 * The mandatory advisory disclaimer is rendered alongside every
 * AI-touched section.
 */

import { intelligenceProviderLabel } from "../../../lib/labels/workspaceOpsLabels";
import { identifierLabel } from "@proovra/shared";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { apiFetch } from "../../../lib/api";
import { useTeamId } from "../../../lib/platform-context";
import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { statusBadgeStyle } from "../../../components/ui/StatusBadge";
import { PageShell, PageHeader, PageSection } from "../../../components/ui/PageShell";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { DataTable } from "../../../components/ui/DataTable";
import { EmptyState } from "../../../components/ui/EmptyState";
import { FilterBar } from "../../../components/ui/FilterBar";
// Phase 2B (Intelligence consolidation) — the former standalone
// /intelligence-platform provider/cost/budget surface was merged here as
// the canonical Intelligence home; its content lives in this panel.
import { ProviderBudgetPanel } from "../../../components/intelligence/ProviderBudgetPanel";
// Phase 14 — SearchHit type removed; the inline keyword-search
// projection on this page has been retired in favor of a deep link
// into the canonical /search surface. Search-result rendering and
// governance gates are owned by /v1/search + apps/web/app/(app)/search.

type Job = {
  id: string;
  evidenceId: string;
  kind: string;
  status: string;
  provider: string | null;
  attemptCount: number;
  lastError: string | null;
  createdAt: string;
};

type Catalogs = {
  jobKinds: string[];
  jobStatuses: string[];
  disclaimer: string;
};

type Providers = {
  ocr: string;
  transcript: string;
  semanticEnabled: boolean;
};

// Phase 38.12 — wrap in canonical PageRouteGate.
export default function IntelligencePage() {
  return (
    <PageRouteGate routeId="workspace.intelligence">
      <IntelligencePageInner />
    </PageRouteGate>
  );
}

function IntelligencePageInner() {
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  // Phase 14 — Search functionality on this surface is consolidated
  // into the canonical /search page (Global Intelligence Search
  // Engine). The local /v1/intelligence/search affordance is replaced
  // with a deep link that pre-fills the operator query. The keyword
  // index, governance gates, saved views, and inspector all live on
  // the canonical surface.
  const [q, setQ] = useState("");

  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [catalogs, setCatalogs] = useState<Catalogs | null>(null);
  const [providers, setProviders] = useState<Providers | null>(null);
  const [jobStatusFilter, setJobStatusFilter] = useState<string>("");
  /**
   * B6-F-48 — the jobs read can be refused (a VIEWER lacks intelligence.read)
   * or fail. Either left Providers on "Loading…" forever and the table on "No
   * extraction jobs yet". Now each says what happened.
   */
  const [jobsError, setJobsError] = useState<"denied" | "failed" | null>(null);

  // B6-F-48 — the status filter and the advisory disclaimer come from the
  // catalog; it was never fetched, so the filter had one option and the
  // mandatory disclaimer never rendered.
  useEffect(() => {
    let cancelled = false;
    apiFetch("/v1/intelligence/catalogs", { method: "GET" })
      .then((res: Partial<Catalogs> | null) => {
        if (cancelled || !res) return;
        setCatalogs({
          jobKinds: Array.isArray(res.jobKinds) ? res.jobKinds : [],
          jobStatuses: Array.isArray(res.jobStatuses) ? res.jobStatuses : [],
          disclaimer: typeof res.disclaimer === "string" ? res.disclaimer : "",
        });
      })
      .catch(() => {
        /* the page header carries the advisory statement regardless */
      });
    return () => {
      cancelled = true;
    };
  }, []);


useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    const qs = new URLSearchParams();
    qs.set("teamId", teamId);
    if (jobStatusFilter) qs.set("status", jobStatusFilter);
    qs.set("limit", "100");
    setJobsError(null);
    apiFetch(`/v1/intelligence/jobs?${qs.toString()}`, { method: "GET" })
      .then(
        (res: { jobs: Job[]; providers: Providers }) => {
          if (cancelled) return;
          setJobs(res.jobs ?? []);
          setProviders(res.providers ?? null);
        },
      )
      .catch((err: { statusCode?: number } | null) => {
        if (cancelled) return;
        const status = err?.statusCode;
        setJobs([]);
        setJobsError(status === 403 || status === 404 ? "denied" : "failed");
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, jobStatusFilter]);

  const trimmedQ = q.trim();
  const canSearch = trimmedQ.length >= 2;
  const searchHref = canSearch
    ? `/search?q=${encodeURIComponent(trimmedQ)}`
    : "/search";

  const jobsCounts = useMemo(() => {
    if (!jobs) return null;
    return jobs.reduce<Record<string, number>>((acc, j) => {
      acc[j.status] = (acc[j.status] ?? 0) + 1;
      return acc;
    }, {});
  }, [jobs]);

  return (
    <PageShell
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Intelligence")}
          title={expansionCopy.text("Intelligence operations")}
          subtitle={
            <>{expansionCopy.text("Operator workspace for OCR, transcript, entity, similarity, and search signals. Everything below is")}{" "}
              <strong>{expansionCopy.text("advisory only")}</strong>{expansionCopy.text(" — these signals do not assert authenticity, manipulation, or legal admissibility.")}</>
          }
        />
      }
    >
      {!teamId ? (
        <EmptyState
          framed
          title={expansionCopy.text("No workspace selected")}
          purpose="Switch to a workspace to access evidence intelligence signals (advisory)."
        />
      ) : (
        <>
          <PageSection title={expansionCopy.text("Providers")}>
            <Card>
              {jobsError ? (
                <p style={mutedStyle} data-intelligence-providers-error={jobsError}>
                  {jobsError === "denied"
                    ? expansionCopy.text("Provider status is not available to your role in this workspace.")
                    : expansionCopy.text("Provider status could not be loaded just now.")}
                </p>
              ) : providers === null ? (
                <p style={mutedStyle}>{expansionCopy.text("Loading…")}</p>
              ) : (
                <div style={mutedStyle}>{expansionCopy.text("OCR: ")}<strong>{providers.ocr === "noop" ? expansionCopy.text("Not set up") : intelligenceProviderLabel(providers.ocr)}</strong>{expansionCopy.text(" · Transcript:")}{" "}
                  <strong>{providers.transcript === "noop" ? expansionCopy.text("Not set up") : intelligenceProviderLabel(providers.transcript)}</strong>{expansionCopy.text(" · Semantic search:")}{" "}
                  <strong>
                    {providers.semanticEnabled ? expansionCopy.text("enabled") : expansionCopy.text("disabled")}
                  </strong>{expansionCopy.text(". A provider that is not set up records its extraction jobs as skipped, with no text extracted.")}</div>
              )}
            </Card>
          </PageSection>

          <PageSection
            title={expansionCopy.text("Search")}
            description={expansionCopy.text("Workspace search is consolidated on the canonical Search surface. Enter a query and continue to Search, which runs keyword matching across titles, filenames, OCR text, transcript text, and extracted entity values, with saved views, governance filters, and the relationship inspector.")}
          >
            <Card>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  style={{ ...inputStyle, flex: "1 1 240px", minWidth: 200 }}
                  placeholder={expansionCopy.text("Search this workspace…")}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
                <Link
                  href={searchHref}
                  style={{
                    textDecoration: "none",
                    pointerEvents: canSearch ? "auto" : "none",
                  }}
                  aria-disabled={!canSearch}
                  tabIndex={canSearch ? undefined : -1}
                >
                  <Button variant="primary" disabled={!canSearch}>{expansionCopy.text("Open in Search")}</Button>
                </Link>
              </div>
              {/* PRO-AI1Z-05 — the same fact the Providers card states, from the
                  same read; nothing is claimed while it is unknown. */}
              {providers ? (
                <p style={{ ...mutedStyle, marginTop: 12 }} data-intelligence-semantic-note={providers.semanticEnabled ? "enabled" : "disabled"}>
                  {providers.semanticEnabled
                    ? expansionCopy.text("Semantic search is enabled in this deployment; Search can also match by meaning.")
                    : expansionCopy.text("Semantic search is not enabled in this deployment.")}
                </p>
              ) : null}
            </Card>
          </PageSection>

          <PageSection
            title={expansionCopy.text("Extraction jobs")}
            action={
              <FilterBar>
                <FilterBar.Select
                  label={expansionCopy.text("Status")}
                  value={jobStatusFilter}
                  onChange={setJobStatusFilter}
                  options={[
                    { value: "", label: filterOptionLabel("All statuses", expansionCopy.locale) },
                    ...(catalogs?.jobStatuses ?? []).map((s) => ({
                      value: s,
                      label:
                        jobsCounts?.[s] !== undefined
                          ? `${catalogOptionLabel(s, expansionCopy.locale, s)} (${jobsCounts[s]})`
                          : catalogOptionLabel(s, expansionCopy.locale, s),
                    })),
                  ]}
                />
              </FilterBar>
            }
          >
            <DataTable
              ariaLabel={expansionCopy.text("Extraction jobs")}
              loading={jobs === null}
              rows={jobs ?? []}
              getRowId={(j) => j.id}
              columns={[
                {
                  key: "evidence",
                  header: expansionCopy.text("Evidence"),
                  render: (j) => (
                    <div style={{ minWidth: 0 }}>
                      <Link
                        href={`/evidence/${j.evidenceId}`}
                        style={{ fontWeight: 600, color: "var(--ink-primary, #0f172a)" }}
                      >{expansionCopy.text("Evidence ")}{j.evidenceId.slice(0, 8)}{expansionCopy.text("…")}</Link>
                      <div style={mutedStyle}>{expansionCopy.text("kind ")}{expansionCopy.text(identifierLabel(j.kind))}{expansionCopy.text(" · attempts ")}{j.attemptCount}
                        {j.provider ? expansionCopy.text(` · provider ${identifierLabel(j.provider)}`) : ""}
                        {j.lastError ? ` · ${j.lastError}` : ""}
                      </div>
                    </div>
                  ),
                },
                {
                  key: "status",
                  header: expansionCopy.text("Status"),
                  align: "right",
                  nowrap: true,
                  render: (j) => (
                    <span style={statusBadgeStyle(j.status)}>{catalogOptionLabel(j.status, expansionCopy.locale, expansionCopy.text(identifierLabel(j.status)))}</span>
                  ),
                },
              ]}
              emptyState={
                jobsError ? (
                  <EmptyState
                    compact
                    title={
                      jobsError === "denied"
                        ? expansionCopy.text("Extraction jobs are not available to your role")
                        : expansionCopy.text("Extraction jobs could not be loaded")
                    }
                    purpose={
                      jobsError === "denied"
                        ? "Your role in this workspace does not include reading intelligence jobs."
                        : "This is not an empty list — the jobs could not be read just now."
                    }
                  />
                ) : (
                  <EmptyState
                    compact
                    title={expansionCopy.text("No extraction jobs yet")}
                    purpose="OCR, transcript, entity, and similarity jobs queued for this workspace appear here."
                  />
                )
              }
            />
          </PageSection>

          {catalogs ? (
            <p style={{ ...mutedStyle, marginTop: 4 }}>
              <em>{catalogs.disclaimer}</em>
            </p>
          ) : null}

          {/* Phase 2B — merged provider health / cost / budgets / quick-run
              from the deleted /intelligence-platform surface. */}
          <ProviderBudgetPanel />
        </>
      )}
    </PageShell>
  );
}

// -----------------------------------------------------------------------------
// Styles
// -----------------------------------------------------------------------------

const mutedStyle: React.CSSProperties = { fontSize: 13, color: "#64748b" };
const _badgeRowStyle: React.CSSProperties = {
  display: "flex",
  gap: 4,
  flexWrap: "wrap",
};
const _errorBoxStyle: React.CSSProperties = {
  marginTop: 12,
  padding: 12,
  background: "#fef2f2",
  color: "#7f1d1d",
  border: "1px solid #fecaca",
  borderRadius: 8,
  fontSize: 14,
};
const inputStyle: React.CSSProperties = {
  padding: "8px 12px",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  fontSize: 14,
  fontFamily: "inherit",
  color: "#0f172a",
  background: "#fff",
};
const _hitBadgeStyle: React.CSSProperties = {
  padding: "2px 8px",
  fontSize: 11,
  fontWeight: 600,
  borderRadius: 999,
  background: "#eff6ff",
  color: "#1e40af",
  border: "1px solid #93c5fd",
};

// Phase Final-Closure — local statusBadgeStyle removed; canonical
// version lives in components/ui/StatusBadge.tsx.
