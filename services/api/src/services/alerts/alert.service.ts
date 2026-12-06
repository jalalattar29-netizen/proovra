/**
 * Phase 21 — Alert dispatch service.
 *
 * Single entry point: `dispatchOpsAlert(input)`. The service:
 *   1. Resolves the active AlertProvider (webhook > noop).
 *   2. Applies a per-fingerprint in-memory rate limit (default: 1
 *      alert / 5 minutes / fingerprint).
 *   3. Applies a per-process global cap (default: 60 / hour).
 *   4. Dispatches via the provider; bumps metrics; never throws.
 *
 * W4 (PRA-B-04) — every attempt is recorded durably
 * (`ops_alert_delivery_attempts`, alert-delivery-log.ts); only an ACCEPTED
 * send consumes the per-fingerprint window, so a refused or unanswered alert
 * stays retryable on the next watchdog tick; an attempt that got no answer at
 * all (timeout, transport error) is retried inside the dispatch with backoff.
 *
 * Rate limiter is in-memory by design. The brief explicitly allows
 * per-instance dedup since the volume is bounded and the cost of
 * Redis is higher than the cost of a duplicate alert in a 2-instance
 * deployment.
 */

import type { AlertCategory } from "@proovra/shared";

import { randomUUID } from "node:crypto";

import { bump, readCounter } from "../ops/metrics.service.js";

import { classifyDispatchReason, recordAlertDeliveryAttempt } from "./alert-delivery-log.js";

import { NoopAlertProvider } from "./noop-provider.js";
import type {
  AlertDispatchResult,
  AlertInput,
  AlertProvider,
} from "./provider.js";
import { WebhookAlertProvider, detectWebhookFormat, type WebhookFormat } from "./webhook-provider.js";

// -----------------------------------------------------------------------------
// Provider resolution
// -----------------------------------------------------------------------------

let cached: AlertProvider | null = null;

export function getAlertProvider(): AlertProvider {
  if (cached) return cached;
  const webhook = new WebhookAlertProvider();
  if (webhook.isReady()) {
    cached = webhook;
    return cached;
  }
  cached = new NoopAlertProvider();
  return cached;
}

export function setAlertProviderForTests(provider: AlertProvider | null): void {
  cached = provider;
  // Reset the throttle so tests don't see stale state.
  __resetAlertThrottleForTests();
}

// -----------------------------------------------------------------------------
// Rate limit
// -----------------------------------------------------------------------------

const PER_FINGERPRINT_WINDOW_MS = 5 * 60 * 1000;
const GLOBAL_HOUR_CAP = 60;

const recentByFingerprint = new Map<string, number>();
const recentGlobalTimestamps: number[] = [];

function shouldThrottle(
  category: AlertCategory,
  fingerprint: string,
  now: number,
): boolean {
  // Global per-hour cap.
  const oneHourAgo = now - 60 * 60 * 1000;
  while (recentGlobalTimestamps.length > 0 && recentGlobalTimestamps[0] < oneHourAgo) {
    recentGlobalTimestamps.shift();
  }
  if (recentGlobalTimestamps.length >= GLOBAL_HOUR_CAP) {
    return true;
  }
  // Per-fingerprint window.
  const key = `${category}:${fingerprint}`;
  const lastAt = recentByFingerprint.get(key);
  if (lastAt !== undefined && now - lastAt < PER_FINGERPRINT_WINDOW_MS) {
    return true;
  }
  return false;
}

/** Every attempt counts toward the global hourly cap (it bounds outbound volume). */
function noteAttempt(now: number): boolean {
  const oneHourAgo = now - 60 * 60 * 1000;
  while (recentGlobalTimestamps.length > 0 && recentGlobalTimestamps[0]! < oneHourAgo) {
    recentGlobalTimestamps.shift();
  }
  if (recentGlobalTimestamps.length >= GLOBAL_HOUR_CAP) return false;
  recentGlobalTimestamps.push(now);
  return true;
}

/**
 * W4 (PRA-B-04) — only an ACCEPTED send opens the per-fingerprint window. It
 * used to be recorded before the POST, so a refused alert used up the window
 * and its retry on the next tick was refused as rate_limited.
 */
function recordAccepted(category: AlertCategory, fingerprint: string, now: number): void {
  recentByFingerprint.set(`${category}:${fingerprint}`, now);
  // Bound the map: oldest entries are cleaned opportunistically when
  // the map exceeds 500 keys.
  if (recentByFingerprint.size > 500) {
    let oldestKey: string | null = null;
    let oldestAt = Number.POSITIVE_INFINITY;
    for (const [k, at] of recentByFingerprint) {
      if (at < oldestAt) {
        oldestAt = at;
        oldestKey = k;
      }
    }
    if (oldestKey !== null) recentByFingerprint.delete(oldestKey);
  }
}

export function __resetAlertThrottleForTests(): void {
  recentByFingerprint.clear();
  recentGlobalTimestamps.length = 0;
  lastAttempt = null;
}

/**
 * Attempts after the first, for a dispatch that got NO answer (timeout or
 * transport error): the backoff before each. A refusal (an HTTP answer) is not
 * retried here — the watchdog's next tick retries it, five minutes later.
 */
const DEFAULT_NO_ANSWER_BACKOFF_MS: ReadonlyArray<number> = [1_000, 4_000];
let noAnswerBackoffMs: ReadonlyArray<number> = DEFAULT_NO_ANSWER_BACKOFF_MS;
let sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Test seam: the in-dispatch retry backoff (null restores the default). */
export function setAlertRetryBackoffForTests(backoffMs: ReadonlyArray<number> | null, sleeper?: (ms: number) => Promise<void>): void {
  noAnswerBackoffMs = backoffMs ?? DEFAULT_NO_ANSWER_BACKOFF_MS;
  if (sleeper) sleep = sleeper;
  else if (backoffMs === null) sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function isNoAnswer(reason: string): boolean {
  return reason === "webhook_timeout" || reason === "webhook_transport_error" || reason === "dispatch_exception";
}

/**
 * OA-11 — the last dispatch THIS process attempted, and what the receiver said.
 * Bookkeeping only: nothing reads it to decide whether to send. A status and a
 * reason code, never the URL or the payload.
 */
let lastAttempt: { atMs: number; accepted: boolean; reason: string | null } | null = null;

// -----------------------------------------------------------------------------
// Dispatch
// -----------------------------------------------------------------------------

export async function dispatchOpsAlert(
  input: AlertInput,
): Promise<AlertDispatchResult> {
  const provider = getAlertProvider();
  const dispatchId = randomUUID();
  const record = (
    attempt: number,
    ok: boolean,
    reason: string | null,
    startedMs: number,
    willRetry: boolean,
  ): void => {
    const { outcome, httpStatus } = classifyDispatchReason(ok, reason);
    recordAlertDeliveryAttempt({
      dispatchId,
      attemptedAt: new Date(startedMs),
      attempt,
      notice: input.notice ?? "alert",
      category: String(input.category),
      severity: input.severity,
      fingerprint: input.fingerprint,
      provider: provider.name,
      outcome,
      httpStatus,
      reason: ok ? null : reason,
      durationMs: Date.now() - startedMs,
      willRetry,
    });
  };
  if (!provider.isReady()) {
    record(1, false, "no_provider", Date.now(), false);
    return { ok: false, provider: provider.name, reason: "no_provider" };
  }
  const now = Date.now();
  if (shouldThrottle(input.category, input.fingerprint, now)) {
    bump("alert_suppressed_rate_limit");
    record(1, false, "rate_limited", now, false);
    return { ok: false, provider: provider.name, reason: "rate_limited" };
  }
  const maxAttempts = 1 + noAnswerBackoffMs.length;
  for (let attempt = 1; ; attempt += 1) {
    const startedMs = Date.now();
    if (!noteAttempt(startedMs)) {
      bump("alert_suppressed_rate_limit");
      record(attempt, false, "rate_limited", startedMs, false);
      return { ok: false, provider: provider.name, reason: "rate_limited" };
    }
    let result: AlertDispatchResult;
    try {
      result = await provider.dispatch(input);
    } catch {
      result = { ok: false, provider: provider.name, reason: "dispatch_exception" };
    }
    if (result.ok) {
      recordAccepted(input.category, input.fingerprint, Date.now());
      bump("alert_sent");
      lastAttempt = { atMs: startedMs, accepted: true, reason: null };
      record(attempt, true, null, startedMs, false);
      return result;
    }
    bump("alert_provider_failed");
    lastAttempt = { atMs: startedMs, accepted: false, reason: result.reason.slice(0, 80) };
    const retry = attempt < maxAttempts && isNoAnswer(result.reason);
    record(attempt, false, result.reason, startedMs, retry);
    if (!retry) return result;
    await sleep(noAnswerBackoffMs[attempt - 1] ?? 0);
  }
}

// -----------------------------------------------------------------------------
// Provider health (for /v1/ops/health)
// -----------------------------------------------------------------------------

export function buildAlertHealth(): {
  provider: "noop" | "webhook" | "email";
  ready: boolean;
} {
  const p = getAlertProvider();
  return { provider: p.name, ready: p.isReady() };
}

// -----------------------------------------------------------------------------
// OA-11 — alert-delivery configuration and readiness, read-only and secret-free
// -----------------------------------------------------------------------------

export type AlertDeliveryReadiness = {
  /** The provider dispatches go through right now. "noop" drops every alert. */
  activeProvider: "noop" | "webhook" | "email";
  channels: ReadonlyArray<{
    channel: "webhook" | "email";
    /** Whether this build can send through the channel at all. */
    supported: boolean;
    configured: boolean;
    /** The receiver kind the body is shaped for. Never the URL. */
    receiverFormat: WebhookFormat | null;
    detail: string;
  }>;
  /**
   * What THIS API process observed since it started. Another replica's sends
   * are not visible here, and "accepted" is the receiver's HTTP answer — not
   * proof that a person saw the alert.
   */
  thisProcess: {
    sentAccepted: number;
    failed: number;
    suppressedByRateLimit: number;
    lastAttemptAtUtc: string | null;
    lastAttemptAccepted: boolean | null;
    lastAttemptReason: string | null;
  };
};

/**
 * Reads configuration presence and this process's own counters. It never
 * sends, never returns the webhook URL (which carries the receiver's token),
 * and never reports a delivery that was not observed.
 */
export function readAlertDeliveryReadiness(): AlertDeliveryReadiness {
  const active = getAlertProvider();
  const rawUrl = (process.env.OPS_ALERT_WEBHOOK_URL ?? "").trim();
  const webhookConfigured = new WebhookAlertProvider().isReady();
  const emailDeclared = (process.env.OPS_ALERT_EMAIL ?? "").trim().length > 0;
  return {
    activeProvider: active.isReady() ? active.name : "noop",
    channels: [
      {
        channel: "webhook",
        supported: true,
        configured: webhookConfigured,
        receiverFormat: webhookConfigured
          ? detectWebhookFormat(rawUrl, process.env.OPS_ALERT_WEBHOOK_FORMAT)
          : null,
        detail: webhookConfigured
          ? "OPS_ALERT_WEBHOOK_URL is set to an http(s) address."
          : rawUrl.length > 0
            ? "OPS_ALERT_WEBHOOK_URL is set but is not a usable http(s) address, so nothing is sent."
            : "OPS_ALERT_WEBHOOK_URL is not set. Every alert, including the outage watchdog's, is dropped without being sent.",
      },
      {
        channel: "email",
        supported: false,
        configured: false,
        receiverFormat: null,
        detail: emailDeclared
          ? "OPS_ALERT_EMAIL is set, but this build has no email alert provider: nothing is sent by email."
          : "This build has no email alert provider.",
      },
    ],
    thisProcess: {
      sentAccepted: readCounter("alert_sent"),
      failed: readCounter("alert_provider_failed"),
      suppressedByRateLimit: readCounter("alert_suppressed_rate_limit"),
      lastAttemptAtUtc: lastAttempt ? new Date(lastAttempt.atMs).toISOString() : null,
      lastAttemptAccepted: lastAttempt ? lastAttempt.accepted : null,
      lastAttemptReason: lastAttempt ? lastAttempt.reason : null,
    },
  };
}
