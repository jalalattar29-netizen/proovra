"use client";

/**
 * OA-11 / owner brief 2F — MONITORING READINESS on System health.
 *
 * Self-contained: it reads GET /v1/admin/platform/monitoring itself and shows
 * three things the console could not show before:
 *
 *   1. the protected /metrics endpoint's configuration (never opened; a
 *      missing scrape token is a named deployment prerequisite),
 *   2. the outage watchdog's own state — when it last evaluated and which
 *      signals it currently holds,
 *   3. alert-delivery configuration and what this API process has observed.
 *
 * Tone comes from the shared health STATE (OA-37), never from a label. A
 * failed read renders as a failure: no block is drawn from absent data, so an
 * unreadable endpoint can never look like "nothing to report".
 */

import { useCallback, useEffect, useState } from "react";

import {
  HEALTH_SEMANTIC_LABEL,
  identifierLabel,
  toHealthSemantic,
  type HealthSemantic,
} from "@proovra/shared";

import { apiFetch } from "../../lib/api";
import { formatUserDateTime } from "../../lib/date";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { badgeToneForHealth } from "../../lib/healthTone";
import { Badge } from "../ui/Badge";
import { AdmCard, AdmCardGrid, AdmFacts, AdmInline } from "./AdminSurfaces";

type MetricsEndpoint = {
  state: string;
  configuration: "token_configured" | "token_too_weak" | "token_missing" | "open_development";
  unauthenticatedResponse: string;
  scraperObserved: "not_measured";
  detail: string;
  prerequisite: string | null;
};

type WatchdogSignal = {
  fingerprint: string;
  category: string;
  title: string;
  firstSeenAtUtc: string;
  lastAlertAcceptedAtUtc: string | null;
};

type Watchdog = {
  state: string;
  enabled: boolean;
  observedAtUtc: string;
  lastEvaluatedAtUtc: string | null;
  evaluationMaxAgeSeconds: number;
  activeSignals: ReadonlyArray<WatchdogSignal>;
  undeliveredAtLastEvaluation: number | null;
  detail: string;
};

type AlertChannel = {
  channel: "webhook" | "email";
  supported: boolean;
  configured: boolean;
  receiverFormat: string | null;
  detail: string;
};

/** W4 (PRA-B-04) — one recorded delivery attempt (closed codes only). */
type DeliveryAttempt = {
  attemptedAtUtc: string;
  notice: string;
  category: string;
  severity: string;
  fingerprint: string;
  attempt: number;
  outcome: string;
  httpStatus: number | null;
  reason: string | null;
  willRetry: boolean;
};

type DeliveryHistory = {
  recent: ReadonlyArray<DeliveryAttempt>;
  lastAccepted: DeliveryAttempt | null;
  lastFailed: DeliveryAttempt | null;
  last24h: Record<string, number>;
};

type AlertDelivery = {
  state: string;
  /** Absent from an older API; null when the durable record could not be read. */
  history?: DeliveryHistory | null;
  activeProvider: string;
  channels: ReadonlyArray<AlertChannel>;
  thisProcess: {
    sentAccepted: number;
    failed: number;
    suppressedByRateLimit: number;
    lastAttemptAtUtc: string | null;
    lastAttemptAccepted: boolean | null;
    lastAttemptReason: string | null;
  };
  detail: string;
  prerequisite: string | null;
};

export type MonitoringReadinessPayload = {
  generatedAtUtc: string;
  metricsEndpoint: MetricsEndpoint;
  watchdog: Watchdog;
  alertDelivery: AlertDelivery;
  prerequisites: ReadonlyArray<string>;
};

const METRICS_CONFIGURATION_LABEL: Record<MetricsEndpoint["configuration"], string> = {
  token_configured: "Protected by a scrape token",
  token_too_weak: "Scrape token too short — endpoint refuses every request",
  token_missing: "No scrape token — endpoint answers 503",
  open_development: "Open (development or test environment)",
};

function StateBadge({ state, testId }: { state: HealthSemantic; testId: string }) {
  return (
    <Badge tone={badgeToneForHealth(state)} dot data-testid={testId} data-state={state}>
      {HEALTH_SEMANTIC_LABEL[state]}
    </Badge>
  );
}

function when(iso: string | null, absent: string): string {
  return iso ? formatUserDateTime(iso) : absent;
}

export function MonitoringReadiness() {
  const [data, setData] = useState<MonitoringReadinessPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = (await apiFetch("/v1/admin/platform/monitoring", {
        method: "GET",
      })) as MonitoringReadinessPayload | null;
      // A body without the three blocks is not a readable answer.
      if (!res || !res.metricsEndpoint || !res.watchdog || !res.alertDelivery) {
        setData(null);
        setError("Monitoring readiness returned no data.");
      } else {
        setData(res);
        setError(null);
      }
    } catch (err) {
      // The previous answer is dropped: a stale block beside an error would
      // read as current.
      setData(null);
      setError(
        toSafeUserError(err, { message: "We couldn't load monitoring readiness." }).message,
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data && !error) {
    return (
      <div data-testid="monitoring-readiness" data-read="loading">
        <AdmInline state="loading">Reading monitoring configuration and watchdog state…</AdmInline>
      </div>
    );
  }

  if (!data) {
    return (
      <div data-testid="monitoring-readiness" data-read="failed">
        <AdmInline
          state="unavailable"
          label="Monitoring readiness unavailable"
          action={
            <button type="button" className="adm-action" onClick={() => void load()}>
              Try again
            </button>
          }
        >
          {error ?? "Monitoring readiness could not be read."} The metrics endpoint,
          watchdog and alert-delivery states are not known — this is not a statement
          that they are healthy.
        </AdmInline>
      </div>
    );
  }

  const metricsState = toHealthSemantic(data.metricsEndpoint.state);
  const watchdogState = toHealthSemantic(data.watchdog.state);
  const deliveryState = toHealthSemantic(data.alertDelivery.state);
  const watchdog = data.watchdog;
  const delivery = data.alertDelivery;

  return (
    <div data-testid="monitoring-readiness" data-read="ok">
      {data.prerequisites.length > 0 ? (
        <div data-testid="monitoring-prerequisites" style={{ marginBottom: 12 }}>
          <AdmInline state="not-measured" label="Deployment prerequisites outstanding">
            {data.prerequisites.length === 1
              ? "One protected deployment setting is missing. Until it is set, the item below stays not ready."
              : `${data.prerequisites.length} protected deployment settings are missing. Until they are set, the items below stay not ready.`}
          </AdmInline>
          <ul style={{ margin: "8px 0 0", paddingInlineStart: 18, fontSize: 13 }}>
            {data.prerequisites.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <AdmCardGrid cols={3}>
        <AdmCard
          title="Metrics endpoint (/metrics)"
          headerAction={<StateBadge state={metricsState} testId="monitoring-metrics-state" />}
          data-testid="monitoring-metrics"
        >
          <AdmFacts
            layout="stack"
            items={[
              {
                label: "Configuration",
                value: (
                  <span data-testid="monitoring-metrics-configuration">
                    {METRICS_CONFIGURATION_LABEL[data.metricsEndpoint.configuration] ??
                      "Unknown configuration"}
                  </span>
                ),
              },
              {
                label: "A request without credentials gets",
                value: data.metricsEndpoint.unauthenticatedResponse,
              },
              { label: "Scraper attached", value: "Not measured from here" },
            ]}
          />
          <p className="adm-help" style={{ fontSize: 12.5, marginTop: 8 }}>
            {data.metricsEndpoint.detail}
          </p>
        </AdmCard>

        <AdmCard
          title="Outage watchdog"
          headerAction={<StateBadge state={watchdogState} testId="monitoring-watchdog-state" />}
          data-testid="monitoring-watchdog"
        >
          <AdmFacts
            layout="stack"
            items={[
              { label: "Switched on", value: watchdog.enabled ? "Yes" : "No" },
              {
                label: "Last evaluation",
                value: (
                  <span data-testid="monitoring-watchdog-last-run">
                    {when(watchdog.lastEvaluatedAtUtc, "None recorded")}
                  </span>
                ),
              },
              { label: "State read", value: when(watchdog.observedAtUtc, "Unknown") },
              {
                label: "Alerts not handed to a receiver (last evaluation)",
                value:
                  watchdog.undeliveredAtLastEvaluation === null
                    ? "Not known"
                    : String(watchdog.undeliveredAtLastEvaluation),
              },
            ]}
          />
          <p className="adm-help" style={{ fontSize: 12.5, marginTop: 8 }}>
            {watchdog.detail}
          </p>
          {/* The signal list is drawn only from a state that was actually read.
              For unavailable / not-measured the API sends an empty list, and an
              empty list there must not render as "no signals". */}
          {watchdog.activeSignals.length > 0 ? (
            <ul
              data-testid="monitoring-watchdog-signals"
              style={{ margin: "8px 0 0", paddingInlineStart: 18, fontSize: 13 }}
            >
              {watchdog.activeSignals.map((s) => (
                <li key={s.fingerprint} style={{ marginBottom: 4 }}>
                  <strong>{s.title || identifierLabel(s.category)}</strong> — since{" "}
                  {formatUserDateTime(s.firstSeenAtUtc)};{" "}
                  {s.lastAlertAcceptedAtUtc
                    ? `alert accepted by the receiver ${formatUserDateTime(s.lastAlertAcceptedAtUtc)}`
                    : "no alert accepted by a receiver yet"}
                </li>
              ))}
            </ul>
          ) : watchdogState === "healthy" ? (
            <p style={{ fontSize: 13, marginTop: 8 }} data-testid="monitoring-watchdog-no-signals">
              No signal held at the last evaluation.
            </p>
          ) : null}
        </AdmCard>

        <AdmCard
          title="Alert delivery"
          headerAction={<StateBadge state={deliveryState} testId="monitoring-delivery-state" />}
          data-testid="monitoring-delivery"
        >
          <AdmFacts
            layout="stack"
            items={[
              ...delivery.channels.map((c) => ({
                key: c.channel,
                label: c.channel === "webhook" ? "Webhook" : "Email",
                value: (
                  <span data-testid={`monitoring-delivery-${c.channel}`}>
                    {!c.supported
                      ? "Not supported by this build"
                      : c.configured
                        ? `Configured${c.receiverFormat ? ` (${c.receiverFormat} receiver)` : ""}`
                        : "Not configured"}
                  </span>
                ),
              })),
              {
                key: "last",
                label: "Last alert from this API process",
                value: (
                  <span data-testid="monitoring-delivery-last">
                    {delivery.thisProcess.lastAttemptAtUtc === null
                      ? "None sent since it started"
                      : `${formatUserDateTime(delivery.thisProcess.lastAttemptAtUtc)} — ${
                          delivery.thisProcess.lastAttemptAccepted
                            ? "accepted by the receiver"
                            : `not accepted (${delivery.thisProcess.lastAttemptReason ?? "no reason recorded"})`
                        }`}
                  </span>
                ),
              },
              {
                key: "counts",
                label: "This process, since it started",
                value: `${delivery.thisProcess.sentAccepted} accepted · ${delivery.thisProcess.failed} failed · ${delivery.thisProcess.suppressedByRateLimit} held back by the rate limit`,
              },
            ]}
          />
          <p className="adm-help" style={{ fontSize: 12.5, marginTop: 8 }}>
            {delivery.detail}
          </p>
          <DeliveryHistoryList history={delivery.history} />
        </AdmCard>
      </AdmCardGrid>

      <p className="adm-help" style={{ fontSize: 11, marginTop: 8 }}>
        Read {formatUserDateTime(data.generatedAtUtc)} · read-only · no token, address or
        payload is shown.
      </p>
    </div>
  );
}

/**
 * W4 (PRA-B-04) — the recorded delivery attempts, newest first, read-only.
 * They survive restarts and cover every API process. Not drawn at all when
 * the record was not read: an absent list is not "nothing was sent".
 */
function DeliveryHistoryList({ history }: { history: DeliveryHistory | null | undefined }) {
  if (history === undefined) return null;
  if (history === null) {
    return (
      <p className="adm-help" style={{ fontSize: 12.5, marginTop: 8 }} data-testid="monitoring-delivery-history-unread">
        The recorded delivery history could not be read.
      </p>
    );
  }
  const counts = Object.entries(history.last24h);
  return (
    <div data-testid="monitoring-delivery-history" style={{ marginTop: 8 }}>
      <div style={{ fontSize: 12.5, fontWeight: 600 }}>Recorded deliveries</div>
      <p className="adm-help" style={{ fontSize: 12.5, margin: "4px 0" }} data-testid="monitoring-delivery-history-24h">
        Last 24 hours:{" "}
        {counts.length === 0
          ? "no attempt recorded"
          : counts.map(([outcome, n]) => `${n} ${identifierLabel(outcome).toLowerCase()}`).join(" · ")}
      </p>
      {history.recent.length === 0 ? (
        <p className="adm-help" style={{ fontSize: 12.5, margin: 0 }} data-testid="monitoring-delivery-history-empty">
          No delivery attempt has been recorded.
        </p>
      ) : (
        <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 12.5 }}>
          {history.recent.map((a, i) => (
            <li
              key={`${a.attemptedAtUtc}-${a.fingerprint}-${a.attempt}-${i}`}
              data-testid="monitoring-delivery-attempt"
              data-outcome={a.outcome}
              style={{ marginBottom: 2 }}
            >
              {formatUserDateTime(a.attemptedAtUtc)} — {a.notice} notice, {identifierLabel(a.category)}:{" "}
              <strong>{a.outcome === "ACCEPTED" ? "accepted" : identifierLabel(a.outcome).toLowerCase()}</strong>
              {a.httpStatus !== null ? ` (HTTP ${a.httpStatus})` : a.reason && a.outcome !== "ACCEPTED" ? ` (${a.reason})` : ""}
              {a.attempt > 1 ? `, attempt ${a.attempt}` : ""}
              {a.willRetry ? ", retried" : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default MonitoringReadiness;
