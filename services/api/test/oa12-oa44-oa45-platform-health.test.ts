/**
 * OA-12 / OA-36 / OA-44 / OA-45 — GET /v1/admin/platform-health, the aggregate.
 *
 * Four things the System health page got wrong, each reproduced here against
 * the real `buildPlatformHealth` with its dependencies replaced by doubles:
 *
 *   OA-44  "Background workers" listed the build of every lease ever written
 *          (37 in production) and said "the fleet is not on one revision"
 *          about one live worker on the API's own build.
 *   OA-36  No surface showed the API, worker and web revisions.
 *   OA-45  "Job queues: Healthy" came from the incident table, not the queues.
 *   OA-12  A dependency probe that never settles held the response open.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => {
  process.env.OWNER_PROBE_DEADLINE_MS = "250";
  return {};
});
void env;

const NEVER = () => new Promise<never>(() => {});

const runReadinessCheckMock = vi.fn();
const getQueueMeasurementMock = vi.fn();
const computeReadinessPostureMock = vi.fn();
const probeSignerHealthMock = vi.fn();
const workerLeaseFindMany = vi.fn();
const ssoCount = vi.fn();

vi.mock("../src/db.js", () => ({
  prisma: {
    workerLease: { findMany: (...a: unknown[]) => workerLeaseFindMany(...a) },
    ssoConnection: { count: (...a: unknown[]) => ssoCount(...a) },
    stripeWebhookEvent: { groupBy: async () => [], findFirst: async () => null },
    paypalWebhookEvent: { groupBy: async () => [], findFirst: async () => null },
    authenticatedSession: { count: async () => 3 },
    uploadSession: { count: async () => 0 },
    operationalIncident: { count: async () => 0 },
    analyticsEvent: { count: async () => 0 },
    adminAuditLog: { count: async () => 0 },
    queueTelemetrySnapshot: { findFirst: async () => null },
  },
}));

vi.mock("../src/runtime/runtime-readiness.js", () => ({
  runReadinessCheck: (...a: unknown[]) => runReadinessCheckMock(...a),
}));

vi.mock("../src/services/operations/signer-health.service.js", () => ({
  probeSignerHealth: (...a: unknown[]) => probeSignerHealthMock(...a),
}));

vi.mock("../src/services/operations/readiness-posture.service.js", () => ({
  computeReadinessPosture: (...a: unknown[]) => computeReadinessPostureMock(...a),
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
import {
  buildPlatformHealth,
  serviceStatusSemantic,
} from "../src/services/admin/platform-health.service.js";
import {
  buildReleaseView,
  classifyReleaseAlignment,
} from "../src/services/operations/release-identity.service.js";

const API_SHA = "901ba63fe05011ce0f160b9c4d187db49f2e0968";
const OLD = (n: number) => `${String(n).padStart(2, "0")}${"a".repeat(38)}`;

function lease(over: Record<string, unknown>) {
  return {
    workerId: "w",
    workerKind: "WORKER",
    state: "LIVE",
    lastSeenAtUtc: new Date(Date.now() - 5_000),
    stoppedAtUtc: null,
    shutdownReason: null,
    buildRevision: API_SHA,
    queueSubscriptions: [],
    processedCount: 4,
    failedCount: 0,
    ...over,
  };
}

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

function measurement(rows: Array<{ name: string; facts: QueueFacts }>, lastKnown: unknown = null) {
  const now = Date.now();
  const queues = rows.map((r) => {
    const classification = classifyQueue(r.facts, now);
    return {
      queueName: r.name,
      label: r.name,
      counts: {
        waiting: r.facts.waiting,
        active: r.facts.active,
        delayed: r.facts.delayed,
        failed: r.facts.failed,
        completed: 0,
      },
      stalledCount: r.facts.stalled,
      health: classification.state === "healthy" ? "healthy" : classification.state === "failed" ? "outage" : "degraded",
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
    lastKnown,
  };
}

function healthyWorld() {
  process.env.APP_RELEASE_SHA = API_SHA;
  runReadinessCheckMock.mockResolvedValue({
    status: "HEALTHY",
    ranAtUtc: new Date().toISOString(),
    durationMs: 1,
    requestId: null,
    subsystems: [
      { id: "database", status: "HEALTHY", detail: "ok" },
      { id: "redis", status: "HEALTHY", detail: "Redis reachable in 1ms." },
      { id: "queues", status: "HEALTHY", detail: "No open platform-scope WORKER incidents at HIGH/CRITICAL severity." },
      { id: "workers", status: "HEALTHY", detail: "ok" },
      { id: "multipart_storage", status: "HEALTHY", detail: "ok" },
      { id: "s3_object_lock", status: "HEALTHY", detail: "ok" },
    ],
  });
  probeSignerHealthMock.mockResolvedValue({
    health: "healthy",
    provider: "local-pem",
    checkedAtUtc: new Date().toISOString(),
    reason: null,
    recommendedAction: null,
  });
  computeReadinessPostureMock.mockRejectedValue(new Error("not part of this test"));
  getQueueMeasurementMock.mockResolvedValue(measurement([{ name: "report", facts: facts() }]));
  workerLeaseFindMany.mockResolvedValue([lease({ workerId: "worker-live" })]);
  ssoCount.mockResolvedValue(0);
}

const row = (h: Awaited<ReturnType<typeof buildPlatformHealth>>, key: string) => {
  const r = h.services.find((s) => s.key === key);
  if (!r) throw new Error(`no service row ${key}`);
  return r;
};

beforeEach(() => {
  vi.clearAllMocks();
  healthyWorld();
});

describe("OA-44 — the worker row describes the LIVE fleet, and history separately", () => {
  it("one live worker and thirty-six stopped ones is one revision, not thirty-seven", async () => {
    const stopped = Array.from({ length: 35 }, (_, i) =>
      lease({
        workerId: `old-${i}`,
        state: "STOPPED",
        stoppedAtUtc: new Date(Date.now() - (i + 1) * 86_400_000),
        lastSeenAtUtc: new Date(Date.now() - (i + 1) * 86_400_000),
        buildRevision: OLD(i),
      }),
    );
    // One historical lease never reported a build — the "unknown" of the old row.
    stopped.push(
      lease({
        workerId: "old-unreported",
        state: "STOPPED",
        stoppedAtUtc: new Date(Date.now() - 60 * 86_400_000),
        lastSeenAtUtc: new Date(Date.now() - 60 * 86_400_000),
        buildRevision: null,
      }),
    );
    workerLeaseFindMany.mockResolvedValue([lease({ workerId: "worker-live" }), ...stopped]);

    const h = await buildPlatformHealth();
    const workers = row(h, "workers");

    expect(workers.status).toBe("healthy");
    expect(workers.detail).toContain(`Live fleet build ${API_SHA}.`);
    expect(workers.detail).not.toMatch(/not on one revision/);
    expect(workers.detail).not.toContain("unknown");
    for (let i = 0; i < 35; i += 1) expect(workers.detail).not.toContain(OLD(i));
    // History is still stated — counted, as history.
    expect(workers.detail).toMatch(/36 earlier worker instances recorded a clean stop/);

    expect(h.release.workers.live.map((w) => w.workerId)).toEqual(["worker-live"]);
    expect(h.release.workers.liveRevisions).toEqual([API_SHA]);
    expect(h.release.workers.stoppedCount).toBe(36);
    expect(h.release.workers.staleCount).toBe(0);
    expect(h.release.workers.historicalRevisionCount).toBe(36);
    expect(h.release.alignment).toMatchObject({ state: "aligned", health: "healthy" });
    expect(row(h, "release_alignment").status).toBe("healthy");
  });

  it("a live fleet that really is on two builds is degraded on the row AND on the release block", async () => {
    workerLeaseFindMany.mockResolvedValue([
      lease({ workerId: "a" }),
      lease({ workerId: "b", buildRevision: OLD(7) }),
    ]);
    const h = await buildPlatformHealth();
    expect(row(h, "workers").status).toBe("degraded");
    expect(row(h, "workers").detail).toMatch(/the live fleet is not on one revision/);
    expect(h.release.alignment).toMatchObject({ state: "mismatch", health: "degraded" });
    // One severity for one fact.
    expect(row(h, "release_alignment").status).toBe("degraded");
  });

  it("a stale worker (no shutdown recorded) is shown as stale, apart from the live fleet", async () => {
    workerLeaseFindMany.mockResolvedValue([
      lease({ workerId: "live" }),
      lease({ workerId: "crashed", lastSeenAtUtc: new Date(Date.now() - 3_600_000), buildRevision: OLD(3) }),
    ]);
    const h = await buildPlatformHealth();
    expect(h.release.workers.live.map((w) => w.workerId)).toEqual(["live"]);
    expect(h.release.workers.stale.map((w) => w.workerId)).toEqual(["crashed"]);
    expect(h.release.workers.staleCount).toBe(1);
    // The crashed worker's old build does not make the LIVE fleet mixed.
    expect(h.release.alignment.state).toBe("aligned");
    expect(row(h, "workers").detail).toMatch(/1 worker stopped reporting without recording a shutdown/);
  });

  it("a live worker that reported no build is 'not known', never aligned and never green", async () => {
    workerLeaseFindMany.mockResolvedValue([lease({ workerId: "live", buildRevision: null })]);
    const h = await buildPlatformHealth();
    expect(h.release.workers.liveBuildNotReported).toBe(1);
    expect(h.release.alignment).toMatchObject({ state: "not_known", health: "not_measured" });
    expect(row(h, "release_alignment").status).toBe("unknown");
    expect(serviceStatusSemantic(row(h, "release_alignment").status)).toBe("not_measured");
  });
});

describe("OA-36 — running revisions, with source and observation time", () => {
  it("states the API and worker builds, and marks the web build as an expected target only", async () => {
    const h = await buildPlatformHealth();
    expect(h.release.api.revision).toBe(API_SHA);
    expect(h.release.api.source).toMatch(/APP_RELEASE_SHA/);
    expect(h.release.api.observedAtUtc).toBe(h.generatedAtUtc);
    expect(h.release.workers.live[0]).toMatchObject({ workerId: "worker-live", revision: API_SHA });
    expect(typeof h.release.workers.live[0]!.lastSeenAtUtc).toBe("string");
    expect(h.release.workers.freshnessWindowSeconds).toBeGreaterThan(0);

    // The API does not see the web deployment and does not pretend to.
    expect(h.release.web.observedByApi).toBe(false);
    expect(h.release.web.expectedRevision).toBe(API_SHA);
    expect(h.release.web.expectedSource).toMatch(/not an observation/);
    expect(JSON.stringify(h.release.web)).not.toMatch(/"observedRevision"/);
  });

  it("an API that does not state its build cannot be 'aligned'", () => {
    expect(classifyReleaseAlignment(null, [{ revision: API_SHA }])).toMatchObject({
      state: "not_known",
      health: "not_measured",
    });
    expect(classifyReleaseAlignment(API_SHA, [])).toMatchObject({ state: "not_known" });
    const view = buildReleaseView({
      apiRevision: API_SHA,
      instances: null,
      freshnessWindowSeconds: 180,
      evaluatedAtUtc: new Date().toISOString(),
    });
    // An unreadable lease store is unavailable — not an empty, quiet fleet.
    expect(view.workers.measured).toBe(false);
    expect(view.alignment.health).toBe("unavailable");
  });
});

describe("OA-45 — 'Job queues' is the queue measurement; the incident axis has its own name", () => {
  it("retained historical failures read healthy, with the count and the dates in the row", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        {
          name: "report",
          facts: facts({
            failed: 41,
            oldestFailureAtUtc: "2026-06-13T10:00:00.000Z",
            newestFailureAtUtc: "2026-10-19T10:00:00.000Z",
          }),
        },
        { name: "search-indexing", facts: facts() },
      ]),
    );
    const h = await buildPlatformHealth();
    const queues = row(h, "queues");
    expect(queues.status).toBe("healthy");
    expect(queues.detail).toMatch(/41 retained failures on 1 queue/);
    expect(queues.detail).toMatch(/2026-10-19/);
    expect(queues.detail).toMatch(/not a current outage/);
    // The same facts, structured, for the page.
    expect(h.queues?.fleet.retainedFailures).toMatchObject({
      count: 41,
      oldestFailureAtUtc: "2026-06-13T10:00:00.000Z",
      newestFailureAtUtc: "2026-10-19T10:00:00.000Z",
      recentQueues: 0,
    });
    // The incident-derived axis is still there, under what it measures.
    const incidents = row(h, "worker_incident_backlog");
    expect(incidents.label).toBe("Worker incident backlog");
    expect(incidents.detail).toMatch(/WORKER incidents/);
  });

  it("no worker incident does not make the queues healthy when a queue is failing now", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        {
          name: "report",
          facts: facts({ failed: 1, newestFailureAtUtc: new Date(Date.now() - 120_000).toISOString() }),
        },
      ]),
    );
    const h = await buildPlatformHealth();
    // Readiness "queues" (the incident axis) is HEALTHY in this world.
    expect(row(h, "worker_incident_backlog").status).toBe("healthy");
    expect(row(h, "queues").status).toBe("degraded");
  });

  it("an unreachable backend is critical, the backlog is not known, and old values are dated", async () => {
    const lastGood = measurement([{ name: "report", facts: facts({ waiting: 7 }) }]);
    getQueueMeasurementMock.mockResolvedValue(
      measurement([{ name: "report", facts: facts({ reachable: false }) }], {
        measuredAtUtc: "2026-12-05T11:00:00.000Z",
        queues: lastGood.queues,
        fleet: lastGood.fleet,
      }),
    );
    const h = await buildPlatformHealth();
    expect(row(h, "queues").status).toBe("critical");
    expect(row(h, "queues").detail).toMatch(/Last complete measurement 2026-12-05T11:00:00.000Z/);
    expect(row(h, "queues").detail).toMatch(/not the current state/);
    // Not zero.
    expect(h.now.jobsPending.value).toBeNull();
    expect(h.now.jobsPending.reason).toMatch(/Last known: 7 at 2026-12-05T11:00:00.000Z \(stale\)/);
  });
});

describe("OA-12 — a dependency that never answers does not hold the page", () => {
  it("answers within the probe deadline and reports what did not answer", async () => {
    runReadinessCheckMock.mockImplementation(NEVER);
    getQueueMeasurementMock.mockImplementation(NEVER);
    computeReadinessPostureMock.mockImplementation(NEVER);
    probeSignerHealthMock.mockImplementation(NEVER);

    const started = Date.now();
    const h = await buildPlatformHealth();
    const elapsed = Date.now() - started;
    // Deadline 250 ms per probe, probes in parallel.
    expect(elapsed).toBeLessThan(3000);

    const outcome = Object.fromEntries(h.probes.map((p) => [p.id, p.outcome]));
    expect(outcome).toMatchObject({
      readiness: "timed_out",
      queues: "timed_out",
      posture: "timed_out",
      signer: "timed_out",
      worker_heartbeat: "answered",
    });

    // Nothing that did not answer is healthy, and nothing is a zero.
    for (const key of ["redis", "database", "queues", "backup_restore", "worker_incident_backlog"]) {
      const r = row(h, key);
      expect(r.status, key).toBe("unavailable");
      expect(r.semantic, key).toBe("unavailable");
      expect(r.lastError ?? "", key).toMatch(/did not answer within/);
    }
    expect(row(h, "kms_signing").status).not.toBe("healthy");
    expect(h.queues).toBeNull();
    expect(h.now.jobsPending.value).toBeNull();
    // What could still be read, was: the heartbeat comes from Postgres.
    expect(row(h, "workers").status).toBe("healthy");
    expect(h.now.activeSessions.value).toBe(3);
  });

  it("every row carries the shared semantic of its status", async () => {
    const h = await buildPlatformHealth();
    for (const r of h.services) {
      expect(r.semantic, r.key).toBe(serviceStatusSemantic(r.status));
      if (r.semantic === "healthy") expect(r.status, r.key).toBe("healthy");
    }
    expect(serviceStatusSemantic("critical")).toBe("failed");
    expect(serviceStatusSemantic("not_connected")).toBe("not_measured");
    expect(serviceStatusSemantic("stopped")).toBe("degraded");
  });
});
