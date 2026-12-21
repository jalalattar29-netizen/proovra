"use client";
import {useClosureCopy} from "../../../../lib/closure-copy/use-closure-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

/**
 * Archive Tiers — operator surface for HOT / WARM / COLD / DEEP_ARCHIVE
 * tier management.
 *
 * Evidence Lifecycle REAL FIX root cause:
 *   - The previous implementation typed the `/v1/lifecycle/archive/costs`
 *     response as `Array<{tier, storageGbMonthUsd, retrievalGbUsd}>`.
 *   - The actual backend (`projectArchiveCostsByTier`) returns
 *     `Record<ArchiveTier, {evidenceCount, totalCostUsdMicrosPerMonth}>`
 *     — a per-tier OBJECT keyed by tier name, with evidence count and
 *     accumulated cost in USD micros per month.
 *   - The runtime cast `as ArchiveCost[]` was a TypeScript lie. At
 *     render time the array-style lookup threw "find is not a function"
 *     because `costs` was actually an object, not an array.
 *   - My previous error-boundary "fix" caught that throw and showed a
 *     generic "section unavailable" mask — which the user (rightly)
 *     rejected as hiding the bug rather than fixing it.
 *
 * This rewrite:
 *   - Types match the real backend shape.
 *   - Per-tier cards render evidence count + monthly cost (converted
 *     from micros → USD, formatted with the host locale).
 *   - Per-tier card never throws — every field is guarded.
 *   - The page renders even when the cost endpoint returns 4xx/5xx
 *     OR when the transitions endpoint fails — independent sections.
 *   - DEEP_ARCHIVE replaces FROZEN to match the canonical backend enum
 *     (`services/api/src/services/lifecycle/archive-tier.service.ts:540`).
 */

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { useCallback, useEffect, useState } from "react";

import { identifierLabel } from "@proovra/shared";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { DataTable, type DataTableColumn } from "../../../../components/ui/DataTable";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { apiFetch } from "../../../../lib/api";
import {
  DenialBanner,
  resolveLifecycleError,
  type LifecycleDenial,
} from "../_shared";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { formatUserDate } from "../../../../lib/date";


interface ArchiveTransition {
  id: string;
  evidenceId: string;
  fromTier: string;
  toTier: string;
  state: string;
  initiatedAtUtc: string;
}

// Backend returns: Record<ArchiveTier, ArchiveTierCostBucket>
// Source of truth: services/api/src/services/lifecycle/archive-tier.service.ts:540
interface ArchiveTierCostBucket {
  evidenceCount: number;
  totalCostUsdMicrosPerMonth: number;
}

type ArchiveCostBuckets = Partial<Record<string, ArchiveTierCostBucket>>;

// Canonical tier list. DEEP_ARCHIVE matches the backend enum; FROZEN
// was a UI-only invention that never existed in the backend.
const ARCHIVE_TIERS = ["HOT", "WARM", "COLD", "DEEP_ARCHIVE"] as const;

const TIER_LABELS: Record<string, string> = {
  HOT: "HOT",
  WARM: "WARM",
  COLD: "COLD",
  DEEP_ARCHIVE: "DEEP ARCHIVE",
};

const TIER_COLORS: Record<string, string> = {
  HOT: "#fef3c7",
  WARM: "#ffe4e6",
  COLD: "#dbeafe",
  DEEP_ARCHIVE: "#f3f4f6",
};

const TIER_DESCRIPTIONS: Record<string, string> = {
  HOT: "Live evidence — fastest access, highest storage cost.",
  WARM: "Recent evidence — moderate access, moderate cost.",
  COLD: "Older evidence — slower access, lower cost.",
  DEEP_ARCHIVE: "Long-term retention — slowest access, cheapest storage.",
};

/**
 * PV-STATE-001 — ONE resolver for every refusal on this page: the segment's
 * shared `resolveLifecycleError` (product-language banner, every status),
 * replacing a private copy that recognised two 403 shapes and silently
 * dropped everything else — so any other failure left the page looking empty.
 */
function applyDenial(err: unknown, setDenial: (v: LifecycleDenial | null) => void): void {
  setDenial(resolveLifecycleError(err));
}

export default function ArchivePage() {
  // No LifecycleSectionBoundary wrap here — the real fix is upstream:
  // costs is now the correct shape (object, not array), so the page
  // does not throw. Adding a boundary would only re-introduce a
  // generic "section unavailable" mask if a future bug crept in.
  return (
    <PageRouteGate routeId="workspace.evidence_lifecycle">
      <Shell />
    </PageRouteGate>
  );
}

function safeDate(input: string | null | undefined): string {
  if (!input) return "—";
  const d = new Date(input);
  return Number.isNaN(d.getTime()) ? "—" : formatUserDate(input);
}

function formatMicrosUsd(micros: number | undefined | null): string {
  if (typeof micros !== "number" || !Number.isFinite(micros) || micros <= 0) {
    return "$0.00";
  }
  const dollars = micros / 1_000_000;
  if (dollars < 0.01) return "<$0.01";
  return `$${dollars.toFixed(2)}`;
}

function formatCount(n: number | undefined | null): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "0";
  return n.toLocaleString();
}

function Shell() {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const [transitions, setTransitions] = useState<ArchiveTransition[]>([]);
  const [costs, setCosts] = useState<ArchiveCostBuckets>({});
  const [transitionsError, setTransitionsError] = useState<string | null>(null);
  const [costsError, setCostsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [denial, setDenial] = useState<LifecycleDenial | null>(null);

  // Manual transition form
  const [evidenceId, setEvidenceId] = useState("");
  const [toTier, setToTier] = useState<string>(ARCHIVE_TIERS[0]);
  const [transitioning, setTransitioning] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    setDenial(null);
    setTransitionsError(null);
    setCostsError(null);
    // allSettled — each section renders independently. A failure in
    // the cost endpoint must NOT blank the transitions table and
    // vice versa.
    const [tRes, cRes] = await Promise.allSettled([
      apiFetch("/v1/lifecycle/archive/transitions", { method: "GET" }),
      apiFetch("/v1/lifecycle/archive/costs", { method: "GET" }),
    ]);
    // Transitions branch.
    if (tRes.status === "fulfilled") {
      const value = tRes.value as { transitions?: unknown } | null;
      const list = Array.isArray(value?.transitions)
        ? (value!.transitions as ArchiveTransition[])
        : [];
      setTransitions(list);
    } else {
      setTransitions([]);
      const msg = toSafeUserError(tRes.reason, {
        message: "Could not load transitions",
      }).message;
      setTransitionsError(msg);
    }
    // Costs branch — backend returns `{costs: Record<tier, bucket>}`.
    // Defensive: accept either an object OR a (legacy) array shape so a
    // future backend response refactor doesn't break this page.
    if (cRes.status === "fulfilled") {
      const value = cRes.value as { costs?: unknown } | null;
      const raw = value?.costs;
      let buckets: ArchiveCostBuckets = {};
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        // Canonical shape — already a Record<tier, bucket>.
        buckets = raw as ArchiveCostBuckets;
      } else if (Array.isArray(raw)) {
        // Legacy / hypothetical shape — array of {tier, evidenceCount, ...}.
        for (const item of raw) {
          if (item && typeof item === "object" && typeof (item as { tier?: unknown }).tier === "string") {
            buckets[(item as { tier: string }).tier] = item as ArchiveTierCostBucket;
          }
        }
      }
      setCosts(buckets);
    } else {
      setCosts({});
      const msg = toSafeUserError(cRes.reason, {
        message: "Could not load tier cost data",
      }).message;
      setCostsError(msg);
    }
    // If both rejected with a 403 entitlement denial, show the denial banner.
    if (tRes.status === "rejected" && cRes.status === "rejected") {
      applyDenial(tRes.reason, setDenial);
    }
    setBusy(false);
  }, []);

  const doTransition = useCallback(async () => {
    setTransitioning(true);
    setDenial(null);
    try {
      // Lifecycle Consolidation — backend route is singular: /transition.
      // The GET list endpoint remains plural at /transitions.
      await apiFetch("/v1/lifecycle/archive/transition", {
        method: "POST",
        body: JSON.stringify({ evidenceId, toTier }),
      });
      setEvidenceId("");
      await refresh();
    } catch (err) {
      applyDenial(err, setDenial);
    } finally {
      setTransitioning(false);
    }
  }, [evidenceId, toTier, refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <PageShell
      data-archive-page
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Evidence Lifecycle")}
          title={expansionCopy.text("Archive Tiers")}
          subtitle={closureCopy.text("Move evidence between storage tiers based on age and access patterns. Tier costs are accumulated from the underlying object storage (S3-class) and shown as monthly USD.")}
          primaryAction={
            <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              variant="primary"
              loading={busy}
              disabled={busy}
              onClick={() => void refresh()}
            >
              {expansionCopy.text(busy ? "Loading…" : "Refresh")}
            </Button>
          }
          contextStrip={
            <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              href="/evidence-lifecycle"
              style={{
                fontSize: 12,
                color: "#4338ca",
                fontWeight: 600,
                textDecoration: "none",
              }}
            >{expansionCopy.text("← Back to Lifecycle Operations")}</a>
          }
        />
      }
    >
      {expansionCopy.text(denial ? <DenialBanner denial={denial} /> : null)}

      {/* Tier cards — ALWAYS render the 4 tier cards, even if cost data fails. */}
      <section
        data-archive-tier-cards
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 10,
          marginBottom: 16,
        }}
      >
        {expansionCopy.text(ARCHIVE_TIERS.map((tier) => {
          const bucket = costs[tier];
          const count = bucket?.evidenceCount;
          const cost = bucket?.totalCostUsdMicrosPerMonth;
          return (
            <Card
              key={tier}
              padding="compact"
              data-archive-tier={tier}
              style={{ background: TIER_COLORS[tier] ?? "#f9fafb" }}
            >
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ display: "block", marginBottom: 4, fontSize: 14 }}>
                {expansionCopy.text(TIER_LABELS[tier] ?? tier)}
              </strong>
              <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 8 }}>
                {expansionCopy.text(TIER_DESCRIPTIONS[tier] ?? "")}
              </small>
              {expansionCopy.text(costsError ? (
                <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 11, color: "#92400e" }}>{expansionCopy.text("No cost data configured.")}</small>
              ) : bucket ? (
                <div style={{ fontSize: 12, color: "#0f172a" }}>
                  <div>
                    <strong>{formatCount(count)}</strong>
                    <small style={{ marginLeft: 4, color: "#475569" }}>{expansionCopy.plural("evidence item", count === 1)}
                    </small>
                  </div>
                  <div style={{ marginTop: 2 }}>
                    <strong>{formatMicrosUsd(cost)}</strong>
                    <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ marginLeft: 4, color: "#475569" }}>{expansionCopy.text("per month")}</small>
                  </div>
                </div>
              ) : (
                <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#94a3b8" }}>{expansionCopy.text("No evidence in this tier.")}</small>
              ))}
            </Card>
          );
        }))}
      </section>

      {/* Cost endpoint error — surfaced as a small banner, NOT a section crash. */}
      {expansionCopy.text(costsError ? (
        <div
          role="status"
          data-archive-costs-error
          style={{
            padding: 8,
            background: "#fffbeb",
            border: "1px solid #fcd34d",
            color: "#78350f",
            borderRadius: 8,
            fontSize: 11,
            marginBottom: 12,
          }}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Tier cost data unavailable.")}</strong>{expansionCopy.text(" Per-tier evidence counts and monthly USD totals could not be computed for this workspace. The transition history below is still accurate.")}</div>
      ) : null)}

      {/* Manual transition form */}
      <Card
        variant="admin"
        data-archive-transition-form
        title={expansionCopy.text("Manual tier transition")}
      >
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, fontSize: 12, color: "#475569", marginBottom: 10 }}>{expansionCopy.text("Move a specific evidence item to a different storage tier. The automatic age-based scheduler usually handles this for you; manual transitions are for one-off corrections.")}</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={labelStyle}>{expansionCopy.text("Evidence ID")}<input
              style={inputStyle}
              value={evidenceId}
              onChange={(e) => setEvidenceId(e.target.value)}
              placeholder={expansionCopy.text("Evidence ID")}
            />
          </label>
          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={labelStyle}>{expansionCopy.text("Target tier")}<AppListbox
              value={toTier}
              options={[
                ...ARCHIVE_TIERS.map((t) => ({ value: t, label: TIER_LABELS[t] ?? t })),
              ]}
              onChange={(next) => setToTier(next)}
            />
          </label>
          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            variant="primary"
            loading={transitioning}
            disabled={transitioning || !evidenceId}
            onClick={() => void doTransition()}
            title={!evidenceId ? closureCopy.text("Enter an evidence ID first") : closureCopy.text("Move to target tier")}
          >
            {expansionCopy.text(transitioning ? "Transitioning…" : "Move tier")}
          </Button>
        </div>
      </Card>

      {/* Transitions table */}
      <PageSection
        data-archive-transitions
        title={expansionCopy.text("Transition history")}
        action={
          <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#64748b", fontSize: 11 }}>
            {transitions.length}{expansionCopy.text(" transition")}{expansionCopy.text(transitions.length === 1 ? "" : "s")}
          </small>
        }
      >
        {expansionCopy.text(transitionsError ? (
          <div
            role="status"
            style={{
              padding: 10,
              background: "#fffbeb",
              border: "1px solid #fcd34d",
              color: "#78350f",
              borderRadius: 6,
              fontSize: 12,
            }}
          >
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Transition history unavailable.")}</strong> {transitionsError}
          </div>
        ) : (
          <DataTable<ArchiveTransition>
            ariaLabel={expansionCopy.text("Archive tier transitions")}
            columns={closureCopy.columns(TRANSITION_COLUMNS)}
            rows={transitions}
            getRowId={(t) => t.id}
            emptyState={
              <EmptyState
                title={expansionCopy.text("No archived evidence yet")}
                purpose="No tier transitions have been recorded yet for this workspace. Evidence moves through storage tiers automatically as it ages, or via a manual transition above."
              />
            }
          />
        ))}
      </PageSection>
    </PageShell>
  );
}

const TRANSITION_COLUMNS: DataTableColumn<ArchiveTransition>[] = [
  { key: "evidenceId", header: "Evidence ID", render: (t) => <code>{t.evidenceId}</code> },
  { key: "from", header: "From", render: (t) => TIER_LABELS[t.fromTier] ?? t.fromTier },
  { key: "to", header: "To", render: (t) => TIER_LABELS[t.toTier] ?? t.toTier },
  { key: "state", header: "State", render: (t) => <strong>{identifierLabel(t.state)}</strong> },
  { key: "initiated", header: "Initiated", render: (t) => safeDate(t.initiatedAtUtc) },
];

const labelStyle = {
  display: "flex",
  flexDirection: "column" as const,
  gap: 2,
  fontSize: 11,
  fontWeight: 600,
};
const inputStyle = {
  fontSize: 12,
  padding: "4px 6px",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  background: "#fff",
  minWidth: 140,
} as const;
