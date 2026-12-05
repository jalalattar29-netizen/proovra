"use client";

/**
 * PROOVRA Platform Admin — Platform Health & Service Status.
 *
 * READ-ONLY operator surface at /admin/platform-health. Wrapped in the
 * `platform.admin` PageRouteGate (CR0). Renders:
 *   - service-status cards with honest severity colors, CONNECTED from
 *     GET /v1/admin/platform-health (which itself connects the existing
 *     mature health services — nothing here re-implements health logic),
 *   - a live "Now" panel (active sessions, uploads in progress, jobs
 *     pending, open incidents, recent logins / audit events),
 *   - honest "Not connected" / "Not measured" / "Unknown" states — a
 *     service is NEVER shown green without a real signal, and no
 *     availability-duration figure is fabricated.
 *
 * No hero, no legacy classes, no secrets. Errors surface via
 * toSafeUserError (the only sanctioned display path).
 */

import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import {
  PageShell,
  PageHeader,
  PageSection,
} from "../../../../components/ui/PageShell";
import { Card } from "../../../../components/ui/Card";
import { Badge } from "../../../../components/ui/Badge";
import type { BadgeTone } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import { EmptyState } from "../../../../components/ui/EmptyState";
import {
  AdmAttention,
  AdmCard,
  AdmFacts,
  AdmInline,
} from "../../../../components/admin/AdminSurfaces";
import { formatUserDateTime } from "../../../../lib/date";
import { badgeToneForHealth } from "../../../../lib/healthTone";
import { MonitoringReadiness } from "../../../../components/admin/MonitoringReadiness";
import {
  HEALTH_SEMANTICS,
  HEALTH_SEMANTIC_LABEL,
  HEALTH_SEMANTIC_MEANING,
  toHealthSemantic,
  type HealthSemantic,
  type QueueClassification,
  type QueueFleetClassification,
} from "@proovra/shared";

type ServiceStatus =
  | "healthy"
  | "degraded"
  | "critical"
  | "stale"
  | "stopped"
  | "unavailable"
  | "unknown"
  | "not_connected";

interface ServiceStatusRow {
  key: string;
  label: string;
  status: ServiceStatus;
  /** OA-37 — the shared six-state meaning of `status`, sent by the API. */
  semantic?: HealthSemantic;
  lastCheckedAtUtc: string;
  lastSuccessAtUtc?: string | null;
  lastError?: string | null;
  latencyMs?: number | null;
  detail?: string | null;
}

interface NowMetric {
  value: number | null;
  reason?: string | null;
}

interface PlatformNow {
  generatedAtUtc: string;
  activeSessions: NowMetric;
  uploadsInProgress: NowMetric;
  jobsPending: NowMetric;
  openIncidents: NowMetric;
  recentLogins: NowMetric;
  recentAuditEvents: NowMetric;
  queueTelemetryAgeSeconds: NowMetric;
}

interface ReleaseWorkerRef {
  workerId: string;
  revision: string | null;
  lastSeenAtUtc: string;
}

/** OA-36 / OA-44 — what is running, with source and observation time. */
interface ReleaseView {
  evaluatedAtUtc: string;
  api: { revision: string | null; source: string; observedAtUtc: string };
  workers: {
    source: string;
    freshnessWindowSeconds: number;
    measured: boolean;
    live: ReleaseWorkerRef[];
    liveRevisions: string[];
    liveBuildNotReported: number;
    stale: ReleaseWorkerRef[];
    staleCount: number;
    stoppedCount: number;
    historicalRevisionCount: number;
  };
  web: {
    expectedRevision: string | null;
    expectedSource: string;
    observedByApi: false;
    howToObserve: string;
  };
  alignment: { state: "aligned" | "mismatch" | "not_known"; health: HealthSemantic; reason: string };
}

/** OA-45 — the one queue measurement. */
interface PlatformQueueFacts {
  measuredAtUtc: string;
  heldFromEarlierProbe: boolean;
  fleet: QueueFleetClassification;
  queues: Array<{
    queueName: string;
    label: string;
    role: "WORK" | "DEAD_LETTER";
    classification: QueueClassification;
  }>;
  lastKnown: { measuredAtUtc: string; fleet: QueueFleetClassification } | null;
}

interface PlatformProbeReport {
  id: string;
  label: string;
  outcome: "answered" | "timed_out" | "failed";
  elapsedMs: number;
}

interface PlatformHealth {
  generatedAtUtc: string;
  services: ServiceStatusRow[];
  now: PlatformNow;
  release?: ReleaseView;
  queues?: PlatformQueueFacts | null;
  probes?: PlatformProbeReport[];
}

/**
 * What THIS BROWSER observed of the web deployment it is being served by.
 *
 * The API cannot see the web build: it deploys separately. The web states its
 * own build at /api/health, so the console reads it from here and shows it as
 * an OBSERVATION with the time it was read — beside the API's EXPECTED target,
 * which is labelled as a target. A failed or empty read is "not observed".
 */
type WebObservation =
  | { state: "loading" }
  | { state: "observed"; revision: string; observedAtUtc: string }
  | { state: "not_stated"; observedAtUtc: string }
  | { state: "unavailable"; observedAtUtc: string };

/** OA-37 — the row's meaning: the API's `semantic`, else the shared mapping. */
function rowSemantic(row: Pick<ServiceStatusRow, "status" | "semantic">): HealthSemantic {
  return row.semantic ?? toHealthSemantic(row.status);
}

const HEALTH_STATE_KEY: ReadonlyArray<HealthSemantic> = HEALTH_SEMANTICS;

const shortRevision = (rev: string) => (rev.length > 12 ? rev.slice(0, 12) : rev);


/**
 * Honest status → tone + human label. `healthy` is green ONLY here;
 * `unknown` / `not_connected` are neutral (never green), `critical` is
 * risk (red), `degraded` is amber/pending.
 */
/**
 * OA-37 — THE TONE COMES FROM THE SHARED STATE, NOT FROM THE WORD.
 *
 * This function used to hold its own word → colour table. The word still
 * decides the LABEL (an operator should read "Stopped" or "Not connected", not
 * a category), but the colour is `badgeToneForHealth(semantic)` — the one
 * mapping every health surface uses — so "unavailable" cannot be amber on one
 * page and grey on the next.
 */
const STATUS_LABEL: Partial<Record<ServiceStatus, string>> = {
  critical: "Critical",
  stopped: "Stopped",
  not_connected: "Not connected",
};

function statusPresentation(row: Pick<ServiceStatusRow, "status" | "semantic">): {
  tone: BadgeTone;
  label: string;
} {
  const semantic = rowSemantic(row);
  return {
    tone: badgeToneForHealth(semantic),
    label: STATUS_LABEL[row.status] ?? HEALTH_SEMANTIC_LABEL[semantic],
  };
}

function cardTone(row: Pick<ServiceStatusRow, "status" | "semantic">): "verified" | "risk" | "neutral" {
  const tone = badgeToneForHealth(rowSemantic(row));
  // The card frame has three tones; caution states keep a neutral frame and
  // carry their amber on the badge.
  return tone === "verified" ? "verified" : tone === "risk" ? "risk" : "neutral";
}

/**
 * SERVICES SPLIT BY WHETHER ANYBODY IS MEASURING THEM.
 *
 * =============================================================================
 * WHY THE FLAT GRID WAS THE DEFECT
 * =============================================================================
 * The page rendered all 24 service rows as one 4-column grid of equal cards.
 * The data behind them was already honest — Healthy / Degraded / Not measured /
 * Not connected, each with its reason — but the PRESENTATION gave a stuck job
 * queue exactly the same weight as "DEEPGRAM_API_KEY is not bound", and there
 * were fourteen of the latter. An operator opening this page during an incident
 * had to read twenty-four cards to find the two that were degraded.
 *
 * The three groups answer three different questions and belong apart:
 *
 *   ATTENTION   a live probe says something is wrong right now. This is the
 *               only group that should ever be read first.
 *   PROBED      a live probe says it is fine. Worth seeing, and worth seeing
 *               as a group so "everything else is up" is one glance.
 *   UNPROBED    no probe exists, or no credential is bound. This is
 *               CONFIGURATION INVENTORY, not health: it does not change
 *               between page loads and nothing about it is urgent. It cannot
 *               be deleted — "we are not watching this" is exactly the kind of
 *               thing a console must not hide — but it belongs in one list
 *               rather than in fourteen cards.
 */
type HealthGroup = "attention" | "probed" | "unprobed";

function groupFor(row: Pick<ServiceStatusRow, "status" | "semantic">): HealthGroup {
  switch (rowSemantic(row)) {
    // A live reading that is bad, old, or stopped. Somebody has to look.
    case "failed":
    case "degraded":
    case "stale":
    /*
     * OA-08 / OA-12 — A PROBE THAT EXISTS AND COULD NOT BE READ NEEDS LOOKING AT.
     *
     * `unavailable` used to sit with the unprobed inventory, on the reasoning
     * that it is not an outage of the service. But it IS a failure of the
     * measurement, it changes between page loads, and it is what a hung
     * dependency looks like from here: with Redis not answering, the rows that
     * mattered most were filed under "no probe exists". A partial failure is
     * shown as one.
     */
    case "unavailable":
      return "attention";
    case "healthy":
      return "probed";
    case "not_measured":
    default:
      return "unprobed";
  }
}

/** The one-line verdict, derived from the rows rather than declared. */
function overallHealth(rows: ServiceStatusRow[]): {
  severity: "critical" | "warning" | "healthy" | "unknown";
  statement: string;
} {
  const attention = rows.filter((r) => groupFor(r) === "attention");
  const critical = attention.filter((r) => rowSemantic(r) === "failed");
  const unread = attention.filter((r) => rowSemantic(r) === "unavailable");
  const probed = rows.filter((r) => groupFor(r) === "probed");
  const unprobed = rows.filter((r) => groupFor(r) === "unprobed");

  if (critical.length > 0) {
    return {
      severity: "critical",
      statement: `${critical.length} subsystem${critical.length === 1 ? "" : "s"} failing`,
    };
  }
  if (attention.length > 0) {
    // "Degraded" is a measured fact; "could not be read" is not. They are
    // counted apart so a failed read is never reported as a degraded service.
    const measuredBad = attention.length - unread.length;
    const parts: string[] = [];
    if (measuredBad > 0) {
      parts.push(`${measuredBad} subsystem${measuredBad === 1 ? "" : "s"} degraded or stale`);
    }
    if (unread.length > 0) {
      parts.push(`${unread.length} could not be read`);
    }
    return { severity: "warning", statement: parts.join("; ") };
  }
  /*
   * "ALL CLEAR" IS ONLY CLAIMED WHEN SOMETHING WAS ACTUALLY MEASURED, and it
   * is never claimed on behalf of the unprobed ones. A page that says
   * "Healthy" while fourteen subsystems have no probe is the exact dishonesty
   * the per-row states were built to avoid; saying it at the row level and
   * then contradicting it in the summary would give the whole thing away.
   */
  if (probed.length === 0) {
    return {
      severity: "unknown",
      statement: "Nothing is being measured",
    };
  }
  if (unprobed.length > 0) {
    return {
      severity: "unknown",
      statement: `${probed.length} of ${rows.length} subsystems measured and healthy`,
    };
  }
  return {
    severity: "healthy",
    statement: `All ${probed.length} subsystems measured and healthy`,
  };
}

function ServiceCard({ row }: { row: ServiceStatusRow }) {
  const { tone, label } = statusPresentation(row);
  return (
    <Card variant="status" tone={cardTone(row)} padding="comfortable">
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 650, color: "var(--ink-primary)" }}>{row.label}</div>
          <div style={{ marginTop: 2, fontSize: 11, color: "var(--ink-muted)" }}>
            Checked {formatUserDateTime(row.lastCheckedAtUtc)}
          </div>
        </div>
        <Badge tone={tone} dot>
          {label}
        </Badge>
      </div>
      {row.detail ? (
        <div
          style={{
            marginTop: 10,
            fontSize: 12.5,
            lineHeight: 1.5,
            color: "var(--ink-secondary)",
            overflowWrap: "anywhere",
          }}
        >
          {row.detail}
        </div>
      ) : null}
      {row.lastError ? (
        <div
          style={{
            marginTop: 8,
            fontSize: 12,
            lineHeight: 1.5,
            color: "var(--ink-muted)",
            overflowWrap: "anywhere",
          }}
        >
          {row.lastError}
        </div>
      ) : null}
      {row.lastSuccessAtUtc ? (
        <div style={{ marginTop: 8, fontSize: 11, color: "var(--ink-muted)" }}>
          Last success {formatUserDateTime(row.lastSuccessAtUtc)}
        </div>
      ) : null}
    </Card>
  );
}

function NowTile({
  label,
  metric,
  suffix,
}: {
  label: string;
  metric: NowMetric | undefined;
  suffix?: string;
}) {
  const measured = metric != null && metric.value != null;
  return (
    <Card variant="summary" padding="comfortable" style={{ minWidth: 0 }}>
      <div
        style={{
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: "var(--ink-muted)",
        }}
      >
        {label}
      </div>
      <div
        style={{
          marginTop: 12,
          fontSize: measured ? 30 : 15,
          fontWeight: measured ? 750 : 600,
          lineHeight: 1.1,
          letterSpacing: "-0.02em",
          color: measured ? "var(--ink-primary)" : "var(--ink-muted)",
        }}
      >
        {measured
          ? `${new Intl.NumberFormat().format(metric!.value as number)}${
              suffix ? ` ${suffix}` : ""
            }`
          : "Not measured"}
      </div>
      {!measured && metric?.reason ? (
        <div style={{ marginTop: 8, fontSize: 12, color: "var(--ink-muted)" }}>
          {metric.reason}
        </div>
      ) : null}
    </Card>
  );
}

const SERVICE_GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
  gap: 16,
};

/**
 * Seven counters, four to a row.
 *
 * `auto-fit minmax(200px, 1fr)` laid them out five-and-two at 1440px, and a
 * lone pair on a second row reads as an afterthought rather than as the last
 * two of seven. Four columns gives 4+3, which reads as one block. It steps
 * down rather than reflowing arbitrarily, which is what the explicit count is
 * for.
 */
const NOW_GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: 16,
};

/** A label/value row of the revisions table. */
function RevisionFact({
  what,
  value,
  kind,
  source,
  at,
  testId,
}: {
  what: string;
  value: React.ReactNode;
  /** "Observed" or "Expected target" — never left to the reader to infer. */
  kind: string;
  source: string;
  at: string | null;
  testId: string;
}) {
  return (
    <div data-testid={testId} style={{ display: "grid", gap: 2, minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 650, color: "var(--ink-muted)" }}>{what}</div>
      <div style={{ fontSize: 14, color: "var(--ink-primary)", overflowWrap: "anywhere" }}>{value}</div>
      <div style={{ fontSize: 12, color: "var(--ink-secondary)", lineHeight: 1.5 }}>
        <strong>{kind}.</strong> {source}
        {at ? <> Read {formatUserDateTime(at)}.</> : null}
      </div>
    </div>
  );
}

/**
 * OA-36 / OA-44 — RUNNING REVISIONS.
 *
 * API and worker builds are observations the API made. The web build has two
 * separate lines: what this browser OBSERVED at the web's own /api/health, and
 * the EXPECTED target the release pipeline deploys. An expected target is never
 * shown as an observation.
 */
function RunningRevisions({ release, web }: { release: ReleaseView; web: WebObservation }) {
  const w = release.workers;
  const expected = release.web.expectedRevision;
  // The web comparison uses the same rule as API↔worker: a known difference is
  // degraded; anything not established is "not measured". Never green by default.
  const webAlignment: { health: HealthSemantic; text: string } =
    web.state === "observed" && expected
      ? web.revision === expected
        ? { health: "healthy", text: "The web build this browser was served matches the expected target." }
        : { health: "degraded", text: "The web build this browser was served differs from the expected target." }
      : web.state === "unavailable"
        ? { health: "unavailable", text: "The web build could not be read, so it cannot be compared with the expected target." }
        : { health: "not_measured", text: "The web build is not established, so it cannot be compared with the expected target." };

  return (
    <AdmCard pad="compact">
      <div data-testid="admin-platform-health-release" style={{ display: "grid", gap: 16 }}>
        <div className="adm-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Badge tone={badgeToneForHealth(release.alignment.health)} dot>
            <span data-testid="admin-platform-health-release-alignment">
              API and workers: {release.alignment.state === "aligned" ? "aligned" : release.alignment.state === "mismatch" ? "mismatch" : "not established"}
            </span>
          </Badge>
          <span className="adm-secondary" style={{ fontSize: 12.5 }}>{release.alignment.reason}</span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
          <RevisionFact
            testId="admin-platform-health-release-api"
            what="API"
            value={release.api.revision ? <code title={release.api.revision}>{shortRevision(release.api.revision)}</code> : "Not stated"}
            kind="Observed"
            source={release.api.source}
            at={release.api.observedAtUtc}
          />
          <RevisionFact
            testId="admin-platform-health-release-workers"
            what={`Workers — live fleet (${w.live.length})`}
            value={
              !w.measured ? (
                "Could not be read"
              ) : w.live.length === 0 ? (
                "No live worker"
              ) : (
                <span style={{ display: "grid", gap: 2 }}>
                  {w.live.map((x) => (
                    <span key={x.workerId}>
                      {x.revision ? <code title={x.revision}>{shortRevision(x.revision)}</code> : "build not reported"}{" "}
                      <span className="adm-secondary" style={{ fontSize: 12 }}>
                        · last heartbeat {formatUserDateTime(x.lastSeenAtUtc)}
                      </span>
                    </span>
                  ))}
                </span>
              )
            }
            kind="Observed"
            source={`${w.source} A worker is live for ${w.freshnessWindowSeconds}s after its last heartbeat.`}
            at={release.evaluatedAtUtc}
          />
          <RevisionFact
            testId="admin-platform-health-release-web-observed"
            what="Web — observed"
            value={
              web.state === "loading" ? (
                "Reading…"
              ) : web.state === "observed" ? (
                <code title={web.revision}>{shortRevision(web.revision)}</code>
              ) : web.state === "not_stated" ? (
                "Not stated by this web deployment"
              ) : (
                "Not observed — the web build could not be read"
              )
            }
            kind={web.state === "observed" ? "Observed" : "Not observed"}
            source="Read by this browser from the web deployment's own /api/health."
            at={web.state === "loading" ? null : web.observedAtUtc}
          />
          <RevisionFact
            testId="admin-platform-health-release-web-expected"
            what="Web — expected target"
            value={expected ? <code title={expected}>{shortRevision(expected)}</code> : "Not stated"}
            kind="Expected target"
            source={release.web.expectedSource}
            at={null}
          />
        </div>

        <div className="adm-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Badge tone={badgeToneForHealth(webAlignment.health)} dot>
            <span data-testid="admin-platform-health-release-web-alignment">
              Web: {HEALTH_SEMANTIC_LABEL[webAlignment.health]}
            </span>
          </Badge>
          <span className="adm-secondary" style={{ fontSize: 12.5 }}>{webAlignment.text}</span>
        </div>

        {w.measured && (w.staleCount > 0 || w.stoppedCount > 0) ? (
          <div data-testid="admin-platform-health-release-not-live" style={{ fontSize: 12.5, color: "var(--ink-secondary)", lineHeight: 1.55 }}>
            <strong>Not part of the live fleet.</strong>{" "}
            {w.staleCount > 0
              ? `${w.staleCount} worker${w.staleCount === 1 ? "" : "s"} stopped reporting without recording a shutdown (stale)${w.stale.length > 0 ? `: ${w.stale.map((x) => `${x.workerId} (${x.revision ? shortRevision(x.revision) : "build not reported"}, last heartbeat ${formatUserDateTime(x.lastSeenAtUtc)})`).join("; ")}` : ""}. `
              : ""}
            {w.stoppedCount > 0
              ? `${w.stoppedCount} earlier worker instance${w.stoppedCount === 1 ? "" : "s"} recorded a clean stop. `
              : ""}
            {w.historicalRevisionCount > 0
              ? `Together they reported ${w.historicalRevisionCount} build identifier${w.historicalRevisionCount === 1 ? "" : "s"}; these are history and are not compared with the API.`
              : ""}
          </div>
        ) : null}
      </div>
    </AdmCard>
  );
}

/** OA-45 — the four queue facts, kept apart, from the one measurement. */
function QueueFactsCard({ facts }: { facts: PlatformQueueFacts }) {
  const f = facts.fleet;
  const r = f.retainedFailures;
  return (
    <AdmCard pad="compact">
      <div data-testid="admin-platform-health-queue-facts" style={{ display: "grid", gap: 12 }}>
        <AdmFacts
          items={[
            {
              key: "reach",
              label: "Reachability",
              value:
                f.queueCount === 0
                  ? "No queue measured"
                  : `${f.reachable} of ${f.queueCount} queues answered${f.unreachable > 0 ? ` · ${f.unreachable} did not answer` : ""}${f.notProbed > 0 ? ` · ${f.notProbed} not probed` : ""}`,
            },
            {
              key: "processing",
              label: "Processing now",
              value:
                f.reachable === 0
                  ? "Not known"
                  : f.processingProblems === 0
                    ? "Normal on every queue that answered"
                    : `${f.processingProblems} queue${f.processingProblems === 1 ? " has" : "s have"} a current problem (stalled, backed up, or a failure in the last hour)`,
            },
            {
              key: "backlog",
              label: "Backlog",
              value:
                f.backlog === null
                  ? "Not known"
                  : `${new Intl.NumberFormat().format(f.backlog)} waiting, active or delayed${f.backlogIsPartial ? " on the queues that answered (a floor, not a total)" : ""}`,
            },
            {
              key: "failures",
              label: "Retained failed jobs",
              value:
                r.count === null
                  ? "Not known"
                  : r.count === 0
                    ? "None"
                    : `${new Intl.NumberFormat().format(r.count)} on ${r.queuesWithFailures} queue${r.queuesWithFailures === 1 ? "" : "s"}${r.newestFailureAtUtc ? ` · newest ${formatUserDateTime(r.newestFailureAtUtc)}` : ""}${r.oldestFailureAtUtc && r.oldestFailureAtUtc !== r.newestFailureAtUtc ? ` · oldest ${formatUserDateTime(r.oldestFailureAtUtc)}` : ""}${r.recentQueues === 0 && r.newestFailureAtUtc ? " · historical, not a current outage" : ""}`,
            },
          ]}
        />
        <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
          Measured {formatUserDateTime(facts.measuredAtUtc)}
          {facts.heldFromEarlierProbe
            ? " — the queue backend did not answer then and is not being re-probed on every request; this result is held for a few seconds."
            : "."}{" "}
          The Queues page, Observability and Alerts read this same measurement.
        </div>
        {facts.lastKnown ? (
          <AdmInline state="not-measured" label="Last known values (old)">
            Last complete measurement {formatUserDateTime(facts.lastKnown.measuredAtUtc)}:{" "}
            {facts.lastKnown.fleet.summary} These are earlier values, not the current state.
          </AdmInline>
        ) : null}
      </div>
    </AdmCard>
  );
}

function AdminPlatformHealthPage() {
  const [data, setData] = useState<PlatformHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [web, setWeb] = useState<WebObservation>({ state: "loading" });

  /*
   * The web build, observed from the browser. Same-origin and unauthenticated:
   * /api/health states only { ok, timestamp, revision }. Anything other than a
   * non-empty revision string is reported as not stated / not observed.
   */
  const observeWeb = useCallback(async () => {
    const observedAtUtc = new Date().toISOString();
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (!res.ok) {
        setWeb({ state: "unavailable", observedAtUtc });
        return;
      }
      const body = (await res.json()) as { revision?: unknown };
      setWeb(
        typeof body.revision === "string" && body.revision.trim()
          ? { state: "observed", revision: body.revision.trim(), observedAtUtc }
          : { state: "not_stated", observedAtUtc },
      );
    } catch {
      setWeb({ state: "unavailable", observedAtUtc });
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    void observeWeb();
    try {
      const res = await apiFetch("/v1/admin/platform-health", { method: "GET" });
      setData((res ?? null) as PlatformHealth | null);
      setError(null);
    } catch (err) {
      setError(
        toSafeUserError(err, {
          message: "We couldn't load platform health.",
        }).message,
      );
    } finally {
      setLoading(false);
    }
  }, [observeWeb]);

  useEffect(() => {
    void load();
  }, [load]);

  const now = data?.now ?? null;

  /*
   * THE THREE GROUPS, AND THE VERDICT, DERIVED FROM THE ROWS.
   *
   * Not from a separate field. A summary that CAN disagree with the rows it
   * summarises is the thing this page most needs not to have: if a row's
   * status changes the verdict changes with it, and there is no second place
   * anybody has to remember to update.
   */
  const serviceRows = data?.services ?? [];
  const attentionRows = serviceRows.filter((r) => groupFor(r) === "attention");
  const probedRows = serviceRows.filter((r) => groupFor(r) === "probed");
  const unprobedRows = serviceRows.filter((r) => groupFor(r) === "unprobed");
  const verdict = overallHealth(serviceRows);
  // OA-12 — dependency probes that did not answer this evaluation.
  const silentProbes = (data?.probes ?? []).filter((p) => p.outcome !== "answered");

  return (
    <PageShell
      width="full"
      header={
        <PageHeader
          eyebrow="Platform admin"
          title="Platform Health & Service Status"
          subtitle="Read-only, platform-wide health. Every service row is a real probe result from an existing health service — a service is only shown healthy when a live signal proves it. Providers with no live probe read 'Not measured', never a fabricated green. No secrets, and no availability figures are estimated."
          primaryAction={
            <Button variant="secondary" onClick={() => void load()}>
              Refresh
            </Button>
          }
        />
      }
      >
      <div data-testid="admin-platform-health">

        {error ? (
          <Card variant="status" tone="risk" padding="comfortable">
            <div style={{ fontWeight: 650, color: "var(--ink-primary)" }}>
              Could not load platform health
            </div>
            <div style={{ marginTop: 6, fontSize: 13.5, color: "var(--ink-secondary)" }}>
              {error}
            </div>
          </Card>
        ) : null}

        {loading && !data ? (
          <EmptyState variant="inline"
            framed
            title="Loading platform health…"
            purpose="Connecting to the runtime-readiness, signer, queue, observability, and provider health probes."
          />
        ) : !data ? (
          <EmptyState variant="inline"
            framed
            title="No health snapshot available"
            purpose="The platform-health endpoint returned no data. Try refreshing, or check that the API is reachable."
            action={
              <Button variant="primary" onClick={() => void load()}>
                Retry
              </Button>
            }
          />
        ) : (
          <>
            {/* ---- 1. THE VERDICT, derived from the rows -------------- */}
            <AdmAttention
              severity={verdict.severity}
              statement={verdict.statement}
              detail={
                attentionRows.length > 0
                  ? `${attentionRows.map((r) => r.label).join(", ")} — read the rows below before acting.`
                  : unprobedRows.length > 0
                    ? `${unprobedRows.length} subsystem${unprobedRows.length === 1 ? " has" : "s have"} no live probe or no bound credential. Their state is unknown, not healthy.`
                    : undefined
              }
            />

            {silentProbes.length > 0 ? (
              <div data-testid="admin-platform-health-partial">
                <AdmInline state="unavailable" label="Partial evaluation">
                  {silentProbes
                    .map((p) => `${p.label} ${p.outcome === "timed_out" ? "did not answer in time" : "could not be read"}`)
                    .join("; ")}
                  . The rows these feed are shown as unavailable — not as healthy and not as zero.
                </AdmInline>
              </div>
            ) : null}

            {/* ---- 2. WHAT A LIVE PROBE SAYS IS WRONG ----------------- */}
            {attentionRows.length > 0 ? (
              <PageSection
                title="Needs attention"
                description="A live probe reports a non-healthy state for these, or a probe that exists could not be read. Everything else on this page is either measured healthy or not measured at all."
              >
                <div style={SERVICE_GRID} data-testid="admin-platform-health-attention">
                  {attentionRows.map((row) => (
                    <ServiceCard key={row.key} row={row} />
                  ))}
                </div>
              </PageSection>
            ) : null}

            <PageSection
              title="Now"
              description="Live platform activity. Each number is a real count or an honest 'Not measured' — never a fabricated value."
            >
              <div style={NOW_GRID} data-testid="admin-platform-health-now">
                <NowTile label="Active sessions (5m)" metric={now?.activeSessions} />
                <NowTile label="Uploads in progress" metric={now?.uploadsInProgress} />
                <NowTile label="Jobs pending" metric={now?.jobsPending} />
                <NowTile label="Open incidents" metric={now?.openIncidents} />
                <NowTile label="Logins (15m)" metric={now?.recentLogins} />
                <NowTile label="Audit events (15m)" metric={now?.recentAuditEvents} />
                <NowTile
                  label="Queue telemetry age"
                  metric={now?.queueTelemetryAgeSeconds}
                  suffix="s"
                />
              </div>
            </PageSection>

            {data.release ? (
              <PageSection
                title="Running revisions"
                description="The build each service is running, where each value comes from, and when it was read. A revision the API only expects is labelled as an expected target, never as observed."
              >
                <RunningRevisions release={data.release} web={web} />
              </PageSection>
            ) : null}

            <PageSection
              title="Job queues"
              description="One measurement, four separate facts: whether the queues answered, whether they are processing now, how much is waiting, and which failed jobs they still retain — with the dates of the oldest and newest failure."
            >
              {data.queues ? (
                <QueueFactsCard facts={data.queues} />
              ) : (
                <div data-testid="admin-platform-health-queue-facts-unavailable">
                  <AdmInline state="unavailable" label="Queue measurement unavailable">
                    The queue measurement did not answer for this evaluation. Reachability,
                    backlog and failures are not known; they are not zero.
                  </AdmInline>
                </div>
              )}
            </PageSection>

            {/* ---- 3. MEASURED AND HEALTHY --------------------------- */}
            <PageSection
              title="Measured healthy"
              description="A live probe proved each of these up. Green appears here and nowhere else on the page."
            >
              {data.services.length === 0 ? (
                <EmptyState
                  variant="inline"
                  framed
                  title="No services reported"
                  purpose="The platform-health aggregate returned no service rows. This is unexpected — try refreshing."
                />
              ) : probedRows.length === 0 ? (
                <AdmInline state="not-measured" label="Nothing measured healthy">
                  No live probe currently reports a healthy state. That is not
                  the same as an outage — see the two sections above.
                </AdmInline>
              ) : (
                <div style={SERVICE_GRID} data-testid="admin-platform-health-services">
                  {probedRows.map((row) => (
                    <ServiceCard key={row.key} row={row} />
                  ))}
                </div>
              )}
            </PageSection>

            {/* ---- 4. NOT MEASURED — inventory, not health ------------
                Fourteen cards saying "no credential is bound" became one
                list. The FACTS are unchanged and none is dropped: what
                changes is that they no longer compete with a degraded
                queue for the operator's attention. */}
            {unprobedRows.length > 0 ? (
              <PageSection
                title="Not measured"
                description="No live probe exists for these in this build, or no credential is bound. Their state is UNKNOWN — this page never reads an unprobed subsystem as healthy."
              >
                <AdmCard pad="compact">
                  <AdmFacts
                    items={unprobedRows.map((row) => ({
                      key: row.key,
                      label: row.label,
                      value: (
                        <span className="adm-row" style={{ alignItems: "baseline", gap: 8 }}>
                          <Badge tone={statusPresentation(row).tone} dot>
                            {statusPresentation(row).label}
                          </Badge>
                          {row.detail ? (
                            <span className="adm-secondary" style={{ fontSize: 12.5 }}>
                              {row.detail}
                            </span>
                          ) : null}
                        </span>
                      ),
                    }))}
                  />
                </AdmCard>
              </PageSection>
            ) : null}

            <PageSection
              title="What each state means"
              description="The same six states, with the same colours, are used on System health, Observability, Queues, Alerts and Readiness."
            >
              <AdmCard pad="compact">
                <AdmFacts
                  items={HEALTH_STATE_KEY.map((s) => ({
                    key: s,
                    label: (
                      <Badge tone={badgeToneForHealth(s)} dot>
                        {HEALTH_SEMANTIC_LABEL[s]}
                      </Badge>
                    ),
                    value: <span className="adm-secondary" style={{ fontSize: 12.5 }}>{HEALTH_SEMANTIC_MEANING[s]}</span>,
                  }))}
                />
              </AdmCard>
            </PageSection>

            <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              Snapshot generated {formatUserDateTime(data.generatedAtUtc)} ·
              read-only · connects existing health services · no secrets, no
              estimated availability figures.
            </div>
          </>
        )}

        {/* OA-11 — outside the data branch on purpose: it reads its own
            endpoint and must still show when platform health itself fails. */}
        <PageSection
          title="Monitoring readiness"
          description="The protected metrics endpoint, the outage watchdog and alert delivery. A missing secret is a deployment prerequisite, stated as one."
        >
          <MonitoringReadiness />
        </PageSection>
      </div>
    </PageShell>
  );
}

export default function AdminPlatformHealthPageGated() {
  return (
    <PageRouteGate routeId="platform.platform_health">
      <AdminPlatformHealthPage />
    </PageRouteGate>
  );
}
