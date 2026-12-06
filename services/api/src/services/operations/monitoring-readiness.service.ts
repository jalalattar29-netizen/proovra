/**
 * OA-11 / owner brief 2F — MONITORING READINESS, reported to the owner console.
 *
 * READ-ONLY and SECRET-FREE. Three facts the console could not show:
 *
 *   1. The protected `/metrics` endpoint: is it configured so that a scraper
 *      can attach, and what does an unauthenticated request get? The endpoint
 *      itself is NOT changed here and is never opened to remove a 503: a
 *      missing scrape token is reported as the deployment prerequisite it is.
 *   2. The outage watchdog: is it switched on, when did it last evaluate, and
 *      which signals does it currently hold? Its alerts went only to a webhook.
 *   3. Alert delivery: is a channel configured, and has THIS process seen the
 *      receiver accept anything? Configuration is not delivery, and a
 *      receiver's HTTP 2xx is not a person reading the alert.
 *
 * Every state is one of the six shared health states (`@proovra/shared`
 * health-semantics). `healthy` is used only for current evidence; "configured"
 * with nothing observed is `not_measured`, never green.
 *
 * Nothing here returns a token, a webhook URL, a connection string or a
 * payload — only presence booleans, receiver kinds, counts and timestamps.
 */

import { currentHealth, type HealthSemantic } from "@proovra/shared";
import { developmentSurfacesAllowed } from "@proovra/shared-runtime";

import {
  readAlertDeliveryReadiness,
  type AlertDeliveryReadiness,
} from "../alerts/alert.service.js";
import {
  readAlertDeliveryHistory,
  type AlertDeliveryAttemptView,
  type AlertDeliveryHistory,
} from "../alerts/alert-delivery-log.js";
import {
  OUTAGE_WATCHDOG_RUN_MAX_AGE_SECONDS,
  readWatchdogStateView,
  type WatchdogRedis,
  type WatchdogSignalView,
} from "./outage-watchdog.service.js";

/** A scrape token shorter than this is refused by the endpoint (cron-secret.ts). */
const SCRAPE_TOKEN_MIN_LENGTH = 16;

/** An accepted alert older than this no longer shows the channel works NOW. */
export const ALERT_ACCEPTANCE_MAX_AGE_SECONDS = 24 * 60 * 60;

export type MetricsEndpointReadiness = {
  state: HealthSemantic;
  configuration:
    | "token_configured"
    | "token_too_weak"
    | "token_missing"
    | "open_development";
  /** What `GET /metrics` answers WITHOUT credentials in this configuration. */
  unauthenticatedResponse: string;
  /** Whether anything is actually scraping is not visible to the API. */
  scraperObserved: "not_measured";
  detail: string;
  /** What the deployment still needs. null when nothing is missing. */
  prerequisite: string | null;
};

export type WatchdogReadiness = {
  state: HealthSemantic;
  enabled: boolean;
  /** When the stored state was read for this response. */
  observedAtUtc: string;
  /** When the watchdog last finished an evaluation. null = none recorded. */
  lastEvaluatedAtUtc: string | null;
  /** The freshness rule for `lastEvaluatedAtUtc`. */
  evaluationMaxAgeSeconds: number;
  /** Signals the watchdog currently holds. Empty is only meaningful when `state` is healthy. */
  activeSignals: ReadonlyArray<WatchdogSignalView>;
  /** Alerts the last evaluation could not hand to any receiver. null = not known. */
  undeliveredAtLastEvaluation: number | null;
  detail: string;
};

export type AlertDeliveryReadinessView = AlertDeliveryReadiness & {
  state: HealthSemantic;
  detail: string;
  prerequisite: string | null;
  /**
   * W4 (PRA-B-04) — the durable delivery record (every process, surviving
   * restarts). null when it could not be read; the state then falls back to
   * this process's own observations and the detail says so.
   */
  history: AlertDeliveryHistory | null;
};

export type MonitoringReadiness = {
  generatedAtUtc: string;
  metricsEndpoint: MetricsEndpointReadiness;
  watchdog: WatchdogReadiness;
  alertDelivery: AlertDeliveryReadinessView;
  /** Every outstanding deployment prerequisite, in one list. */
  prerequisites: ReadonlyArray<string>;
};

/**
 * Mirrors the gate in `GET /metrics` (routes/ops.routes.ts) branch for branch.
 * It reads presence and length only — never the token.
 */
export function readMetricsEndpointReadiness(
  env: NodeJS.ProcessEnv = process.env,
): MetricsEndpointReadiness {
  const token = (env.METRICS_SCRAPE_TOKEN ?? "").trim();
  if (token.length >= SCRAPE_TOKEN_MIN_LENGTH) {
    return {
      state: "healthy",
      configuration: "token_configured",
      unauthenticatedResponse: "401 unauthorized",
      scraperObserved: "not_measured",
      detail:
        "The metrics endpoint is protected by a scrape token and answers a request that presents it. Whether a scraper is attached and reading it is not measured from here.",
      prerequisite: null,
    };
  }
  if (token.length > 0) {
    return {
      state: "degraded",
      configuration: "token_too_weak",
      unauthenticatedResponse: "503 METRICS_SCRAPE_TOKEN_TOO_WEAK",
      scraperObserved: "not_measured",
      detail: `A scrape token is set but is shorter than ${SCRAPE_TOKEN_MIN_LENGTH} characters, so the endpoint refuses every request, with or without the token. Nothing can scrape it.`,
      prerequisite: `Set METRICS_SCRAPE_TOKEN to a value of ${SCRAPE_TOKEN_MIN_LENGTH} or more characters on the API, and give the scraper the same value.`,
    };
  }
  if (developmentSurfacesAllowed(env)) {
    return {
      state: "not_measured",
      configuration: "open_development",
      unauthenticatedResponse: "200 (development or test environment only)",
      scraperObserved: "not_measured",
      detail:
        "No scrape token is set and this is an unambiguous development or test environment, where the endpoint is readable without one. Its protection is not exercised here.",
      prerequisite: null,
    };
  }
  return {
    state: "degraded",
    configuration: "token_missing",
    unauthenticatedResponse: "503 METRICS_SCRAPE_TOKEN_NOT_CONFIGURED",
    scraperObserved: "not_measured",
    detail:
      "No scrape token is set, so the endpoint answers 503 to every request and no external monitor can be attached. The endpoint stays closed: this is the protected behaviour, not a fault to work around.",
    prerequisite: `Set METRICS_SCRAPE_TOKEN (${SCRAPE_TOKEN_MIN_LENGTH} or more characters) in the API's protected deployment configuration and give the scraper the same value. Until then external monitoring is not possible.`,
  };
}

function watchdogEnabled(env: NodeJS.ProcessEnv): boolean {
  // The same switch the maintenance sweep reads: on unless explicitly "false".
  return env.OPS_WATCHDOG_ENABLED !== "false";
}

export async function readWatchdogReadiness(input: {
  getRedis: () => Promise<Pick<WatchdogRedis, "get"> | null>;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<WatchdogReadiness> {
  const env = input.env ?? process.env;
  const nowMs = input.nowMs ?? Date.now();
  const enabled = watchdogEnabled(env);
  const view = await readWatchdogStateView({
    getRedis: input.getRedis,
    timeoutMs: input.timeoutMs,
    nowMs,
  });
  const base = {
    enabled,
    observedAtUtc: view.observedAtUtc,
    evaluationMaxAgeSeconds: OUTAGE_WATCHDOG_RUN_MAX_AGE_SECONDS,
  };

  if (view.outcome !== "read") {
    return {
      ...base,
      // The store did not answer (or there is none): the watchdog's state is
      // not known. Never "no signals".
      state: view.outcome === "unavailable" ? "unavailable" : "not_measured",
      lastEvaluatedAtUtc: null,
      activeSignals: [],
      undeliveredAtLastEvaluation: null,
      detail: `${view.reason ?? "The watchdog state could not be read."} This is not a statement that the watchdog sees nothing.`,
    };
  }

  const lastEvaluatedAtUtc = view.lastRun?.atUtc ?? null;
  const undelivered = view.lastRun ? view.lastRun.undelivered : null;
  const common = {
    ...base,
    lastEvaluatedAtUtc,
    activeSignals: view.signals,
    undeliveredAtLastEvaluation: undelivered,
  };

  if (!enabled) {
    return {
      ...common,
      state: "not_measured",
      detail:
        "The outage watchdog is switched off for this process (OPS_WATCHDOG_ENABLED=false). Worker-down, restart-loop, backup and disk conditions are not being watched by it.",
    };
  }
  if (lastEvaluatedAtUtc === null) {
    return {
      ...common,
      state: "not_measured",
      detail:
        "The watchdog is switched on, and no evaluation is recorded yet. It runs with the platform maintenance sweep every five minutes; until one is recorded, an empty signal list proves nothing.",
    };
  }
  const freshness = currentHealth({
    state: "healthy",
    observedAtUtc: lastEvaluatedAtUtc,
    maxAgeSeconds: OUTAGE_WATCHDOG_RUN_MAX_AGE_SECONDS,
    nowMs,
  });
  if (freshness !== "healthy") {
    return {
      ...common,
      state: "stale",
      detail: `The watchdog's last recorded evaluation is older than ${Math.round(OUTAGE_WATCHDOG_RUN_MAX_AGE_SECONDS / 60)} minutes, so it may have stopped. The signals shown are as of that evaluation.`,
    };
  }
  if (view.signals.length > 0) {
    return {
      ...common,
      state: "degraded",
      detail:
        `The watchdog currently holds ${view.signals.length} signal${view.signals.length === 1 ? "" : "s"}.` +
        (undelivered && undelivered > 0
          ? ` Its last evaluation could not hand ${undelivered} alert${undelivered === 1 ? "" : "s"} to any receiver.`
          : ""),
    };
  }
  return {
    ...common,
    state: "healthy",
    detail: "The watchdog evaluated recently and holds no signal.",
  };
}

export function readAlertDeliveryView(nowMs: number = Date.now()): AlertDeliveryReadinessView {
  return { ...readProcessAlertDeliveryView(nowMs), history: null };
}

/**
 * W4 (PRA-B-04) — the delivery state from the DURABLE record: the newest
 * attempt that reached a verdict (accepted, or failed for any reason other
 * than this process's own throttle), whichever process made it and whenever.
 */
export function readAlertDeliveryViewFromHistory(
  history: AlertDeliveryHistory | null,
  nowMs: number = Date.now(),
): AlertDeliveryReadinessView {
  const fallback = readProcessAlertDeliveryView(nowMs);
  if (history === null) {
    return {
      ...fallback,
      history: null,
      detail: `${fallback.detail} The durable delivery record could not be read, so only this API process's own attempts since it started are reflected.`,
    };
  }
  const webhook = fallback.channels.find((c) => c.channel === "webhook");
  if (!webhook?.configured) return { ...fallback, history };
  const at = (v: AlertDeliveryAttemptView | null) => (v ? Date.parse(v.attemptedAtUtc) : -Infinity);
  const accepted = history.lastAccepted;
  const failed = history.lastFailed;
  if (!accepted && !failed) {
    return {
      ...fallback,
      history,
      state: "not_measured",
      detail:
        "A webhook is configured and no alert delivery has been recorded, so delivery is not proven. The delivery test (services/api/src/scripts/ops-alert-delivery-test.ts) sends a synthetic alert through the same transport and reads it back.",
      prerequisite: null,
    };
  }
  if (failed && at(failed) > at(accepted)) {
    return {
      ...fallback,
      history,
      state: "failed",
      detail:
        `The most recent recorded alert delivery, at ${failed.attemptedAtUtc}, was not accepted (${failed.outcome}${failed.reason ? `, ${failed.reason}` : ""}).` +
        (accepted ? ` The receiver last accepted an alert at ${accepted.attemptedAtUtc}.` : " No accepted delivery is recorded."),
      prerequisite: null,
    };
  }
  const state = currentHealth({
    state: "healthy",
    observedAtUtc: accepted!.attemptedAtUtc,
    maxAgeSeconds: ALERT_ACCEPTANCE_MAX_AGE_SECONDS,
    nowMs,
  });
  return {
    ...fallback,
    history,
    state,
    detail:
      state === "healthy"
        ? `The receiver accepted the most recent recorded alert, at ${accepted!.attemptedAtUtc}. Acceptance by the receiver is not proof that anyone read it.`
        : `The receiver last accepted an alert at ${accepted!.attemptedAtUtc}, more than 24 hours ago, which no longer shows the channel works now.`,
    prerequisite: null,
  };
}

function readProcessAlertDeliveryView(nowMs: number): Omit<AlertDeliveryReadinessView, "history"> {
  const readiness = readAlertDeliveryReadiness();
  const webhook = readiness.channels.find((c) => c.channel === "webhook");
  if (!webhook?.configured) {
    return {
      ...readiness,
      state: "not_measured",
      detail:
        "No alert channel is configured. Alerts — including the outage watchdog's — are dropped without being sent, so nobody is told about an outage.",
      prerequisite:
        "Set OPS_ALERT_WEBHOOK_URL in the API's protected deployment configuration to the receiver's webhook address (Discord, Slack, or a generic JSON receiver).",
    };
  }
  const last = readiness.thisProcess;
  if (last.lastAttemptAtUtc === null) {
    return {
      ...readiness,
      state: "not_measured",
      detail:
        "A webhook is configured. This API process has not sent an alert since it started, so delivery is not proven from here. The delivery test (services/api/src/scripts/ops-alert-delivery-test.ts) sends a synthetic alert through the same transport and reads it back.",
      prerequisite: null,
    };
  }
  if (last.lastAttemptAccepted === false) {
    return {
      ...readiness,
      state: "failed",
      detail: `A webhook is configured, and the receiver did not accept this process's most recent alert (${last.lastAttemptReason ?? "no reason recorded"}).`,
      prerequisite: null,
    };
  }
  const state = currentHealth({
    state: "healthy",
    observedAtUtc: last.lastAttemptAtUtc,
    maxAgeSeconds: ALERT_ACCEPTANCE_MAX_AGE_SECONDS,
    nowMs,
  });
  return {
    ...readiness,
    state,
    detail:
      state === "healthy"
        ? "A webhook is configured and the receiver accepted this process's most recent alert. Acceptance by the receiver is not proof that anyone read it."
        : "A webhook is configured. The receiver last accepted an alert from this process more than 24 hours ago, which no longer shows the channel works now.",
    prerequisite: null,
  };
}

export async function buildMonitoringReadiness(input: {
  getRedis: () => Promise<Pick<WatchdogRedis, "get"> | null>;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  nowMs?: number;
  /** W4 — the durable delivery record. Default: the database, bounded. */
  readDeliveryHistory?: () => Promise<AlertDeliveryHistory>;
}): Promise<MonitoringReadiness> {
  const nowMs = input.nowMs ?? Date.now();
  const metricsEndpoint = readMetricsEndpointReadiness(input.env ?? process.env);
  const history = await boundedRead(
    input.readDeliveryHistory ?? (() => readAlertDeliveryHistory(undefined, { nowMs })),
    input.timeoutMs ?? 2000,
  );
  const alertDelivery = readAlertDeliveryViewFromHistory(history, nowMs);
  const watchdog = await readWatchdogReadiness({ ...input, nowMs });
  return {
    generatedAtUtc: new Date(nowMs).toISOString(),
    metricsEndpoint,
    watchdog,
    alertDelivery,
    prerequisites: [metricsEndpoint.prerequisite, alertDelivery.prerequisite].filter(
      (p): p is string => typeof p === "string",
    ),
  };
}

/** A read that fails or does not answer in time is null, never an empty answer. */
async function boundedRead<T>(read: () => Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
