/**
 * W4 (PRA-B-04) — alert delivery: every attempt recorded, a failed send stays
 * retryable, a send that got no answer is retried with backoff, and the
 * console's state comes from the durable record (it survives a restart).
 *
 * The recorder is replaced with an in-memory one; the database recorder and
 * the retention sweep are exercised against PostgreSQL in
 * w4-integrity-monitoring.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  __resetAlertThrottleForTests,
  dispatchOpsAlert,
  setAlertProviderForTests,
  setAlertRetryBackoffForTests,
} from "../src/services/alerts/alert.service.js";
import {
  classifyDispatchReason,
  flushAlertDeliveryRecords,
  drainAlertDeliveryRecords,
  setAlertDeliveryRecorderForTests,
  type AlertDeliveryAttemptRecord,
  type AlertDeliveryHistory,
} from "../src/services/alerts/alert-delivery-log.js";
import type { AlertDispatchResult, AlertInput, AlertProvider } from "../src/services/alerts/provider.js";
import { readAlertDeliveryViewFromHistory } from "../src/services/operations/monitoring-readiness.service.js";
import {
  OUTAGE_WATCHDOG_DEFAULTS,
  RESOLVE_RETRY_LIMIT,
  runOutageWatchdog,
  type OutageFacts,
} from "../src/services/operations/outage-watchdog.service.js";

class ScriptedProvider implements AlertProvider {
  readonly name = "webhook" as const;
  calls: AlertInput[] = [];
  constructor(private readonly answers: AlertDispatchResult[]) {}
  isReady() {
    return true;
  }
  async dispatch(input: AlertInput): Promise<AlertDispatchResult> {
    this.calls.push(input);
    return this.answers.length > 1 ? this.answers.shift()! : this.answers[0]!;
  }
}

const ok: AlertDispatchResult = { ok: true, provider: "webhook" };
const refused = (status: number): AlertDispatchResult => ({ ok: false, provider: "webhook", reason: `webhook_http_${status}` });
const timeout: AlertDispatchResult = { ok: false, provider: "webhook", reason: "webhook_timeout" };

const alert: AlertInput = {
  category: "WORKER_NOT_LIVE" as AlertInput["category"],
  severity: "HIGH",
  title: "No live worker",
  safeSummary: "s",
  fingerprint: "w4-worker-not-live",
  notice: "start",
};

let records: AlertDeliveryAttemptRecord[] = [];
let sleeps: number[] = [];
const URL_WITH_TOKEN = "https://discord.com/api/webhooks/1/tok-SECRET";

beforeEach(() => {
  records = [];
  sleeps = [];
  setAlertDeliveryRecorderForTests(async (r) => {
    records.push(r);
  });
  setAlertRetryBackoffForTests([1_000, 4_000], async (ms) => {
    sleeps.push(ms);
  });
});
afterEach(async () => {
  await flushAlertDeliveryRecords();
  setAlertDeliveryRecorderForTests(null);
  setAlertRetryBackoffForTests(null);
  setAlertProviderForTests(null);
  __resetAlertThrottleForTests();
  delete process.env.OPS_ALERT_WEBHOOK_URL;
});

describe("W4 — the throttle window is consumed only by an accepted send", () => {
  it("a refused alert is retried at once, not refused as rate_limited; an accepted one opens the window", async () => {
    setAlertProviderForTests(new ScriptedProvider([refused(503), ok]));
    expect((await dispatchOpsAlert(alert)).ok).toBe(false);
    // Before W4 this second call was "rate_limited" for five minutes.
    expect(await dispatchOpsAlert(alert)).toEqual(ok);
    expect(await dispatchOpsAlert(alert)).toMatchObject({ ok: false, reason: "rate_limited" });
    await flushAlertDeliveryRecords();
    expect(records.map((r) => r.outcome)).toEqual(["REFUSED", "ACCEPTED", "RATE_LIMITED"]);
    expect(records[0]).toMatchObject({ httpStatus: 503, reason: "webhook_http_503", notice: "start", willRetry: false });
    expect(records[1]).toMatchObject({ reason: null, attempt: 1 });
  });
});

describe("W4 — retries with backoff when no answer came", () => {
  it("a timeout is retried inside the dispatch with backoff, and every attempt is recorded", async () => {
    const provider = new ScriptedProvider([timeout, timeout, ok]);
    setAlertProviderForTests(provider);
    expect(await dispatchOpsAlert(alert)).toEqual(ok);
    await flushAlertDeliveryRecords();
    expect(provider.calls).toHaveLength(3);
    expect(sleeps).toEqual([1_000, 4_000]);
    expect(records.map((r) => [r.attempt, r.outcome, r.willRetry])).toEqual([
      [1, "TIMEOUT", true],
      [2, "TIMEOUT", true],
      [3, "ACCEPTED", false],
    ]);
    expect(new Set(records.map((r) => r.dispatchId)).size).toBe(1);
  });

  it("the attempts are bounded; the last says no further retry", async () => {
    setAlertProviderForTests(new ScriptedProvider([timeout]));
    expect(await dispatchOpsAlert(alert)).toMatchObject({ ok: false, reason: "webhook_timeout" });
    await flushAlertDeliveryRecords();
    expect(records.map((r) => r.willRetry)).toEqual([true, true, false]);
  });

  it("a refusal (the receiver answered) is not hammered inside the dispatch", async () => {
    const provider = new ScriptedProvider([refused(400)]);
    setAlertProviderForTests(provider);
    await dispatchOpsAlert(alert);
    expect(provider.calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("no channel configured is recorded as NO_PROVIDER", async () => {
    setAlertProviderForTests({ name: "noop", isReady: () => false, dispatch: async () => ok });
    expect(await dispatchOpsAlert(alert)).toMatchObject({ reason: "no_provider" });
    await flushAlertDeliveryRecords();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ outcome: "NO_PROVIDER", provider: "noop" });
  });

  it("the record carries closed codes only — never the URL or the payload", async () => {
    process.env.OPS_ALERT_WEBHOOK_URL = URL_WITH_TOKEN;
    setAlertProviderForTests(new ScriptedProvider([refused(401)]));
    await dispatchOpsAlert({ ...alert, safeSummary: "payload-body-marker" });
    await flushAlertDeliveryRecords();
    const text = JSON.stringify(records);
    expect(text).not.toContain("tok-SECRET");
    expect(text).not.toContain("discord.com");
    expect(text).not.toContain("payload-body-marker");
  });

  it("classifies the transport's reason codes", () => {
    expect(classifyDispatchReason(false, "webhook_http_429")).toEqual({ outcome: "REFUSED", httpStatus: 429 });
    expect(classifyDispatchReason(false, "webhook_transport_error").outcome).toBe("TRANSPORT_ERROR");
    expect(classifyDispatchReason(false, "dispatch_exception").outcome).toBe("TRANSPORT_ERROR");
    expect(classifyDispatchReason(true, null).outcome).toBe("ACCEPTED");
  });
});

describe("W4 — the watchdog's notices are recorded by kind; a given-up recovery is recorded", () => {
  const MIN = 60_000;
  const NOW = Date.parse("2026-12-07T12:00:00Z");
  const H = 60 * MIN;
  const cfg = { ...OUTAGE_WATCHDOG_DEFAULTS };
  /** Healthy, or with a current schema-head refusal (one signal, no hold). */
  const facts = (down: boolean, nowMs: number): OutageFacts => ({
    nowMs,
    boots: [{ workerId: "w-1", atMs: nowMs - 3 * H }],
    schemaRefusal: down ? { kind: "HEAD_NOT_APPLIED", expected: "x", workerId: "w-1", atMs: nowMs - MIN } : null,
    fleet: { state: "HEALTHY", liveInstances: 1, lastHeartbeatAgeSeconds: 20, reason: "1 live" },
    queues: [],
    newestReconciliationRunAtMs: nowMs - 4 * MIN,
    backups: {
      newestSucceededAtMs: nowMs - 2 * H,
      newestRecord: { outcome: "SUCCEEDED", atMs: nowMs - 2 * H },
      offhost: { newestSucceededAtMs: nowMs - 3 * H, newestRecord: { outcome: "SUCCEEDED", atMs: nowMs - 3 * H } },
      drill: { newestSucceededAtMs: nowMs - 50 * H, newestRecord: { outcome: "SUCCEEDED", atMs: nowMs - 50 * H } },
    },
  });

  it("start and resolved notices are labelled; a recovery refused past the limit is recorded ABANDONED", async () => {
    const provider = new ScriptedProvider([ok, refused(503)]);
    setAlertProviderForTests(provider);
    let state = {};
    const abandoned: string[] = [];
    let f = facts(true, NOW);
    const deps = {
      readFacts: async () => f,
      dispatch: dispatchOpsAlert,
      loadState: async () => JSON.parse(JSON.stringify(state)),
      saveState: async (s: object) => {
        state = JSON.parse(JSON.stringify(s));
      },
      onAbandoned: (i: { fingerprint: string }) => abandoned.push(i.fingerprint),
      config: cfg,
    };
    const first = await runOutageWatchdog(deps);
    expect(first.alerted.length).toBeGreaterThan(0);
    for (let i = 1; i <= RESOLVE_RETRY_LIMIT; i += 1) {
      f = facts(false, NOW + i * 5 * MIN);
      await runOutageWatchdog(deps);
    }
    await flushAlertDeliveryRecords();
    expect(records[0]).toMatchObject({ notice: "start", outcome: "ACCEPTED" });
    const resolvedAttempts = records.filter((r) => r.notice === "resolved");
    expect(resolvedAttempts).toHaveLength(RESOLVE_RETRY_LIMIT);
    expect(resolvedAttempts.every((r) => r.outcome === "REFUSED")).toBe(true);
    expect(abandoned).toEqual(first.alerted);
  });
});

describe("W4 — the console reads the durable record, so a restart does not erase a failure", () => {
  const NOW = Date.parse("2026-12-07T12:00:00Z");
  const attempt = (outcome: string, msAgo: number) => ({
    attemptedAtUtc: new Date(NOW - msAgo).toISOString(),
    notice: "start",
    category: "WORKER_NOT_LIVE",
    severity: "HIGH",
    fingerprint: "f",
    attempt: 1,
    outcome: outcome as never,
    httpStatus: outcome === "REFUSED" ? 503 : null,
    reason: outcome === "REFUSED" ? "webhook_http_503" : null,
    willRetry: false,
  });
  const history = (over: Partial<AlertDeliveryHistory>): AlertDeliveryHistory => ({
    recent: [],
    lastAccepted: null,
    lastFailed: null,
    last24h: {},
    ...over,
  });

  beforeEach(() => {
    process.env.OPS_ALERT_WEBHOOK_URL = URL_WITH_TOKEN;
    setAlertProviderForTests(null);
    // A fresh process: nothing observed in memory.
    __resetAlertThrottleForTests();
  });

  it("a failure recorded before the restart is still 'failed'", () => {
    const v = readAlertDeliveryViewFromHistory(
      history({ lastAccepted: attempt("ACCEPTED", 3 * 3600_000), lastFailed: attempt("REFUSED", 600_000) }),
      NOW,
    );
    expect(v.thisProcess.lastAttemptAtUtc).toBeNull();
    expect(v.state).toBe("failed");
    expect(v.detail).toMatch(/was not accepted \(REFUSED, webhook_http_503\)/);
  });

  it("a recent acceptance is healthy; an old one is stale; none is not measured", () => {
    expect(readAlertDeliveryViewFromHistory(history({ lastAccepted: attempt("ACCEPTED", 600_000) }), NOW).state).toBe("healthy");
    expect(readAlertDeliveryViewFromHistory(history({ lastAccepted: attempt("ACCEPTED", 30 * 3600_000) }), NOW).state).toBe("stale");
    expect(readAlertDeliveryViewFromHistory(history({}), NOW).state).toBe("not_measured");
  });

  it("an unreadable record falls back to this process, and says so", () => {
    const v = readAlertDeliveryViewFromHistory(null, NOW);
    expect(v.history).toBeNull();
    expect(v.state).toBe("not_measured");
    expect(v.detail).toMatch(/durable delivery record could not be read/);
  });
});


describe("W4 regression ? hourly cap includes retries", () => {
  it("allows only one additional network attempt after 59 attempts", async () => {
    const provider = new ScriptedProvider([
      ...Array.from({ length: 59 }, () => refused(400)),
      timeout
    ]);
    setAlertProviderForTests(provider);

    for (let i = 0; i < 59; i += 1) {
      expect(await dispatchOpsAlert({
        ...alert, fingerprint: "cap-prefill-" + i
      })).toMatchObject({ ok: false, reason: "webhook_http_400" });
    }

    expect(provider.calls).toHaveLength(59);
    expect(await dispatchOpsAlert({
      ...alert, fingerprint: "cap-final"
    })).toMatchObject({ ok: false, reason: "rate_limited" });

    await flushAlertDeliveryRecords();
    expect(provider.calls).toHaveLength(60);
    expect(records.filter(r => r.outcome === "TIMEOUT")).toHaveLength(1);
    expect(records.filter(r => r.outcome === "RATE_LIMITED")).toHaveLength(1);
  });

  it("caps concurrent retrying dispatches at 60 network attempts", async () => {
    const provider = new ScriptedProvider([timeout]);
    setAlertProviderForTests(provider);

    await Promise.all(Array.from({ length: 25 }, (_, i) =>
      dispatchOpsAlert({ ...alert, fingerprint: "cap-concurrent-" + i })
    ));

    await flushAlertDeliveryRecords();
    expect(provider.calls).toHaveLength(60);
    expect(records.filter(r => r.outcome === "TIMEOUT")).toHaveLength(60);
    expect(records.some(r => r.outcome === "RATE_LIMITED")).toBe(true);
  });
});

describe("Alert delivery shutdown drain", () => {
  it("waits for a pending record before reporting drained", async () => {
    let finish!: () => void;
    setAlertDeliveryRecorderForTests(
      () => new Promise<void>((resolve) => { finish = resolve; }),
    );
    setAlertProviderForTests(new ScriptedProvider([ok]));
    try {
      expect(await dispatchOpsAlert({
        ...alert, fingerprint: "shutdown-waits"
      })).toEqual(ok);
      expect(typeof finish).toBe("function");
      const draining = drainAlertDeliveryRecords(1000);
      finish();
      expect(await draining).toEqual({ drained: true, stillPending: 0 });
    } finally {
      finish?.();
      await flushAlertDeliveryRecords();
    }
  });

  it("reports an unfinished write when the drain budget expires", async () => {
    let finish!: () => void;
    setAlertDeliveryRecorderForTests(
      () => new Promise<void>((resolve) => { finish = resolve; }),
    );
    setAlertProviderForTests(new ScriptedProvider([ok]));
    try {
      expect(await dispatchOpsAlert({
        ...alert, fingerprint: "shutdown-budget"
      })).toEqual(ok);
      expect(typeof finish).toBe("function");
      expect(await drainAlertDeliveryRecords(0)).toEqual({
        drained: false, stillPending: 1
      });
    } finally {
      finish?.();
      await flushAlertDeliveryRecords();
    }
    expect(await drainAlertDeliveryRecords(0)).toEqual({
      drained: true, stillPending: 0
    });
  });
});
