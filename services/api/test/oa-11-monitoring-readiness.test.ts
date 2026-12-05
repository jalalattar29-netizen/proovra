/**
 * OA-11 / owner brief 2F — monitoring readiness is reported, not implied.
 *
 *   - `/metrics` stays protected; a missing or weak token is an explicit
 *     prerequisite and is never painted healthy.
 *   - The outage watchdog's state has a reader, and that reader is BOUNDED: a
 *     Redis that accepts the connection and never answers cannot hang it.
 *   - Alert delivery distinguishes configured from delivered; nothing is green
 *     without an observation.
 *   - No token, URL or payload appears in the output.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  __resetAlertThrottleForTests,
  dispatchOpsAlert,
  readAlertDeliveryReadiness,
  setAlertProviderForTests,
} from "../src/services/alerts/alert.service.js";
import type { AlertDispatchResult, AlertInput, AlertProvider } from "../src/services/alerts/provider.js";
import { __resetMetricsForTests } from "../src/services/ops/metrics.service.js";
import {
  buildMonitoringReadiness,
  readAlertDeliveryView,
  readMetricsEndpointReadiness,
  readWatchdogReadiness,
} from "../src/services/operations/monitoring-readiness.service.js";
import {
  OUTAGE_WATCHDOG_LAST_RUN_KEY,
  OUTAGE_WATCHDOG_STATE_KEY,
  readWatchdogStateView,
  recordWatchdogRun,
  type WatchdogRedis,
} from "../src/services/operations/outage-watchdog.service.js";

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const MIN = 60_000;

class FakeRedis implements WatchdogRedis {
  kv = new Map<string, string>();
  async zrangebyscore(): Promise<string[]> {
    return [];
  }
  async get(key: string): Promise<string | null> {
    return this.kv.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<unknown> {
    this.kv.set(key, value);
    return "OK";
  }
}

const ENV_KEYS = [
  "METRICS_SCRAPE_TOKEN",
  "OPS_ALERT_WEBHOOK_URL",
  "OPS_ALERT_WEBHOOK_FORMAT",
  "OPS_ALERT_EMAIL",
  "OPS_WATCHDOG_ENABLED",
  "NODE_ENV",
  "PROOVRA_ENV",
] as const;

const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  delete process.env.OPS_ALERT_WEBHOOK_URL;
  delete process.env.OPS_ALERT_WEBHOOK_FORMAT;
  delete process.env.OPS_ALERT_EMAIL;
  delete process.env.OPS_WATCHDOG_ENABLED;
  setAlertProviderForTests(null);
  __resetMetricsForTests();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  setAlertProviderForTests(null);
  __resetAlertThrottleForTests();
});

describe("OA-11 — the protected /metrics endpoint is reported as configured or not, never opened", () => {
  const production = { NODE_ENV: "production" } as NodeJS.ProcessEnv;

  it("no token in a deployed environment → degraded, 503, and an explicit prerequisite", () => {
    const m = readMetricsEndpointReadiness(production);
    expect(m.configuration).toBe("token_missing");
    expect(m.state).toBe("degraded");
    expect(m.unauthenticatedResponse).toBe("503 METRICS_SCRAPE_TOKEN_NOT_CONFIGURED");
    expect(m.prerequisite).toMatch(/METRICS_SCRAPE_TOKEN/);
    expect(m.detail).toMatch(/stays closed/);
  });

  it("a token under 16 characters → degraded and refused (the endpoint answers 503 to everyone)", () => {
    const m = readMetricsEndpointReadiness({ ...production, METRICS_SCRAPE_TOKEN: "short" });
    expect(m.configuration).toBe("token_too_weak");
    expect(m.state).toBe("degraded");
    expect(m.unauthenticatedResponse).toBe("503 METRICS_SCRAPE_TOKEN_TOO_WEAK");
    expect(m.prerequisite).not.toBeNull();
  });

  it("a usable token → protected (401 without it); a scraper is still 'not measured'", () => {
    const token = "tok-SECRET-abcdef0123456789";
    const m = readMetricsEndpointReadiness({ ...production, METRICS_SCRAPE_TOKEN: token });
    expect(m.configuration).toBe("token_configured");
    expect(m.state).toBe("healthy");
    expect(m.unauthenticatedResponse).toBe("401 unauthorized");
    expect(m.scraperObserved).toBe("not_measured");
    expect(m.prerequisite).toBeNull();
    expect(JSON.stringify(m)).not.toContain(token);
  });

  it("an open development endpoint is never painted healthy", () => {
    const m = readMetricsEndpointReadiness({ NODE_ENV: "test" } as NodeJS.ProcessEnv);
    expect(m.configuration).toBe("open_development");
    expect(m.state).toBe("not_measured");
  });

  it("the /metrics route itself still fails closed without a token (unchanged)", () => {
    const src = readFileSync(
      fileURLToPath(new URL("../src/routes/ops.routes.ts", import.meta.url)),
      "utf8",
    );
    expect(src).toContain('code: "METRICS_SCRAPE_TOKEN_NOT_CONFIGURED"');
    expect(src).toMatch(/else if \(!developmentSurfacesAllowed\(\)\) \{\s*return reply\.code\(503\)/);
  });
});

describe("OA-11 — the outage watchdog's state is readable, bounded and honest", () => {
  it("a Redis that never answers cannot hang the read: it reports 'unavailable' inside the bound", async () => {
    const hung = { get: () => new Promise<string | null>(() => undefined) };
    const started = Date.now();
    const w = await readWatchdogReadiness({ getRedis: async () => hung, timeoutMs: 50, nowMs: NOW });
    expect(Date.now() - started).toBeLessThan(1500);
    expect(w.state).toBe("unavailable");
    expect(w.activeSignals).toEqual([]);
    expect(w.undeliveredAtLastEvaluation).toBeNull();
    expect(w.detail).toMatch(/not a statement that the watchdog sees nothing/);
  });

  it("a client that never becomes ready (getRedis itself hangs) is bounded too", async () => {
    const view = await readWatchdogStateView({
      getRedis: () => new Promise<null>(() => undefined),
      timeoutMs: 50,
      nowMs: NOW,
    });
    expect(view.outcome).toBe("unavailable");
  });

  it("a rejecting store is 'unavailable', not 'no signals'", async () => {
    const w = await readWatchdogReadiness({
      getRedis: async () => ({
        get: async () => {
          throw new Error("ECONNRESET redis://user:pw@host");
        },
      }),
      nowMs: NOW,
    });
    expect(w.state).toBe("unavailable");
    expect(JSON.stringify(w)).not.toContain("pw@host");
  });

  it("no shared store → not measured", async () => {
    const w = await readWatchdogReadiness({ getRedis: async () => null, nowMs: NOW });
    expect(w.state).toBe("not_measured");
  });

  it("an empty state with NO recorded evaluation is not healthy", async () => {
    const w = await readWatchdogReadiness({ getRedis: async () => new FakeRedis(), nowMs: NOW });
    expect(w.state).toBe("not_measured");
    expect(w.lastEvaluatedAtUtc).toBeNull();
    expect(w.detail).toMatch(/proves nothing/);
  });

  it("a recent evaluation with no signal is healthy, with its time", async () => {
    const redis = new FakeRedis();
    await recordWatchdogRun(
      redis,
      { active: [], alerted: [], reminded: [], resolved: [], carried: [], undelivered: 0 },
      NOW - 2 * MIN,
    );
    const w = await readWatchdogReadiness({ getRedis: async () => redis, nowMs: NOW });
    expect(w.state).toBe("healthy");
    expect(w.lastEvaluatedAtUtc).toBe(new Date(NOW - 2 * MIN).toISOString());
  });

  it("an evaluation older than 15 minutes is stale, not healthy", async () => {
    const redis = new FakeRedis();
    await recordWatchdogRun(
      redis,
      { active: [], alerted: [], reminded: [], resolved: [], carried: [], undelivered: 0 },
      NOW - 16 * MIN,
    );
    const w = await readWatchdogReadiness({ getRedis: async () => redis, nowMs: NOW });
    expect(w.state).toBe("stale");
  });

  it("held signals are listed with when they were first seen and whether an alert was accepted", async () => {
    const redis = new FakeRedis();
    redis.kv.set(
      OUTAGE_WATCHDOG_STATE_KEY,
      JSON.stringify({
        "worker-fleet-not-live": {
          category: "WORKER_FLEET_DOWN",
          title: "No worker is live",
          firstSeenMs: NOW - 30 * MIN,
          lastAlertMs: null,
        },
        "disk-low:/": {
          category: "DISK_SPACE_LOW",
          title: "Disk space low",
          firstSeenMs: NOW - 10 * MIN,
          lastAlertMs: NOW - 9 * MIN,
        },
      }),
    );
    await recordWatchdogRun(
      redis,
      { active: ["worker-fleet-not-live", "disk-low:/"], alerted: [], reminded: [], resolved: [], carried: [], undelivered: 1 },
      NOW - MIN,
    );
    expect(redis.kv.has(OUTAGE_WATCHDOG_LAST_RUN_KEY)).toBe(true);
    const w = await readWatchdogReadiness({ getRedis: async () => redis, nowMs: NOW });
    expect(w.state).toBe("degraded");
    expect(w.activeSignals.map((s) => s.fingerprint)).toEqual(["worker-fleet-not-live", "disk-low:/"]);
    expect(w.activeSignals[0]!.lastAlertAcceptedAtUtc).toBeNull();
    expect(w.activeSignals[1]!.lastAlertAcceptedAtUtc).toBe(new Date(NOW - 9 * MIN).toISOString());
    expect(w.undeliveredAtLastEvaluation).toBe(1);
    expect(w.detail).toMatch(/could not hand 1 alert/);
  });

  it("switched off → not measured, said plainly", async () => {
    const w = await readWatchdogReadiness({
      getRedis: async () => new FakeRedis(),
      env: { OPS_WATCHDOG_ENABLED: "false" } as NodeJS.ProcessEnv,
      nowMs: NOW,
    });
    expect(w.enabled).toBe(false);
    expect(w.state).toBe("not_measured");
    expect(w.detail).toMatch(/switched off/);
  });
});

class RecordingProvider implements AlertProvider {
  readonly name = "webhook" as const;
  constructor(private readonly answer: AlertDispatchResult) {}
  isReady(): boolean {
    return true;
  }
  async dispatch(): Promise<AlertDispatchResult> {
    return this.answer;
  }
}

const alert: AlertInput = {
  category: "WORKER_FLEET_DOWN" as AlertInput["category"],
  severity: "HIGH",
  title: "t",
  safeSummary: "s",
  fingerprint: "oa-11-test",
};

describe("OA-11 — alert delivery: configured is not delivered", () => {
  const URL_WITH_TOKEN = "https://discord.com/api/webhooks/112233/tok-SECRET-abcdef0123456789";

  it("no webhook → not measured, with the prerequisite, and the noop provider named", () => {
    const v = readAlertDeliveryView(NOW);
    expect(v.state).toBe("not_measured");
    expect(v.activeProvider).toBe("noop");
    expect(v.channels.find((c) => c.channel === "webhook")!.configured).toBe(false);
    expect(v.prerequisite).toMatch(/OPS_ALERT_WEBHOOK_URL/);
    expect(v.detail).toMatch(/dropped without being sent/);
  });

  it("email is reported as unsupported by this build even when OPS_ALERT_EMAIL is set", () => {
    process.env.OPS_ALERT_EMAIL = "ops@example.test";
    const email = readAlertDeliveryReadiness().channels.find((c) => c.channel === "email")!;
    expect(email.supported).toBe(false);
    expect(email.configured).toBe(false);
    expect(JSON.stringify(email)).not.toContain("ops@example.test");
  });

  it("a configured webhook with nothing sent is NOT healthy, and the URL never appears", () => {
    process.env.OPS_ALERT_WEBHOOK_URL = URL_WITH_TOKEN;
    setAlertProviderForTests(null);
    const v = readAlertDeliveryView(NOW);
    expect(v.state).toBe("not_measured");
    expect(v.channels.find((c) => c.channel === "webhook")).toMatchObject({
      configured: true,
      receiverFormat: "discord",
    });
    expect(v.thisProcess.lastAttemptAtUtc).toBeNull();
    expect(v.detail).toMatch(/delivery is not proven/);
    const serialized = JSON.stringify(v);
    expect(serialized).not.toContain("tok-SECRET");
    expect(serialized).not.toContain("discord.com");
  });

  it("the receiver accepting an alert is recorded with its time; refusing one is 'failed'", async () => {
    process.env.OPS_ALERT_WEBHOOK_URL = URL_WITH_TOKEN;
    setAlertProviderForTests(new RecordingProvider({ ok: true, provider: "webhook" }));
    await dispatchOpsAlert(alert);
    const accepted = readAlertDeliveryView(Date.now());
    expect(accepted.state).toBe("healthy");
    expect(accepted.thisProcess.sentAccepted).toBe(1);
    expect(accepted.thisProcess.lastAttemptAccepted).toBe(true);
    expect(accepted.detail).toMatch(/not proof that anyone read it/);

    // The same acceptance, looked at more than 24 hours later, is stale.
    expect(readAlertDeliveryView(Date.now() + 25 * 60 * MIN).state).toBe("stale");

    setAlertProviderForTests(new RecordingProvider({ ok: false, provider: "webhook", reason: "http_400" }));
    await dispatchOpsAlert({ ...alert, fingerprint: "oa-11-test-2" });
    const refused = readAlertDeliveryView(Date.now());
    expect(refused.state).toBe("failed");
    expect(refused.thisProcess.lastAttemptReason).toBe("http_400");
  });
});

describe("OA-11 — the assembled payload", () => {
  it("lists every outstanding prerequisite and carries no secret", async () => {
    const env = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
    const m = await buildMonitoringReadiness({ getRedis: async () => new FakeRedis(), env, nowMs: NOW });
    expect(m.prerequisites).toHaveLength(2);
    expect(m.prerequisites.join(" ")).toMatch(/METRICS_SCRAPE_TOKEN/);
    expect(m.prerequisites.join(" ")).toMatch(/OPS_ALERT_WEBHOOK_URL/);
    expect(m.metricsEndpoint.state).toBe("degraded");
    expect(m.watchdog.state).toBe("not_measured");
    expect(m.alertDelivery.state).toBe("not_measured");
  });

  it("the route is platform-admin gated and read-only", () => {
    const src = readFileSync(
      fileURLToPath(new URL("../src/routes/admin-platform-monitoring.routes.ts", import.meta.url)),
      "utf8",
    );
    expect(src).toContain('"/v1/admin/platform/monitoring"');
    expect(src).toMatch(/preHandler:\s*requirePlatformAdmin/);
    expect(src).not.toMatch(/app\.(post|put|patch|delete)\(/);
    expect(src).not.toContain("dispatchOpsAlert");
  });
});
