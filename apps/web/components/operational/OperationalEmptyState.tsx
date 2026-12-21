"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * Phase 28-F (light-surface refresh, Phase 28-I).
 *
 * Enterprise operational empty state. Pages must NEVER look dead or
 * broken when data is absent. Each empty state explains:
 *   1. What this page shows.
 *   2. Why it may be empty.
 *   3. What action the operator can take.
 *   4. What system must run for data to appear.
 *   5. Links to relevant actions / pages (optional).
 *
 * Aesthetic rules:
 *   - Dense, professional, operational.
 *   - No marketing copy, no playful gradients, no decorative-only widgets.
 *   - Light-surface tokens via `./tokens.ts` — readable on light pages.
 *
 * Variants:
 *   - "neutral"  — no data is expected yet (e.g. fresh workspace).
 *   - "degraded" — backend reported degraded readiness; the page is
 *     reachable but consumers should treat the result as partial.
 *   - "unknown"  — backend snapshot couldn't be loaded; FAIL-CLOSED:
 *     never imply success.
 */

import Link from "next/link";

import { useHealthDestination } from "../../lib/navigation/healthDestination";
import {
  useReviewDestinationResolver,
  type ReviewDestination,
} from "../reviewer-experience/reviewDestination";
import { useCan } from "../../lib/platform-context";
import { OPS_INK, OPS_SURFACE, OPS_TONES } from "./tokens";

export type OperationalEmptyStateVariant = "neutral" | "degraded" | "unknown";

export type OperationalEmptyStateAction = {
  label: string;
  href: string;
  /** Optional bounded description shown in a smaller line. */
  hint?: string;
};

/**
 * Wave 2 Phase 4 — Empty-state truth classification.
 *
 * Every Investigation surface MUST render ONE of these 10 codes
 * when its primary data set is empty. The classifier resolver in
 * apps/web/lib/empty-state/classifier.ts is the SOLE truth-source
 * that decides which code applies — pages MUST NOT hand-pick a code
 * from inline logic.
 */
export type EmptyStateClassification =
  | "TRUE_EMPTY"
  | "PIPELINE_PENDING"
  | "PIPELINE_FAILED"
  | "WORKER_UNAVAILABLE"
  | "CONFIG_DISABLED"
  | "PERMISSION_RESTRICTED"
  | "WRONG_SCOPE"
  | "API_ERROR"
  | "FEATURE_NOT_CONFIGURED"
  | "CAPABILITY_UNAVAILABLE";

/**
 * Wave 2 Phase 4 — bounded next-action affordance shape.
 *
 * `href` and `onClick` are mutually optional. When both are absent
 * the affordance is rendered as a plain label (no interactive
 * surface) so the operator still sees what the action would be.
 */
export type EmptyStateActionAffordance = {
  label: string;
  href?: string;
  onClick?: () => void;
};

/**
 * Wave 2 Phase 4 — classifier-driven empty-state copy.
 *
 * Each entry MUST be rendered verbatim. Pages MUST NEVER reinvent
 * the prose — the resolver picks an entry and the primitive renders
 * the canonical kicker + title for that code.
 */
export const CLASSIFICATION_COPY: Readonly<
  Record<
    EmptyStateClassification,
    { kicker: string; title: string; variant: OperationalEmptyStateVariant }
  >
> = Object.freeze({
  TRUE_EMPTY: {
    kicker: "No data yet",
    title: "No analyses for this workspace yet. Capture or link evidence to populate this view.",
    variant: "neutral",
  },
  PIPELINE_PENDING: {
    kicker: "Pipeline pending",
    title: "Background work is in flight — results will appear shortly.",
    variant: "neutral",
  },
  PIPELINE_FAILED: {
    kicker: "Pipeline failed",
    title: "A recent background job failed and no fresh results are available.",
    variant: "degraded",
  },
  WORKER_UNAVAILABLE: {
    kicker: "Worker unavailable",
    title: "The processing worker for this surface is offline.",
    variant: "degraded",
  },
  CONFIG_DISABLED: {
    kicker: "Disabled by configuration",
    title: "This capability is turned off for this workspace.",
    variant: "neutral",
  },
  PERMISSION_RESTRICTED: {
    kicker: "Permission restricted",
    title: "Your role does not include access to this data scope.",
    variant: "neutral",
  },
  WRONG_SCOPE: {
    kicker: "Wrong scope",
    title: "This page expects a different workspace or record context.",
    variant: "neutral",
  },
  API_ERROR: {
    kicker: "API error",
    title: "The backend service could not be reached for this surface.",
    variant: "unknown",
  },
  FEATURE_NOT_CONFIGURED: {
    kicker: "Feature not configured",
    title: "No provider is bound to this capability yet.",
    variant: "neutral",
  },
  CAPABILITY_UNAVAILABLE: {
    kicker: "Capability unavailable",
    title: "This view is not available in your current workspace configuration.",
    variant: "neutral",
  },
});

export type OperationalEmptyStateProps = {
  /** Short kicker — what the page is about. */
  kicker?: string;
  /** One-line headline. */
  title?: string;
  /** Operator-readable explanation of why this is empty. */
  reason: string;
  /** What system must run for data to appear (optional). */
  runtimeDependency?: string;
  /** Suggested operator actions (links). */
  actions?: ReadonlyArray<OperationalEmptyStateAction>;
  /** Severity. Default "neutral". */
  variant?: OperationalEmptyStateVariant;
  /** Stable code used by metrics + telemetry (e.g. "no_escalations"). */
  emptyStateCode?: string;
  // ---------------------------------------------------------------------------
  // Wave 2 Phase 4 — classifier-driven props. ADDITIVE — every legacy caller
  // continues to work because `classification` is optional.
  // ---------------------------------------------------------------------------
  /**
   * One of the 10 canonical empty-state classifications. When set, the
   * primitive looks up CLASSIFICATION_COPY for the kicker + title and
   * uses the classifier-resolved reason verbatim.
   */
  classification?: EmptyStateClassification;
  /** Primary operator-facing affordance (always rendered if present). */
  nextAction?: EmptyStateActionAffordance;
  /**
   * Admin-only affordance. Rendered only when isAdmin === true so a
   * regular reviewer sees the operator-facing next action but is not
   * confused by an unreachable admin link.
   */
  adminAction?: EmptyStateActionAffordance;
  /**
   * Deep-link into /v1/investigation/diagnostics (or a UI surface
   * backed by it). Rendered only when isAdmin === true.
   */
  diagnosticsLink?: string;
  /**
   * ADM-013 PHASE 1 — the link's TEXT, supplied by the caller.
   *
   * This used to be the fixed string "Open diagnostics", which named neither
   * the scope it opened nor the authority it needed. Every caller sent a
   * platform-admin surface, so a workspace operator who somehow saw the link
   * got a refusal, and a platform operator could not tell from the link
   * whether they were about to leave their tenant.
   *
   * Callers pass `useHealthDestination()?.label` — "Open Platform
   * Observability" or "View workspace health" — so the words match the
   * destination the same resolver chose.
   */
  diagnosticsLabel?: string;
  /** True when the current operator has admin/diagnostics access. */
  isAdmin?: boolean;
};

function toneFor(variant: OperationalEmptyStateVariant) {
  if (variant === "degraded") return OPS_TONES.degraded;
  if (variant === "unknown") return OPS_TONES.unknown;
  return OPS_TONES.neutral;
}

export function OperationalEmptyState(props: OperationalEmptyStateProps) {
  const expansionCopy = useExpansionCopy();
  // Wave 2 Phase 4 — classification-driven path. When `classification`
  // is supplied, the primitive resolves the kicker/title/variant from
  // CLASSIFICATION_COPY so the page can never invent off-vocabulary
  // prose. Explicit props still win (legacy callers, custom presets).
  const copy = props.classification
    ? CLASSIFICATION_COPY[props.classification]
    : null;
  const kicker = props.kicker ?? copy?.kicker ?? "Status";
  const title = props.title ?? copy?.title ?? "No data.";
  const variant = props.variant ?? copy?.variant ?? "neutral";
  const reason = props.reason;
  const runtimeDependency = props.runtimeDependency;
  const actions = props.actions;
  const emptyStateCode =
    props.emptyStateCode ??
    (props.classification ? props.classification.toLowerCase() : undefined);
  const nextAction = props.nextAction;
  const adminAction = props.adminAction;
  const diagnosticsLink = props.diagnosticsLink;
  const diagnosticsLabel = props.diagnosticsLabel;
  const isAdmin = Boolean(props.isAdmin);
  const tone = toneFor(variant);
  // The 4 required surfaces from the brief:
  //   1. actual reason          → `reason` prop, rendered as the body.
  //   2. plain-language title   → `title` (from CLASSIFICATION_COPY).
  //   3. next action            → `nextAction` (always rendered if set).
  //   4. admin action + diag    → `adminAction` + `diagnosticsLink`
  //                               (rendered ONLY when isAdmin === true).
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      role="status"
      data-empty-state-code={emptyStateCode}
      data-empty-state-variant={variant}
      data-empty-state-classification={props.classification ?? undefined}
      style={{
        border: `1px solid ${tone.border}`,
        background: tone.bg,
        borderRadius: 8,
        padding: 20,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div
        style={{
          fontSize: 11,
          letterSpacing: 0.6,
          textTransform: "uppercase",
          color: tone.kicker,
          fontWeight: 700,
        }}
      >
        {kicker}
      </div>
      <div
        style={{
          fontSize: 16,
          fontWeight: 600,
          color: tone.ink,
          lineHeight: 1.35,
        }}
      >
        {expansionCopy.text(title)}
      </div>
      <div
        style={{
          fontSize: 13,
          color: tone.inkMuted,
          lineHeight: 1.5,
        }}
        data-empty-state-reason
      >
        {expansionCopy.text(reason)}
      </div>
      {expansionCopy.text(runtimeDependency ? (
        <div
          style={{
            fontSize: 12,
            color: tone.inkMuted,
            borderTop: `1px solid ${tone.border}`,
            paddingTop: 10,
            lineHeight: 1.5,
          }}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: tone.ink, fontWeight: 600 }}>{expansionCopy.text("Runtime dependency:")}</strong>{expansionCopy.text(" ")}
          {runtimeDependency}
        </div>
      ) : null)}
      {expansionCopy.text(actions && actions.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {expansionCopy.text(actions.map((a) => (
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              key={a.href}
              href={a.href}
              style={{
                fontSize: 13,
                color: tone.link,
                textDecoration: "underline",
                textUnderlineOffset: 3,
                fontWeight: 600,
              }}
            >{expansionCopy.text("→ ")}{expansionCopy.text(a.label)}
              {expansionCopy.text(a.hint ? (
                <span
                  style={{
                    color: tone.inkMuted,
                    fontWeight: 400,
                    marginLeft: 6,
                  }}
                >
                  {a.hint}
                </span>
              ) : null)}
            </Link>
          )))}
        </div>
      ) : null)}
      {expansionCopy.text(nextAction ? (
        <EmptyStateActionButton
          affordance={nextAction}
          tone={tone}
          dataAttr="data-empty-state-next-action"
          primary
        />
      ) : null)}
      {expansionCopy.text(isAdmin && adminAction ? (
        <EmptyStateActionButton
          affordance={adminAction}
          tone={tone}
          dataAttr="data-empty-state-admin-action"
        />
      ) : null)}
      {expansionCopy.text(isAdmin && diagnosticsLink ? (
        <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          href={diagnosticsLink}
          data-empty-state-diagnostics-link
          style={{
            fontSize: 12,
            color: tone.link,
            textDecoration: "underline",
            textUnderlineOffset: 3,
            fontWeight: 600,
          }}
        >{expansionCopy.text("→ ")}{expansionCopy.text(diagnosticsLabel ?? "Open diagnostics")}
        </Link>
      ) : null)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Wave 2 Phase 4 — bounded affordance renderer. Renders as a Link when
// `href` is set, a button when `onClick` is set, or a plain label
// otherwise. Never throws if both are absent.
// ---------------------------------------------------------------------------

function EmptyStateActionButton({
  affordance,
  tone,
  dataAttr,
  primary = false,
}: {
  affordance: EmptyStateActionAffordance;
  tone: ReturnType<typeof toneFor>;
  dataAttr: string;
  primary?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const baseStyle: React.CSSProperties = {
    fontSize: 13,
    fontWeight: 600,
    color: primary ? tone.ink : tone.link,
    textDecoration: primary ? "none" : "underline",
    textUnderlineOffset: 3,
    background: primary ? tone.bg : "transparent",
    border: primary ? `1px solid ${tone.border}` : "none",
    borderRadius: primary ? 6 : 0,
    padding: primary ? "5px 12px" : 0,
    cursor: affordance.onClick || affordance.href ? "pointer" : "default",
    alignSelf: "flex-start",
  };
  const attrs: Record<string, string> = {};
  attrs[dataAttr] = "true";
  if (affordance.href) {
    return (
      <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href={affordance.href} style={baseStyle} {...attrs}>{expansionCopy.text("→ ")}{expansionCopy.text(affordance.label)}
      </Link>
    );
  }
  if (affordance.onClick) {
    return (
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        onClick={affordance.onClick}
        style={baseStyle}
        {...attrs}
      >{expansionCopy.text("→ ")}{expansionCopy.text(affordance.label)}
      </button>
    );
  }
  return (
    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={baseStyle} {...attrs}>
      {expansionCopy.text(affordance.label)}
    </span>
  );
}

// -----------------------------------------------------------------------------
// Convenience presets — bounded catalog of operator-recognized empty states.
// -----------------------------------------------------------------------------

/**
 * ADM-013 PHASE 1 — the presets below listed an "Open Observability dashboard"
 * action UNCONDITIONALLY. These are reviewer and runtime notices shown to
 * workspace operators, and the href was a platform-admin page. Every reviewer
 * who hit an empty escalation queue was handed a control that refused.
 *
 * They now ask the canonical resolver where health lives for the CURRENT actor
 * and append that action only when there is one.
 */
function healthActions(
  destination: { href: string; label: string } | null,
): OperationalEmptyStateAction[] {
  return destination
    ? [{ label: destination.label, href: destination.href }]
    : [];
}

/**
 * The runbook catalog is a platform-admin console (`/admin/platform/runbooks`,
 * authorised server-side). A link to it is offered only to an actor holding
 * `RUNBOOKS_VIEW` — the same key the runtime indicator, Command Center and
 * governance control plane already gate on. Tenants were shown a link that
 * could only ever refuse them.
 */
function runbookActions(
  canRunbooks: boolean,
  label: string,
): OperationalEmptyStateAction[] {
  return canRunbooks ? [{ label, href: "/admin/platform/runbooks" }] : [];
}

/**
 * TEAM-SPEC §3 — reviewer-ops empty-state links go through
 * `reviewDestination`: a link is offered only when its page opens for this
 * actor. The old constants (`/reviewer-ops`, a redirect; `/reviewer-ops/policy`,
 * an Enterprise-only page that 404'd for Team) are gone.
 */
function reviewActions(
  destinations: ReadonlyArray<ReviewDestination>,
): OperationalEmptyStateAction[] {
  const out: OperationalEmptyStateAction[] = [];
  for (const d of destinations) {
    if (d && d.kind === "link") out.push({ label: d.label, href: d.href });
  }
  return out;
}

/** Escalation list filters the empty state can describe. */
export type EscalationEmptyFilter =
  | "ACTIVE"
  | "OPEN"
  | "ACKNOWLEDGED"
  | "REASSIGNED"
  | "RESOLVED"
  | "SUPPRESSED"
  | "ALL";

const ESCALATION_EMPTY_TITLE: Record<EscalationEmptyFilter, string> = {
  ACTIVE: "No active escalations",
  OPEN: "No open escalations",
  ACKNOWLEDGED: "No acknowledged escalations",
  REASSIGNED: "No reassigned escalations",
  RESOLVED: "No resolved escalations",
  SUPPRESSED: "No suppressed escalations",
  ALL: "No escalations yet",
};

const ESCALATION_EMPTY_REASON: Record<EscalationEmptyFilter, string> = {
  ACTIVE:
    "Nothing is open, acknowledged or reassigned right now. An escalation appears here when a review passes its SLA deadline or someone raises one.",
  OPEN: "No escalation is waiting for acknowledgement. Choose Active to include acknowledged and reassigned ones.",
  ACKNOWLEDGED: "No escalation has been acknowledged and left unresolved.",
  REASSIGNED: "No escalation is currently reassigned to another person.",
  RESOLVED: "No escalation has been resolved yet.",
  SUPPRESSED: "No escalation has been suppressed.",
  ALL: "This workspace has never had an escalation. One appears when a review passes its SLA deadline or someone raises one.",
};

export function NoEscalationsEmptyState({
  filter = "ACTIVE",
  severityFiltered = false,
}: {
  /** The status filter the list was read with; the copy names it. */
  filter?: EscalationEmptyFilter;
  /** True when a severity filter is also applied. */
  severityFiltered?: boolean;
} = {}) {
 const expansionCopy = useExpansionCopy();
  const healthDestination = useHealthDestination();
  const resolve = useReviewDestinationResolver();
  const title = ESCALATION_EMPTY_TITLE[filter] + (severityFiltered ? " at this severity." : ".");
  return (
    <OperationalEmptyState
      kicker="Escalations"
      emptyStateCode="no_escalations"
      title={expansionCopy.text(title)}
      reason={ESCALATION_EMPTY_REASON[filter]}
      actions={[
        ...reviewActions([
          resolve("review.queue", { label: "Open my reviews" }),
          resolve("review.settings", { label: "View the review SLA policy" }),
        ]),
        ...healthActions(healthDestination),
      ]}
    />
  );
}

export function NoWorkloadSnapshotsEmptyState() {
  const expansionCopy = useExpansionCopy();
  const resolve = useReviewDestinationResolver();
  return (
    <OperationalEmptyState
      kicker="Reviewers"
      emptyStateCode="no_workload_snapshots"
      title={expansionCopy.text("No reviewer activity in this range.")}
      reason="No reviewer holds active work or completed a review in the selected range. Assigning reviews fills this table."
      actions={reviewActions([
        resolve("workspace.review_queues", {
          label: "Assign reviews",
          href: "/review/queues?queue=UNASSIGNED",
        }),
      ])}
    />
  );
}

export function NoGovernanceIncidentsEmptyState() {
  const expansionCopy = useExpansionCopy();
  const canRunbooks = useCan("RUNBOOKS_VIEW");
  return (
    <OperationalEmptyState
      kicker="Governance"
      emptyStateCode="no_governance_incidents"
      title={expansionCopy.text("No governance incidents open.")}
      reason="No drift, hold conflict, retention conflict, or escalation storm has been detected. New incidents appear here automatically when the canonical engines flag them."
      runtimeDependency="Immutable-storage reconciliation worker + reviewer reconciliation worker. Both write incidents on detected conflicts."
      actions={[
        { label: "Open Operations Center", href: "/operations" },
        ...runbookActions(canRunbooks, "View runbooks"),
      ]}
    />
  );
}

export function NoSlaBreachesEmptyState() {
  const expansionCopy = useExpansionCopy();
  const resolve = useReviewDestinationResolver();
  return (
    <OperationalEmptyState
      kicker="SLA"
      emptyStateCode="no_sla_breaches"
      title={expansionCopy.text("No SLA breaches detected.")}
      reason="Every active review is within its SLA window. A review that passes its deadline appears here within a few minutes."
      actions={reviewActions([resolve("review.settings", { label: "View the review SLA policy" })])}
    />
  );
}

export function NoOperationalTimelineEmptyState() {
  const expansionCopy = useExpansionCopy();
  return (
    <OperationalEmptyState
      kicker="Activity"
      emptyStateCode="no_operational_timeline"
      title={expansionCopy.text("No operational activity recorded.")}
      reason="The platform writes a timeline entry on every lifecycle transition, reviewer action, and incident. New entries will appear here as activity occurs."
      runtimeDependency="EvidenceLifecycleEvent + EvidenceReviewWorkflowEvent + OperationalIncident tables."
    />
  );
}

// -----------------------------------------------------------------------------
// Unknown variant — fail-closed UI when backend state is partial.
// -----------------------------------------------------------------------------

export function GovernanceSnapshotUnavailableNotice({
  requestId,
}: {
  requestId?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const healthDestination = useHealthDestination();
  return (
    <OperationalEmptyState
      kicker="Governance"
      emptyStateCode="governance_snapshot_unavailable"
      title={expansionCopy.text("Governance state could not be loaded.")}
      reason={
        requestId
          ? `Export and package eligibility for this record cannot be confirmed right now. The platform is failing closed — treat as blocked until the snapshot is available. Quote request ${requestId.slice(0, 12)} to support.`
          : "Export and package eligibility for this record cannot be confirmed right now. The platform is failing closed — treat as blocked until the snapshot is available."
      }
      runtimeDependency="Database connectivity + canonical governance helpers."
      variant="unknown"
      actions={
        // The request id is a REFERENCE, not a destination. It was rendered as
        // a link to the platform observability page, which neither accepts a
        // request id nor is reachable by this notice's audience. It belongs in
        // the reason text; only real destinations belong in `actions`.
        healthActions(healthDestination)
      }
    />
  );
}

// Token re-exports for downstream consumers (kept in this file so the
// barrel doesn't need to also export them separately).
export { OPS_INK, OPS_SURFACE };
