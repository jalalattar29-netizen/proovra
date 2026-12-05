/**
 * ADM-013 PHASE 3 — the platform health authority, proven.
 *
 * ===========================================================================
 * WHAT THESE TESTS PIN, AND WHY EACH ONE IS HERE
 * ===========================================================================
 * Five surfaces answered "is the platform healthy?" independently and printed
 * five different answers for the same instant. Consolidating them onto one
 * builder only helps if the builder's rules hold under the conditions that
 * produced the disagreement — a failed collector, a restarted process, a stale
 * evaluation, and two overlapping populations counted as one sum. So each rule
 * is exercised by driving a source into the state that breaks it.
 *
 * Every dependency is mocked at the MODULE boundary rather than the database,
 * because the properties under test are about how the builder COMPOSES source
 * outcomes, and a live database can only ever demonstrate one of them.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// Module doubles. Declared before the import so the builder binds to them.
// ---------------------------------------------------------------------------

// OA-12 — every source of the snapshot is bounded. The deadline is a module
// constant, so it is set before the builder is imported; every double below
// answers at once, so only the "never answers" case ever reaches it.
vi.hoisted(() => {
  process.env.OWNER_PROBE_DEADLINE_MS = "400";
});

const incidentGroupBy = vi.fn();
const incidentCount = vi.fn();
// OA-46 — the unresolved rows the currency classification reads.
const incidentFindMany = vi.fn();
const buildPlatformAlertsMock = vi.fn();
const getQueueInventoryMock = vi.fn();
const getWorkerHealthMock = vi.fn();
const runReadinessCheckMock = vi.fn();
const buildEvidenceHealthSnapshotMock = vi.fn();
// The worker LEASE is its own source of this snapshot, so a world that claims
// to be healthy has to include a living worker in it.
const workerLeaseFindMany = vi.fn();
// The scheduled worker sweeps (capture reaper, integrity recheck) are a source
// too: a healthy world has each of them succeeding recently.
const reconciliationRunFindFirst = vi.fn();

vi.mock("../src/db.js", () => ({
  prisma: {
    operationalIncident: {
      groupBy: (...a: unknown[]) => incidentGroupBy(...a),
      count: (...a: unknown[]) => incidentCount(...a),
      findMany: (...a: unknown[]) => incidentFindMany(...a),
    },
    workerLease: {
      findMany: (...a: unknown[]) => workerLeaseFindMany(...a),
    },
    governanceReconciliationRun: {
      findFirst: (...a: unknown[]) => reconciliationRunFindFirst(...a),
    },
  },
}));

vi.mock("../src/services/admin/alerts.service.js", () => ({
  buildPlatformAlerts: (...a: unknown[]) => buildPlatformAlertsMock(...a),
}));

// OA-45 (2026-12-05) — the snapshot reads the ONE queue measurement. The
// double keeps this file's inventory rows as its input and derives the
// measurement from them with the REAL classification, so what is asserted
// about queue state below is the shared rule's verdict and not a second copy.
vi.mock("../src/services/operations/queue-inventory.service.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/services/operations/queue-inventory.service.js")>();
  const { classifyQueueFleet } = await import("@proovra/shared");
  return {
    ...actual,
    getQueueInventory: (...a: unknown[]) => getQueueInventoryMock(...a),
    getWorkerHealth: (...a: unknown[]) => getWorkerHealthMock(...a),
    getQueueMeasurement: async (...a: unknown[]) => {
      const queues = (await getQueueInventoryMock(...a)) as Parameters<
        typeof actual.queueClassificationOf
      >[0][];
      const nowMs = Date.now();
      return {
        measuredAtUtc: new Date(nowMs).toISOString(),
        heldFromEarlierProbe: false,
        queues,
        fleet: classifyQueueFleet(queues.map((q) => actual.queueClassificationOf(q, nowMs))),
        lastKnown: null,
      };
    },
  };
});

vi.mock("../src/runtime/runtime-readiness.js", () => ({
  runReadinessCheck: (...a: unknown[]) => runReadinessCheckMock(...a),
}));

vi.mock("../src/services/operations/evidence-health.service.js", () => ({
  buildEvidenceHealthSnapshot: (...a: unknown[]) =>
    buildEvidenceHealthSnapshotMock(...a),
}));

const {
  buildPlatformHealthSnapshot,
  __resetPlatformHealthSnapshotFreshness,
  PLATFORM_HEALTH_SNAPSHOT_VERSION,
} = await import("../src/services/operations/platform-health-snapshot.service.js");

// ---------------------------------------------------------------------------
// A platform where every source answers and nothing is wrong.
// ---------------------------------------------------------------------------
function healthyWorld(): void {
  incidentGroupBy.mockResolvedValue([]);
  incidentCount.mockResolvedValue(0);
  incidentFindMany.mockResolvedValue([]);
  buildPlatformAlertsMock.mockResolvedValue({
    items: [],
    counts: { critical: 0, high: 0, medium: 0, low: 0 },
    total: 0,
    reconciliation: { incidentBacked: 0, additional: 0 },
    readOnly: true,
  });
  getQueueInventoryMock.mockResolvedValue([
    {
      queueName: "report",
      label: "Report",
      counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 9 },
      stalledCount: 0,
      health: "healthy",
      oldestWaitingAgeMs: null,
      disabledReason: null,
    },
  ]);
  // Both sweeps succeeded a minute ago and have never failed.
  reconciliationRunFindFirst.mockImplementation(async (q: { where: { status?: unknown } }) =>
    q.where.status === "FAILED"
      ? null
      : { status: "SUCCEEDED", startedAtUtc: new Date(Date.now() - 61_000), finishedAtUtc: new Date(Date.now() - 60_000), errorSummary: null },
  );
  // One LIVE lease, last seen a second ago.
  workerLeaseFindMany.mockResolvedValue([
    {
      workerId: "fixture-worker-1",
      workerKind: "WORKER",
      state: "LIVE",
      lastSeenAtUtc: new Date(Date.now() - 1000),
      stoppedAtUtc: null,
      shutdownReason: null,
      buildRevision: null,
      queueSubscriptions: [],
      processedCount: 13,
      failedCount: 0,
    },
  ]);
  getWorkerHealthMock.mockResolvedValue([
    {
      queueName: "report",
      status: "healthy",
      lastActivityAtUtc: new Date().toISOString(),
      stalledCount: 0,
      recommendedAction: null,
    },
  ]);
  runReadinessCheckMock.mockResolvedValue({
    status: "HEALTHY",
    ranAtUtc: new Date().toISOString(),
    subsystems: [
      {
        id: "search_indexing",
        status: "HEALTHY",
        reasonCode: "ok",
        detail: "Discovery indexing is current.",
        remediationHint: null,
      },
      {
        id: "database",
        status: "HEALTHY",
        reasonCode: "ok",
        detail: "Primary reachable.",
        remediationHint: null,
      },
    ],
  });
  buildEvidenceHealthSnapshotMock.mockResolvedValue({
    generatedAtUtc: new Date().toISOString(),
    windowHours: 24,
    evidence: { withoutReport: 0 },
    preservation: { tsaFailures: 0, timestamps: { absent: 0, pending: 0, validationFailed: 0, notChecked: 0 } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetPlatformHealthSnapshotFreshness();
  healthyWorld();
});

// ===========================================================================
// Shape
// ===========================================================================
describe("ADM-013 Phase 3 — the snapshot declares itself", () => {
  it("carries a version and an explicit PLATFORM scope", async () => {
    const s = await buildPlatformHealthSnapshot();
    expect(s.snapshotVersion).toBe(PLATFORM_HEALTH_SNAPSHOT_VERSION);
    expect(s.scope).toBe("PLATFORM");
  });

  it("never returns a state word without a reason", async () => {
    const s = await buildPlatformHealthSnapshot();
    expect(s.overall.reason.length).toBeGreaterThan(0);
    for (const sub of [s.queues, s.workers, s.search, s.evidencePipeline, ...s.scheduledSweeps]) {
      expect(sub.reason.length, `${sub.id} has an empty reason`).toBeGreaterThan(0);
    }
  });

  it("a non-healthy subsystem always carries an operator action", async () => {
    getQueueInventoryMock.mockResolvedValue([
      {
        queueName: "report",
        label: "Report",
        counts: { waiting: 0, active: 0, delayed: 0, failed: 3, completed: 0 },
        stalledCount: 0,
        health: "degraded",
        oldestWaitingAgeMs: null,
        disabledReason: null,
      },
    ]);
    const s = await buildPlatformHealthSnapshot();
    expect(s.queues.state).toBe("DEGRADED");
    // An amber pill nobody can act on teaches operators to stop reading amber.
    expect(s.queues.operatorAction).toBeTruthy();
    expect(s.queues.affectedResource).toBe("Report");
  });
});

// ===========================================================================
// Rule 1 — a failed collector is UNKNOWN, never zero and never healthy
// ===========================================================================
describe("ADM-013 Phase 3 — rule 1: a failed collector is never a zero", () => {
  it("a failed incident read leaves the counts null, not 0", async () => {
    incidentGroupBy.mockRejectedValue(new Error("connection reset"));
    const s = await buildPlatformHealthSnapshot();
    expect(s.incidents.openDurable).toBeNull();
    expect(s.incidents.bySeverity.critical).toBeNull();
    expect(s.evaluation.unavailableSources).toContain("incidents");
  });

  it("a failed queue read is UNKNOWN, and the page is told which source failed", async () => {
    getQueueInventoryMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const s = await buildPlatformHealthSnapshot();
    expect(s.queues.state).toBe("UNKNOWN");
    expect(s.evaluation.unavailableSources).toContain("queues");
    expect(s.overall.state).not.toBe("HEALTHY");
  });

  it("the failure detail names the source and never the error", async () => {
    getQueueInventoryMock.mockRejectedValue(
      new Error("connect ECONNREFUSED 10.0.3.14:6379"),
    );
    const s = await buildPlatformHealthSnapshot();
    const report = s.evaluation.sources.find((x) => x.id === "queues");
    expect(report?.outcome).toBe("UNAVAILABLE");
    expect(report?.detail).toContain("Queue inventory");
    // An operator-facing detail must not carry a host, a port or a stack.
    expect(report?.detail).not.toContain("ECONNREFUSED");
    expect(report?.detail).not.toContain("10.0.3.14");
  });

  it("an UNKNOWN source never masks a fault another source observed", async () => {
    // Search unreadable AND queues genuinely out. The answer is the observed
    // outage, not the unknown that happens to sort next to it.
    runReadinessCheckMock.mockRejectedValue(new Error("probe failed"));
    getQueueInventoryMock.mockResolvedValue([
      {
        queueName: "report",
        label: "Report",
        counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
        stalledCount: 0,
        health: "outage",
        oldestWaitingAgeMs: null,
        disabledReason: null,
      },
    ]);
    const s = await buildPlatformHealthSnapshot();
    expect(s.search.state).toBe("UNKNOWN");
    expect(s.overall.state).toBe("CRITICAL");
  });

  it("an evidence metric that could not be measured is not voted healthy by its siblings", async () => {
    buildEvidenceHealthSnapshotMock.mockResolvedValue({
      generatedAtUtc: new Date().toISOString(),
      windowHours: 24,
      evidence: { withoutReport: 0 },
      // null is NOT zero.
      preservation: { tsaFailures: null, timestamps: { absent: 0, pending: 0, validationFailed: null, notChecked: 0 } },
    });
    const s = await buildPlatformHealthSnapshot();
    expect(s.evidencePipeline.state).toBe("UNKNOWN");
  });
});

// ===========================================================================
// Rule 2 — stale data cannot claim healthy
// ===========================================================================
describe("ADM-013 Phase 3 — rule 2: stale cannot claim healthy", () => {
  it("the first evaluation with all sources OK is fresh and may be HEALTHY", async () => {
    const s = await buildPlatformHealthSnapshot();
    expect(s.evaluation.stale).toBe(false);
    expect(s.evaluation.lastSuccessUtc).not.toBeNull();
    expect(s.overall.state).toBe("HEALTHY");
  });

  it("with no fully-successful evaluation on record, an otherwise-clean read is UNKNOWN", async () => {
    // One source down means no full success is recorded. Every OTHER source
    // reports healthy, and the answer is still not green.
    incidentGroupBy.mockRejectedValue(new Error("down"));
    const s = await buildPlatformHealthSnapshot();
    expect(s.evaluation.lastSuccessUtc).toBeNull();
    expect(s.evaluation.stale).toBe(true);
    expect(s.overall.state).toBe("UNKNOWN");
    // The sentence must NAME the source that failed and must not claim a
    // state. It legitimately contains the word "healthy" — in the clause that
    // denies it — so the assertion is about the naming, not the vocabulary.
    expect(s.overall.reason).toContain("incidents");
    expect(s.overall.reason).toMatch(
      /not a statement that the platform is healthy/i,
    );
  });

  it("staleness downgrades a green — it never upgrades an observed fault", async () => {
    getQueueInventoryMock.mockResolvedValue([
      {
        queueName: "report",
        label: "Report",
        counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
        stalledCount: 0,
        health: "outage",
        oldestWaitingAgeMs: null,
        disabledReason: null,
      },
    ]);
    const s = await buildPlatformHealthSnapshot();
    // No full success recorded (nothing failed, so it IS recorded) — the point
    // is that CRITICAL survives whatever freshness says.
    expect(s.overall.state).toBe("CRITICAL");
  });
});

// ===========================================================================
// Rule 4 — a restart cannot erase durable incidents
// ===========================================================================
describe("ADM-013 Phase 3 — rule 4: incidents come from rows", () => {
  it("counts come from the table even when the process has just started", async () => {
    incidentGroupBy.mockResolvedValue([
      { severity: "CRITICAL", _count: { _all: 2 } },
      { severity: "WARNING", _count: { _all: 70 } },
    ]);
    incidentCount.mockResolvedValue(72);
    __resetPlatformHealthSnapshotFreshness();
    const s = await buildPlatformHealthSnapshot();
    expect(s.incidents.openDurable).toBe(72);
    expect(s.incidents.bySeverity.critical).toBe(2);
    expect(s.overall.state).toBe("CRITICAL");
  });

  it("the process metric registry is not imported at all", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(
      "src/services/operations/platform-health-snapshot.service.ts",
      "utf8",
    );
    // Reading the gauge is how "0 incidents, healthy" appeared on a platform
    // with 72 rows. The boundary is that this module cannot reach it.
    for (const forbidden of ["snapshotMetrics", "setGauge", "evaluateAlerts("]) {
      expect(src.includes(forbidden), `imports ${forbidden}`).toBe(false);
    }
  });
});

// ===========================================================================
// The reconciliation — 72 + 78 is not 150
// ===========================================================================
describe("ADM-013 Phase 3 — incidents and signals are reconciled, not added", () => {
  beforeEach(() => {
    incidentGroupBy.mockResolvedValue([
      { severity: "WARNING", _count: { _all: 72 } },
    ]);
    incidentCount.mockResolvedValue(72);
    buildPlatformAlertsMock.mockResolvedValue({
      items: [
        ...Array.from({ length: 72 }, (_, i) => ({
          severity: "medium" as const,
          source: "incident" as const,
          title: `Open incident: ${i}`,
          organizationId: null,
          createdAt: new Date().toISOString(),
          href: `/admin/operations?incident=${i}`,
          incidentId: String(i),
          incidentBacked: true,
        })),
        ...Array.from({ length: 6 }, (_, i) => ({
          severity: "high" as const,
          source: "security" as const,
          title: `Security event ${i}`,
          organizationId: null,
          createdAt: new Date().toISOString(),
          href: "/admin/operations",
          incidentId: null,
          incidentBacked: false,
        })),
      ],
      counts: { critical: 0, high: 6, medium: 72, low: 0 },
      total: 78,
      reconciliation: { incidentBacked: 72, additional: 6 },
      readOnly: true,
    });
  });

  it("reproduces the production shape exactly: 72 / 78 / 72 / 6 / 78", async () => {
    const s = await buildPlatformHealthSnapshot();
    expect(s.incidents.openDurable).toBe(72);
    expect(s.signals.activeUnresolved).toBe(78);
    expect(s.signals.incidentBacked).toBe(72);
    expect(s.signals.additional).toBe(6);
    // The number a human should act on. NOT 150, and NOT 72.
    expect(s.distinctAttentionItems).toBe(78);
  });

  it("distinct attention items is incidents + additional, never incidents + total", async () => {
    const s = await buildPlatformHealthSnapshot();
    expect(s.distinctAttentionItems).toBe(
      (s.incidents.openDurable ?? 0) + (s.signals.additional ?? 0),
    );
    expect(s.distinctAttentionItems).not.toBe(
      (s.incidents.openDurable ?? 0) + (s.signals.activeUnresolved ?? 0),
    );
  });

  it("the signal breakdown says WHICH six the six are", async () => {
    const s = await buildPlatformHealthSnapshot();
    expect(s.signals.byCategory.incident).toBe(72);
    expect(s.signals.byCategory.security).toBe(6);
  });

  it("a partial sum is never presented as a total", async () => {
    // Incidents readable, signals not. The sum is unknowable, so it is null —
    // not the half that happened to answer.
    buildPlatformAlertsMock.mockRejectedValue(new Error("alert rollup down"));
    const s = await buildPlatformHealthSnapshot();
    expect(s.incidents.openDurable).toBe(72);
    expect(s.signals.activeUnresolved).toBeNull();
    expect(s.distinctAttentionItems).toBeNull();
    expect(s.evaluation.unavailableSources).toContain("signals");
  });
});

// ===========================================================================
// Dependencies are enumerated by exclusion
// ===========================================================================
describe("ADM-013 Phase 3 — a new readiness probe cannot go unreported", () => {
  it("a probe the snapshot has no axis for still appears under dependencies", async () => {
    runReadinessCheckMock.mockResolvedValue({
      status: "DEGRADED",
      ranAtUtc: new Date().toISOString(),
      subsystems: [
        {
          id: "search_indexing",
          status: "HEALTHY",
          reasonCode: "ok",
          detail: "ok",
          remediationHint: null,
        },
        {
          id: "a_probe_nobody_wired_here",
          status: "DEGRADED",
          reasonCode: "whatever",
          detail: "Something specific is wrong.",
          remediationHint: "Do the specific thing.",
        },
      ],
    });
    const s = await buildPlatformHealthSnapshot();
    const found = s.dependencies.find(
      (d) => d.id === "a_probe_nobody_wired_here",
    );
    expect(found, "an unenumerated probe vanished from platform health").toBeTruthy();
    expect(found!.state).toBe("DEGRADED");
    expect(found!.operatorAction).toBe("Do the specific thing.");
    // And it must move the headline, not merely appear in a list.
    expect(s.overall.state).toBe("DEGRADED");
  });

  it("a probe with no remediation hint still gets an action rather than a blank", async () => {
    runReadinessCheckMock.mockResolvedValue({
      status: "DEGRADED",
      ranAtUtc: new Date().toISOString(),
      subsystems: [
        {
          id: "search_indexing",
          status: "DEGRADED",
          reasonCode: "x",
          detail: "Search is behind.",
          remediationHint: null,
        },
      ],
    });
    const s = await buildPlatformHealthSnapshot();
    expect(s.search.operatorAction).toBeTruthy();
    expect(s.search.operatorAction).toMatch(/escalate/i);
  });

  it("readiness returning no probe for an axis is UNKNOWN, not healthy", async () => {
    runReadinessCheckMock.mockResolvedValue({
      status: "HEALTHY",
      ranAtUtc: new Date().toISOString(),
      subsystems: [],
    });
    const s = await buildPlatformHealthSnapshot();
    // An absent probe is not a passing probe.
    expect(s.search.state).toBe("UNKNOWN");
    expect(s.overall.state).not.toBe("HEALTHY");
  });
});

// ---------------------------------------------------------------------------
// ONE EVALUATION, ONE STATE PER SUBSYSTEM.
//
// The concrete defect: `queues` and `workers` each appeared TWICE in one
// payload — once as an owned axis and once as a readiness probe contributed
// under the same id — so a single response could carry "workers: HEALTHY" and
// "workers: DEGRADED" together. Renaming the readiness rows fixed the
// collision; this asserts the property rather than the rename, so any future
// contributor that re-introduces a duplicate id fails here.
// ---------------------------------------------------------------------------
describe("a single evaluation cannot contradict itself", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetPlatformHealthSnapshotFreshness();
    healthyWorld();
  });

  it("never emits one subsystem id twice", async () => {
    const s = await buildPlatformHealthSnapshot();
    const all = [
      s.queues,
      s.workers,
      s.search,
      s.evidencePipeline,
      ...s.scheduledSweeps,
      ...s.dependencies,
    ];
    const ids = all.map((x) => x.id);
    const duplicated = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(duplicated, `duplicate subsystem ids: ${duplicated.join(", ")}`).toEqual([]);
  });

  it("never reports two different states for one subsystem", async () => {
    const s = await buildPlatformHealthSnapshot();
    const byId = new Map<string, Set<string>>();
    for (const sub of [
      s.queues,
      s.workers,
      s.search,
      s.evidencePipeline,
      ...s.scheduledSweeps,
      ...s.dependencies,
    ]) {
      if (!byId.has(sub.id)) byId.set(sub.id, new Set());
      byId.get(sub.id)!.add(sub.state);
    }
    const contradictions = [...byId.entries()]
      .filter(([, states]) => states.size > 1)
      .map(([id, states]) => `${id}: ${[...states].join(" AND ")}`);
    expect(contradictions).toEqual([]);
  });

  it("gives every non-healthy subsystem an operator action, so no state word is unactionable", async () => {
    const s = await buildPlatformHealthSnapshot();
    const silent = [s.queues, s.workers, s.search, s.evidencePipeline, ...s.scheduledSweeps, ...s.dependencies]
      .filter((x) => x.state !== "HEALTHY" && !x.operatorAction)
      .map((x) => `${x.id}=${x.state}`);
    expect(silent).toEqual([]);
  });
});

// ===========================================================================
// Scheduled worker sweeps (2026-09-30) — a stopped sweep is a visible fault
// ===========================================================================
describe("scheduled worker sweeps are observed from outside the worker", () => {
  const HOUR = 60 * 60 * 1000;
  const run = (status: string, agoMs: number, errorSummary: string | null = null) => ({
    status,
    startedAtUtc: new Date(Date.now() - agoMs - 1000),
    finishedAtUtc: new Date(Date.now() - agoMs),
    errorSummary,
  });
  const sweep = async (id: string) => {
    const s = await buildPlatformHealthSnapshot();
    return { s, sub: s.scheduledSweeps.find((x) => x.id === id)! };
  };

  it("reports the capture reaper and the integrity recheck, each with last run and last success", async () => {
    const s = await buildPlatformHealthSnapshot();
    // WS-SCHED / PRO-P3DZ-04 — the retention-archive restore sweep joins them.
    expect(s.scheduledSweeps.map((x) => x.id)).toEqual(["capture_reaper", "integrity_recheck", "archive_restore"]);
    for (const sub of s.scheduledSweeps) {
      expect(sub.state).toBe("HEALTHY");
      expect(sub.reason).toMatch(/Last run \d{4}-.*; last success \d{4}-/);
      expect(sub.operatorAction).toBeNull();
    }
  });

  it("a sweep with no successful run inside its allowed silence is CRITICAL, names what stopped and says what to do", async () => {
    reconciliationRunFindFirst.mockImplementation(async (q: { where: { kind: string; status?: unknown } }) =>
      q.where.kind !== "CAPTURE_REAPER" ? run("SUCCEEDED", 60_000) : q.where.status === "FAILED" ? null : run("SUCCEEDED", 5 * HOUR),
    );
    const { s, sub } = await sweep("capture_reaper");
    expect(sub.state).toBe("CRITICAL");
    expect(sub.reason).toMatch(/No successful run in the last 120 minutes/);
    expect(sub.reason).toMatch(/expires abandoned capture drafts and releases abandoned evidence reservations/);
    expect(sub.operatorAction).toMatch(/CAPTURE_DRAFT_REAPER_ENABLED/);
    expect(sub.operatorAction).toMatch(/only reaper/);
    // …and it decides the overall state; the healthy sweep beside it does not hide it.
    expect(s.overall.state).toBe("CRITICAL");
    expect(s.overall.reason).toMatch(/Capture reaper/);
    expect(s.scheduledSweeps.find((x) => x.id === "integrity_recheck")!.state).toBe("HEALTHY");
  });

  it("a sweep whose latest run failed is DEGRADED with its error, and CRITICAL once no success is recent", async () => {
    reconciliationRunFindFirst.mockImplementation(async (q: { where: { kind: string; status?: unknown } }) => {
      if (q.where.kind !== "INTEGRITY_RECHECK") return q.where.status === "FAILED" ? null : run("SUCCEEDED", 60_000);
      if (q.where.status === "FAILED") return run("FAILED", 30_000, "storage client not configured");
      if (typeof q.where.status === "object" && q.where.status !== null && "in" in (q.where.status as object)) {
        return run("SUCCEEDED", 20 * 60_000);
      }
      return run("FAILED", 30_000, "storage client not configured");
    });
    const recent = await sweep("integrity_recheck");
    expect(recent.sub.state).toBe("DEGRADED");
    expect(recent.sub.reason).toMatch(/The latest run failed \(storage client not configured\)/);
    expect(recent.sub.operatorAction).toMatch(/INTEGRITY_RECHECK_ENABLED/);

    reconciliationRunFindFirst.mockImplementation(async (q: { where: { kind: string; status?: unknown } }) => {
      if (q.where.kind !== "INTEGRITY_RECHECK") return q.where.status === "FAILED" ? null : run("SUCCEEDED", 60_000);
      if (typeof q.where.status === "object" && q.where.status !== null && "in" in (q.where.status as object)) return null;
      return run("FAILED", 30_000, "storage client not configured");
    });
    expect((await sweep("integrity_recheck")).sub.state).toBe("CRITICAL");
  });

  it("WS-SCHED PRO-P3DZ-04: a stopped or disabled restore sweep is CRITICAL after an hour of silence, and a failing one shows its error", async () => {
    reconciliationRunFindFirst.mockImplementation(async (q: { where: { kind: string; status?: unknown } }) =>
      q.where.kind !== "ARCHIVE_RESTORE" ? run("SUCCEEDED", 60_000) : q.where.status === "FAILED" ? null : run("SUCCEEDED", 90 * 60_000),
    );
    const stale = await sweep("archive_restore");
    expect(stale.sub.state).toBe("CRITICAL");
    expect(stale.sub.reason).toMatch(/No successful run in the last 60 minutes/);
    expect(stale.sub.operatorAction).toMatch(/ARCHIVE_RESTORE_ENABLED/);
    expect(stale.s.scheduledSweeps.find((x) => x.id === "capture_reaper")!.state).toBe("HEALTHY");

    // Inside the heartbeat's allowance it is healthy (an idle sweep records a run every ten minutes).
    reconciliationRunFindFirst.mockImplementation(async (q: { where: { kind: string; status?: unknown } }) =>
      q.where.status === "FAILED" ? null : run("SUCCEEDED", q.where.kind === "ARCHIVE_RESTORE" ? 25 * 60_000 : 60_000),
    );
    expect((await sweep("archive_restore")).sub.state).toBe("HEALTHY");

    reconciliationRunFindFirst.mockImplementation(async (q: { where: { kind: string; status?: unknown } }) => {
      if (q.where.kind !== "ARCHIVE_RESTORE") return q.where.status === "FAILED" ? null : run("SUCCEEDED", 60_000);
      if (typeof q.where.status === "object" && q.where.status !== null && "in" in (q.where.status as object)) return run("SUCCEEDED", 12 * 60_000);
      return run("FAILED", 30_000, "relation unreadable");
    });
    const failing = await sweep("archive_restore");
    expect(failing.sub.state).toBe("DEGRADED");
    expect(failing.sub.reason).toMatch(/The latest run failed \(relation unreadable\)/);
  });

  it("a sweep that has never run is UNKNOWN — never healthy — and still actionable", async () => {
    reconciliationRunFindFirst.mockResolvedValue(null);
    const s = await buildPlatformHealthSnapshot();
    for (const sub of s.scheduledSweeps) {
      expect(sub.state).toBe("UNKNOWN");
      expect(sub.operatorAction).toBeTruthy();
    }
    expect(s.overall.state).not.toBe("HEALTHY");
  });

  it("an unreadable run history is a named unavailable source, not a healthy absence", async () => {
    reconciliationRunFindFirst.mockRejectedValue(new Error("connection reset"));
    const s = await buildPlatformHealthSnapshot();
    expect(s.evaluation.unavailableSources).toContain("scheduled_sweeps");
    expect(s.scheduledSweeps.map((x) => x.state)).toEqual(["UNKNOWN", "UNKNOWN", "UNKNOWN"]);
    expect(s.overall.state).not.toBe("HEALTHY");
  });
});

// ===========================================================================
// OA-46 — current conditions decide the state; stale and historical incidents
// are counted separately and never dropped
// ===========================================================================
describe("OA-46 — open incidents are split into current, stale and historical", () => {
  const longAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
  const row = (
    i: number,
    o: { severity: string; sourceId: string | null; fingerprint: string; category?: string; lastSeenAtUtc?: Date; status?: string },
  ) => ({
    id: `inc-${i}`,
    status: o.status ?? "OPEN",
    severity: o.severity,
    sourceId: o.sourceId,
    category: o.category ?? "WORKER",
    fingerprint: o.fingerprint,
    lastSeenAtUtc: o.lastSeenAtUtc ?? new Date(),
  });
  // The production shape (PRODUCTION-BACKLOG-DIAGNOSIS.md), scaled down.
  const currentCritical = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      row(i, { severity: "CRITICAL", sourceId: "evidence_integrity.tsa_failed", category: "EVIDENCE_INTEGRITY", fingerprint: `tsa_failure:e${i}`, lastSeenAtUtc: longAgo }),
    );
  const staleCritical = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      row(100 + i, { severity: "CRITICAL", sourceId: "platform.worker_heartbeat_stale", fingerprint: `dashboard:worker:heartbeat_stale:t${i}`, lastSeenAtUtc: longAgo }),
    );
  const historicalHigh = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      row(200 + i, { severity: "HIGH", sourceId: "platform.telemetry_stale", fingerprint: `dashboard:telemetry:queue_stale:t${i}`, lastSeenAtUtc: longAgo }),
    );

  it("a current critical incident still makes the platform CRITICAL, and the headline keeps the three apart", async () => {
    incidentFindMany.mockResolvedValue([...currentCritical(3), ...staleCritical(2), ...historicalHigh(4)]);
    incidentGroupBy.mockResolvedValue([
      { severity: "CRITICAL", _count: { _all: 5 } },
      { severity: "HIGH", _count: { _all: 4 } },
    ]);
    incidentCount.mockResolvedValue(9);
    const s = await buildPlatformHealthSnapshot();
    expect(s.overall.state).toBe("CRITICAL");
    expect(s.incidents.currency?.open.bySeverity.CRITICAL).toEqual({ current: 3, stale: 2, historical: 0 });
    expect(s.incidents.currency?.open.bySeverity.HIGH).toEqual({ current: 0, stale: 0, historical: 4 });
    expect(s.incidents.headline).toBe(
      "Open incidents — 3 critical current, 2 critical stale (not re-observed); 4 high historical (source retired).",
    );
    expect(s.overall.reason).toBe(s.incidents.headline);
  });

  it("stale and historical incidents alone do not make the platform CRITICAL — and are still counted and named", async () => {
    incidentFindMany.mockResolvedValue([...staleCritical(2), ...historicalHigh(4)]);
    incidentGroupBy.mockResolvedValue([
      { severity: "CRITICAL", _count: { _all: 2 } },
      { severity: "HIGH", _count: { _all: 4 } },
    ]);
    incidentCount.mockResolvedValue(6);
    const s = await buildPlatformHealthSnapshot();
    // Not dropped: every count that existed before still says six open.
    expect(s.incidents.openDurable).toBe(6);
    expect(s.incidents.bySeverity.critical).toBe(2);
    expect(s.incidents.bySeverity.high).toBe(4);
    expect(s.incidents.currency?.open.total).toEqual({ current: 0, stale: 2, historical: 4 });
    // Nothing current is wrong, and the sentence still says six wait for an operator.
    expect(s.overall.state).toBe("HEALTHY");
    expect(s.overall.reason).toMatch(/6 open incidents are stale or historical and still wait for an operator/);
  });

  it("an open critical incident the classification did not reach is treated as current", async () => {
    // The table counts two critical rows; only one was classified (as stale).
    incidentFindMany.mockResolvedValue(staleCritical(1));
    incidentGroupBy.mockResolvedValue([{ severity: "CRITICAL", _count: { _all: 2 } }]);
    incidentCount.mockResolvedValue(2);
    const s = await buildPlatformHealthSnapshot();
    expect(s.overall.state).toBe("CRITICAL");
  });

  it("a failed currency read is a named unavailable source and falls back to the old rule", async () => {
    incidentFindMany.mockRejectedValue(new Error("connection reset"));
    incidentGroupBy.mockResolvedValue([{ severity: "CRITICAL", _count: { _all: 2 } }]);
    incidentCount.mockResolvedValue(2);
    const s = await buildPlatformHealthSnapshot();
    expect(s.evaluation.unavailableSources).toContain("incident_currency");
    expect(s.incidents.currency).toBeNull();
    expect(s.incidents.headline).toBeNull();
    expect(s.overall.state).toBe("CRITICAL");
  });

  it("the evidence pipeline names records with NO timestamp apart from validation failures", async () => {
    buildEvidenceHealthSnapshotMock.mockResolvedValue({
      generatedAtUtc: new Date().toISOString(),
      windowHours: 24,
      evidence: { withoutReport: 0 },
      preservation: { tsaFailures: 0, timestamps: { absent: 35, pending: 0, validationFailed: 0, notChecked: 0 } },
    });
    const s = await buildPlatformHealthSnapshot();
    expect(s.evidencePipeline.state).toBe("DEGRADED");
    expect(s.evidencePipeline.reason).toMatch(/35 records with no trusted timestamp \(never obtained\); 0 records whose timestamp token failed validation/);
  });
});

// ===========================================================================
// OA-45 / OA-12 / OA-08 — the snapshot's queue verdict is the shared
// classification, and a measurement that returned is not one that answered.
// ===========================================================================
describe("OA-45 — the snapshot reads the one queue measurement", () => {
  const queueRow = (over: Record<string, unknown>) => ({
    queueName: "report",
    label: "Report",
    counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
    stalledCount: 0,
    health: "healthy",
    oldestWaitingAgeMs: null,
    disabledReason: null,
    ...over,
  });

  it("failures retained from months ago leave Queues HEALTHY, counted and dated", async () => {
    getQueueInventoryMock.mockResolvedValue([
      queueRow({
        counts: { waiting: 0, active: 0, delayed: 0, failed: 41, completed: 0 },
        failedOldestAtUtc: "2026-06-13T10:00:00.000Z",
        failedNewestAtUtc: "2026-10-19T10:00:00.000Z",
      }),
    ]);
    const s = await buildPlatformHealthSnapshot();
    expect(s.queues.state).toBe("HEALTHY");
    expect(s.queues.operatorAction).toBeNull();
    expect(s.queues.reason).toMatch(/41 retained failures/);
    expect(s.queues.reason).toMatch(/2026-10-19/);
    expect(s.queueFacts).toMatchObject({
      state: "healthy",
      reachable: 1,
      processingProblems: 0,
      backlog: 0,
    });
    expect(s.queueFacts!.retainedFailures).toMatchObject({
      count: 41,
      recentQueues: 0,
      oldestFailureAtUtc: "2026-06-13T10:00:00.000Z",
      newestFailureAtUtc: "2026-10-19T10:00:00.000Z",
    });
    expect(typeof s.queueFacts!.measuredAtUtc).toBe("string");
  });

  it("a failure inside the last hour is DEGRADED and names the queue", async () => {
    getQueueInventoryMock.mockResolvedValue([
      queueRow({
        counts: { waiting: 0, active: 0, delayed: 0, failed: 1, completed: 0 },
        failedOldestAtUtc: new Date(Date.now() - 60_000).toISOString(),
        failedNewestAtUtc: new Date(Date.now() - 60_000).toISOString(),
      }),
    ]);
    const s = await buildPlatformHealthSnapshot();
    expect(s.queues.state).toBe("DEGRADED");
    expect(s.queues.affectedResource).toBe("Report");
    expect(s.queueFacts!.retainedFailures.recentQueues).toBe(1);
  });

  it("an inventory that RETURNED with every queue unreachable is an unavailable source, not an OK one", async () => {
    getQueueInventoryMock.mockResolvedValue([queueRow({ health: "outage" })]);
    const s = await buildPlatformHealthSnapshot();
    expect(s.queues.state).toBe("CRITICAL");
    expect(s.evaluation.unavailableSources).toContain("queues");
    // Not known — not zero.
    expect(s.queueFacts!.backlog).toBeNull();
    expect(s.queueFacts!.retainedFailures.count).toBeNull();
    expect(s.overall.state).not.toBe("HEALTHY");
  });

  it("an alert builder that could not read a source makes the signals a partial reading", async () => {
    buildPlatformAlertsMock.mockResolvedValue({
      items: [],
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      total: 0,
      reconciliation: { incidentBacked: 0, additional: 0 },
      readOnly: true,
      unavailableSources: ["incident"],
      partialSources: [],
    });
    const s = await buildPlatformHealthSnapshot();
    expect(s.evaluation.partialSources).toContain("signals");
    const signals = s.evaluation.sources.find((x) => x.id === "signals")!;
    expect(signals.detail).toMatch(/incident/);
    expect(signals.detail).toMatch(/floor/);
    // A partial evaluation is not a fully-successful one, so it cannot be green.
    expect(s.overall.state).not.toBe("HEALTHY");
  });

  it("a source that never answers is recorded UNAVAILABLE instead of holding the evaluation", async () => {
    // The probe deadline is 400 ms in this file (set before the imports).
    runReadinessCheckMock.mockImplementation(() => new Promise(() => {}));
    const started = Date.now();
    const s = await buildPlatformHealthSnapshot();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(s.evaluation.unavailableSources).toContain("readiness");
    expect(s.evaluation.sources.find((x) => x.id === "readiness")!.detail).toMatch(/did not answer within/);
    expect(s.search.state).toBe("UNKNOWN");
  });
});
