"use client";
import { displayStatus } from "../../lib/evidence-copy/display-status";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * Phase 28-G — Governance Snapshot Panel.
 *
 * Consumes `GET /v1/evidence/:id/governance-snapshot` from Phase 28-D
 * and renders a dense operational summary on Evidence Detail.
 *
 * Hard contracts:
 *   - FAIL-CLOSED: when the snapshot cannot load, render the
 *     `GovernanceSnapshotUnavailableNotice`. NEVER imply success when
 *     state is unknown.
 *   - Safe-wording: render only the backend's bounded drift label
 *     (Storage governance drift). The brief forbids any wording that
 *     implies content-integrity tampering / forgery / alteration —
 *     this component never renders those words.
 *   - No private notes / no raw payloads / no secrets surface here.
 *     The snapshot endpoint already strips those.
 */

import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { useEffect, useState } from "react";

import { apiFetch } from "../../lib/api";
import { GovernanceSnapshotUnavailableNotice } from "./OperationalEmptyState";
import { OPS_INK, OPS_SURFACE, OPS_TONES } from "./tokens";

type GovernanceWarning = {
  code: string;
  label: string;
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
};

type GovernanceSnapshot = {
  evidenceId: string;
  teamId: string;
  generatedAtUtc: string;
  lifecycle: { state: string; label: string; isTerminal: boolean };
  review: {
    workflowId: string | null;
    status: string | null;
    slaStatus: string | null;
    activeEscalationId: string | null;
    activeEscalationSeverity: string | null;
  };
  legalHold: {
    hasActiveDirectHold: boolean;
    hasActiveCaseHold: boolean;
    directHoldCount: number;
    caseHoldCount: number;
    blocksExport: boolean;
  };
  retention: {
    bound: boolean;
    immutable: boolean;
    expired: boolean;
    retentionUntilUtc: string | null;
  };
  destruction: {
    activeReviewId: string | null;
    activeReviewStatus: string | null;
    eligible: boolean;
    blockedReason: string | null;
  };
  export: {
    eligible: boolean;
    outcome: string;
    reason: string;
    label: string;
  };
  package: {
    eligible: boolean;
    outcome: string;
    reason: string;
    label: string;
  };
  immutableStorage: {
    driftDetected: boolean;
    driftIncidentId: string | null;
    driftLabel: string | null;
  };
  incidents: Array<{
    id: string;
    severity: string;
    category: string;
    title: string;
    openedAtUtc: string;
    runbookSlug: string | null;
  }>;
  warnings: ReadonlyArray<GovernanceWarning>;
};

const SEVERITY_TONE: Record<
  GovernanceWarning["severity"],
  { bg: string; border: string; color: string }
> = {
  INFO: {
    bg: OPS_TONES.info.bg,
    border: `1px solid ${OPS_TONES.info.border}`,
    color: OPS_TONES.info.ink,
  },
  WARNING: {
    bg: OPS_TONES.warning.bg,
    border: `1px solid ${OPS_TONES.warning.border}`,
    color: OPS_TONES.warning.ink,
  },
  HIGH: {
    bg: OPS_TONES.high.bg,
    border: `1px solid ${OPS_TONES.high.border}`,
    color: OPS_TONES.high.ink,
  },
  CRITICAL: {
    bg: OPS_TONES.critical.bg,
    border: `1px solid ${OPS_TONES.critical.border}`,
    color: OPS_TONES.critical.ink,
  },
};

function eligibilityBadge(eligible: boolean | null) {
  if (eligible === null) {
    return { label: "Unknown — treat as blocked", color: OPS_TONES.unknown.inkMuted };
  }
  return eligible
    ? { label: "Allowed", color: OPS_TONES.healthy.inkMuted }
    : { label: "Blocked", color: OPS_TONES.high.inkMuted };
}

export type GovernanceSnapshotPanelProps = {
  evidenceId: string;
  teamId: string;
};

export function GovernanceSnapshotPanel({
  evidenceId,
  teamId,
}: GovernanceSnapshotPanelProps) {
  const expansionCopy = useExpansionCopy();
  const [snapshot, setSnapshot] = useState<GovernanceSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const data = (await apiFetch(
          `/v1/evidence/${encodeURIComponent(evidenceId)}/governance-snapshot?teamId=${encodeURIComponent(teamId)}`,
        )) as GovernanceSnapshot;
        if (!cancelled) {
          setSnapshot(data);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setSnapshot(null);
          const e = err as { message?: string; requestId?: string };
          setError(toSafeUserError(e, { message: "governance_snapshot_unavailable" }).message);
          setRequestId(e?.requestId);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [evidenceId, teamId]);

  // FAIL-CLOSED: when the snapshot cannot load, the operator MUST see
  // the unknown-state notice. We never imply success / eligibility on
  // an empty render.
  if (!loading && (error || !snapshot)) {
    return <GovernanceSnapshotUnavailableNotice requestId={requestId} />;
  }
  if (loading || !snapshot) {
    return (
      <div
        role="status"
        aria-busy="true"
        style={{
          padding: 16,
          border: `1px solid ${OPS_SURFACE.border}`,
          background: OPS_SURFACE.cardMuted,
          borderRadius: 8,
          color: OPS_INK.muted,
          fontSize: 13,
        }}
      >{expansionCopy.text("Loading governance state…")}</div>
    );
  }

  const exportBadge = eligibilityBadge(snapshot.export.eligible);
  const packageBadge = eligibilityBadge(snapshot.package.eligible);

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-governance-snapshot
      data-evidence-id={snapshot.evidenceId}
      style={{
        display: "grid",
        gridTemplateColumns: "1fr",
        gap: 12,
      }}
    >
      {/* Lifecycle + eligibility row */}
      <section
        style={{
          border: `1px solid ${OPS_SURFACE.border}`,
          background: OPS_SURFACE.card,
          borderRadius: 8,
          padding: 14,
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 12,
        }}
      >
        <SnapshotField
          label={expansionCopy.text("Lifecycle")}
          value={snapshot.lifecycle.label}
          tone={snapshot.lifecycle.isTerminal ? "danger" : "neutral"}
        />
        <SnapshotField
          label={expansionCopy.text("Review state")}
          value={snapshot.review.status ?? "No review workflow"}
          tone={snapshot.review.slaStatus === "BREACHED" ? "danger" : "neutral"}
        />
        <SnapshotField
          label={expansionCopy.text("Legal hold")}
          value={
            snapshot.legalHold.hasActiveDirectHold ||
            snapshot.legalHold.hasActiveCaseHold
              ? `Active (${snapshot.legalHold.directHoldCount + snapshot.legalHold.caseHoldCount})`
              : "None"
          }
          tone={
            snapshot.legalHold.hasActiveDirectHold ||
            snapshot.legalHold.hasActiveCaseHold
              ? "warning"
              : "neutral"
          }
        />
        <SnapshotField
          label={expansionCopy.text("Retention")}
          value={
            snapshot.retention.bound
              ? snapshot.retention.immutable
                ? "Immutable"
                : snapshot.retention.expired
                  ? "Expired"
                  : "Bound"
              : "Not bound"
          }
          tone={snapshot.retention.expired ? "warning" : "neutral"}
        />
        <SnapshotField
          label={expansionCopy.text("Storage governance")}
          value={
            snapshot.immutableStorage.driftDetected
              ? snapshot.immutableStorage.driftLabel ??
                "Storage governance drift"
              : "Healthy"
          }
          tone={snapshot.immutableStorage.driftDetected ? "danger" : "neutral"}
        />
      </section>

      {/* Export + package eligibility */}
      <section
        style={{
          border: `1px solid ${OPS_SURFACE.border}`,
          background: OPS_SURFACE.card,
          borderRadius: 8,
          padding: 14,
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 12,
        }}
      >
        <EligibilityCard
          kicker="Compliance export"
          eligible={snapshot.export.eligible}
          label={displayStatus(snapshot.export.label, expansionCopy.locale)}
          reason={snapshot.export.eligible ? null : snapshot.export.reason}
          badge={exportBadge}
        />
        <EligibilityCard
          kicker="Verification package"
          eligible={snapshot.package.eligible}
          label={displayStatus(snapshot.package.label, expansionCopy.locale)}
          reason={snapshot.package.eligible ? null : snapshot.package.reason}
          badge={packageBadge}
        />
      </section>

      {/* Governance warnings */}
      {expansionCopy.text(snapshot.warnings.length > 0 ? (
        <section
          aria-label={expansionCopy.text("Governance warnings")}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {expansionCopy.text(snapshot.warnings.map((w) => {
            const tone = SEVERITY_TONE[w.severity];
            return (
              <div
                key={`${w.code}-${w.label}`}
                style={{
                  border: tone.border,
                  background: tone.bg,
                  borderRadius: 6,
                  padding: "8px 12px",
                  fontSize: 13,
                  color: tone.color,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(w.label)}</span>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  style={{
                    fontSize: 10,
                    letterSpacing: 0.6,
                    fontWeight: 600,
                    opacity: 0.7,
                  }}
                >
                  {expansionCopy.text(identifierLabel(w.severity))}
                </span>
              </div>
            );
          }))}
        </section>
      ) : null)}

      {/* Active incidents */}
      {expansionCopy.text(snapshot.incidents.length > 0 ? (
        <section
          aria-label={expansionCopy.text("Open incidents")}
          style={{
            border: `1px solid ${OPS_SURFACE.border}`,
            background: OPS_SURFACE.card,
            borderRadius: 8,
            padding: 14,
          }}
        >
          <div
            style={{
              fontSize: 11,
              letterSpacing: 0.6,
              textTransform: "uppercase",
              color: OPS_INK.subtle,
              fontWeight: 700,
              marginBottom: 8,
            }}
          >{expansionCopy.text("Open incidents (")}{snapshot.incidents.length}{expansionCopy.text(")")}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {expansionCopy.text(snapshot.incidents.map((i) => (
              <div
                key={i.id}
                style={{
                  fontSize: 13,
                  color: OPS_INK.default,
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <span>{i.title}</span>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  style={{
                    fontSize: 10,
                    letterSpacing: 0.5,
                    fontWeight: 700,
                    color:
                      i.severity === "CRITICAL"
                        ? OPS_TONES.critical.inkMuted
                        : i.severity === "HIGH"
                          ? OPS_TONES.high.inkMuted
                          : OPS_INK.subtle,
                  }}
                >
                  {expansionCopy.text(identifierLabel(i.severity))}
                </span>
              </div>
            )))}
          </div>
        </section>
      ) : null)}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Small internal field components
// -----------------------------------------------------------------------------

type FieldTone = "neutral" | "warning" | "danger";

function SnapshotField({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: FieldTone;
}) {
  const expansionCopy = useExpansionCopy();
  const color =
    tone === "danger"
      ? OPS_TONES.high.inkMuted
      : tone === "warning"
        ? OPS_TONES.warning.inkMuted
        : OPS_INK.default;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}>
      <div
        style={{
          fontSize: 10,
          letterSpacing: 0.5,
          textTransform: "uppercase",
          color: OPS_INK.subtle,
          fontWeight: 700,
          marginBottom: 4,
        }}
      >
        {expansionCopy.text(label)}
      </div>
      <div style={{ fontSize: 14, color, fontWeight: 600 }}>{displayStatus(value, expansionCopy.locale)}</div>
    </div>
  );
}

function EligibilityCard({
  kicker,
  eligible,
  label,
  reason,
  badge,
}: {
  kicker: string;
  eligible: boolean;
  label: string;
  reason: string | null;
  badge: { label: string; color: string };
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-eligibility-kicker={kicker}
      data-eligibility-eligible={String(eligible)}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div
        style={{
          fontSize: 10,
          letterSpacing: 0.5,
          textTransform: "uppercase",
          color: OPS_INK.subtle,
          fontWeight: 700,
        }}
      >
        {displayStatus(kicker, expansionCopy.locale)}
      </div>
      <div
        style={{
          fontSize: 14,
          fontWeight: 700,
          color: badge.color,
        }}
      >
        {expansionCopy.text(badge.label)}
      </div>
      <div
        style={{
          fontSize: 12,
          color: OPS_INK.muted,
          lineHeight: 1.45,
        }}
      >
        {expansionCopy.text(label)}
      </div>
      {expansionCopy.text(reason ? (
        <div
          style={{
            fontSize: 11,
            color: OPS_INK.subtle,
          }}
        >{expansionCopy.text("Reason: ")}{reason}
        </div>
      ) : null)}
    </div>
  );
}
