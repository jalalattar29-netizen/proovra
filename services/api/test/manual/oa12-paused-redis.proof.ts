/* eslint-disable @typescript-eslint/no-explicit-any -- the bodies of nine different endpoints, read by field. */
/**
 * OA-12 — THE OWNER ENDPOINTS AGAINST A REDIS THAT IS REALLY NOT ANSWERING.
 *
 * The unit proofs use fakes that never resolve. This is the same question put
 * to the real thing: the real ioredis and BullMQ clients, the real API process
 * (Fastify, auth, rate limiter, every route), a real PostgreSQL — and a real
 * Redis container that is `docker pause`d, so it holds its sockets open and
 * replies to nothing. That is the state the audit reproduced, in which
 * GET /v1/admin/overview and GET /v1/admin/platform-health did not answer in
 * 25 seconds.
 *
 * HOW TO RUN. It pauses a container, so no suite collects it: the file name
 * matches no project's include pattern, and it has its own config
 * (vitest.manual-proof.config.ts — the integration config with a different
 * include). On one line:
 *
 *   docker run -d --name oa-r2-redis -p 127.0.0.1:56912:6379 redis:7-alpine
 *       redis-server --maxmemory-policy noeviction
 *   cd services/api
 *   OA12_PAUSABLE_CONTAINER=oa-r2-redis P7_TEST_REDIS_URL=redis://127.0.0.1:56912
 *       OA12_PROOF_OUT=<file for the measured times, optional>
 *       npx vitest run --config vitest.manual-proof.config.ts
 *   docker rm -f oa-r2-redis
 *
 * It REFUSES to run without OA12_PAUSABLE_CONTAINER, and refuses when that
 * container is not the Redis the process is pointed at: it must never pause a
 * Redis it was not explicitly given, and the shared test Redis is not its to
 * pause. A refusal is a failure, not a pass.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "../integration-harness.js";
import {
  registerSessionForToken,
  seedUser,
  type FixtureDeps,
} from "../point7/product-fixtures.js";

const CONTAINER = (process.env.OA12_PAUSABLE_CONTAINER ?? "").trim();
const REDIS_URL_GIVEN = (process.env.P7_TEST_REDIS_URL ?? "").trim();
/** Every owner endpoint must answer inside this, paused or not. */
const DEADLINE_MS = 15_000;

type Timed = { url: string; statusCode: number; ms: number; body: any };

const ENDPOINTS = [
  "/v1/admin/platform-health",
  "/v1/admin/overview",
  "/v1/admin/platform/health-snapshot",
  "/v1/admin/platform/alerts",
  "/v1/admin/alerts",
  "/v1/admin/evidence-health",
  "/v1/admin/runtime/queues",
  "/v1/admin/platform/readiness",
  "/v1/admin/platform/monitoring",
] as const;

function docker(...args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

describe("OA-12 — owner endpoints with the real Redis paused", () => {
  let harness: IntegrationHarness;
  let token: string;
  const record: Record<string, unknown> = {};

  async function get(url: string): Promise<Timed> {
    const started = Date.now();
    const res = await harness.app.inject({
      method: "GET",
      url,
      headers: { authorization: `Bearer ${token}` },
    });
    let body: any = null;
    try {
      body = JSON.parse(res.body);
    } catch {
      body = res.body;
    }
    return { url, statusCode: res.statusCode, ms: Date.now() - started, body };
  }

  async function round(label: string): Promise<Record<string, Timed>> {
    const out: Record<string, Timed> = {};
    // Sequential, so each time is that endpoint's own.
    for (const url of ENDPOINTS) out[url] = await get(url);
    record[label] = Object.fromEntries(
      Object.entries(out).map(([url, t]) => [url, { status: t.statusCode, ms: t.ms }]),
    );
    return out;
  }

  beforeAll(async () => {
    if (!CONTAINER) return;
    // The container named must be the Redis this process is pointed at.
    const port = docker("port", CONTAINER, "6379/tcp");
    expect(REDIS_URL_GIVEN, "P7_TEST_REDIS_URL must point at the pausable container").not.toBe("");
    expect(port.endsWith(`:${new URL(REDIS_URL_GIVEN).port}`), `${CONTAINER} publishes ${port}`).toBe(true);
    expect(process.env.REDIS_URL).toBe(REDIS_URL_GIVEN);

    const { bootIntegrationHarness } = await import("../integration-harness.js");
    harness = await bootIntegrationHarness();
    const { prisma } = await import("../../src/db.js");
    const { signJwt } = await import("../../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    const mint = (userId: string, email: string, admin: boolean) =>
      signJwt(
        {
          sub: userId,
          provider: "EMAIL",
          email,
          authMethod: "PASSWORD",
          authAt: Math.floor(Date.now() / 1000),
          ...(admin ? { role: "admin" as const, mfaAt: Math.floor(Date.now() / 1000) } : {}),
        },
        secret,
        60 * 60,
      );
    const deps: FixtureDeps = {
      prisma: prisma as never,
      tag: `oa12-${Date.now().toString(36)}`,
      mintToken: (userId, email) => mint(userId, email, false),
    };
    const admin = await seedUser(deps, "platform-admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });
    token = mint(admin.userId, admin.email, true);
    await registerSessionForToken(deps, admin.userId, token);
  }, 300_000);

  afterAll(async () => {
    if (!CONTAINER) return;
    // Never leave the container paused, whatever happened above.
    try {
      docker("unpause", CONTAINER);
    } catch {
      /* already running */
    }
    if (process.env.OA12_PROOF_OUT) {
      writeFileSync(process.env.OA12_PROOF_OUT, JSON.stringify(record, null, 2));
    }
    await harness?.cleanup();
  });

  it("answers every owner endpoint inside its deadline while Redis replies to nothing, then recovers", async () => {
    expect(
      CONTAINER,
      "OA12_PAUSABLE_CONTAINER is not set — this proof pauses a Redis container and will not pick one itself. See the header.",
    ).not.toBe("");

    // ---- 1. Redis answering: the control -----------------------------------
    const before = await round("1_redis_answering");
    for (const t of Object.values(before)) expect(t.statusCode, t.url).toBe(200);
    const healthBefore = before["/v1/admin/platform-health"]!.body;
    const row = (h: any, key: string) => h.services.find((s: any) => s.key === key);
    expect(row(healthBefore, "redis").status).toBe("healthy");
    expect(row(healthBefore, "queues").status).toBe("healthy");
    expect(healthBefore.now.jobsPending.value).toBe(0);
    expect(healthBefore.queues.fleet.reachable).toBe(healthBefore.queues.fleet.queueCount);
    const goodMeasuredAt: string = healthBefore.queues.measuredAtUtc;

    // ---- 2. Redis paused: sockets held open, nothing answered --------------
    docker("pause", CONTAINER);
    expect(docker("inspect", "-f", "{{.State.Paused}}", CONTAINER)).toBe("true");

    const paused = await round("2_redis_paused_first_load");
    for (const t of Object.values(paused)) {
      expect(t.statusCode, `${t.url} while paused`).toBe(200);
      expect(t.ms, `${t.url} took ${t.ms} ms while paused`).toBeLessThan(DEADLINE_MS);
    }

    const health = paused["/v1/admin/platform-health"]!.body;
    // Redis itself: measured and failed — not healthy after a one-second wait.
    expect(row(health, "redis").status).toBe("critical");
    expect(row(health, "redis").semantic).toBe("failed");
    // Queues: not healthy, no zero backlog, last known values only under their own time.
    expect(["critical", "unavailable", "unknown"]).toContain(row(health, "queues").status);
    expect(health.now.jobsPending.value).toBeNull();
    if (health.queues) {
      expect(health.queues.fleet.reachable).toBe(0);
      expect(health.queues.fleet.backlog).toBeNull();
      expect(health.queues.fleet.retainedFailures.count).toBeNull();
      expect(health.queues.lastKnown.measuredAtUtc).toBe(goodMeasuredAt);
    }
    for (const s of health.services) {
      if (["redis", "queues"].includes(s.key)) expect(s.semantic, s.key).not.toBe("healthy");
    }

    const overview = paused["/v1/admin/overview"]!.body;
    expect(overview.status.level).not.toBe("healthy");
    const eo = overview.evidenceOps;
    if (eo) {
      // Not zero: not known.
      expect(eo.reports.failedGeneration).toBeNull();
      expect(eo.reports.queued).toBeNull();
      expect(eo.workerQueues.totalFailed).toBeNull();
    }

    const snapshot = paused["/v1/admin/platform/health-snapshot"]!.body;
    expect(["CRITICAL", "UNKNOWN"]).toContain(snapshot.queues.state);
    expect(snapshot.overall.state).not.toBe("HEALTHY");
    expect(snapshot.evaluation.unavailableSources).toContain("queues");
    if (snapshot.queueFacts) expect(snapshot.queueFacts.backlog).toBeNull();
    const redisDependency = snapshot.dependencies.find((d: any) => d.id === "redis");
    expect(redisDependency.state).toBe("CRITICAL");

    const rules = paused["/v1/admin/platform/alerts"]!.body;
    const rule = (id: string) => rules.rules.find((r: any) => r.id === id);
    expect(rule("queue_backlog_high").status).toBe("not_evaluated");
    expect(rule("queue_oldest_pending_age").status).toBe("not_evaluated");
    expect(rules.allEvaluatedAndQuiet).toBe(false);

    const alerts = paused["/v1/admin/alerts"]!.body;
    expect(alerts.allClear).toBe(false);
    expect(alerts.sources.find((s: any) => s.id === "operational").outcome).not.toBe("read");
    expect(alerts.items.some((a: any) => /Queue backend unreachable|queue unreachable/.test(a.title))).toBe(true);

    const evidence = paused["/v1/admin/evidence-health"]!.body;
    const ev = evidence.snapshot ?? evidence;
    expect(ev.reports.failedGeneration).toBeNull();
    expect(ev.reports.queued).toBeNull();

    const readiness = paused["/v1/admin/platform/readiness"]!.body;
    expect(readiness.subsystems.find((s: any) => s.id === "redis").status).toBe("CRITICAL");

    record["2_states_while_paused"] = {
      redisRow: row(health, "redis").status,
      queuesRow: row(health, "queues").status,
      jobsPending: health.now.jobsPending,
      queueFleetState: health.queues?.fleet.state ?? null,
      lastKnownAtUtc: health.queues?.lastKnown?.measuredAtUtc ?? null,
      heldFromEarlierProbe: health.queues?.heldFromEarlierProbe ?? null,
      overviewLevel: overview.status.level,
      overviewUnavailableSources: overview.status.unavailableSources,
      snapshotOverall: snapshot.overall.state,
      snapshotQueues: snapshot.queues.state,
      snapshotUnavailableSources: snapshot.evaluation.unavailableSources,
      queueRules: [rule("queue_backlog_high").status, rule("queue_oldest_pending_age").status],
      alertsAllClear: alerts.allClear,
      alertsOperationalSource: alerts.sources.find((s: any) => s.id === "operational").outcome,
      evidenceReportsFailedGeneration: ev.reports.failedGeneration,
      readinessRedis: readiness.subsystems.find((s: any) => s.id === "redis").status,
      probes: health.probes,
    };

    // ---- 3. Still paused: a second load does not pay the outage again ------
    const again = await round("3_redis_paused_second_load");
    for (const t of Object.values(again)) {
      expect(t.statusCode, `${t.url} while paused (2)`).toBe(200);
      expect(t.ms, `${t.url} took ${t.ms} ms while paused (2)`).toBeLessThan(DEADLINE_MS);
    }
    expect(again["/v1/admin/platform-health"]!.body.now.jobsPending.value).toBeNull();

    // ---- 4. Unpaused: recovery ---------------------------------------------
    docker("unpause", CONTAINER);
    // The outage result is held for QUEUE_OUTAGE_HOLD_MS (10 s by default).
    await new Promise((resolve) => setTimeout(resolve, 12_000));
    const after = await round("4_redis_unpaused_after_hold");
    for (const t of Object.values(after)) expect(t.statusCode, `${t.url} after unpause`).toBe(200);
    const healthAfter = after["/v1/admin/platform-health"]!.body;
    expect(row(healthAfter, "redis").status).toBe("healthy");
    expect(row(healthAfter, "queues").status).toBe("healthy");
    expect(healthAfter.now.jobsPending.value).toBe(0);
    expect(healthAfter.queues.lastKnown).toBeNull();
    expect(after["/v1/admin/platform/health-snapshot"]!.body.queues.state).toBe("HEALTHY");
    const rulesAfter = after["/v1/admin/platform/alerts"]!.body;
    expect(rulesAfter.rules.find((r: any) => r.id === "queue_backlog_high").status).toBe("ok");
  }, 300_000);
});
