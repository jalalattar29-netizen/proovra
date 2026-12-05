/**
 * OA-12 — evidence health during a queue outage: null, not zero.
 *
 * With Redis hung, `GET /v1/admin/evidence-ops/health` answered
 * "failed report generation: 0" and "queued: 0". The queue inventory never
 * throws: a queue it could not read comes back as a row whose counts are
 * placeholder zeros, and the evidence snapshot summed those rows as
 * measurements.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const getQueueMeasurementMock = vi.fn();

vi.mock("../src/db.js", () => {
  const model = {
    count: async () => 0,
    findMany: async () => [],
    findFirst: async () => null,
    groupBy: async () => [],
  };
  return { prisma: new Proxy({}, { get: () => model }) };
});

vi.mock("../src/services/billing/owed-output-population.service.js", () => ({
  owedOutputNarrowing: async () => ({}),
}));

vi.mock("../src/services/operations/queue-inventory.service.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/services/operations/queue-inventory.service.js")>();
  return {
    ...actual,
    getQueueMeasurement: (...a: unknown[]) => getQueueMeasurementMock(...a),
  };
});

import { classifyQueue, classifyQueueFleet, type QueueFacts } from "@proovra/shared";
import { buildEvidenceHealthSnapshot } from "../src/services/operations/evidence-health.service.js";

const facts = (over: Partial<QueueFacts> = {}): QueueFacts => ({
  reachable: true,
  waiting: 0,
  active: 0,
  delayed: 0,
  stalled: 0,
  failed: 0,
  oldestWaitingAgeSeconds: null,
  oldestFailureAtUtc: null,
  newestFailureAtUtc: null,
  ...over,
});

function measurement(rows: Array<{ name: string; facts: QueueFacts }>) {
  const now = Date.now();
  const queues = rows.map((r) => {
    const classification = classifyQueue(r.facts, now);
    return {
      queueName: r.name,
      label: r.name,
      // What the inventory really returns for an unreachable queue: zeros.
      counts:
        r.facts.reachable === true
          ? { waiting: r.facts.waiting, active: r.facts.active, delayed: r.facts.delayed, failed: r.facts.failed, completed: 0 }
          : { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
      stalledCount: r.facts.stalled,
      health: r.facts.reachable === true ? "healthy" : r.facts.reachable === false ? "outage" : "unknown",
      oldestWaitingAgeMs: null,
      disabledReason: null,
      role: "WORK",
      reachable: r.facts.reachable,
      classification,
    };
  });
  return {
    measuredAtUtc: new Date(now).toISOString(),
    heldFromEarlierProbe: false,
    queues,
    fleet: classifyQueueFleet(queues.map((q) => q.classification)),
    lastKnown: null,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("OA-12 — evidence health reads the queue measurement honestly", () => {
  it("control: reachable queues give real numbers, with the failure dates", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        {
          name: "report",
          facts: facts({ waiting: 2, failed: 41, oldestFailureAtUtc: "2026-06-13T10:00:00.000Z", newestFailureAtUtc: "2026-10-19T10:00:00.000Z" }),
        },
        { name: "search-indexing", facts: facts() },
      ]),
    );
    const s = await buildEvidenceHealthSnapshot();
    expect(s.reports.failedGeneration).toBe(41);
    expect(s.reports.queued).toBe(2);
    expect(s.workerQueues.totalFailed).toBe(41);
    expect(s.workerQueues.totalStalled).toBe(0);
    // Retained old failures are not a degraded queue.
    expect(s.workerQueues.degradedCount).toBe(0);
    expect(s.workerQueues.queuesFailingNow).toBe(0);
    expect(s.workerQueues.unreachableCount).toBe(0);
    expect(s.workerQueues.oldestFailureAtUtc).toBe("2026-06-13T10:00:00.000Z");
    expect(s.workerQueues.newestFailureAtUtc).toBe("2026-10-19T10:00:00.000Z");
    expect(typeof s.workerQueues.measuredAtUtc).toBe("string");
  });

  it("an unreachable report queue gives NULL report numbers — never 0", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        { name: "report", facts: facts({ reachable: false }) },
        { name: "search-indexing", facts: facts({ reachable: false }) },
      ]),
    );
    const s = await buildEvidenceHealthSnapshot();
    expect(s.reports.failedGeneration).toBeNull();
    expect(s.reports.queued).toBeNull();
    expect(s.packages.queued).toBeNull();
    expect(s.workerQueues.totalFailed).toBeNull();
    expect(s.workerQueues.totalStalled).toBeNull();
    expect(s.workerQueues.queuesFailingNow).toBeNull();
    // What IS known is still stated.
    expect(s.workerQueues.queueCount).toBe(2);
    expect(s.workerQueues.unreachableCount).toBe(2);
    expect(s.workerQueues.degradedCount).toBe(2);
    expect(s.workerQueues.summary).toMatch(/did not answer/);
  });

  it("one queue unprobed makes the totals null while the report queue's own numbers stand", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        { name: "report", facts: facts({ waiting: 1, failed: 2, newestFailureAtUtc: "2026-10-19T10:00:00.000Z", oldestFailureAtUtc: "2026-10-18T10:00:00.000Z" }) },
        { name: "search-indexing", facts: facts({ reachable: null }) },
      ]),
    );
    const s = await buildEvidenceHealthSnapshot();
    expect(s.reports.failedGeneration).toBe(2);
    expect(s.reports.queued).toBe(1);
    // A partial sum is not a total.
    expect(s.workerQueues.totalFailed).toBeNull();
    expect(s.workerQueues.unreachableCount).toBe(1);
  });

  it("a measurement that throws leaves every queue-derived number null", async () => {
    getQueueMeasurementMock.mockRejectedValue(new Error("x"));
    const s = await buildEvidenceHealthSnapshot();
    expect(s.reports.failedGeneration).toBeNull();
    expect(s.workerQueues.totalFailed).toBeNull();
    expect(s.workerQueues.queueCount).toBeNull();
    expect(s.workerQueues.measuredAtUtc).toBeNull();
  });
});
