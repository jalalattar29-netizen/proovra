"use client";

/**
 * Phase Y — Observability operational dashboard.
 *
 * Dense, operator-facing surface for the in-process metrics registry
 * and the alert evaluation result. Lives under the existing Phase 21
 * Operations Center (`/operations`) — does NOT replace it. Polled every 15
 * seconds.
 *
 * SCOPE: PLATFORM. Every number on this page describes the API PROCESS and
 * the platform as a whole. None of it is scoped to a workspace, and switching
 * the active workspace cannot change a single value here.
 *
 * The page reads:
 *   - `GET /v1/admin/platform/metrics`   → counter + gauge snapshot
 *   - `GET /v1/admin/platform/alerts`    → alert evaluation over that snapshot
 *   - `GET /v1/admin/platform/readiness` → runtime readiness aggregator
 *
 * ADM-013 PHASE 1 — WHY THE WORKSPACE ID IS GONE
 * ---------------------------------------------------------------------------
 * This page used to call `/v1/ops/metrics?teamId=…` and `/v1/ops/alerts?teamId=…`
 * with the id of whatever workspace happened to be selected. Those endpoints
 * proved membership of that workspace and then returned the PROCESS-GLOBAL
 * registry, so the id was an authorization ticket and never a filter — the leak
 * that 1afd5e0f closed by moving both payloads behind the platform-admin gate.
 *
 * Passing a workspace id to a global payload is not merely redundant. It makes
 * the page LOOK tenant-scoped, which is how `operational_incidents_open 76`
 * came to be read as the count for a workspace that had two. The parameter is
 * removed rather than defaulted, and the scope is stated on screen.
 *
 * A consequence worth stating: after 1afd5e0f the old URLs return 403 to every
 * non-platform caller and this page rendered its error box for them. It was
 * BROKEN, not merely mis-scoped, until this change.
 *
 * Wording is operator-only. No marketing copy. No truth claims. No
 * raw evidence content.
 */

/* THIS PAGE USES THE apf-* CLASSES AND DID NOT LOAD THEM.
 *
 * Nine of the ten pages under /admin/platform import this stylesheet. The
 * tenth was this one — the page whose own comments point at `.apf-tile` "in
 * admin-platform.css for what each tone means". In Next's App Router a CSS
 * import belongs to the route that declares it, so every apf-* element here
 * resolved to nothing: the six summary tiles measured 0px border, transparent
 * background and 0 padding, which is why the platform's alert rollup rendered
 * as bare stacked text outside any surface while every section around it sat
 * in a card. */
import "../admin-platform.css";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { ResultCount } from "../../../../../components/ui/ResultCount";
import { PageRouteGate } from "../../../../../components/navigation/PageRouteGate";
import { formatUserTime } from "../../../../../lib/date";
import {
  Sparkline,
  type SparklineSeverity,
} from "../../../../../components/operational";
import { PageShell, PageHeader } from "../../../../../components/ui";
import { Badge } from "../../../../../components/ui/Badge";
import { severityTone } from "../../../../../components/ui/StatusBadge";
import { identifierLabel, toHealthSemantic, type HealthSemantic } from "@proovra/shared";
import { badgeToneForHealth } from "../../../../../lib/healthTone";
import {
  AdmInline,
} from "../../../../../components/admin/AdminSurfaces";

/**
 * ADM-013 PHASE 3 — the canonical platform health authority.
 *
 * This page used to compute its own headline from the process gauges, and the
 * Admin Overview computed its own from the incident table. In production they
 * printed 76 and 72 for the same question. The snapshot is now the ONE body
 * both read; the counters below it are the RAW instrument, kept because an
 * operator debugging the instrument needs it, and deliberately no longer the
 * thing the page leads with.
 */
type PlatformHealthSnapshot = {
  snapshotVersion: number;
  scope: "PLATFORM";
  overall: { state: HealthStateWord; reason: string };
  incidents: {
    openDurable: number | null;
    unresolvedDurable: number | null;
    bySeverity: {
      critical: number | null;
      high: number | null;
      warning: number | null;
      info: number | null;
    };
    platformInternal: number | null;
    /** OA-46 — one sentence splitting open incidents into current / stale / historical. */
    headline?: string | null;
  };
  /**
   * OA-45 — the facts behind `queues`, from the one queue measurement:
   * reachability, processing now, backlog, retained failures with dates.
   */
  queueFacts?: {
    state: string;
    queueCount: number;
    reachable: number;
    unreachable: number;
    notProbed: number;
    processingProblems: number;
    backlog: number | null;
    backlogIsPartial: boolean;
    retainedFailures: {
      count: number | null;
      queuesWithFailures: number;
      recentQueues: number;
      oldestFailureAtUtc: string | null;
      newestFailureAtUtc: string | null;
    };
    summary: string;
    measuredAtUtc: string;
    heldFromEarlierProbe: boolean;
    lastKnownAtUtc: string | null;
  } | null;
  signals: {
    activeUnresolved: number | null;
    incidentBacked: number | null;
    additional: number | null;
    byCategory: Record<string, number>;
  };
  distinctAttentionItems: number | null;
  dependencies: SnapshotSubsystem[];
  queues: SnapshotSubsystem;
  workers: SnapshotSubsystem;
  search: SnapshotSubsystem;
  evidencePipeline: SnapshotSubsystem;
  /**
   * The worker sweeps nothing else does the job of (capture reaper, integrity
   * recheck). Optional: an API older than this field omits it.
   */
  scheduledSweeps?: SnapshotSubsystem[];
  evaluation: {
    lastAttemptUtc: string;
    lastSuccessUtc: string | null;
    freshnessSeconds: number | null;
    stale: boolean;
    sources: Array<{
      id: string;
      label: string;
      outcome: "OK" | "PARTIAL" | "UNAVAILABLE";
      detail: string | null;
    }>;
    partialSources: string[];
    unavailableSources: string[];
  };
};

type HealthStateWord =
  | "HEALTHY"
  | "DEGRADED"
  | "CRITICAL"
  | "STALE"
  | "UNKNOWN";

type SnapshotSubsystem = {
  id: string;
  label: string;
  state: HealthStateWord;
  reason: string;
  operatorAction: string | null;
  runbookSlug: string | null;
  affectedResource: string | null;
  observedAtUtc: string | null;
};

type RuntimeReadinessReport = {
  status: "HEALTHY" | "DEGRADED" | "CRITICAL" | "UNKNOWN";
  ranAtUtc: string;
  subsystems: ReadonlyArray<{
    id: string;
    status: "HEALTHY" | "DEGRADED" | "CRITICAL" | "UNKNOWN";
    reasonCode: string;
    detail: string;
  }>;
};

type MetricsResponse = {
  metrics: {
    uptimeSeconds: number;
    counters: Record<string, number>;
    gauges: Record<string, number>;
  };
};

type FiringAlert = {
  id: string;
  metric: string;
  op: string;
  value: number;
  severity: "WARNING" | "HIGH" | "CRITICAL";
  reason: string;
  window: string;
  observedValue: number;
};

/** OA-09 — one rule of the catalog: evaluated or not, source, time, reason. */
type AlertRule = {
  id: string;
  metric: string;
  op: string;
  value: number;
  severity: "WARNING" | "HIGH" | "CRITICAL";
  reason: string;
  window: string;
  status: "firing" | "ok" | "not_evaluated";
  evaluated: boolean;
  firing: boolean;
  observedValue: number | null;
  source: string;
  observedAtUtc: string | null;
  notEvaluatedReason: string | null;
  caveat: string | null;
};

type AlertsResponse = {
  firing: FiringAlert[];
  counts: {
    total: number;
    critical: number;
    high: number;
    warning: number;
    /** OA-09 — how much of the catalog the counts above cover. */
    rules?: number;
    evaluated?: number;
    notEvaluated?: number;
  };
  rules?: AlertRule[];
  /** True only when every rule was evaluated and none fires. */
  allEvaluatedAndQuiet?: boolean;
  evaluatedAtUtc: string;
};

/**
 * OA-09 — may the rule ribbon be painted as quiet?
 *
 * Only when the API says every rule was evaluated and none fires. An API that
 * does not report coverage is treated as NOT having established it: "0 firing"
 * from an unknown number of evaluated rules is not a quiet reading.
 */
function alertRulesQuiet(alerts: AlertsResponse): boolean {
  return alerts.allEvaluatedAndQuiet === true;
}

const RULE_STATUS_LABEL: Record<AlertRule["status"], string> = {
  firing: "Firing",
  ok: "Not firing",
  not_evaluated: "Not evaluated",
};

/** OA-37 — the rule's state on the shared scale, so its tone is the shared tone. */
function ruleSemantic(rule: AlertRule): HealthSemantic {
  if (rule.status === "not_evaluated") return "not_measured";
  if (rule.status === "ok") return "healthy";
  return rule.severity === "WARNING" ? "degraded" : "failed";
}

const POLL_INTERVAL_MS = 15_000;

const COUNTER_GROUPS: Array<{
  title: string;
  prefixes: ReadonlyArray<string>;
}> = [
  {
    title: "Lifecycle + governance",
    prefixes: [
      "lifecycle_",
      "governance_",
      "retention_",
      "destruction_",
      "evidence_archived_total",
      "evidence_restored_total",
    ],
  },
  {
    title: "Review workflow",
    prefixes: ["reviewer_", "review_sla_", "workflows_", "workflow_"],
  },
  {
    title: "Notifications + audit",
    prefixes: [
      "notification_",
      "communication_",
      "alert_",
      "audit_",
      "platform_audit_",
    ],
  },
  {
    title: "Queues + workers",
    prefixes: [
      "queue_",
      "worker_",
      "jobs_",
      "ots_upgrade_",
      "search_indexing_",
    ],
  },
  {
    title: "Identity + access",
    prefixes: [
      "sso_",
      "scim_",
      "session_",
      "trusted_device_",
      "adaptive_",
      "geo_",
      "rbac_",
      "stale_session_",
      "suspicious_",
      "forced_reauth_",
      "privileged_",
    ],
  },
  {
    title: "Observability runtime",
    prefixes: ["observability_"],
  },
];

const GAUGE_GROUPS: Array<{
  title: string;
  prefixes: ReadonlyArray<string>;
}> = [
  {
    title: "Live backlog",
    prefixes: [
      "queue_",
      "lifecycle_",
      "governance_",
      "ots_upgrade_",
      "active_legal_holds",
      "stalled_uploads",
    ],
  },
  {
    title: "Reviewer queues",
    prefixes: ["reviewer_"],
  },
  {
    title: "Identity runtime",
    prefixes: [
      "active_sso_",
      "active_scim_",
      "active_sessions_",
      "stale_session_",
      "high_risk_sessions",
      "idp_in_outage",
      "scim_groups_",
      "quarantined_",
      "privileged_",
      "geo_cache_",
      "trusted_devices_",
    ],
  },
  {
    title: "Observability runtime",
    prefixes: ["observability_", "audit_chain_", "worker_last_heartbeat_"],
  },
];

// The sampled "hot" signals and their ring-buffer size are FIXED configuration —
// they depend on nothing the component renders. Declared at module scope so the
// sampling effect can depend on them honestly instead of re-allocating the array
// on every render (which is what made them an unlistable dependency before).
const SAMPLE_CAP = 20;
/**
 * THE TILES, BOUND TO METRICS THAT EXIST.
 *
 * Five of the six keys here were never registered anywhere in the platform:
 * `reviewer_sla_breach_total`, `reviewer_escalation_raised_total`,
 * `queue_depth`, `worker_retries_total` and `governance_incident_opened_total`
 * appeared in this file and nowhere else. `bump()` and `setGauge()` silently
 * ignore an unregistered name, so nothing ever threw — the tiles simply read
 * `?? 0` and sat flat at zero forever, which an operator reads as "no SLA
 * breaches" rather than "this was never wired up".
 *
 * Each is now bound to the closest metric the registry ACTUALLY exports, and
 * the caption says what that metric measures rather than what someone hoped it
 * would. Where the honest metric is a gauge of a current level rather than a
 * monotonic total, the caption says level — a "rate" caption over a gauge is
 * the same class of lie in smaller type.
 *
 * A key that is still absent at runtime now renders NOT_MEASURED, not zero:
 * see `readHot` below.
 */
const sparklineNotMeasuredStyle: React.CSSProperties = {
  border: "1px dashed var(--hairline)",
  borderRadius: 8,
  padding: "10px 12px",
  display: "grid",
  gap: 4,
  minHeight: 64,
};

const HOT_METRICS: ReadonlyArray<{
  key: string;
  caption: string;
  severity: SparklineSeverity;
  source: "counter" | "gauge";
}> = [
  {
    // was reviewer_sla_breach_total (unregistered) — this gauge is really set
    // by the reviewer operations engine.
    key: "reviewer_queue_overdue",
    caption: "Reviewer queue overdue",
    severity: "high",
    source: "gauge",
  },
  {
    // was reviewer_escalation_raised_total (unregistered). A count of open
    // escalations, so it is a level, not a raise-rate.
    key: "reviewer_escalations_open",
    caption: "Escalations open",
    severity: "high",
    source: "gauge",
  },
  {
    // was queue_depth (no such key) — the documented queue-health gauge, and
    // the one the alert catalog already thresholds on.
    key: "queue_backlog_count",
    caption: "Queue backlog",
    severity: "warning",
    source: "gauge",
  },
  {
    // was worker_retries_total (unregistered) — really bumped by the queue
    // replay action service.
    key: "queue_retry_total",
    caption: "Queue retries",
    severity: "warning",
    source: "counter",
  },
  {
    // The one key that was always real.
    key: "webhook_invalid_signature_total",
    caption: "Webhook bad-sig",
    severity: "warning",
    source: "counter",
  },
  {
    // was governance_incident_opened_total (unregistered). The real counter is
    // operational, not governance-specific, so the caption follows the metric.
    key: "operational_incident_opened",
    caption: "Incidents opened",
    severity: "high",
    source: "counter",
  },
];

function classifyForGroup<T extends string>(
  name: T,
  groups: Array<{ title: string; prefixes: ReadonlyArray<string> }>,
): string {
  for (const g of groups) {
    if (g.prefixes.some((p) => name.startsWith(p) || name === p)) {
      return g.title;
    }
  }
  return "Other";
}

/*
 * PHASE 7 §B3 — the severity chip is `<Badge tone={severityTone(…)}>`.
 *
 * This local one was correctly tokenised, which is why nothing had caught it,
 * but it was still a second answer to "what colour is a severity" — and it
 * disagreed with the first: it painted HIGH as a warning where the canonical
 * map groups HIGH with CRITICAL. Two authorities that agree are a maintenance
 * problem; two that disagree are a reporting one.
 */

/**
 * The one posture statement every global surface shares.
 *
 * Four things are non-negotiable here and each closes one of the five
 * contradictions this phase records:
 *
 *   * the STATE always carries its REASON — a word with no reason is how
 *     "degraded" came to mean nothing;
 *   * a failed evaluation says so, and never renders as zero or as green;
 *   * FRESHNESS is printed, because a green computed four hours ago and a
 *     green computed now are different claims;
 *   * incidents and signals are reconciled in one sentence, because the two
 *     totals overlap and every surface that printed them side by side invited
 *     a reader to add them.
 */
function PlatformPostureBlock({
  snapshot,
  unavailable,
}: {
  snapshot: PlatformHealthSnapshot | null;
  unavailable: boolean;
}) {
  if (unavailable) {
    return (
      <section
        data-platform-posture
        data-posture-state="UNKNOWN"
        role="status"
        style={postureBlockStyle("UNKNOWN")}
      >
        <div style={postureHeadStyle}>
          <span style={postureStateStyle("UNKNOWN")}>UNKNOWN</span>
          <span style={postureReasonStyle}>
            Platform health could not be evaluated. This is not a statement that
            the platform is healthy — it is a statement that nothing was
            measured.
          </span>
        </div>
      </section>
    );
  }
  if (!snapshot) {
    return (
      <section
        data-platform-posture
        data-posture-state="PENDING"
        style={postureBlockStyle("UNKNOWN")}
      >
        <div style={postureHeadStyle}>
          <span style={postureStateStyle("UNKNOWN")}>EVALUATING</span>
          <span style={postureReasonStyle}>
            The first evaluation has not returned yet.
          </span>
        </div>
      </section>
    );
  }

  const { overall, incidents, signals, evaluation } = snapshot;
  const n = (v: number | null): string =>
    typeof v === "number" ? String(v) : "an unknown number of";

  return (
    <section
      data-platform-posture
      data-posture-state={overall.state}
      style={postureBlockStyle(overall.state)}
    >
      <div style={postureHeadStyle}>
        <span style={postureStateStyle(overall.state)}>{identifierLabel(overall.state)}</span>
        <span style={postureReasonStyle}>{overall.reason}</span>
      </div>

      <div style={postureMetaStyle}>
        Scope Platform · evaluated {formatUserTime(evaluation.lastAttemptUtc)}
        {evaluation.freshnessSeconds === null
          ? " · no fully-successful evaluation recorded in this process"
          : ` · last complete evaluation ${evaluation.freshnessSeconds}s ago`}
        {evaluation.stale ? " · STALE" : ""}
      </div>

      {evaluation.unavailableSources.length > 0 ? (
        <div style={posturePartialStyle} role="status">
          <strong>Partial evaluation.</strong>{" "}
          {evaluation.unavailableSources.join(", ")} did not answer. Every figure
          those sources feed is reported as unknown, not as zero.
        </div>
      ) : null}

      {/* THE RECONCILIATION. */}
      <div style={postureReconcileStyle} data-posture-reconciliation>
        {n(incidents.openDurable)} open incidents ·{" "}
        {n(signals.activeUnresolved)} unresolved signals ·{" "}
        {n(signals.incidentBacked)} of those signals are linked to those
        incidents · {n(signals.additional)} additional signals require review.
        The two totals are not added: {n(snapshot.distinctAttentionItems)}{" "}
        distinct items need attention.
        {incidents.platformInternal !== null && incidents.platformInternal > 0
          ? ` ${incidents.platformInternal} of the open incidents describe a PLATFORM component and are withheld from every tenant surface.`
          : ""}
      </div>

      {incidents.headline ? (
        <div style={postureReconcileStyle} data-posture-incident-headline>
          {incidents.headline}
        </div>
      ) : null}

      {snapshot.queueFacts ? (
        <div style={postureReconcileStyle} data-posture-queue-facts>
          <strong>Queues, measured {formatUserTime(snapshot.queueFacts.measuredAtUtc)}:</strong>{" "}
          {snapshot.queueFacts.reachable} of {snapshot.queueFacts.queueCount} answered ·{" "}
          {snapshot.queueFacts.reachable === 0
            ? "processing not known"
            : snapshot.queueFacts.processingProblems === 0
              ? "processing normally"
              : `${snapshot.queueFacts.processingProblems} with a current processing problem`}{" "}
          · backlog {snapshot.queueFacts.backlog === null ? "not known" : snapshot.queueFacts.backlog}
          {snapshot.queueFacts.backlogIsPartial && snapshot.queueFacts.backlog !== null ? " (a floor)" : ""} ·{" "}
          {snapshot.queueFacts.retainedFailures.count === null
            ? "retained failed jobs not known"
            : snapshot.queueFacts.retainedFailures.count === 0
              ? "no retained failed jobs"
              : `${snapshot.queueFacts.retainedFailures.count} retained failed jobs (newest ${snapshot.queueFacts.retainedFailures.newestFailureAtUtc ? snapshot.queueFacts.retainedFailures.newestFailureAtUtc.slice(0, 10) : "time not read"}${snapshot.queueFacts.retainedFailures.oldestFailureAtUtc && snapshot.queueFacts.retainedFailures.oldestFailureAtUtc !== snapshot.queueFacts.retainedFailures.newestFailureAtUtc ? `, oldest ${snapshot.queueFacts.retainedFailures.oldestFailureAtUtc.slice(0, 10)}` : ""})${snapshot.queueFacts.retainedFailures.recentQueues === 0 && snapshot.queueFacts.retainedFailures.newestFailureAtUtc ? " — historical, not a current outage" : ""}`}
          . The Queues page, System health and Alerts read this same measurement.
        </div>
      ) : null}

      <ul style={postureSubsystemListStyle}>
        {[
          snapshot.queues,
          snapshot.workers,
          snapshot.search,
          snapshot.evidencePipeline,
          ...(snapshot.scheduledSweeps ?? []),
        ].map((sub) => (
          <li key={sub.id} style={postureSubsystemRowStyle}>
            <span style={postureStateStyle(sub.state)}>{identifierLabel(sub.state)}</span>
            <strong style={postureSubsystemLabelStyle}>{sub.label}</strong>
            <span style={postureSubsystemReasonStyle}>{sub.reason}</span>
            {sub.operatorAction ? (
              <span style={postureSubsystemActionStyle}>
                {sub.operatorAction}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

const POSTURE_TONE: Record<HealthStateWord, { bg: string; border: string; ink: string }> = {
  HEALTHY: { bg: "var(--success-subtle-bg)", border: "var(--success-border)", ink: "var(--success-strong)" },
  DEGRADED: { bg: "var(--warning-subtle-bg)", border: "var(--warning-border)", ink: "var(--warning-strong)" },
  CRITICAL: { bg: "var(--danger-subtle-bg)", border: "var(--danger-border)", ink: "var(--danger-strong)" },
  // Neutral, not amber. UNKNOWN is not a lesser warning — it is the absence of
  // a measurement, and colouring it like a warning claims an observation that
  // was never made.
  UNKNOWN: { bg: "var(--surface-header)", border: "var(--border-standard)", ink: "var(--ink-secondary)" },
  // Amber, like DEGRADED, because STALE IS an observation: something reported
  // and then stopped. That is a warning, unlike UNKNOWN, which is the absence
  // of any observation at all.
  STALE: { bg: "var(--warning-subtle-bg)", border: "var(--warning-border)", ink: "var(--warning-strong)" },
};

function postureBlockStyle(state: HealthStateWord): React.CSSProperties {
  const tone = POSTURE_TONE[state];
  return {
    marginBottom: 16,
    padding: "14px 16px",
    background: tone.bg,
    border: `1px solid ${tone.border}`,
    borderRadius: 10,
  };
}

function postureStateStyle(state: HealthStateWord): React.CSSProperties {
  const tone = POSTURE_TONE[state];
  return {
    display: "inline-block",
    padding: "3px 10px",
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: "0.04em",
    background: "var(--surface-card)",
    border: `1px solid ${tone.border}`,
    color: tone.ink,
    whiteSpace: "nowrap",
  };
}

const postureHeadStyle: React.CSSProperties = {
  display: "flex",
  gap: 10,
  alignItems: "baseline",
  flexWrap: "wrap",
};

const postureReasonStyle: React.CSSProperties = {
  fontSize: 13,
  lineHeight: 1.5,
  color: "var(--ink-primary)",
  fontWeight: 600,
};

const postureMetaStyle: React.CSSProperties = {
  marginTop: 6,
  fontSize: 12,
  color: "var(--ink-muted)",
};

const posturePartialStyle: React.CSSProperties = {
  marginTop: 10,
  padding: "8px 10px",
  background: "var(--surface-card)",
  border: "1px solid var(--border-standard)",
  borderRadius: 8,
  fontSize: 12.5,
  lineHeight: 1.5,
  color: "var(--ink-secondary)",
};

const postureReconcileStyle: React.CSSProperties = {
  marginTop: 10,
  fontSize: 12.5,
  lineHeight: 1.6,
  color: "var(--ink-secondary)",
};

const postureSubsystemListStyle: React.CSSProperties = {
  listStyle: "none",
  margin: "12px 0 0",
  padding: 0,
  display: "grid",
  gap: 6,
};

const postureSubsystemRowStyle: React.CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "baseline",
  flexWrap: "wrap",
  fontSize: 12.5,
  lineHeight: 1.5,
};

const postureSubsystemLabelStyle: React.CSSProperties = {
  color: "var(--ink-primary)",
  textTransform: "capitalize",
};

const postureSubsystemReasonStyle: React.CSSProperties = {
  color: "var(--ink-secondary)",
};

const postureSubsystemActionStyle: React.CSSProperties = {
  color: "var(--ink-secondary)",
  fontStyle: "italic",
};

// Phase 38.11 — wrap in canonical PageRouteGate.
export default function ObservabilityDashboardPage() {
  return (
    <PageRouteGate routeId="platform.observability">
      <ObservabilityDashboardPageInner />
    </PageRouteGate>
  );
}

function ObservabilityDashboardPageInner() {
  // NO workspace resolution. Deliberate: see the ADM-013 note in the file
  // header. `platform.observability` requires PLATFORM_TELEMETRY_VIEW, which is
  // granted to platform staff only, and the three endpoints below are gated by
  // `requirePlatformAdmin` server-side. There is no id to resolve.
  const [metrics, setMetrics] = useState<MetricsResponse["metrics"] | null>(
    null,
  );
  const [alerts, setAlerts] = useState<AlertsResponse | null>(null);
  const [readiness, setReadiness] = useState<RuntimeReadinessReport | null>(
    null,
  );
  const [readinessError, setReadinessError] = useState<boolean>(false);
  const [snapshot, setSnapshot] = useState<PlatformHealthSnapshot | null>(null);
  const [snapshotUnavailable, setSnapshotUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPolledAtUtc, setLastPolledAtUtc] = useState<string | null>(null);
  /**
   * A POLL IN FLIGHT, WITH THE PREVIOUS SAMPLE STILL ON SCREEN.
   *
   * This page re-reads every fifteen seconds and said nothing while it did.
   * The figures never blank — that is deliberate and right — but it left the
   * "Last sample 14:32:07" badge as the only clue, and a badge that has not
   * moved for a minute means either "the poll is slow" or "the poll stopped",
   * which are very different facts on a health console. Refreshing is now
   * visible, and distinct from both the first load and a failure.
   */
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (!cancelled) setRefreshing(true);
      try {
        const [m, a] = await Promise.all([
          apiFetch("/v1/admin/platform/metrics", {
            method: "GET",
          }) as Promise<MetricsResponse>,
          apiFetch("/v1/admin/platform/alerts", {
            method: "GET",
          }) as Promise<AlertsResponse>,
        ]);
        if (cancelled) return;
        setMetrics(m.metrics);
        setAlerts(a);
        setLastPolledAtUtc(new Date().toISOString());
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(toSafeUserError(err, { message: "Unable to load." }).message);
      }
      // Runtime readiness — used by the summary rollup. Failure here
      // sets a flag so the rollup shows "Unknown" rather than implying
      // HEALTHY.
      try {
        const r = (await apiFetch("/v1/admin/platform/readiness", {
          method: "GET",
        })) as RuntimeReadinessReport;
        if (!cancelled) {
          setReadiness(r);
          setReadinessError(false);
        }
      } catch {
        if (!cancelled) setReadinessError(true);
      }
      // The canonical posture. A failure here is NOT rendered as a calm page:
      // the block below says the evaluation did not complete, which is a
      // different statement from "nothing is wrong".
      try {
        const snap = (await apiFetch("/v1/admin/platform/health-snapshot", {
          method: "GET",
        })) as PlatformHealthSnapshot;
        if (!cancelled) {
          setSnapshot(snap);
          setSnapshotUnavailable(false);
        }
      } catch {
        if (!cancelled) {
          setSnapshot(null);
          setSnapshotUnavailable(true);
        }
      }
      if (!cancelled) setRefreshing(false);
    };
    void tick();
    const handle = window.setInterval(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(handle);
    };
    // Empty dependency list is the point: nothing this page reads varies with
    // the active workspace, so nothing re-fetches when the operator switches.
  }, []);

  const counterGroups = useMemo(() => {
    if (!metrics) return new Map<string, [string, number][]>();
    const groups = new Map<string, [string, number][]>();
    for (const [name, value] of Object.entries(metrics.counters)) {
      const title = classifyForGroup(name, COUNTER_GROUPS);
      const existing = groups.get(title) ?? [];
      existing.push([name, value]);
      groups.set(title, existing);
    }
    for (const arr of groups.values()) {
      arr.sort((a, b) => a[0].localeCompare(b[0]));
    }
    return groups;
  }, [metrics]);

  const gaugeGroups = useMemo(() => {
    if (!metrics) return new Map<string, [string, number][]>();
    const groups = new Map<string, [string, number][]>();
    for (const [name, value] of Object.entries(metrics.gauges)) {
      const title = classifyForGroup(name, GAUGE_GROUPS);
      const existing = groups.get(title) ?? [];
      existing.push([name, value]);
      groups.set(title, existing);
    }
    for (const arr of groups.values()) {
      arr.sort((a, b) => a[0].localeCompare(b[0]));
    }
    return groups;
  }, [metrics]);

  // Phase 28-I — summary-first rollup. Picks the highest-signal counters
  // and gauges so the operator sees risk before the raw metric dump.
  const topNonZeroCounters = useMemo(() => {
    if (!metrics) return [] as Array<[string, number]>;
    return Object.entries(metrics.counters)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [metrics]);

  /** Every non-zero counter and gauge, not just the five on screen. */
  const nonZeroSignalCount = useMemo(() => {
    if (!metrics) return 0;
    return (
      Object.values(metrics.counters).filter((v) => v > 0).length +
      Object.values(metrics.gauges).filter((v) => v > 0).length
    );
  }, [metrics]);

  const topNonZeroGauges = useMemo(() => {
    if (!metrics) return [] as Array<[string, number]>;
    return Object.entries(metrics.gauges)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [metrics]);

  const degradedSubsystems = useMemo(() => {
    if (!readiness) return [] as Array<{ id: string; status: string }>;
    return readiness.subsystems
      .filter((s) => s.status !== "HEALTHY")
      .map((s) => ({ id: s.id, status: s.status }));
  }, [readiness]);

  // Phase 28-J — worker + queue subsystem visibility. Real values from
  // the readiness probe, not synthetic.
  const workersSubsystem = useMemo(
    () => readiness?.subsystems.find((s) => s.id === "workers") ?? null,
    [readiness],
  );
  const queuesSubsystem = useMemo(
    () => readiness?.subsystems.find((s) => s.id === "queues") ?? null,
    [readiness],
  );
  // Phase 24-B — search indexing subsystem readiness.
  const searchIndexingSubsystem = useMemo(
    () => readiness?.subsystems.find((s) => s.id === "search_indexing") ?? null,
    [readiness],
  );

  // Phase 28-J — rolling sample buffers for sparklines. Each metric we
  // care about gets a bounded queue of the last 20 polled values. This
  // is in-page session data only — not historical / persistent. Caller
  // sees REAL observed values, never fabricated counters.
  const [samples, setSamples] = useState<Record<string, number[]>>({});

  useEffect(() => {
    if (!metrics) return;
    setSamples((prev) => {
      const next: Record<string, number[]> = { ...prev };
      for (const hot of HOT_METRICS) {
        /**
         * A KEY THE REGISTRY DOES NOT EXPORT IS NOT A ZERO.
         *
         * This was `metrics.counters[hot.key] ?? 0`, which turned "this metric
         * does not exist" into "this metric is zero" — a flat, permanent,
         * reassuring line. The registry only emits names it knows, so absence
         * here is absence of instrumentation, and the tile must say so.
         *
         * No sample is recorded for a missing key; `samples[key]` stays
         * undefined and the tile renders NOT_MEASURED.
         */
        const raw =
          hot.source === "counter"
            ? metrics.counters[hot.key]
            : metrics.gauges[hot.key];
        if (typeof raw !== "number") continue;
        const buffer = next[hot.key] ? [...next[hot.key]] : [];
        buffer.push(raw);
        while (buffer.length > SAMPLE_CAP) buffer.shift();
        next[hot.key] = buffer;
      }
      return next;
    });
    // We deliberately want to record one sample per polled `metrics`
    // snapshot, so depend on `metrics` only.
  }, [metrics]);

  // Phase 28-J — operational heat surfaces. Real signals derived from
  // the current gauge snapshot.
  const operationalHeat = useMemo(() => {
    if (!metrics) return null;
    const gaugeRows = Object.entries(metrics.gauges).filter(([, v]) => v > 0);
    const hottestQueue =
      gaugeRows
        .filter(([k]) => k.startsWith("queue_"))
        .sort((a, b) => b[1] - a[1])[0] ?? null;
    const slaPressure =
      gaugeRows
        .filter(
          ([k]) =>
            k.includes("reviewer_") &&
            (k.includes("breach") || k.includes("due") || k.includes("overdue")),
        )
        .sort((a, b) => b[1] - a[1])[0] ?? null;
    const escalationPressure =
      gaugeRows
        .filter(([k]) => k.includes("escalation"))
        .sort((a, b) => b[1] - a[1])[0] ?? null;
    const retryPressure =
      gaugeRows
        .filter(([k]) => k.includes("retry") || k.includes("retries"))
        .sort((a, b) => b[1] - a[1])[0] ?? null;
    return {
      hottestQueue,
      slaPressure,
      escalationPressure,
      retryPressure,
    };
  }, [metrics]);

  // ADM-013 PHASE 1 — the "No workspace selected" branch that stood here is
  // deleted, not disabled. It withheld PLATFORM telemetry until the operator
  // picked a workspace that the payload never consulted, which is the same
  // false tenant-scoping the endpoint change removes.

  return (
    <PageShell
      header={
        <PageHeader
          eyebrow="Operations"
          title="Platform observability"
          subtitle={
            <>
              Runtime of the API process and the platform as a whole. Not scoped
              to a workspace — switching your active workspace does not change
              any value on this page. Polled every 15 s.
            </>
          }
          contextStrip={
            <>
              <Badge tone="info" subtle>
                Scope: Platform
              </Badge>
              {lastPolledAtUtc ? (
                <Badge tone="neutral" subtle>
                  Last sample {formatUserTime(lastPolledAtUtc)}
                </Badge>
              ) : null}
              {refreshing && lastPolledAtUtc ? (
                <Badge tone="pending" subtle dot data-observability-refreshing>
                  Refreshing
                </Badge>
              ) : null}
            </>
          }
          secondaryActions={
            <Link
              href="/operations"
              // 44px hit box; the header keeps its height (admin-console.css).
              className="admin-hit-link"
              style={navLinkStyle}
            >
              ← Operations Center
            </Link>
          }
        />
      }
      >
      {/* ADM-013 PHASE 1 — `RuntimeStatusBanner` is a WORKSPACE surface: it
          takes a teamId and reports that workspace's conditions. On a page whose
          every other number is platform-wide it read as a platform banner, which
          is the conflation this split removes. Workspace runtime state now has
          its own page at /operations/health. */}

      {error ? <AdmInline state="error">{error}</AdmInline> : null}

      {/* ================================================================== */}
      {/* PLATFORM POSTURE — the canonical authority, above the instrument.   */}
      {/*                                                                     */}
      {/* The raw counter and gauge dump below is the INSTRUMENT. It is kept   */}
      {/* because an operator debugging the instrument needs it, and it is no  */}
      {/* longer what the page leads with: a reader who has to derive posture  */}
      {/* from 522 counters derives a different one each time, which is how    */}
      {/* this page and the Admin Overview came to disagree.                   */}
      {/* ================================================================== */}
      <PlatformPostureBlock
        snapshot={snapshot}
        unavailable={snapshotUnavailable}
      />

      {alerts && alerts.counts.total > 0 ? (
        <section style={alertRibbonStyle}>
          <div style={alertRibbonHeaderStyle}>
            <strong>{alerts.counts.total} alert{alerts.counts.total === 1 ? "" : "s"} firing</strong>
            <span className="adm-help">
              {alerts.counts.critical} critical · {alerts.counts.high} high · {alerts.counts.warning} warning
            </span>
          </div>
          <ul style={alertListStyle}>
            {alerts.firing.map((a) => (
              <li key={a.id} style={alertRowStyle}>
                <Badge tone={severityTone(a.severity)} subtle>
                  {identifierLabel(a.severity)}
                </Badge>
                <strong style={alertIdStyle}>{a.id}</strong>
                <span className="adm-help" style={alertDetailStyle}>
                  {a.metric} {a.op} {a.value} · observed {a.observedValue} · window {a.window}
                </span>
                <div style={alertReasonStyle}>{a.reason}</div>
              </li>
            ))}
          </ul>
        </section>
      ) : alerts ? (
        /*
          OA-09 — "NO ALERTS FIRING" IS A CLAIM ABOUT RULES THAT WERE EVALUATED.
          In production this ribbon read "No alerts firing — 0 critical" in
          green directly under 67 open critical incidents: the rules compared
          thresholds with metrics nobody had written. It is green now only when
          the API reports every rule evaluated; otherwise it states how many
          were, in a neutral frame. Either way it is about these threshold
          rules, and says so — the platform's state is the posture above.
        */
        <section
          style={alertRulesQuiet(alerts) ? okRibbonStyle : neutralRibbonStyle}
          data-alert-rule-ribbon={alertRulesQuiet(alerts) ? "quiet" : "partial"}
        >
          <strong>
            {alertRulesQuiet(alerts)
              ? `None of the ${alerts.counts.rules ?? alerts.rules?.length ?? ""} alert rules is firing`
              : typeof alerts.counts.evaluated === "number"
                ? `None of the ${alerts.counts.evaluated} evaluated alert rules is firing — ${alerts.counts.notEvaluated ?? 0} not evaluated`
                : "No alert rule reported firing — how many rules were evaluated is not reported"}
          </strong>
          {/*
            "No alerts firing · 0 counters · 0 gauges · uptime 0s" is what this
            read when `metrics` was absent: three fabricated zeros next to an
            all-clear. The alerts and the metrics are separate reads, so one
            can arrive without the other.
          */}
          <span className="adm-help">
            {metrics
              ? `${Object.keys(metrics.counters ?? {}).length} counters · ${Object.keys(metrics.gauges ?? {}).length} gauges · uptime ${metrics.uptimeSeconds}s`
              : "Metric totals not measured — the alert evaluation loaded, the metric snapshot did not."}
          </span>
        </section>
      ) : null}

      {alerts ? (
        <div className="adm-help" data-alert-rule-scope style={{ marginTop: -4 }}>
          Alert rules are threshold checks, evaluated {formatUserTime(alerts.evaluatedAtUtc)}. They are not
          the overall platform state: open incidents, queues and workers are reported by the platform
          posture above
          {snapshot ? <> — currently <strong>{identifierLabel(snapshot.overall.state)}</strong></> : null}.
        </div>
      ) : null}

      {alerts?.rules && alerts.rules.length > 0 ? (
        <details data-alert-rules open={(alerts.counts.notEvaluated ?? 0) > 0 || alerts.counts.total > 0}>
          <summary style={{ cursor: "pointer", fontWeight: 650 }}>
            Alert rules — {alerts.counts.evaluated ?? alerts.rules.filter((r) => r.evaluated).length} of{" "}
            {alerts.rules.length} evaluated
          </summary>
          <div style={{ overflowX: "auto" }}>
            <table style={ruleTableStyle} data-testid="admin-observability-alert-rules">
              <thead>
                <tr>
                  <th style={ruleThStyle}>Rule</th>
                  <th style={ruleThStyle}>State</th>
                  <th style={ruleThStyle}>Observed</th>
                  <th style={ruleThStyle}>Threshold</th>
                  <th style={ruleThStyle}>Source and time</th>
                </tr>
              </thead>
              <tbody>
                {alerts.rules.map((r) => (
                  <tr key={r.id} data-alert-rule={r.id} data-alert-rule-status={r.status}>
                    <td style={ruleTdStyle}>
                      <strong>{r.id}</strong>
                      <div className="adm-help">{r.reason}</div>
                    </td>
                    <td style={ruleTdStyle}>
                      <Badge tone={badgeToneForHealth(ruleSemantic(r))} subtle>
                        {RULE_STATUS_LABEL[r.status]}
                      </Badge>
                    </td>
                    <td style={ruleTdStyle}>{r.evaluated && r.observedValue !== null ? r.observedValue : "—"}</td>
                    <td style={ruleTdStyle}>
                      {r.op} {r.value} · {identifierLabel(r.severity)} · window {r.window}
                    </td>
                    <td style={ruleTdStyle}>
                      {r.source}
                      {r.observedAtUtc ? <> · read {formatUserTime(r.observedAtUtc)}</> : null}
                      {r.notEvaluatedReason ? (
                        <div className="adm-help"><strong>Not evaluated:</strong> {r.notEvaluatedReason}</div>
                      ) : null}
                      {r.caveat ? <div className="adm-help">{r.caveat}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}

      {/* Phase 28-I — summary-first rollup. Alerts firing, degraded
          subsystems, top non-zero counters, top non-zero gauges. */}
      <section
        data-observability-summary
        aria-label="Observability summary"
        style={summaryGridStyle}
      >
        <SummaryTile
          label="Alerts firing"
          value={alerts ? alerts.counts.total : "—"}
          tone={
            !alerts
              ? "neutral"
              : alerts.counts.critical > 0
                ? "critical"
                : alerts.counts.high > 0
                  ? "high"
                  : alerts.counts.warning > 0
                    ? "warning"
                    : // OA-09 — green only when every rule was evaluated.
                      alertRulesQuiet(alerts)
                      ? "healthy"
                      : "unknown"
          }
          hint={
            alerts
              ? `${alerts.counts.critical} critical · ${alerts.counts.high} high · ${alerts.counts.warning} warning` +
                (typeof alerts.counts.notEvaluated === "number"
                  ? ` · ${alerts.counts.evaluated ?? 0} of ${alerts.counts.rules ?? 0} rules evaluated`
                  : " · rule coverage not reported")
              : "Loading…"
          }
        />
        <SummaryTile
          label="Degraded subsystems"
          value={
            readinessError
              ? "?"
              : !readiness
                ? "—"
                : degradedSubsystems.length
          }
          tone={
            readinessError
              ? "unknown"
              : !readiness
                ? "neutral"
                : degradedSubsystems.length === 0
                  ? "healthy"
                  : readiness.status === "CRITICAL"
                    ? "critical"
                    : "warning"
          }
          hint={
            readinessError
              ? "Readiness unavailable — treat as unknown"
              : !readiness
                ? "Loading…"
                : degradedSubsystems.length === 0
                  ? "All subsystems healthy"
                  : degradedSubsystems.map((s) => s.id).join(", ")
          }
        />
        <SummaryTile
          label="Runtime uptime"
          value={
            metrics ? `${Math.round(metrics.uptimeSeconds / 60)}m` : "—"
          }
          tone="neutral"
          hint={
            metrics
              ? "Since last api restart — all counters reset on restart"
              : "Loading…"
          }
        />
        {/*
          OA-37 — "WORKER HEARTBEAT" IS THE HEARTBEAT. This tile read the
          readiness `workers` axis, which is the reviewer reconcile sweep (an
          API-side scheduled job), under the heartbeat's name. It now reads the
          snapshot's worker verdict — the lease heartbeat System health uses —
          and the reconcile sweep keeps a tile under its own name.
        */}
        <SummaryTile
          label="Worker heartbeat"
          value={
            snapshotUnavailable ? "?" : !snapshot ? "—" : snapshot.workers.state
          }
          tone={
            snapshotUnavailable
              ? "unknown"
              : !snapshot
                ? "neutral"
                : summaryToneForHealth(toHealthSemantic(snapshot.workers.state))
          }
          hint={
            snapshotUnavailable
              ? "Health snapshot unavailable — treat as unknown"
              : !snapshot
                ? "Loading…"
                : snapshot.workers.reason
          }
        />
        <SummaryTile
          label="Reviewer reconcile sweep"
          value={
            readinessError
              ? "?"
              : !workersSubsystem
                ? "—"
                : workersSubsystem.status
          }
          tone={
            readinessError
              ? "unknown"
              : !workersSubsystem
                ? "neutral"
                : summaryToneForHealth(toHealthSemantic(workersSubsystem.status))
          }
          hint={
            readinessError
              ? "Readiness unavailable — treat as unknown"
              : !workersSubsystem
                ? "Loading…"
                : workersSubsystem.detail || workersSubsystem.reasonCode
          }
        />
        {/*
          OA-45 — "QUEUE HEALTH" IS THE QUEUE MEASUREMENT.
          This tile read the readiness `queues` axis, whose rule is "no open
          platform-scope WORKER incident at high/critical". In production it
          said HEALTHY while this page's own subsystem list said Queues
          DEGRADED. It now reads the snapshot's queue verdict — the one
          measurement the Queues page, System health and Alerts use — and the
          incident axis has its own tile, named for what it measures.
        */}
        <SummaryTile
          label="Queue health"
          value={
            snapshotUnavailable ? "?" : !snapshot ? "—" : snapshot.queues.state
          }
          tone={
            snapshotUnavailable
              ? "unknown"
              : !snapshot
                ? "neutral"
                : summaryToneForHealth(toHealthSemantic(snapshot.queues.state))
          }
          hint={
            snapshotUnavailable
              ? "Health snapshot unavailable — treat as unknown"
              : !snapshot
                ? "Loading…"
                : snapshot.queues.reason
          }
        />
        <SummaryTile
          label="Worker incident backlog"
          value={
            readinessError
              ? "?"
              : !queuesSubsystem
                ? "—"
                : queuesSubsystem.status
          }
          tone={
            readinessError
              ? "unknown"
              : !queuesSubsystem
                ? "neutral"
                : summaryToneForHealth(toHealthSemantic(queuesSubsystem.status))
          }
          hint={
            readinessError
              ? "Readiness unavailable — treat as unknown"
              : !queuesSubsystem
                ? "Loading…"
                : queuesSubsystem.detail || queuesSubsystem.reasonCode
          }
        />
        <SummaryTile
          label="Search indexing"
          value={
            readinessError
              ? "?"
              : !searchIndexingSubsystem
                ? "—"
                : searchIndexingSubsystem.status
          }
          tone={
            readinessError
              ? "unknown"
              : !searchIndexingSubsystem
                ? "neutral"
                : searchIndexingSubsystem.status === "CRITICAL"
                  ? "critical"
                  : searchIndexingSubsystem.status === "DEGRADED"
                    ? "warning"
                    : searchIndexingSubsystem.status === "UNKNOWN"
                      ? "unknown"
                      : "healthy"
          }
          hint={
            readinessError
              ? "Readiness unavailable — treat as unknown"
              : !searchIndexingSubsystem
                ? "Loading…"
                : searchIndexingSubsystem.detail ||
                  searchIndexingSubsystem.reasonCode
          }
        />
      </section>

      {/* Phase 28-J — operational heat row. Real values from the gauge
          snapshot; only the buckets that have non-zero hottest values
          render a card. */}
      {operationalHeat &&
      (operationalHeat.hottestQueue ||
        operationalHeat.slaPressure ||
        operationalHeat.escalationPressure ||
        operationalHeat.retryPressure) ? (
        <section
          data-observability-heat
          aria-label="Operational heat"
          className="adm-card" style={{ marginTop: 12 }}
        >
          <h2 className="adm-subhead">Operational heat</h2>
          <p className="adm-help">
            Where the system is under the most operator pressure right now.
            Values are the current gauges, not synthetic.
          </p>
          <div style={heatGridStyle}>
            {operationalHeat.hottestQueue ? (
              <HeatCell
                kicker="Hottest queue"
                metric={operationalHeat.hottestQueue[0]}
                value={operationalHeat.hottestQueue[1]}
                severity={
                  operationalHeat.hottestQueue[1] > 100 ? "high" : "warning"
                }
              />
            ) : null}
            {operationalHeat.slaPressure ? (
              <HeatCell
                kicker="Highest SLA pressure"
                metric={operationalHeat.slaPressure[0]}
                value={operationalHeat.slaPressure[1]}
                severity="high"
              />
            ) : null}
            {operationalHeat.escalationPressure ? (
              <HeatCell
                kicker="Active escalation pressure"
                metric={operationalHeat.escalationPressure[0]}
                value={operationalHeat.escalationPressure[1]}
                severity="high"
              />
            ) : null}
            {operationalHeat.retryPressure ? (
              <HeatCell
                kicker="Highest retry source"
                metric={operationalHeat.retryPressure[0]}
                value={operationalHeat.retryPressure[1]}
                severity="warning"
              />
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Phase 28-J — live sparklines for the highest-signal operational
          metrics. Built from a rolling sample buffer of polled values,
          NOT fabricated. */}
      {metrics ? (
        <section
          data-observability-sparklines
          aria-label="Live operational trends"
          className="adm-card" style={{ marginTop: 12 }}
        >
          <h2 className="adm-subhead">Live trends</h2>
          <p className="adm-help">
            Last {SAMPLE_CAP} polled samples (~{(SAMPLE_CAP * 15) / 60} min) for
            the most operationally-relevant counters + gauges. Delta is the
            change since the first sample observed this session.
          </p>
          <div style={sparklineGridStyle}>
            {HOT_METRICS.map((hot) => {
              const buffer = samples[hot.key];
              /**
               * NOT MEASURED, rather than a flat zero line.
               *
               * The sampler records nothing for a key the registry does not
               * export, so an undefined buffer means "no such metric is
               * registered" — which is a different fact from "this metric is
               * currently zero", and the one an operator needs to know before
               * concluding the platform is quiet.
               */
              if (!buffer || buffer.length === 0) {
                const present =
                  metrics &&
                  (hot.source === "counter"
                    ? typeof metrics.counters[hot.key] === "number"
                    : typeof metrics.gauges[hot.key] === "number");
                return (
                  <div
                    key={hot.key}
                    style={sparklineNotMeasuredStyle}
                    data-metric-state={present ? "AWAITING_SAMPLE" : "NOT_MEASURED"}
                    data-metric-key={hot.key}
                  >
                    <div style={{ fontWeight: 600 }}>{hot.caption}</div>
                    <div className="adm-help">
                      {present
                        ? "Awaiting the first sample this session."
                        : "Not measured — no metric by this name is registered."}
                    </div>
                  </div>
                );
              }
              const first = buffer[0] ?? 0;
              const last = buffer[buffer.length - 1] ?? 0;
              const delta = buffer.length >= 2 ? last - first : null;
              return (
                <Sparkline
                  key={hot.key}
                  caption={hot.caption}
                  values={buffer}
                  severity={hot.severity}
                  delta={delta}
                  deltaWindow="this session"
                />
              );
            })}
          </div>
        </section>
      ) : null}

      {!metrics ? null : (
        <section className="adm-card" aria-label="Top non-zero counters">
          <h2 className="adm-subhead">Top signals</h2>
          <p className="adm-help">
            Non-zero counters + gauges with the largest current values. Open
            a group below for the full metric list.
          </p>
          <div style={twoColStyle}>
            <SignalList
              caption="Top non-zero counters"
              rows={topNonZeroCounters}
              emptyHint="All counters at 0 since restart."
            />
            <SignalList
              caption="Top non-zero gauges"
              rows={topNonZeroGauges}
              emptyHint="All gauges at 0 — no current backlog."
            />
          </div>
          {/* Both tables are the top five of a set the browser holds whole, so
              the denominator is a fact rather than a cap. "Top signals" with
              no denominator reads as "these are the signals". */}
          <ResultCount
            shown={topNonZeroCounters.length + topNonZeroGauges.length}
            total={nonZeroSignalCount}
            noun="non-zero signal"
            data-testid="admin-observability-signals-count"
          />
        </section>
      )}

      {!metrics ? (
        <p className="adm-help">Loading metrics…</p>
      ) : (
        <>
          <section className="adm-card">
            <h2 className="adm-subhead">Counters</h2>
            <p className="adm-help">
              Monotonic since this api instance started ({metrics.uptimeSeconds}s ago).
              All values reset on restart.
            </p>
            {[...counterGroups.entries()]
              .sort((a, b) => a[0].localeCompare(b[0]))
              .map(([title, rows]) => (
                <details key={title} style={groupStyle}>
                  <summary style={groupSummaryStyle}>
                    {title} <span style={groupCountStyle}>({rows.length})</span>
                  </summary>
                  <div className="apf-table-wrap">
                    <table className="adm-table">
                      <tbody>
                        {rows.map(([name, value]) => (
                          <tr key={name}>
                            <td style={tdMonoStyle}>{name}</td>
                            <td style={tdNumStyle(value)}>{value.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ))}
          </section>

          <section className="adm-card">
            <h2 className="adm-subhead">Gauges</h2>
            <p className="adm-help">
              Last-write-wins. A non-zero gauge typically reflects current
              backlog / outstanding state.
            </p>
            {[...gaugeGroups.entries()]
              .sort((a, b) => a[0].localeCompare(b[0]))
              .map(([title, rows]) => (
                <details key={title} style={groupStyle}>
                  <summary style={groupSummaryStyle}>
                    {title} <span style={groupCountStyle}>({rows.length})</span>
                  </summary>
                  <div className="apf-table-wrap">
                    <table className="adm-table">
                      <tbody>
                        {rows.map(([name, value]) => (
                          <tr key={name}>
                            <td style={tdMonoStyle}>{name}</td>
                            <td style={tdNumStyle(value)}>{value.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ))}
          </section>
        </>
      )}

      <details className="adm-card" style={{ marginTop: 16 }}>
        <summary
          className="adm-subhead" style={{ cursor: "pointer", marginBottom: 0 }}
        >
          Scrape endpoints + raw API references
        </summary>
        <ul style={{ ...listStyle, marginTop: 12 }}>
          <li>
            <code style={codeStyle}>GET /metrics</code> — Prometheus exposition
            format. Public; optionally gated by the <code style={codeStyle} data-identifier>METRICS_SCRAPE_TOKEN</code> setting.
          </li>
          <li>
            <code style={codeStyle}>GET /v1/admin/platform/metrics</code> —
            authenticated JSON snapshot used by this dashboard.
          </li>
          <li>
            <code style={codeStyle}>GET /v1/admin/platform/alerts</code> —
            authenticated alert evaluation.
          </li>
          <li>
            {/* The tenant-scoped readiness endpoint is a DIFFERENT authority
                for a different audience — it proves membership of a named
                workspace and is not named here, because naming a workspace
                parameter on this page is what made a global payload read as a
                tenant one. */}
            <code style={codeStyle}>GET /v1/admin/platform/readiness</code> —
            cross-subsystem readiness used by the summary tiles. Platform-gated
            and workspace-independent.
          </li>
          <li>
            <code style={codeStyle}>GET /readyz</code> — readiness probe (DB ping).
          </li>
          <li>
            <code style={codeStyle}>GET /healthz</code> — liveness probe.
          </li>
        </ul>
      </details>
    </PageShell>
  );
}

// -----------------------------------------------------------------------------
// Summary-first helpers (Phase 28-I)
// -----------------------------------------------------------------------------

type SummaryTone =
  | "neutral"
  | "healthy"
  | "warning"
  | "high"
  | "critical"
  | "unknown";


/**
 * OA-37 — a summary tile's tone from the shared health state, not from a
 * per-tile ladder of string comparisons.
 */
function summaryToneForHealth(state: HealthSemantic): SummaryTone {
  switch (state) {
    case "healthy":
      return "healthy";
    case "degraded":
    case "stale":
      return "warning";
    case "failed":
      return "critical";
    case "unavailable":
    case "not_measured":
    default:
      return "unknown";
  }
}

/** The "not established" ribbon: neutral and dashed, never the green one. */
const neutralRibbonStyle: React.CSSProperties = {
  marginTop: 16,
  padding: 12,
  background: "var(--surface-header)",
  border: "1px dashed var(--border-standard)",
  color: "var(--ink-secondary)",
  borderRadius: 12,
  display: "flex",
  alignItems: "baseline",
  flexWrap: "wrap",
  gap: 12,
};

const ruleTableStyle: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  marginTop: 8,
  fontSize: 12.5,
};
const ruleThStyle: React.CSSProperties = {
  textAlign: "left",
  padding: "6px 8px",
  borderBottom: "1px solid var(--border-standard)",
  color: "var(--ink-muted)",
  fontWeight: 650,
};
const ruleTdStyle: React.CSSProperties = {
  padding: "8px",
  borderBottom: "1px solid var(--border-subtle, var(--border-standard))",
  verticalAlign: "top",
  overflowWrap: "anywhere",
};

function SummaryTile({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number | string;
  hint: string;
  tone: SummaryTone;
}) {
  // The tone is an ATTRIBUTE, not a palette lookup. It used to resolve through
  // `SUMMARY_TILE_PALETTE` into inline styles built from the OPS_* token
  // exports, which meant no dark mode and no media query — and it made
  // "unknown" indistinguishable from "neutral" for anyone who could not rely
  // on the colour. See `.apf-tile` in admin-platform.css for what each tone
  // means and why unknown is grey and dashed rather than red.
  return (
    <div
      className="apf-tile"
      data-tone={tone}
      data-summary-tile={label.toLowerCase().replace(/s+/g, "_")}
      data-summary-tone={tone}
    >
      <div className="apf-tile-label">{label}</div>
      <div className="apf-tile-value">{value}</div>
      <div className="apf-tile-hint">{hint}</div>
    </div>
  );
}

function SignalList({
  caption,
  rows,
  emptyHint,
}: {
  caption: string;
  rows: ReadonlyArray<[string, number]>;
  emptyHint: string;
}) {
  return (
    <div className="apf-stat">
      <div className="apf-tile-label" style={{ marginBottom: 8 }}>
        {caption}
      </div>
      {rows.length === 0 ? (
        <p className="adm-help" style={{ margin: 0 }}>{emptyHint}</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {rows.map(([name, value]) => (
            <li
              key={name}
              className="apf-signal-row"
            >
              {/* A metric name is one long unbreakable word; let it break
                  rather than push its value off a narrow screen. */}
              <code style={{ ...tdMonoStyle, minWidth: 0, overflowWrap: "anywhere" }}>{name}</code>
              <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600, flexShrink: 0 }}>
                {value.toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Styles — enterprise/SOC dense layout
// -----------------------------------------------------------------------------

const summaryGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: 12,
  marginTop: 16,
};
const twoColStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
  gap: 12,
  marginTop: 8,
};
const heatGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: 12,
  marginTop: 8,
};
const sparklineGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
  gap: 14,
  marginTop: 8,
};
/**
 * The heat-cell severities.
 *
 * A type, not a palette. The colours moved to `.apf-tile[data-tone]` in
 * admin-platform.css alongside the summary tiles', so both use ONE vocabulary.
 * The previous arrangement had two JavaScript palettes that happened to agree
 * and nothing keeping them in agreement.
 */
type HeatSeverity = "warning" | "high" | "critical";
function HeatCell({
  kicker,
  metric,
  value,
  severity,
}: {
  kicker: string;
  metric: string;
  value: number;
  severity: HeatSeverity;
}) {
  return (
    <div
      className="apf-tile"
      data-tone={severity}
      data-heat-cell={kicker.toLowerCase().replace(/\s+/g, "_")}
      data-heat-severity={severity}
    >
      <div className="apf-tile-label">{kicker}</div>
      <div className="apf-tile-value">{value.toLocaleString()}</div>
      <code className="apf-tile-hint apf-mono">{metric}</code>
    </div>
  );
}
const navLinkStyle: React.CSSProperties = {
  color: "var(--info)",
  fontWeight: 600,
  textDecoration: "none",
  fontSize: 13,
};
const alertRibbonStyle: React.CSSProperties = {
  marginTop: 16,
  padding: 16,
  background: "var(--danger-subtle-bg)",
  border: "1px solid var(--danger-border)",
  borderRadius: 12,
};
const alertRibbonHeaderStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 12,
  marginBottom: 8,
};
const alertListStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: 0,
};
/*
 * OA-09 (browser verification) — THE FIRING-RULE ROW WRAPS.
 *
 * This was a three-column grid, `auto auto 1fr`: badge, rule id, detail. The
 * rule id is an unbreakable identifier, so on a 390 px screen the row was
 * wider than the page and — the page clips horizontal overflow — the detail
 * ("observed 3 · window instant") and the end of the reason were cut off with
 * no way to scroll to them. It went unseen because the rules never fired: they
 * compared thresholds with metrics nobody wrote. Now that the incident rules
 * are evaluated from the incident table they fire, and the row has to fit.
 */
const alertRowStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "4px 8px",
  alignItems: "baseline",
  minWidth: 0,
  padding: "6px 0",
  borderTop: "1px solid var(--danger-border)",
  fontSize: 13,
};
const alertIdStyle: React.CSSProperties = {
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
  fontSize: 12,
  fontWeight: 600,
  minWidth: 0,
  overflowWrap: "anywhere",
};
/** The "metric > threshold · observed N" detail: may break anywhere to fit. */
const alertDetailStyle: React.CSSProperties = {
  minWidth: 0,
  overflowWrap: "anywhere",
};
const alertReasonStyle: React.CSSProperties = {
  fontSize: 12,
  color: "var(--danger-strong)",
  // Its own line, the full width of the row.
  flexBasis: "100%",
  minWidth: 0,
  overflowWrap: "anywhere",
};
const okRibbonStyle: React.CSSProperties = {
  marginTop: 16,
  padding: 12,
  background: "var(--success-subtle-bg)",
  border: "1px solid var(--success-border)",
  color: "var(--success-strong)",
  borderRadius: 12,
  display: "flex",
  alignItems: "baseline",
  gap: 12,
};
const groupStyle: React.CSSProperties = {
  marginTop: 8,
  border: "1px solid var(--surface-muted)",
  borderRadius: 8,
};
const groupSummaryStyle: React.CSSProperties = {
  padding: "8px 12px",
  fontSize: 13,
  fontWeight: 600,
  color: "var(--ink-secondary)",
  cursor: "pointer",
};
const groupCountStyle: React.CSSProperties = {
  marginInlineStart: 6,
  color: "var(--ink-muted)",
  fontWeight: 400,
  fontSize: 12,
};
const tdMonoStyle: React.CSSProperties = {
  padding: "6px 12px",
  borderTop: "1px solid var(--surface-header)",
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
};
function tdNumStyle(value: number): React.CSSProperties {
  return {
    padding: "6px 12px",
    borderTop: "1px solid var(--surface-header)",
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
    fontWeight: value > 0 ? 600 : 400,
    color: value > 0 ? "var(--ink-primary)" : "var(--ink-muted)",
  };
}
const listStyle: React.CSSProperties = {
  paddingInlineStart: 20,
  margin: "8px 0 0",
  fontSize: 13,
  lineHeight: 1.7,
  color: "var(--ink-secondary)",
};
const codeStyle: React.CSSProperties = {
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
  fontSize: 12,
  background: "var(--surface-muted)",
  padding: "2px 6px",
  borderRadius: 4,
};
