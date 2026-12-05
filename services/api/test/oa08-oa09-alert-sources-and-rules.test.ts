/**
 * OA-08 / OA-09 — an empty alert list is not an all-clear, and a rule nobody
 * measured is not a quiet rule.
 *
 *   OA-08  `buildPlatformAlerts` read six sources, each inside an empty
 *          `catch`. A source whose query threw contributed nothing and said
 *          nothing, so `/admin/alerts` could show "No active alerts" because
 *          the incident table could not be read.
 *   OA-09  `GET /v1/admin/platform/alerts` evaluated the in-process metric
 *          registry, which reports a metric nobody wrote as 0. Production
 *          showed "No alerts firing — 0 critical" under 67 open critical
 *          incidents.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const NEVER = () => new Promise<never>(() => {});

const env = vi.hoisted(() => {
  process.env.OWNER_PROBE_DEADLINE_MS = "250";
  process.env.ALERT_RULE_READ_DEADLINE_MS = "250";
  return {};
});
void env;

const incidentFindMany = vi.fn();
const incidentCount = vi.fn();
const securityFindMany = vi.fn();
const paymentCount = vi.fn();
const ssoFindMany = vi.fn();
const workerLeaseFindMany = vi.fn();
const reconciliationCount = vi.fn();
const destructionCount = vi.fn();
const governanceNotificationCount = vi.fn();
const reviewCount = vi.fn();
const storageCheckCount = vi.fn();
const storageCheckFindFirst = vi.fn();
const storageCheckFindMany = vi.fn();
const evidenceCount = vi.fn();
const auditLogFindFirst = vi.fn();
const sessionCount = vi.fn();
const getQueueMeasurementMock = vi.fn();
const buildEvidenceHealthSnapshotMock = vi.fn();
const readUnresolvedIncidentCurrencyMock = vi.fn();

vi.mock("../src/db.js", () => ({
  prisma: {
    operationalIncident: {
      findMany: (...a: unknown[]) => incidentFindMany(...a),
      count: (...a: unknown[]) => incidentCount(...a),
    },
    securityEvent: { findMany: (...a: unknown[]) => securityFindMany(...a) },
    payment: { count: (...a: unknown[]) => paymentCount(...a) },
    ssoConnection: { findMany: (...a: unknown[]) => ssoFindMany(...a) },
    workerLease: { findMany: (...a: unknown[]) => workerLeaseFindMany(...a) },
    governanceReconciliationRun: { count: (...a: unknown[]) => reconciliationCount(...a) },
    destructionExecution: { count: (...a: unknown[]) => destructionCount(...a) },
    governanceNotification: { count: (...a: unknown[]) => governanceNotificationCount(...a) },
    evidenceReviewWorkflow: { count: (...a: unknown[]) => reviewCount(...a) },
    immutableStorageCheck: {
      count: (...a: unknown[]) => storageCheckCount(...a),
      findFirst: (...a: unknown[]) => storageCheckFindFirst(...a),
      findMany: (...a: unknown[]) => storageCheckFindMany(...a),
    },
    evidence: { count: (...a: unknown[]) => evidenceCount(...a) },
    adminAuditLog: { findFirst: (...a: unknown[]) => auditLogFindFirst(...a) },
    authenticatedSession: { count: (...a: unknown[]) => sessionCount(...a) },
  },
}));

vi.mock("../src/services/operations/queue-inventory.service.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/services/operations/queue-inventory.service.js")>();
  return {
    ...actual,
    getQueueMeasurement: (...a: unknown[]) => getQueueMeasurementMock(...a),
  };
});

vi.mock("../src/services/operations/evidence-health.service.js", () => ({
  buildEvidenceHealthSnapshot: (...a: unknown[]) => buildEvidenceHealthSnapshotMock(...a),
}));

vi.mock("../src/services/operations/incident-currency.service.js", () => ({
  readUnresolvedIncidentCurrency: (...a: unknown[]) => readUnresolvedIncidentCurrencyMock(...a),
}));

import {
  ALERT_RULE_MEASUREMENTS,
  OPERATIONAL_ALERT_THRESHOLDS,
  classifyQueue,
  classifyQueueFleet,
  type QueueFacts,
} from "@proovra/shared";
import { __resetMetricsForTests } from "@proovra/shared-runtime";
import { ALERT_SOURCES_READ, buildPlatformAlerts } from "../src/services/admin/alerts.service.js";
import { evaluatePlatformAlertRules } from "../src/services/observability/alert-rule-evaluation.service.js";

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
      counts: { waiting: r.facts.waiting, active: 0, delayed: 0, failed: r.facts.failed, completed: 0 },
      stalledCount: r.facts.stalled,
      health: "healthy",
      oldestWaitingAgeMs:
        r.facts.oldestWaitingAgeSeconds === null ? null : r.facts.oldestWaitingAgeSeconds * 1000,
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

function quietWorld() {
  incidentFindMany.mockResolvedValue([]);
  incidentCount.mockResolvedValue(0);
  securityFindMany.mockResolvedValue([]);
  paymentCount.mockResolvedValue(0);
  ssoFindMany.mockResolvedValue([]);
  reconciliationCount.mockResolvedValue(0);
  destructionCount.mockResolvedValue(0);
  governanceNotificationCount.mockResolvedValue(0);
  reviewCount.mockResolvedValue(0);
  // No storage check and no audit-chain verification has ever been recorded.
  storageCheckCount.mockResolvedValue(0);
  storageCheckFindFirst.mockResolvedValue(null);
  storageCheckFindMany.mockResolvedValue([]);
  evidenceCount.mockResolvedValue(0);
  auditLogFindFirst.mockResolvedValue(null);
  sessionCount.mockResolvedValue(0);
  workerLeaseFindMany.mockResolvedValue([
    {
      workerId: "w1",
      workerKind: "WORKER",
      state: "LIVE",
      lastSeenAtUtc: new Date(Date.now() - 2000),
      stoppedAtUtc: null,
      shutdownReason: null,
      buildRevision: "x",
      queueSubscriptions: [],
      processedCount: 1,
      failedCount: 0,
    },
  ]);
  getQueueMeasurementMock.mockResolvedValue(measurement([{ name: "report", facts: facts() }]));
  buildEvidenceHealthSnapshotMock.mockResolvedValue({ incidents: { openReport: 0, openPackage: 0 } });
  readUnresolvedIncidentCurrencyMock.mockResolvedValue({ byId: new Map() });
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetMetricsForTests();
  quietWorld();
});

describe("OA-08 — the alerts centre reports each source, and withholds the all-clear", () => {
  it("control: every source read and nothing wrong IS an all-clear", async () => {
    const r = await buildPlatformAlerts();
    expect(r.items).toEqual([]);
    expect(r.unavailableSources).toEqual([]);
    expect(r.partialSources).toEqual([]);
    expect(r.allClear).toBe(true);
    expect(r.sources.map((s) => s.id).sort()).toEqual(
      ["billing", "delivery", "identity", "incident", "operational", "security"],
    );
    for (const s of r.sources) {
      expect(s.outcome, s.id).toBe("read");
      expect(s.state, s.id).toBe("healthy");
    }
  });

  it("an incident table that throws leaves an EMPTY list that is NOT an all-clear", async () => {
    incidentFindMany.mockRejectedValue(new Error("relation \"operational_incidents\" does not exist"));
    const r = await buildPlatformAlerts();

    expect(r.items).toEqual([]);
    expect(r.total).toBe(0);
    // The whole point: zero alerts, and not clear.
    expect(r.allClear).toBe(false);
    expect(r.unavailableSources).toEqual(["incident"]);
    const incident = r.sources.find((s) => s.id === "incident")!;
    expect(incident.outcome).toBe("unavailable");
    expect(incident.state).toBe("unavailable");
    expect(incident.detail).toMatch(/not known/);
    // Operator-safe: the cause never reaches the payload.
    expect(JSON.stringify(r)).not.toMatch(/relation|does not exist/);
    // The source list is the whole declared set, in order, whatever happened —
    // which is what lets the page say "1 of 6" from the list's own length.
    expect(r.sources.map((x) => x.id)).toEqual([...ALERT_SOURCES_READ]);
    // The other five were still read and say so.
    expect(r.sources.filter((s) => s.outcome === "read")).toHaveLength(5);
  });

  it("each of the six sources reports its own failure", async () => {
    const breakers: Array<[string, () => void]> = [
      ["incident", () => incidentFindMany.mockRejectedValue(new Error("x"))],
      ["security", () => securityFindMany.mockRejectedValue(new Error("x"))],
      ["operational", () => getQueueMeasurementMock.mockRejectedValue(new Error("x"))],
      ["delivery", () => buildEvidenceHealthSnapshotMock.mockRejectedValue(new Error("x"))],
      ["billing", () => paymentCount.mockRejectedValue(new Error("x"))],
      ["identity", () => ssoFindMany.mockRejectedValue(new Error("x"))],
    ];
    for (const [id, breakIt] of breakers) {
      vi.clearAllMocks();
      quietWorld();
      breakIt();
      const r = await buildPlatformAlerts();
      expect(r.unavailableSources, id).toEqual([id]);
      expect(r.allClear, id).toBe(false);
    }
  });

  it("a source that never answers is reported unavailable inside its deadline", async () => {
    securityFindMany.mockImplementation(NEVER);
    const started = Date.now();
    const r = await buildPlatformAlerts();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(r.unavailableSources).toEqual(["security"]);
    expect(r.sources.find((s) => s.id === "security")!.detail).toMatch(/did not answer in time/);
    expect(r.allClear).toBe(false);
  });

  it("queues that did not answer make the operational source partial, with a real alert", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        { name: "report", facts: facts({ reachable: false }) },
        { name: "search-indexing", facts: facts() },
      ]),
    );
    const r = await buildPlatformAlerts();
    expect(r.partialSources).toEqual(["operational"]);
    expect(r.allClear).toBe(false);
    const unreachable = r.items.find((a) => a.title === "report: queue unreachable")!;
    expect(unreachable.severity).toBe("critical");
    expect(unreachable.currency).toBe("current");
  });
});

describe("OA-45 — queue alerts come from the one classification", () => {
  it("failures retained from months ago are a dated, low, historical signal — not three HIGH alerts", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        {
          name: "report",
          facts: facts({ failed: 41, oldestFailureAtUtc: "2026-06-13T10:00:00.000Z", newestFailureAtUtc: "2026-10-19T10:00:00.000Z" }),
        },
        {
          name: "evidence-purge",
          facts: facts({ failed: 27, oldestFailureAtUtc: "2026-08-05T10:00:00.000Z", newestFailureAtUtc: "2026-08-06T10:00:00.000Z" }),
        },
      ]),
    );
    const r = await buildPlatformAlerts();
    const queueAlerts = r.items.filter((a) => a.source === "operational");
    expect(queueAlerts).toHaveLength(2);
    for (const a of queueAlerts) {
      expect(a.severity).toBe("low");
      expect(a.currency).toBe("historical");
      expect(a.title).toMatch(/retained from earlier/);
      expect(a.title).toMatch(/not a current outage/);
    }
    // Dated at the failure, not at "now".
    expect(queueAlerts.find((a) => a.title.startsWith("report"))!.createdAt).toBe("2026-10-19T10:00:00.000Z");
    expect(r.counts.high).toBe(0);
    expect(r.currentCounts).toEqual({ critical: 0, high: 0, medium: 0, low: 0 });
    expect(r.currencyCounts).toEqual({ current: 0, stale: 0, historical: 2 });
    // Historical signals exist, so the list is not empty and is not "clear".
    expect(r.allClear).toBe(false);
  });

  it("a failure in the last hour is a current HIGH alert", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        { name: "report", facts: facts({ failed: 1, newestFailureAtUtc: new Date(Date.now() - 60_000).toISOString() }) },
      ]),
    );
    const r = await buildPlatformAlerts();
    const a = r.items.find((x) => x.source === "operational")!;
    expect(a.severity).toBe("high");
    expect(a.currency).toBe("current");
    expect(r.currentCounts.high).toBe(1);
  });

  it("incident alerts carry the incident's currency; an unreadable classification is said, and treated as current", async () => {
    incidentFindMany.mockResolvedValue([
      { id: "i-current", severity: "CRITICAL", title: "Trusted timestamp missing", createdAt: new Date("2026-08-25T00:00:00Z") },
      { id: "i-retired", severity: "HIGH", title: "Queue telemetry sampler delayed (retired)", createdAt: new Date("2026-08-25T00:00:00Z") },
    ]);
    readUnresolvedIncidentCurrencyMock.mockResolvedValue({
      byId: new Map([
        ["i-current", { currency: "current", reason: "", rule: "" }],
        ["i-retired", { currency: "historical", reason: "", rule: "" }],
      ]),
    });
    let r = await buildPlatformAlerts();
    expect(r.items.find((a) => a.incidentId === "i-current")!.currency).toBe("current");
    expect(r.items.find((a) => a.incidentId === "i-retired")!.currency).toBe("historical");
    // Severity is the incident's own: nothing about the incident is changed.
    expect(r.counts).toMatchObject({ critical: 1, high: 1 });
    expect(r.currentCounts).toMatchObject({ critical: 1, high: 0 });

    readUnresolvedIncidentCurrencyMock.mockRejectedValue(new Error("x"));
    r = await buildPlatformAlerts();
    expect(r.items.every((a) => a.currency === "current")).toBe(true);
    expect(r.partialSources).toEqual(["incident"]);
  });
});

describe("OA-09 — every alert rule is evaluated from a real reading, or says it was not", () => {
  it("67 open critical incidents fire the rule, whatever the process registry holds", async () => {
    // The registry is empty: this API process has written no gauge.
    incidentCount.mockImplementation(async (q: { where: { severity: string } }) =>
      q.where.severity === "CRITICAL" ? 67 : 30,
    );
    const { rules, summary, evaluatedAtUtc } = await evaluatePlatformAlertRules();
    const by = Object.fromEntries(rules.map((r) => [r.id, r]));

    expect(by.critical_severity_incident_open).toMatchObject({
      status: "firing",
      evaluated: true,
      observedValue: 67,
      observedAtUtc: evaluatedAtUtc,
    });
    expect(by.critical_severity_incident_open!.source).toMatch(/incident table/);
    expect(by.high_severity_incident_open).toMatchObject({ status: "firing", observedValue: 30 });
    expect(summary.critical).toBe(1);
    expect(summary.high).toBe(1);
    expect(summary.allEvaluatedAndQuiet).toBe(false);
  });

  it("reports every catalog rule, each evaluated or not, with a source and a reason", async () => {
    const { rules, summary } = await evaluatePlatformAlertRules();
    expect(rules.map((r) => r.id)).toEqual(OPERATIONAL_ALERT_THRESHOLDS.map((r) => r.id));
    for (const r of rules) {
      expect(r.source.length, r.id).toBeGreaterThan(0);
      if (r.evaluated) {
        expect(typeof r.observedValue, r.id).toBe("number");
        expect(typeof r.observedAtUtc, r.id).toBe("string");
        expect(r.notEvaluatedReason, r.id).toBeNull();
      } else {
        expect(r.status, r.id).toBe("not_evaluated");
        expect(r.observedValue, r.id).toBeNull();
        expect(r.notEvaluatedReason?.length ?? 0, r.id).toBeGreaterThan(20);
      }
    }
    // Every rule now declares a real measurement; none was retired.
    expect(Object.values(ALERT_RULE_MEASUREMENTS).every((m) => m.kind === "measured")).toBe(true);
    expect(Object.keys(ALERT_RULE_MEASUREMENTS)).toHaveLength(OPERATIONAL_ALERT_THRESHOLDS.length);
    // In this world no storage check and no audit-chain verification was ever
    // recorded: those two rules have no reading and say what would produce one.
    const unevaluated = rules.filter((r) => !r.evaluated);
    expect(unevaluated.map((r) => r.id).sort()).toEqual(["audit_chain_drift", "immutable_storage_drift_open"]);
    const by = Object.fromEntries(rules.map((r) => [r.id, r]));
    expect(by.immutable_storage_drift_open!.notEvaluatedReason).toMatch(/none has ever been recorded/);
    expect(by.immutable_storage_drift_open!.notEvaluatedReason).toMatch(/must run with a storage probe/);
    expect(by.audit_chain_drift!.notEvaluatedReason).toMatch(/No audit-chain verification has been recorded/);
    expect(by.audit_chain_drift!.notEvaluatedReason).toMatch(/scheduled verifier/);
    expect(summary.notEvaluated).toBe(2);
    expect(summary.evaluated).toBe(rules.length - 2);
    // Nothing fires in this world — and it is still not "all evaluated and quiet".
    expect(summary.firing).toBe(0);
    expect(summary.allEvaluatedAndQuiet).toBe(false);
  });

  it("the queue rules read the one queue measurement, and are not evaluated when it is partial", async () => {
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        { name: "report", facts: facts({ waiting: 1200, oldestWaitingAgeSeconds: 900 }) },
      ]),
    );
    let by = Object.fromEntries((await evaluatePlatformAlertRules()).rules.map((r) => [r.id, r]));
    expect(by.queue_backlog_high).toMatchObject({ status: "firing", observedValue: 1200 });
    expect(by.queue_oldest_pending_age).toMatchObject({ status: "firing", observedValue: 900 });

    // One queue did not answer: 0 known backlog is a floor, not a reading.
    getQueueMeasurementMock.mockResolvedValue(
      measurement([
        { name: "report", facts: facts({ reachable: false }) },
        { name: "search-indexing", facts: facts() },
      ]),
    );
    by = Object.fromEntries((await evaluatePlatformAlertRules()).rules.map((r) => [r.id, r]));
    expect(by.queue_backlog_high!.status).toBe("not_evaluated");
    // The one shared sentence (describeQueueReachability) — see
    // oa12-queue-reachability-one-sentence.test.ts.
    expect(by.queue_backlog_high!.notEvaluatedReason).toContain("1 of 2 queues answered (1 probed and did not answer)");
    expect(by.queue_oldest_pending_age!.status).toBe("not_evaluated");
  });

  it("a measurement that fails or never answers leaves its rule not evaluated, inside the deadline", async () => {
    incidentCount.mockImplementation(NEVER);
    reviewCount.mockRejectedValue(new Error("boom"));
    getQueueMeasurementMock.mockImplementation(NEVER);
    const started = Date.now();
    const { rules } = await evaluatePlatformAlertRules();
    expect(Date.now() - started).toBeLessThan(3000);
    const by = Object.fromEntries(rules.map((r) => [r.id, r]));
    expect(by.critical_severity_incident_open!.status).toBe("not_evaluated");
    expect(by.critical_severity_incident_open!.notEvaluatedReason).toMatch(/did not answer within/);
    expect(by.review_overdue_backlog!.status).toBe("not_evaluated");
    expect(by.review_overdue_backlog!.notEvaluatedReason).toMatch(/could not be read/);
    expect(by.queue_backlog_high!.status).toBe("not_evaluated");
    expect(JSON.stringify(rules)).not.toMatch(/boom/);
  });

  it("the cumulative process counter says what it does and does not prove", async () => {
    const { rules } = await evaluatePlatformAlertRules();
    const r = rules.find((x) => x.id === "destruction_blocked_spike")!;
    expect(r.evaluated).toBe(true);
    expect(r.caveat).toMatch(/Cumulative since this API process started/);
    expect(r.caveat).toMatch(/one-hour window is not applied/);
  });

  // -------------------------------------------------------------------------
  // The four rules first reported "not instrumented" each have a durable
  // record. They are read at evaluation time with the record's own time.
  // -------------------------------------------------------------------------
  const HOUR = 60 * 60 * 1000;

  it("storage drift: checks that compared nothing leave the rule not evaluated — never zero drift", async () => {
    // Production's state: the reconciler runs with no storage probe.
    storageCheckCount.mockImplementation(async (q: { where: { outcome?: unknown } }) => (q.where.outcome ? 0 : 412));
    storageCheckFindFirst.mockResolvedValue({ checkedAtUtc: new Date() });
    const r = (await evaluatePlatformAlertRules()).rules.find((x) => x.id === "immutable_storage_drift_open")!;
    expect(r.status).toBe("not_evaluated");
    expect(r.observedValue).toBeNull();
    expect(r.notEvaluatedReason).toMatch(/412 checks recorded in the last 24 hours and none compared anything/);
    expect(r.notEvaluatedReason).toMatch(/STORAGE_UNAVAILABLE/);
    expect(storageCheckFindMany).not.toHaveBeenCalled();
  });

  it("storage drift: conclusive checks are a reading — the newest verdict per record, with its time", async () => {
    const newest = new Date(Date.now() - 20 * 60 * 1000);
    storageCheckCount.mockImplementation(async (q: { where: { outcome?: unknown } }) => (q.where.outcome ? 3 : 5));
    storageCheckFindFirst.mockResolvedValue({ checkedAtUtc: newest });
    storageCheckFindMany.mockResolvedValue([
      { outcome: "OK", checkedAtUtc: new Date(Date.now() - 3 * HOUR) },
      { outcome: "RETENTION_MISMATCH", checkedAtUtc: newest },
      { outcome: "OK", checkedAtUtc: new Date(Date.now() - 2 * HOUR) },
    ]);
    const r = (await evaluatePlatformAlertRules()).rules.find((x) => x.id === "immutable_storage_drift_open")!;
    expect(r).toMatchObject({ status: "firing", evaluated: true, observedValue: 1, observedAtUtc: newest.toISOString() });
    expect(r.caveat).toMatch(/Covers the 3 records with a conclusive check/);
    expect(r.caveat).toMatch(/2 further checks in the window could not read storage/);
    // The read asks for the newest verdict PER RECORD, conclusive outcomes only.
    const q = storageCheckFindMany.mock.calls[0]![0] as { distinct: string[]; where: { outcome: { in: string[] } } };
    expect(q.distinct).toEqual(["evidenceId"]);
    expect(q.where.outcome.in).not.toContain("STORAGE_UNAVAILABLE");
  });

  it("OTS failures: counted from the failure time the worker stores on the record", async () => {
    evidenceCount.mockResolvedValue(11);
    const { rules, evaluatedAtUtc } = await evaluatePlatformAlertRules();
    const r = rules.find((x) => x.id === "ots_failure_rate")!;
    expect(r).toMatchObject({ status: "firing", observedValue: 11, observedAtUtc: evaluatedAtUtc });
    expect(r.caveat).toMatch(/floor/);
    const q = evidenceCount.mock.calls[0]![0] as { where: { otsStatus: { equals: string }; otsUpgradedAtUtc: { gte: Date } } };
    expect(q.where.otsStatus).toEqual({ equals: "FAILED" });
    const windowMs = Date.parse(evaluatedAtUtc) - q.where.otsUpgradedAtUtc.gte.getTime();
    expect(windowMs).toBe(HOUR);
  });

  it("audit chain: a recorded break fires however old; a recent 'valid' is quiet; an old 'valid' is not evidence", async () => {
    const audit = async () => (await evaluatePlatformAlertRules()).rules.find((x) => x.id === "audit_chain_drift")!;

    const brokenAt = new Date(Date.now() - 40 * 24 * HOUR);
    auditLogFindFirst.mockResolvedValue({ createdAt: brokenAt, outcome: "error", metadata: { valid: false } });
    let r = await audit();
    expect(r).toMatchObject({ status: "firing", observedValue: 1, observedAtUtc: brokenAt.toISOString() });

    const validAt = new Date(Date.now() - 2 * HOUR);
    auditLogFindFirst.mockResolvedValue({ createdAt: validAt, outcome: "success", metadata: { valid: true, partial: true, verifiedCount: 1000 } });
    r = await audit();
    expect(r).toMatchObject({ status: "ok", observedValue: 0, observedAtUtc: validAt.toISOString() });
    expect(r.caveat).toMatch(/newest 1000 rows only/);

    const oldValid = new Date(Date.now() - 30 * HOUR);
    auditLogFindFirst.mockResolvedValue({ createdAt: oldValid, outcome: "success", metadata: { valid: true } });
    r = await audit();
    expect(r.status).toBe("not_evaluated");
    expect(r.notEvaluatedReason).toContain(oldValid.toISOString());
    expect(r.notEvaluatedReason).toMatch(/more than 24 hours ago and is not current evidence/);

    const q = auditLogFindFirst.mock.calls[0]![0] as { where: { action: string } };
    expect(q.where.action).toBe("admin.audit_log_verify");
  });

  it("stale sessions: a platform count from the session inventory, not one workspace's gauge", async () => {
    sessionCount.mockResolvedValue(150);
    const r = (await evaluatePlatformAlertRules()).rules.find((x) => x.id === "stale_session_backlog")!;
    expect(r).toMatchObject({ status: "firing", observedValue: 150 });
    expect(r.caveat).toMatch(/across all workspaces at the default 30-minute threshold/);
    const q = sessionCount.mock.calls[0]![0] as { where: { revokedAtUtc: null; OR: unknown[]; teamId?: unknown } };
    expect(q.where.revokedAtUtc).toBeNull();
    expect(q.where.teamId).toBeUndefined();
    expect(q.where.OR).toHaveLength(2);
  });

  it("with every durable record present and nothing wrong, all thirteen rules are evaluated and quiet", async () => {
    storageCheckCount.mockResolvedValue(4);
    storageCheckFindFirst.mockResolvedValue({ checkedAtUtc: new Date() });
    storageCheckFindMany.mockResolvedValue([{ outcome: "OK", checkedAtUtc: new Date() }]);
    auditLogFindFirst.mockResolvedValue({ createdAt: new Date(), outcome: "success", metadata: { valid: true } });
    const { rules, summary } = await evaluatePlatformAlertRules();
    expect(rules.filter((r) => !r.evaluated)).toEqual([]);
    expect(summary).toMatchObject({ total: 13, evaluated: 13, notEvaluated: 0, firing: 0, allEvaluatedAndQuiet: true });
  });
});
