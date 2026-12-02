import * as Sentry from "@sentry/node";
// Phase P2.0B — Sentry profiling integration. The profiling sample
// rate is governed by SENTRY_PROFILES_SAMPLE_RATE (default 0.1) so
// production never accidentally profiles at 100%.
import { nodeProfilingIntegration } from "@sentry/profiling-node";
import {
  scrubTelemetryBreadcrumb,
  scrubTelemetryEvent,
  scrubTelemetryValue,
} from "@proovra/shared";
import { ZodError } from "zod";
import { classifyReportability, isAppError } from "../errors.js";
import { readFastifyClientError } from "./fastify-client-error.js";
import {
  createRecordingTransport,
  resolveObservabilityDsn,
  resolveObservabilityEnvironmentTag,
  resolveObservabilityMode,
} from "./observability-environment.js";

let sentryReady = false;

/**
 * Phase O1.3 — Sentry / OTEL coexistence.
 *
 * When our own OTEL runtime owns the global API providers
 * (TracerProvider / ContextManager / Propagator) — which it does
 * whenever `OTEL_ENABLED=true` — Sentry MUST NOT re-register them.
 * Otherwise the @opentelemetry/api emits:
 *
 *     Attempted duplicate registration of API: trace / propagation / context
 *
 * in production and silently invalidates one of the two providers.
 *
 * `skipOpenTelemetrySetup: true` is the bounded Sentry v10 escape
 * hatch documented at https://docs.sentry.io/platforms/javascript/guides/node/opentelemetry/custom-setup/
 * that keeps:
 *   - error/event reporting (`Sentry.captureException`, the DSN
 *     transport, the worker's exception pipeline),
 *   - `beforeSend` / `beforeSendTransaction` scrubbing,
 *   - sample-rate env handling,
 *   - per-service `serverName` pinning,
 * while skipping the global OTEL provider / propagator / context
 * registration that our `observability/otel-bootstrap.ts` owns.
 *
 * When `OTEL_ENABLED` is false, Sentry behaves normally (registers
 * its own minimal OTEL provider) so local dev / non-OTEL deployments
 * keep current behaviour.
 *
 * NEVER read / log the env var directly into output — only use it as
 * a boolean gate.
 */
function isOtelEnabled(): boolean {
  return (process.env.OTEL_ENABLED ?? "").trim().toLowerCase() === "true";
}

function readSampleRate(name: string, fallback: number): number {
  const raw = (process.env[name] ?? "").trim();
  if (raw.length === 0) return fallback;
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n) || n < 0 || n > 1) return fallback;
  return n;
}

export function initSentry() {
  if (sentryReady) return;

  // PHASE 12 — POINT 7 CORRECTIVE PASS (2026-08-05). Transport is decided by
  // WHAT THIS PROCESS IS, not by whether a DSN happens to be in the
  // environment. The previous gate was `if (!dsn) return`, and the first
  // Point-7 run proved what that permits: a local test process inherited the
  // production DSN through `dotenv` and shipped two real issues tagged
  // `environment=test`. The tag was accurate and completely powerless.
  //
  // In `recording` mode Sentry is fully initialised — beforeSend, scrubbing,
  // sample rates, the lot — against a transport that never opens a socket, so
  // a test asserts on the REAL capture decision instead of a stub of it.
  const mode = resolveObservabilityMode();
  if (mode === "off") return;
  // OPS-019 — the operator's switch. Compose defaults it to true and passes it, so
  // only an explicit false turns capture off; the recording mode is a test double.
  if (mode !== "recording" && (process.env.SENTRY_ENABLED ?? "").trim().toLowerCase() === "false") return;
  const dsn = resolveObservabilityDsn(mode);
  if (mode !== "recording" && !dsn) return;
  // Phase P2.0B — performance + profiling are now first-class. Sample
  // rates come from env so prod / staging can tune independently.
  // Defaults: traces 0.2, profiles 0.1. The traces sampling drives
  // the parent transaction rate; profiles are only captured for
  // sampled transactions, so the EFFECTIVE profile rate is the
  // product of the two.
  const tracesSampleRate = readSampleRate(
    "SENTRY_TRACES_SAMPLE_RATE",
    0.2,
  );
  const profilesSampleRate = readSampleRate(
    "SENTRY_PROFILES_SAMPLE_RATE",
    0.1,
  );
  const environment = resolveObservabilityEnvironmentTag(mode);
  const release =
    (process.env.SENTRY_RELEASE ?? "").trim() ||
    (process.env.APP_RELEASE_SHA ?? "").trim() ||
    (process.env.GIT_SHA ?? "").trim() ||
    undefined;

  // Phase O1.3 — gate Sentry's internal OTEL setup behind
  // OTEL_ENABLED so there is exactly one global provider
  // registration path (our `observability/otel-bootstrap.ts`).
  const skipOtelSetup = isOtelEnabled();

  Sentry.init({
    // A recording run needs a syntactically valid DSN for the SDK to
    // initialise; it is never dialled, because the transport below never opens
    // a socket. The host is `localhost` so that even a future SDK change that
    // tried to resolve it would be caught by the outbound guard rather than
    // reaching anyone.
    dsn: dsn ?? "https://point7recording@localhost/0",
    environment,
    release,
    serverName: "proovra-api",
    tracesSampleRate,
    profilesSampleRate,
    ...(mode === "recording"
      ? {
          transport: createRecordingTransport(),
          // Profiling spawns a native sampler and has nothing to profile in a
          // recording run.
          profilesSampleRate: 0,
        }
      : {}),
    // Phase O1.3 — see `isOtelEnabled()` JSDoc. Skips ONLY the
    // OTEL provider/propagator/context global registration; error
    // reporting, beforeSend, beforeSendTransaction, sample rates,
    // and serverName are unaffected.
    skipOpenTelemetrySetup: skipOtelSetup,
    integrations: mode === "recording" ? [] : [nodeProfilingIntegration()],
    // AUD-022 — never attach default PII (IP, cookies, request bodies),
    // whatever the SDK's own default is.
    sendDefaultPii: false,
    beforeSendTransaction: apiSentryBeforeSendTransaction,
    beforeBreadcrumb: apiSentryBeforeBreadcrumb,
    beforeSend: apiSentryBeforeSend,
  });

  sentryReady = true;
}

/**
 * AUD-022 — transactions carry request URLs, headers, span descriptions and
 * names that can embed credentials; the shared scrubber removes them all (it
 * used to strip only a few header names). Null drops the event.
 */
export function apiSentryBeforeSendTransaction<T>(event: T): T | null {
  return scrubTelemetryEvent(event);
}

export function apiSentryBeforeBreadcrumb<T>(breadcrumb: T): T | null {
  return scrubTelemetryBreadcrumb(breadcrumb);
}

/**
 * The capture decision, then the shared scrubber over EVERY event location
 * (request, message, exception values, breadcrumbs, extra, contexts, tags,
 * user, transaction). Error events used to go out unscrubbed.
 */
export function apiSentryBeforeSend<T>(event: T, hint?: { originalException?: unknown }): T | null {
  // Phase 32.6.1 — suppress transient Redis ECONNREFUSED.
  // Mirrors the worker's beforeSend filter. See
  // services/worker/src/sentry.ts for the full justification.
  //
  // Phase 32.6.5 — also suppress "Stream isn't writeable and
  // enableOfflineQueue options is false". This ioredis error is
  // emitted by the readiness ping client when its 500ms connect
  // window expires (the ping is intentionally fast-fail per
  // Phase 32.6.1). The readiness response already conveys the
  // same signal as `redis: CRITICAL` with `redis_unreachable`
  // reasonCode; the duplicate Sentry alert was pure noise.
  //
  // Sustained outages still surface because the readiness probe
  // continues to report CRITICAL and the bounded
  // `redis.connection.error` log in worker queue.ts retains SRE
  // visibility. We are NOT silencing the underlying signal —
  // only suppressing the duplicate Sentry alert that the
  // readiness response already carries.
  const err = hint?.originalException;

  // PHASE 12 — POINT 7 CORRECTIVE PASS (2026-08-05): the ONE capture
  // decision, taken from the error's declared reportability.
  //
  // This runs FIRST, ahead of the historical shape-by-shape filters below,
  // because those filters are a list of things somebody remembered — and
  // the list did not include a plain `Error` carrying `statusCode: 409`,
  // which is the shape every commercial-enforcement refusal in this
  // codebase uses. That omission is what made "Free evidence limit
  // reached" an error-level issue.
  //
  // It is a CLASSIFICATION, never a message match. Filtering on the string
  // "Free evidence limit reached" would have silenced one sentence and
  // left every other plan limit paging an operator, and would break the
  // moment the copy changed.
  //
  // SECURITY_SIGNAL is deliberately NOT filtered here: a cross-tenant probe
  // or a step-up bypass attempt is a 4xx that an operator must still see.
  // Only the two "this is the product working" classes are dropped.
  const reportability = classifyReportability(err);
  if (
    reportability === "EXPECTED_DENIAL" ||
    reportability === "OPERATIONAL_WARNING"
  ) {
    return null;
  }

  // Phase CAPTURE-HARDENING — client-input validation failures
  // are HTTP 4xx business outcomes, never server-side bugs.
  // The Fastify error handler already returns 400 + warn-log for
  // ZodError / AppError without explicitly calling
  // captureException, but a future code path (a stray try/catch,
  // an integration default-handler, a renamed wrapper) could
  // accidentally surface one. This belt-and-braces filter
  // guarantees they never reach Sentry as high-priority alerts.
  if (err instanceof ZodError) {
    return null;
  }
  if (isAppError(err) && err.statusCode >= 400 && err.statusCode < 500) {
    return null;
  }
  // Phase 400-CLIENT-ERROR-HARDENING — Fastify's own client-input
  // errors (FST_ERR_CTP_INVALID_JSON_BODY when a body claims JSON
  // and isn't, FST_ERR_CTP_BODY_TOO_LARGE, FST_ERR_CTP_INVALID_MEDIA_TYPE,
  // FST_ERR_VALIDATION, etc.) are HTTP 4xx client outcomes —
  // typically bot/scanner traffic — not server-side bugs. The
  // Fastify error handler already returns the canonical 4xx wire
  // shape without calling captureException, but a future code path
  // (a stray try/catch, an integration default-handler) could
  // re-route one here. This belt-and-braces filter guarantees they
  // never reach Sentry as high-priority alerts. Shares the same
  // duck-typed detector the setErrorHandler uses.
  if (readFastifyClientError(err) !== null) {
    return null;
  }

  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  if (
    message.includes("ECONNREFUSED") ||
    message.includes("Connection is closed") ||
    message.includes("Connection lost") ||
    message.includes("Stream isn't writeable")
  ) {
    return null;
  }
  return scrubTelemetryEvent(event);
}

/**
 * 2026-12-02 — annotate the CURRENT REQUEST's event with safe identifiers
 * (codes, column and table names; never values). The request's own Sentry
 * isolation scope is what the Fastify integration's capture uses, and that
 * capture runs after the error handler, so a context set here reaches it.
 */
export function annotateRequestEvent(name: string, data: Record<string, string | null>, tags: Record<string, string> = {}): void {
  if (!sentryReady) return;
  try {
    const scope = Sentry.getIsolationScope();
    scope.setContext(name, scrubTelemetryValue(data) as Record<string, unknown>);
    for (const [k, v] of Object.entries(tags)) scope.setTag(k, v);
  } catch {
    /* telemetry is best-effort */
  }
}

export function captureException(
  err: unknown,
  context?: Record<string, unknown>
) {
  if (!sentryReady) return;

  if (context) {
    const safeContext = scrubTelemetryValue(context) as Record<string, unknown>;
    Sentry.withScope((scope) => {
      for (const [key, value] of Object.entries(safeContext)) {
        scope.setExtra(key, value);
      }
      Sentry.captureException(err);
    });
    return;
  }

  Sentry.captureException(err);
}