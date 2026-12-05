/**
 * OA-12 — one sentence for "how many queues answered", on every surface.
 *
 * Seen in the browser with the queue backend really paused. One measurement
 * (2 queues probed and failed, 11 not probed once the backend was found down)
 * was described three ways at the same instant:
 *
 *   System health row        "2 queues of 13 did not answer"
 *   Jobs pending / rule      "13 of 13 queues did not answer"
 *   Queue facts              "0 of 13 queues answered · 2 did not answer · 11 not probed"
 *
 * Each was arithmetic on the same counts and none was false, but they were not
 * the same sentence. They are now all `describeQueueReachability(fleet)`.
 * This file builds that exact measurement and reads the sentence back from
 * every API text that states it.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.OWNER_PROBE_DEADLINE_MS = "400";
  process.env.ALERT_RULE_READ_DEADLINE_MS = "400";
});

const getQueueMeasurementMock = vi.fn();
const model = {
  count: async () => 0,
  findMany: async () => [],
  findFirst: async () => null,
  groupBy: async () => [],
};

vi.mock("../src/db.js", () => ({ prisma: new Proxy({}, { get: () => model }) }));
vi.mock("../src/runtime/runtime-readiness.js", () => ({
  runReadinessCheck: async () => ({ status: "HEALTHY", ranAtUtc: new Date().toISOString(), durationMs: 1, requestId: null, subsystems: [] }),
}));
vi.mock("../src/services/operations/signer-health.service.js", () => ({
  probeSignerHealth: async () => ({ health: "healthy", provider: "local-pem", checkedAtUtc: new Date().toISOString(), reason: null, recommendedAction: null }),
}));
vi.mock("../src/services/operations/readiness-posture.service.js", () => ({
  computeReadinessPosture: async () => {
    throw new Error("not part of this test");
  },
}));
vi.mock("../src/services/operations/evidence-health.service.js", () => ({
  buildEvidenceHealthSnapshot: async () => ({ incidents: { openReport: 0, openPackage: 0 } }),
}));
vi.mock("../src/services/operations/incident-currency.service.js", () => ({
  readUnresolvedIncidentCurrency: async () => ({ byId: new Map() }),
}));
vi.mock("../src/services/operations/queue-inventory.service.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/services/operations/queue-inventory.service.js")>();
  return { ...actual, getQueueMeasurement: (...a: unknown[]) => getQueueMeasurementMock(...a) };
});

import {
  classifyQueue,
  classifyQueueFleet,
  describeQueueReachability,
  type QueueFacts,
} from "@proovra/shared";
import { buildPlatformAlerts } from "../src/services/admin/alerts.service.js";
import { buildPlatformHealth } from "../src/services/admin/platform-health.service.js";
import { evaluatePlatformAlertRules } from "../src/services/observability/alert-rule-evaluation.service.js";

const MEASURED_AT = "2026-12-05T17:40:00.000Z";

const facts = (reachable: boolean | null): QueueFacts => ({
  reachable,
  waiting: 0,
  active: 0,
  delayed: 0,
  stalled: 0,
  failed: 0,
  oldestWaitingAgeSeconds: null,
  oldestFailureAtUtc: null,
  newestFailureAtUtc: null,
});

/** `failed` queues probed and unanswered, `unprobed` skipped, `ok` answering. */
function measurement(shape: { failed: number; unprobed: number; ok: number }) {
  const states: Array<boolean | null> = [
    ...Array.from({ length: shape.ok }, () => true as const),
    ...Array.from({ length: shape.failed }, () => false as const),
    ...Array.from({ length: shape.unprobed }, () => null),
  ];
  const queues = states.map((reachable, i) => {
    const classification = classifyQueue(facts(reachable), Date.parse(MEASURED_AT));
    return {
      queueName: `q${i}`,
      label: `Queue ${i}`,
      counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
      stalledCount: 0,
      health: reachable === true ? "healthy" : reachable === false ? "outage" : "unknown",
      oldestWaitingAgeMs: null,
      disabledReason: null,
      role: "WORK",
      reachable,
      classification,
    };
  });
  return {
    measuredAtUtc: MEASURED_AT,
    heldFromEarlierProbe: false,
    queues,
    fleet: classifyQueueFleet(queues.map((q) => q.classification)),
    lastKnown: null,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("OA-12 — describeQueueReachability", () => {
  it("states each shape once, in words that cannot be read two ways", () => {
    const d = (reachable: number, unreachable: number, notProbed: number) =>
      describeQueueReachability({ queueCount: reachable + unreachable + notProbed, reachable, unreachable, notProbed });
    expect(d(13, 0, 0)).toBe("13 of 13 queues answered");
    // The paused-backend measurement the three surfaces disagreed about.
    expect(d(0, 2, 11)).toBe("None of 13 queues answered (2 probed and did not answer, 11 not probed after that)");
    expect(d(0, 13, 0)).toBe("None of 13 queues answered (13 probed and did not answer)");
    expect(d(11, 2, 0)).toBe("11 of 13 queues answered (2 probed and did not answer)");
    expect(d(12, 0, 1)).toBe("12 of 13 queues answered (1 not probed)");
    expect(d(5, 1, 7)).toBe("5 of 13 queues answered (1 probed and did not answer, 7 not probed after that)");
    expect(d(0, 1, 0)).toBe("None of 1 queue answered (1 probed and did not answer)");
    expect(d(0, 0, 0)).toBe("No queue was measured");
  });

  it("the fleet summary opens with that sentence and does not restate the counts another way", () => {
    const paused = measurement({ failed: 2, unprobed: 11, ok: 0 }).fleet;
    const sentence = describeQueueReachability(paused);
    expect(paused.summary.startsWith(`${sentence}; `)).toBe(true);
    expect(paused.summary).not.toMatch(/queues of 13 did not answer/);
    expect(paused.summary).not.toMatch(/were not probed\.$/);
    const healthy = measurement({ failed: 0, unprobed: 0, ok: 13 }).fleet;
    expect(healthy.summary.startsWith("13 of 13 queues answered; processing normally; ")).toBe(true);
    const partial = measurement({ failed: 0, unprobed: 1, ok: 12 }).fleet;
    expect(partial.summary.startsWith("12 of 13 queues answered (1 not probed); ")).toBe(true);
  });
});

describe("OA-12 — every API text about unanswered queues is the same sentence", () => {
  const SENTENCE = "None of 13 queues answered (2 probed and did not answer, 11 not probed after that)";
  /** Other ways the same counts used to be written. None may appear anywhere. */
  const OLD = [/2 queues of 13 did not answer/, /13 of 13 queues did not answer/, /0 of 13 queues answered/, /11 queues were not probed/];

  it("System health row, Jobs pending, alert-rule reasons and alerts all say it, for one paused measurement", async () => {
    getQueueMeasurementMock.mockResolvedValue(measurement({ failed: 2, unprobed: 11, ok: 0 }));

    const health = await buildPlatformHealth();
    const row = health.services.find((s) => s.key === "queues")!;
    expect(row.status).toBe("critical");
    expect(row.detail).toContain(SENTENCE);
    expect(health.now.jobsPending.value).toBeNull();
    expect(health.now.jobsPending.reason).toBe(`${SENTENCE} at ${MEASURED_AT}, so the backlog is not known.`);
    expect(health.queues!.fleet.summary).toContain(SENTENCE);

    const { rules } = await evaluatePlatformAlertRules();
    const backlog = rules.find((r) => r.id === "queue_backlog_high")!;
    const oldest = rules.find((r) => r.id === "queue_oldest_pending_age")!;
    expect(backlog.status).toBe("not_evaluated");
    expect(backlog.notEvaluatedReason).toBe(`${SENTENCE} at ${MEASURED_AT}, so the backlog is not known.`);
    expect(oldest.notEvaluatedReason).toBe(`${SENTENCE} at ${MEASURED_AT}, so the oldest waiting job is not known.`);

    const alerts = await buildPlatformAlerts();
    const alert = alerts.items.find((a) => a.title.startsWith("Queue backend unreachable"))!;
    expect(alert.title).toBe(`Queue backend unreachable: ${SENTENCE}`);
    const source = alerts.sources.find((s) => s.id === "operational")!;
    expect(source.outcome).toBe("partial");
    expect(source.detail).toContain(`${SENTENCE} at ${MEASURED_AT}.`);

    const everything = JSON.stringify({ health, rules, alerts });
    for (const old of OLD) expect(everything, String(old)).not.toMatch(old);
  });

  it("a partial measurement uses the same sentence too", async () => {
    getQueueMeasurementMock.mockResolvedValue(measurement({ failed: 1, unprobed: 0, ok: 12 }));
    const sentence = "12 of 13 queues answered (1 probed and did not answer)";
    const health = await buildPlatformHealth();
    expect(health.services.find((s) => s.key === "queues")!.detail).toContain(sentence);
    expect(health.now.jobsPending.reason).toBe(`${sentence} at ${MEASURED_AT}, so the backlog is not known.`);
    const { rules } = await evaluatePlatformAlertRules();
    expect(rules.find((r) => r.id === "queue_backlog_high")!.notEvaluatedReason).toContain(sentence);
    const alerts = await buildPlatformAlerts();
    expect(alerts.sources.find((s) => s.id === "operational")!.detail).toContain(sentence);
  });
});
