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
 * Rate limiter is in-memory by design. The brief explicitly allows
 * per-instance dedup since the volume is bounded and the cost of
 * Redis is higher than the cost of a duplicate alert in a 2-instance
 * deployment.
 */

import type { AlertCategory } from "@proovra/shared";

import { bump, readCounter } from "../ops/metrics.service.js";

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

function recordSent(category: AlertCategory, fingerprint: string, now: number): void {
  recentByFingerprint.set(`${category}:${fingerprint}`, now);
  recentGlobalTimestamps.push(now);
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
  if (!provider.isReady()) {
    return { ok: false, provider: provider.name, reason: "no_provider" };
  }
  const now = Date.now();
  if (shouldThrottle(input.category, input.fingerprint, now)) {
    bump("alert_suppressed_rate_limit");
    return { ok: false, provider: provider.name, reason: "rate_limited" };
  }
  recordSent(input.category, input.fingerprint, now);
  let result: AlertDispatchResult;
  try {
    result = await provider.dispatch(input);
  } catch {
    bump("alert_provider_failed");
    lastAttempt = { atMs: now, accepted: false, reason: "dispatch_exception" };
    return { ok: false, provider: provider.name, reason: "dispatch_exception" };
  }
  if (result.ok) {
    bump("alert_sent");
    lastAttempt = { atMs: now, accepted: true, reason: null };
  } else {
    bump("alert_provider_failed");
    lastAttempt = { atMs: now, accepted: false, reason: result.reason.slice(0, 80) };
  }
  return result;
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
