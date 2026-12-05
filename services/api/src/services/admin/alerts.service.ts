/**
 * PROOVRA Platform Admin (item K) — Alerts Center service.
 *
 * READ-ONLY aggregation of CURRENT platform alert-worthy signals into a single
 * severity-ranked list. This service adds NO writers and mutates NO state.
 *
 * NOTE ON RESOLUTION WORKFLOW:
 *   There is no dedicated "platform alert" table with an ack/resolve
 *   lifecycle. This service therefore returns a READ-ONLY, point-in-time list
 *   derived live from the underlying signals. Acknowledging / resolving an
 *   alert happens at the source (e.g. resolve the OperationalIncident, drain
 *   the failed job) — not on the alert row itself. The list reflects the
 *   current state on every read.
 *
 * SIGNAL SOURCES:
 *   - OperationalIncident (status OPEN)          → per-incident alerts
 *   - SecurityEvent (HIGH/CRITICAL, recent)      → security alerts
 *   - Failed jobs / degraded queues + workers    → operational alerts
 *   - Failed reports / packages                  → delivery alerts
 *   - Degraded evidence-health services          → health alerts
 *   - Payment status FAILED (recent)             → billing alerts
 *   - SsoConnection outageDetectedAtUtc != null  → identity alerts
 *
 * HONESTY / SAFETY:
 *   - No secrets, no raw/hashed IPs, no tokens, no free-form metadata.
 *   - Every alert is derived from a REAL row/count; nothing is fabricated.
 *   - If a source cannot be read (e.g. Redis down for the queue inventory)
 *     that source contributes no alerts rather than a fabricated one — AND IS
 *     NAMED in `sources` / `unavailableSources` (OA-08). Each of the six source
 *     blocks used to end in an empty `catch`, so a list that was empty because
 *     its queries threw was indistinguishable from a list that was empty
 *     because nothing was wrong, and the page said "No active alerts" for both.
 *     `allClear` is true only when the list is empty AND every source was read.
 */

import { prisma } from "../../db.js";
import {
  getQueueMeasurement,
  queueClassificationOf,
} from "../operations/queue-inventory.service.js";
import { getWorkerFleetLiveness } from "../operations/worker-liveness.service.js";
import { buildEvidenceHealthSnapshot } from "../operations/evidence-health.service.js";
import { readUnresolvedIncidentCurrency } from "../operations/incident-currency.service.js";
import { describeQueueReachability, type HealthSemantic } from "@proovra/shared";
import { boundedProbe } from "./bounded-probe.js";

export type AlertSeverity = "critical" | "high" | "medium" | "low";

export type AlertSource =
  | "incident"
  | "security"
  | "operational"
  | "delivery"
  | "health"
  | "billing"
  | "identity";

export type PlatformAlert = {
  severity: AlertSeverity;
  source: AlertSource;
  title: string;
  organizationId: string | null;
  createdAt: string;
  href: string | null;
  /**
   * ADM-013 PHASE 3 — the durable record this signal came FROM, or `null`
   * when nothing durable owns it.
   *
   * Without this the two totals on the control plane were unreconcilable.
   * "72 open incidents" and "78 unresolved alerts" read as 150 problems, when
   * 72 of the 78 ARE the 72 — one alert is emitted per open incident by the
   * block below. Nothing in the payload said so, so every surface that showed
   * both invited the reader to add them.
   *
   * A set id also makes the drill-down possible at all: the alert used to
   * carry `href: "/admin/security"` regardless of what produced it, so an
   * operator reading "Open incident: X" had no route to incident X.
   */
  incidentId: string | null;
  /**
   * TRUE when an OperationalIncident produced this signal.
   *
   * Derived from `incidentId` today and stated separately on purpose: a
   * future durable owner that is not an incident (a security case, a billing
   * dispute) is still incident-BACKED in the sense the reconciliation cares
   * about — "something with a lifecycle owns this" — and a consumer should be
   * asking that question rather than testing an id for null.
   */
  incidentBacked: boolean;
  /**
   * OA-45 / OA-46 — is this a condition that holds NOW?
   *
   *   current     observed now, or an incident whose source still watches it.
   *   stale       an incident whose source has not re-observed it inside its
   *               freshness rule.
   *   historical  a retained record of something that happened: an incident
   *               from a retired source, or failed jobs a queue still holds
   *               from weeks ago. Shown, dated, and counted apart.
   *
   * The stored state of nothing is changed by this field; it is a reading.
   */
  currency: "current" | "stale" | "historical";
};

/** OA-08 — what happened when one source was read. */
export type AlertSourceStatus = {
  id: AlertSource;
  label: string;
  /** `read` = fully read · `partial` = part of it answered · `unavailable` = could not be read. */
  outcome: "read" | "partial" | "unavailable";
  /** The shared semantic: healthy (read) / degraded (partial) / unavailable. */
  state: HealthSemantic;
  /** Operator-safe. Never an error message, a stack or a connection string. */
  detail: string | null;
  observedAtUtc: string;
};

export type AlertsResult = {
  items: PlatformAlert[];
  counts: Record<AlertSeverity, number>;
  /**
   * The number of signals RETURNED. When `truncated` is true this is a floor,
   * not a population — at least one source hit `sourceCap`.
   */
  total: number;
  /** True when any contributing source came back full and was cut off. */
  truncated: boolean;
  /** Which sources were cut off. */
  cappedSources: string[];
  /** The per-source row cap every contributing query ran with. */
  sourceCap: number;
  /**
   * ADM-013 PHASE 3 — the reconciliation, computed HERE rather than by each
   * surface that renders it.
   *
   * `total` is every signal. `incidentBacked` is the subset an incident
   * produced, and `additional` is the rest. A card that prints `total`
   * beside an incident count taken from anywhere else is printing two
   * overlapping populations as if they were disjoint, which is what produced
   * "72 incidents / 78 alerts" on a control plane with 78 things to look at.
   */
  reconciliation: {
    incidentBacked: number;
    additional: number;
  };
  /** True — the list is a read-only point-in-time snapshot (no ack/resolve). */
  readOnly: true;
  /** OA-08 — one entry per source, whatever happened to it. */
  sources: AlertSourceStatus[];
  /** Ids of sources that could not be read at all. Their alerts are UNKNOWN, not absent. */
  unavailableSources: AlertSource[];
  /** Ids of sources that answered only in part. */
  partialSources: AlertSource[];
  /**
   * The ONLY field a surface may turn into "No active alerts": no signals AND
   * every source fully read. An empty list with an unread source is not clear.
   */
  allClear: boolean;
  /** Severity counts of CURRENT conditions only — what needs somebody now. */
  currentCounts: Record<AlertSeverity, number>;
  /** How many signals are current, stale and historical. They sum to `total`. */
  currencyCounts: { current: number; stale: number; historical: number };
};

const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function incidentSeverity(raw: string): AlertSeverity {
  const v = raw.toUpperCase();
  if (v === "CRITICAL") return "critical";
  if (v === "HIGH") return "high";
  if (v === "WARNING") return "medium";
  return "low";
}

/**
 * Aggregate the current alert-worthy signals. Each source is read
 * independently and defensively — a source that throws contributes nothing
 * (honest) rather than aborting the whole aggregate.
 */
/**
 * The per-source row cap. Every contributing query is bounded so one noisy
 * table cannot make this endpoint unbounded; the price is that the union is a
 * floor, which `truncated` now says out loud.
 */
const SOURCE_CAP = 100;

/**
 * THE SOURCES THIS BUILDER READS — a fixed, compiled-in set.
 *
 * The response's `sources` carries exactly one entry per id here, in this
 * order, on every call: a source that somehow reported nothing is filled in as
 * unavailable rather than left out. That is what lets /admin/alerts say
 * "N of M alert sources" from the list's own length — M is this array, not a
 * page of a growing table. Declared in apps/web/scripts/admin-complete-lists.mjs
 * and proved by test/admin-count-truth-complete-lists.test.ts.
 */
export const ALERT_SOURCES_READ: ReadonlyArray<AlertSource> = [
  "incident",
  "security",
  "operational",
  "delivery",
  "billing",
  "identity",
];

const SOURCE_LABEL: Record<AlertSource, string> = {
  incident: "Operational incidents",
  security: "Security events",
  operational: "Job queues and workers",
  delivery: "Report and package delivery",
  health: "Evidence health",
  billing: "Payments",
  identity: "SSO connections",
};

export async function buildPlatformAlerts(): Promise<AlertsResult> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const recentSince = new Date(now - RECENT_WINDOW_MS);
  const alerts: PlatformAlert[] = [];
  const readOutcomes: AlertSourceStatus[] = [];

  /**
   * OA-08 — run one source and RECORD what happened. A source that throws or
   * does not answer within its deadline contributes no alerts and is reported
   * `unavailable`; the reason is operator-safe and the cause goes nowhere near
   * the browser.
   */
  const readSource = async (
    id: AlertSource,
    work: () => Promise<{ outcome: "read" | "partial"; detail: string | null } | void>,
  ): Promise<void> => {
    const result = await boundedProbe(work);
    if (result.outcome === "answered") {
      const reported = result.value ?? { outcome: "read" as const, detail: null };
      readOutcomes.push({
        id,
        label: SOURCE_LABEL[id],
        outcome: reported.outcome,
        state: reported.outcome === "read" ? "healthy" : "degraded",
        detail: reported.detail,
        observedAtUtc: nowIso,
      });
      return;
    }
    readOutcomes.push({
      id,
      label: SOURCE_LABEL[id],
      outcome: "unavailable",
      state: "unavailable",
      detail:
        result.outcome === "timed_out"
          ? `${SOURCE_LABEL[id]} did not answer in time. Alerts from this source are not known; this is not "none".`
          : `${SOURCE_LABEL[id]} could not be read. Alerts from this source are not known; this is not "none".`,
      observedAtUtc: nowIso,
    });
  };

  // Every contributing query runs with `take: SOURCE_CAP`. There is no single
  // number to disclose, because the result is a UNION of capped reads — but a
  // source that came back exactly full was cut off, and that is knowable. The
  // page can then say "more available" instead of presenting the union length
  // as the number of open alerts.
  const cappedSources: string[] = [];
  const noteIfCapped = (source: string, rowCount: number) => {
    if (rowCount >= SOURCE_CAP) cappedSources.push(source);
  };

  // ---------------------------------------------------------------------------
  // OperationalIncident (status OPEN) — one alert per open incident.
  // ---------------------------------------------------------------------------
  await readSource("incident", async () => {
    const openIncidents = await prisma.operationalIncident.findMany({
      where: { status: "OPEN" },
      orderBy: [{ lastSeenAtUtc: "desc" }],
      take: SOURCE_CAP,
      select: {
        id: true,
        severity: true,
        title: true,
        createdAt: true,
      },
    });
    noteIfCapped("incident", openIncidents.length);
    /*
     * OA-46 — current, stale or historical, from the ONE classification the
     * incident feed and the platform headline use. If that reading fails, the
     * alerts are still emitted and treated as current (never discounted on a
     * failed read), and the source is reported partial.
     */
    let currency: Awaited<ReturnType<typeof readUnresolvedIncidentCurrency>> | null = null;
    try {
      currency = await readUnresolvedIncidentCurrency();
    } catch {
      currency = null;
    }
    for (const i of openIncidents) {
      alerts.push({
        severity: incidentSeverity(String(i.severity)),
        source: "incident",
        title: `Open incident: ${i.title}`,
        organizationId: null,
        createdAt: i.createdAt.toISOString(),
        // ADM-013 PHASE 3 — the incident, not the security page. Every alert
        // here used to point at /admin/security whatever produced it, so a row
        // reading "Open incident: X" led to a list that was not X.
        href: `/admin/operations?incident=${encodeURIComponent(i.id)}`,
        incidentId: i.id,
        incidentBacked: true,
        currency: currency?.byId.get(i.id)?.currency ?? "current",
      });
    }
    if (!currency) {
      return {
        outcome: "partial" as const,
        detail:
          "Open incidents were read, but whether each is current, stale or historical could not be established. All are shown as current.",
      };
    }
  });

  // ---------------------------------------------------------------------------
  // SecurityEvent (HIGH / CRITICAL, recent).
  // ---------------------------------------------------------------------------
  await readSource("security", async () => {
    const securityRows = await prisma.securityEvent.findMany({
      where: {
        severity: { in: ["HIGH", "CRITICAL"] },
        createdAt: { gte: recentSince },
      },
      orderBy: [{ createdAt: "desc" }],
      take: SOURCE_CAP,
      select: {
        id: true,
        eventType: true,
        severity: true,
        createdAt: true,
      },
    });
    noteIfCapped("security", securityRows.length);
    for (const s of securityRows) {
      alerts.push({
        severity: String(s.severity).toUpperCase() === "CRITICAL"
          ? "critical"
          : "high",
        source: "security",
        title: `Security event: ${s.eventType}`,
        organizationId: null,
        createdAt: s.createdAt.toISOString(),
        // PV-PLACE-001 — /admin/security was ONE workspace's security page and
        // has moved to that workspace's Security Center. A platform alert
        // opens the platform's own security-event feed.
        href: "/admin/operations",
        incidentId: null,
        incidentBacked: false,
        currency: "current",
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Job queues + workers — from the ONE queue measurement (OA-45).
  //
  // This block emitted "N failed jobs" at HIGH for any retained failure of any
  // age, dated "now". In production that was three HIGH alerts for failures
  // from June to October. It now reads the shared classification: a queue that
  // does not answer is critical; a CURRENT processing problem is an alert at
  // its own weight; failures retained from before the recent window are
  // reported as historical, at low severity, dated at the newest failure.
  // ---------------------------------------------------------------------------
  await readSource("operational", async () => {
    const [measurement, fleet] = await Promise.all([
      getQueueMeasurement(),
      getWorkerFleetLiveness(),
    ]);
    const measuredAt = measurement.measuredAtUtc;
    const f = measurement.fleet;
    if (f.queueCount > 0 && f.reachable === 0) {
      // One alert for the backend, not one per queue: it is one fault.
      alerts.push({
        severity: "critical",
        source: "operational",
        title: `Queue backend unreachable: ${describeQueueReachability(f)}`,
        organizationId: null,
        createdAt: measuredAt,
        href: "/admin/platform/queues",
        incidentId: null,
        incidentBacked: false,
        currency: "current",
      });
    } else {
      for (const q of measurement.queues) {
        const c = queueClassificationOf(q, now);
        const push = (severity: AlertSeverity, title: string, at: string, currency: PlatformAlert["currency"]) =>
          alerts.push({
            severity,
            source: "operational",
            title: `${q.label}: ${title}`,
            organizationId: null,
            createdAt: at,
            // The queue triage surface, where failed jobs can be seen.
            href: "/admin/platform/queues",
            incidentId: null,
            incidentBacked: false,
            currency,
          });
        if (c.reachability === "unreachable") {
          push("critical", "queue unreachable", measuredAt, "current");
          continue;
        }
        if (c.reachability === "not_probed") continue;
        if (c.processing === "stalled") push("high", `${q.stalledCount} stalled job${q.stalledCount === 1 ? "" : "s"}`, measuredAt, "current");
        else if (c.processing === "backed_up") push("medium", "queue backed up", measuredAt, "current");
        const r = c.retainedFailures;
        if (r && r.count > 0) {
          const jobs = `${r.count} failed job${r.count === 1 ? "" : "s"}`;
          if (r.recency === "recent") {
            push("high", `${jobs}, newest within the last hour`, r.newestFailureAtUtc ?? measuredAt, "current");
          } else if (r.recency === "age_unknown") {
            push("medium", `${jobs} retained; failure time could not be read`, measuredAt, "current");
          } else {
            push(
              "low",
              `${jobs} retained from earlier (newest ${(r.newestFailureAtUtc ?? "").slice(0, 10)}); not a current outage`,
              r.newestFailureAtUtc ?? measuredAt,
              "historical",
            );
          }
        } else if (c.state === "degraded" && c.processing === "normal") {
          // A dead-letter sink with entries awaiting attention.
          push("medium", "dead-letter entries awaiting attention", measuredAt, "current");
        }
      }
    }
    /*
     * Workers: the heartbeat, once. This used to emit "Worker unreachable:
     * <queue>" for every queue row whenever the fleet was not live — a dozen
     * critical alerts for one fact, each named after a queue.
     */
    if (fleet.state === "STALE" || fleet.state === "NO_HEARTBEAT") {
      alerts.push({
        severity: "critical",
        source: "operational",
        title:
          fleet.state === "STALE"
            ? "No worker has reported inside the heartbeat window"
            : "No worker has ever reported a heartbeat",
        organizationId: null,
        createdAt: fleet.newestHeartbeatAtUtc ?? nowIso,
        href: "/admin/platform-health",
        incidentId: null,
        incidentBacked: false,
        currency: "current",
      });
    }
    const unread = f.queueCount - f.reachable;
    if (fleet.state === "UNKNOWN") {
      return {
        outcome: "partial" as const,
        detail: "The worker heartbeat store could not be read, so worker alerts are not known.",
      };
    }
    if (unread > 0) {
      return {
        outcome: "partial" as const,
        detail: `${describeQueueReachability(f)} at ${measuredAt}. The failures and backlog of the queues that did not answer are not known; they are not zero.`,
      };
    }
  });

  // ---------------------------------------------------------------------------
  // Failed reports / packages + degraded services (evidence-health snapshot).
  // The snapshot returns `Measured` (number | null) fields; null → not
  // measured → no alert, and the source is reported partial.
  // ---------------------------------------------------------------------------
  await readSource("delivery", async () => {
    const health = await buildEvidenceHealthSnapshot();
    const openReports = health.incidents.openReport;
    if (openReports !== null && openReports > 0) {
      alerts.push({
        severity: "medium",
        source: "delivery",
        title: `${openReports} report incident${openReports === 1 ? "" : "s"} open`,
        organizationId: null,
        createdAt: nowIso,
        href: "/admin/operations",
        incidentId: null,
        incidentBacked: false,
        currency: "current",
      });
    }
    const openPackages = health.incidents.openPackage;
    if (openPackages !== null && openPackages > 0) {
      alerts.push({
        severity: "medium",
        source: "delivery",
        title: `${openPackages} package incident${openPackages === 1 ? "" : "s"} open`,
        organizationId: null,
        createdAt: nowIso,
        href: "/admin/operations",
        incidentId: null,
        incidentBacked: false,
        currency: "current",
      });
    }
    if (openReports === null || openPackages === null) {
      return {
        outcome: "partial" as const,
        detail: "The open report or package incident count could not be measured.",
      };
    }
  });

  // ---------------------------------------------------------------------------
  // Billing failures — Payment status FAILED, recent.
  // ---------------------------------------------------------------------------
  await readSource("billing", async () => {
    const failedPayments = await prisma.payment.count({
      where: { status: "FAILED", createdAt: { gte: recentSince } },
    });
    if (failedPayments > 0) {
      alerts.push({
        severity: "high",
        source: "billing",
        title: `${failedPayments} failed payment${failedPayments === 1 ? "" : "s"} (24h)`,
        organizationId: null,
        createdAt: nowIso,
        href: "/admin/billing",
        incidentId: null,
        incidentBacked: false,
        currency: "current",
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Identity failures — SsoConnection with an unresolved outage.
  // ---------------------------------------------------------------------------
  await readSource("identity", async () => {
    const outages = await prisma.ssoConnection.findMany({
      where: { outageDetectedAtUtc: { not: null } },
      orderBy: [{ outageDetectedAtUtc: "desc" }],
      take: SOURCE_CAP,
      select: {
        id: true,
        displayName: true,
        outageDetectedAtUtc: true,
        organizationId: true,
      },
    });
    noteIfCapped("identity", outages.length);
    for (const c of outages) {
      alerts.push({
        severity: "high",
        source: "identity",
        title: `SSO connection outage: ${c.displayName}`,
        // OA-39 — the connection belongs to a customer; the alert names it and
        // opens that customer's platform page rather than a tenant page.
        organizationId: c.organizationId ?? null,
        createdAt: (c.outageDetectedAtUtc ?? new Date(now)).toISOString(),
        href: c.organizationId
          ? `/admin/customers/${encodeURIComponent(c.organizationId)}`
          : "/admin/operations",
        incidentId: null,
        incidentBacked: false,
        currency: "current",
      });
    }
  });

  // Rank by severity, then recency (newest first) within a severity.
  alerts.sort((a, b) => {
    const rank = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rank !== 0) return rank;
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
  });

  const counts: Record<AlertSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const currentCounts: Record<AlertSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const currencyCounts = { current: 0, stale: 0, historical: 0 };
  for (const a of alerts) {
    counts[a.severity] += 1;
    currencyCounts[a.currency] += 1;
    if (a.currency === "current") currentCounts[a.severity] += 1;
  }

  const incidentBacked = alerts.filter((a) => a.incidentBacked).length;
  // One entry per declared source, in declared order — never fewer.
  const sources: AlertSourceStatus[] = ALERT_SOURCES_READ.map(
    (id) =>
      readOutcomes.find((x) => x.id === id) ?? {
        id,
        label: SOURCE_LABEL[id],
        outcome: "unavailable" as const,
        state: "unavailable" as const,
        detail: `${SOURCE_LABEL[id]} was not read in this evaluation. Alerts from this source are not known; this is not "none".`,
        observedAtUtc: nowIso,
      },
  );
  const unavailableSources = sources.filter((x) => x.outcome === "unavailable").map((x) => x.id);
  const partialSources = sources.filter((x) => x.outcome === "partial").map((x) => x.id);

  return {
    items: alerts,
    counts,
    total: alerts.length,
    reconciliation: {
      incidentBacked,
      additional: alerts.length - incidentBacked,
    },
    readOnly: true,
    truncated: cappedSources.length > 0,
    cappedSources,
    sourceCap: SOURCE_CAP,
    sources,
    unavailableSources,
    partialSources,
    allClear:
      alerts.length === 0 && unavailableSources.length === 0 && partialSources.length === 0,
    currentCounts,
    currencyCounts,
  };
}
