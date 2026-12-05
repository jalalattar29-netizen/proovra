/**
 * OA-12 / OA-45 — ONE QUEUE MEASUREMENT: bounded, not repeated during an
 * outage, and classified by current state rather than by retained history.
 *
 * What was wrong (production, 2026-12-05):
 *   - "Job queues: Healthy" on System health and "3 queues Degraded, 73 failed
 *     jobs" on Queues, at the same instant. The 73 were failures retained from
 *     June to October; nothing had failed since 2026-10-19.
 *   - With Redis hung (accepting the socket, never replying) the owner pages
 *     walked the inventory about nine times per load, each spending its full
 *     budget, and a queue that had not answered was summed as zero.
 *
 * BullMQ is replaced by a fake whose behaviour the test switches, so the
 * property under test — "a probe that never settles", "failures of a given
 * age" — is produced directly and deterministically. No socket is opened.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => {
  // Module constants: they must be in the environment before the service is
  // evaluated, and vi.hoisted runs before the imports below.
  process.env.QUEUE_PROBE_TIMEOUT_MS = "100";
  process.env.QUEUE_INVENTORY_BUDGET_MS = "350";
  process.env.QUEUE_MEASUREMENT_REUSE_MS = "1500";
  process.env.QUEUE_OUTAGE_HOLD_MS = "10000";
  return {
    /** `answering` = every call resolves; `hung` = no call ever settles. */
    mode: "answering" as "answering" | "hung",
    countsCalls: 0,
    /** Failed jobs per queue name: their `finishedOn` times, any order. */
    failed: new Map<string, number[]>(),
    waiting: new Map<string, number[]>(),
  };
});

const NEVER = () => new Promise<never>(() => {});

vi.mock("bullmq", () => ({
  Queue: class {
    constructor(public name: string) {}
    getJobCounts = () => {
      world.countsCalls += 1;
      if (world.mode === "hung") return NEVER();
      return Promise.resolve({
        waiting: world.waiting.get(this.name)?.length ?? 0,
        active: 0,
        delayed: 0,
        failed: world.failed.get(this.name)?.length ?? 0,
        completed: 0,
      });
    };
    getWaiting = () => {
      if (world.mode === "hung") return NEVER();
      const w = [...(world.waiting.get(this.name) ?? [])].sort((a, b) => a - b);
      return Promise.resolve(w.slice(0, 2).map((timestamp) => ({ timestamp })));
    };
    getJobs = (_types: string[], start: number, end: number, asc: boolean) => {
      if (world.mode === "hung") return NEVER();
      const f = [...(world.failed.get(this.name) ?? [])].sort((a, b) => (asc ? a - b : b - a));
      return Promise.resolve(f.slice(start, end + 1).map((finishedOn) => ({ finishedOn })));
    };
    getFailed = () => (world.mode === "hung" ? NEVER() : Promise.resolve([]));
    getFailedCount = () => (world.mode === "hung" ? NEVER() : Promise.resolve(0));
  },
}));

vi.mock("ioredis", () => ({
  default: class {
    on() {
      return this;
    }
    quit() {
      return Promise.resolve();
    }
  },
}));

// The dead-letter sinks read Prisma for their summary; no database here.
vi.mock("../src/db.js", () => ({ prisma: {} }));

import {
  __resetQueueMeasurementForTests,
  getQueueInventory,
  getQueueMeasurement,
  listFailedJobs,
  queueClassificationOf,
} from "../src/services/operations/queue-inventory.service.js";
import { getJobReplayCategory } from "../src/services/operations/queue-replay-safety.service.js";
import { JOB_NAMES, QUEUE_NAMES } from "@proovra/shared";

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  __resetQueueMeasurementForTests();
  world.mode = "answering";
  world.countsCalls = 0;
  world.failed.clear();
  world.waiting.clear();
});

afterAll(() => {
  for (const k of [
    "QUEUE_PROBE_TIMEOUT_MS",
    "QUEUE_INVENTORY_BUDGET_MS",
    "QUEUE_MEASUREMENT_REUSE_MS",
    "QUEUE_OUTAGE_HOLD_MS",
  ]) {
    delete process.env[k];
  }
});

describe("OA-45 — retained failures are dated and do not make a queue degraded", () => {
  it("a queue whose failures are months old processes normally and reports their oldest and newest time", async () => {
    const oldest = Date.parse("2026-06-13T09:00:00.000Z");
    const newest = Date.now() - 47 * DAY;
    world.failed.set("report", [newest, oldest, oldest + 5 * DAY]);

    const m = await getQueueMeasurement();
    const report = m.queues.find((q) => q.queueName === "report")!;
    const c = queueClassificationOf(report);

    expect(report.counts.failed).toBe(3);
    // Not "degraded with no age".
    expect(report.health).toBe("healthy");
    expect(c.state).toBe("healthy");
    expect(c.processing).toBe("normal");
    expect(c.retainedFailures).toMatchObject({
      count: 3,
      recency: "historical",
      oldestFailureAtUtc: new Date(oldest).toISOString(),
      newestFailureAtUtc: new Date(newest).toISOString(),
    });
    expect(report.failedOldestAtUtc).toBe(new Date(oldest).toISOString());
    expect(report.failedNewestAtUtc).toBe(new Date(newest).toISOString());

    // And the platform verdict says the same thing, with the same dates.
    expect(m.fleet.state).toBe("healthy");
    expect(m.fleet.retainedFailures.count).toBe(3);
    expect(m.fleet.retainedFailures.recentQueues).toBe(0);
    expect(m.fleet.summary).toMatch(/3 retained failures/);
    expect(m.fleet.summary).toMatch(/not a current outage/);
  });

  it("a failure inside the last hour is a current problem on every surface", async () => {
    world.failed.set("report", [Date.now() - 10 * 60 * 1000, Date.now() - 90 * DAY]);
    const m = await getQueueMeasurement();
    const report = m.queues.find((q) => q.queueName === "report")!;
    expect(report.health).toBe("degraded");
    expect(queueClassificationOf(report).processing).toBe("failing_now");
    expect(m.fleet.state).toBe("degraded");
    expect(m.fleet.processingProblems).toBe(1);
  });

  it("a waiting job older than five minutes is a backlog problem, separately from failures", async () => {
    world.waiting.set("search-indexing", [Date.now() - 20 * 60 * 1000]);
    const m = await getQueueMeasurement();
    const q = m.queues.find((x) => x.queueName === "search-indexing")!;
    const c = queueClassificationOf(q);
    expect(c.state).toBe("degraded");
    expect(["stalled", "backed_up"]).toContain(c.processing);
    expect(c.backlog).toBe(1);
    expect(c.retainedFailures?.count).toBe(0);
  });

  it("a destruction (purge) job is never replayable, automatically or by hand", () => {
    // Twenty-seven malformed purge jobs are among the retained failures. The
    // measurement only reads; the replay matrix refuses the job outright.
    expect(getJobReplayCategory(QUEUE_NAMES.EVIDENCE_PURGE, JOB_NAMES.PURGE_DELETED_EVIDENCE)).toBe("forbidden");
  });
});

describe("OA-12 — a hung queue backend is bounded, not re-probed, and never a zero", () => {
  it("settles inside its budget, reports the backend failed, and carries no counts", async () => {
    world.mode = "hung";
    const started = Date.now();
    const m = await getQueueMeasurement();
    expect(Date.now() - started).toBeLessThan(3000);

    expect(m.fleet.reachable).toBe(0);
    expect(m.fleet.state).toBe("failed");
    // Not known — not zero.
    expect(m.fleet.backlog).toBeNull();
    expect(m.fleet.retainedFailures.count).toBeNull();
    for (const q of m.queues) {
      const c = queueClassificationOf(q);
      expect(c.reachability, q.queueName).not.toBe("reachable");
      expect(c.backlog, q.queueName).toBeNull();
      expect(q.health, q.queueName).not.toBe("healthy");
    }
  });

  it("does not probe again while the outage result is held — even for a caller asking for a fresh read", async () => {
    world.mode = "hung";
    const first = await getQueueMeasurement();
    const probesAfterFirst = world.countsCalls;
    expect(probesAfterFirst).toBeGreaterThan(0);

    const started = Date.now();
    const again = await getQueueMeasurement();
    const fresh = await getQueueMeasurement({ fresh: true });
    const inventory = await getQueueInventory();
    // Nine walks of the inventory per page load used to cost nine budgets.
    expect(Date.now() - started).toBeLessThan(100);
    expect(world.countsCalls).toBe(probesAfterFirst);

    // The held result says it is held, and keeps the time it was measured.
    expect(again.heldFromEarlierProbe).toBe(true);
    expect(fresh.heldFromEarlierProbe).toBe(true);
    expect(again.measuredAtUtc).toBe(first.measuredAtUtc);
    expect(inventory.every((q) => q.health !== "healthy")).toBe(true);
  });

  it("concurrent callers share one probe", async () => {
    // What one walk of the inventory costs.
    await getQueueMeasurement();
    const oneWalk = world.countsCalls;
    expect(oneWalk).toBeGreaterThan(0);
    __resetQueueMeasurementForTests();
    world.countsCalls = 0;

    const [a, b, c] = await Promise.all([
      getQueueMeasurement(),
      getQueueMeasurement(),
      getQueueMeasurement({ fresh: true }),
    ]);
    expect(a.measuredAtUtc).toBe(b.measuredAtUtc);
    expect(a.measuredAtUtc).toBe(c.measuredAtUtc);
    // Three concurrent callers cost one walk, not three.
    expect(world.countsCalls).toBe(oneWalk);
  });

  it("keeps the last complete measurement, dated, and never presents it as current", async () => {
    world.waiting.set("report", [Date.now() - 1000]);
    const good = await getQueueMeasurement();
    expect(good.fleet.reachable).toBe(good.fleet.queueCount);
    expect(good.lastKnown).toBeNull();
    expect(good.fleet.backlog).toBe(1);

    world.mode = "hung";
    const down = await getQueueMeasurement({ fresh: true });
    expect(down.fleet.state).toBe("failed");
    // Current values: not known.
    expect(down.fleet.backlog).toBeNull();
    // Known values: only under an explicit earlier timestamp.
    expect(down.lastKnown).not.toBeNull();
    expect(down.lastKnown!.measuredAtUtc).toBe(good.measuredAtUtc);
    expect(down.lastKnown!.fleet.backlog).toBe(1);
    expect(Date.parse(down.measuredAtUtc)).toBeGreaterThanOrEqual(Date.parse(good.measuredAtUtc));
  });

  it("listing failed jobs against a hung backend rejects instead of never settling", async () => {
    world.mode = "hung";
    const started = Date.now();
    await expect(listFailedJobs("report", 10)).rejects.toThrow(/exceeded/);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
