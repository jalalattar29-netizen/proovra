import test from "node:test";
import assert from "node:assert/strict";

import {
  ALERT_RULE_MEASUREMENTS,
  HEALTH_SEMANTICS,
  OPERATIONAL_ALERT_THRESHOLDS,
  QUEUE_RECENT_FAILURE_WINDOW_SECONDS,
  classifyQueue,
  classifyQueueFleet,
  describeQueueReachability,
  currentHealth,
  evaluateAlertRules,
  healthTone,
  isAllClear,
  summariseAlertRules,
  toHealthSemantic,
  worstHealth,
} from "../dist/index.js";

// OA-37 / OA-45 / OA-09 — the shared semantics the API and the web both use.

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const DAY = 24 * 60 * 60 * 1000;

const reachable = (over = {}) => ({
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

test("every status word the platform emits maps to exactly one of six states", () => {
  const cases = {
    healthy: "healthy",
    HEALTHY: "healthy",
    VALUE: "healthy",
    degraded: "degraded",
    DEGRADED: "degraded",
    PARTIAL: "degraded",
    stopped: "degraded",
    critical: "failed",
    CRITICAL: "failed",
    outage: "failed",
    unavailable: "unavailable",
    UNAVAILABLE: "unavailable",
    ERROR: "unavailable",
    stale: "stale",
    STALE: "stale",
    unknown: "not_measured",
    UNKNOWN: "not_measured",
    not_connected: "not_measured",
    NOT_MEASURED: "not_measured",
    unconfigured: "not_measured",
    disabled: "not_measured",
  };
  for (const [word, expected] of Object.entries(cases)) {
    assert.equal(toHealthSemantic(word), expected, word);
  }
  assert.equal(HEALTH_SEMANTICS.length, 6);
});

test("an unrecognised or missing word is never healthy", () => {
  for (const word of ["Pro", "Photos", "limit reached", "", "green", null, undefined, 42]) {
    assert.equal(toHealthSemantic(word), "not_measured", String(word));
  }
});

test("only healthy is positive; tone comes from the state", () => {
  assert.equal(healthTone("healthy"), "positive");
  for (const s of HEALTH_SEMANTICS.filter((x) => x !== "healthy")) {
    assert.notEqual(healthTone(s), "positive", s);
  }
  assert.equal(healthTone("failed"), "negative");
  assert.equal(healthTone("not_measured"), "neutral");
});

test("green requires current evidence", () => {
  const base = { state: "healthy", maxAgeSeconds: 48 * 3600, nowMs: NOW };
  assert.equal(currentHealth({ ...base, observedAtUtc: iso(3600_000) }), "healthy");
  assert.equal(currentHealth({ ...base, observedAtUtc: iso(49 * 3600_000) }), "stale");
  assert.equal(currentHealth({ ...base, observedAtUtc: null }), "not_measured");
  assert.equal(currentHealth({ ...base, observedAtUtc: "not a date" }), "not_measured");
  // A fault is reported as the fault it was, however old.
  assert.equal(currentHealth({ ...base, state: "failed", observedAtUtc: iso(90 * DAY) }), "failed");
});

test("no state rounds down to healthy, and nothing measured is not all clear", () => {
  assert.equal(worstHealth([]), "not_measured");
  assert.equal(worstHealth(["healthy", "not_measured"]), "not_measured");
  assert.equal(worstHealth(["healthy", "stale", "degraded"]), "degraded");
  assert.equal(worstHealth(["unavailable", "failed"]), "failed");
  assert.equal(isAllClear([]), false);
  assert.equal(isAllClear(["healthy", "unavailable"]), false);
  assert.equal(isAllClear(["healthy", "not_measured"]), false);
  assert.equal(isAllClear(["healthy", "healthy"]), true);
});

test("OA-45: failures retained from weeks ago do not degrade a queue, and are dated", () => {
  // The production 'report' queue: 41 failed, June to October, nothing since.
  const c = classifyQueue(
    reachable({
      failed: 41,
      oldestFailureAtUtc: "2026-06-13T08:00:00.000Z",
      newestFailureAtUtc: "2026-10-19T08:00:00.000Z",
    }),
    NOW,
  );
  assert.equal(c.state, "healthy");
  assert.equal(c.processing, "normal");
  assert.equal(c.backlog, 0);
  assert.equal(c.retainedFailures.count, 41);
  assert.equal(c.retainedFailures.recency, "historical");
  assert.equal(c.retainedFailures.oldestFailureAtUtc, "2026-06-13T08:00:00.000Z");
  assert.equal(c.retainedFailures.newestFailureAtUtc, "2026-10-19T08:00:00.000Z");
  assert.match(c.summary, /41 retained failures/);
  assert.match(c.summary, /2026-10-19/);
  assert.match(c.summary, /not a current outage/);
});

test("OA-45: a failure inside the recent window is a current problem", () => {
  const c = classifyQueue(
    reachable({ failed: 2, oldestFailureAtUtc: iso(40 * DAY), newestFailureAtUtc: iso(10 * 60 * 1000) }),
    NOW,
  );
  assert.equal(c.state, "degraded");
  assert.equal(c.processing, "failing_now");
  assert.equal(c.retainedFailures.recency, "recent");
  // The boundary is the shared window the incident sweep also uses.
  const justOutside = classifyQueue(
    reachable({ failed: 1, newestFailureAtUtc: iso((QUEUE_RECENT_FAILURE_WINDOW_SECONDS + 5) * 1000) }),
    NOW,
  );
  assert.equal(justOutside.state, "healthy");
});

test("OA-45: failures whose time cannot be read are not assumed old", () => {
  const c = classifyQueue(reachable({ failed: 3 }), NOW);
  assert.equal(c.state, "degraded");
  assert.equal(c.retainedFailures.recency, "age_unknown");
  assert.equal(c.retainedFailures.newestFailureAgeSeconds, null);
});

test("OA-45: stalled work or an old waiting job degrades regardless of failures", () => {
  assert.equal(classifyQueue(reachable({ stalled: 1 }), NOW).processing, "stalled");
  const backed = classifyQueue(reachable({ waiting: 4, oldestWaitingAgeSeconds: 900 }), NOW);
  assert.equal(backed.state, "degraded");
  assert.equal(backed.processing, "backed_up");
  assert.equal(backed.backlog, 4);
});

test("OA-12: a queue that did not answer has no counts — not zero ones", () => {
  const down = classifyQueue({ ...reachable({ failed: 9, waiting: 9 }), reachable: false }, NOW);
  assert.equal(down.state, "failed");
  assert.equal(down.backlog, null);
  assert.equal(down.retainedFailures, null);
  const unprobed = classifyQueue({ ...reachable(), reachable: null }, NOW);
  assert.equal(unprobed.state, "not_measured");
  assert.equal(unprobed.backlog, null);
});

test("OA-45: the fleet verdict separates the four facts", () => {
  const old = classifyQueue(
    reachable({ failed: 27, oldestFailureAtUtc: "2026-08-05T00:00:00.000Z", newestFailureAtUtc: "2026-08-06T00:00:00.000Z" }),
    NOW,
  );
  const older = classifyQueue(
    reachable({ failed: 5, oldestFailureAtUtc: "2026-06-13T00:00:00.000Z", newestFailureAtUtc: "2026-06-14T00:00:00.000Z" }),
    NOW,
  );
  const clean = classifyQueue(reachable({ waiting: 2 }), NOW);
  const fleet = classifyQueueFleet([old, older, clean]);
  assert.equal(fleet.state, "healthy");
  assert.equal(fleet.reachable, 3);
  assert.equal(fleet.processingProblems, 0);
  assert.equal(fleet.backlog, 2);
  assert.equal(fleet.retainedFailures.count, 32);
  assert.equal(fleet.retainedFailures.queuesWithFailures, 2);
  assert.equal(fleet.retainedFailures.recentQueues, 0);
  assert.equal(fleet.retainedFailures.oldestFailureAtUtc, "2026-06-13T00:00:00.000Z");
  assert.equal(fleet.retainedFailures.newestFailureAtUtc, "2026-08-06T00:00:00.000Z");
  assert.match(fleet.summary, /32 retained failures on 2 queues/);
});

test("OA-12: an unreachable or unprobed fleet is never healthy and has no backlog", () => {
  const down = classifyQueue({ ...reachable(), reachable: false }, NOW);
  const unprobed = classifyQueue({ ...reachable(), reachable: null }, NOW);
  const allDown = classifyQueueFleet([down, unprobed]);
  assert.equal(allDown.state, "failed");
  assert.equal(allDown.backlog, null);
  assert.equal(allDown.retainedFailures.count, null);
  assert.equal(allDown.backlogIsPartial, true);
  const partial = classifyQueueFleet([classifyQueue(reachable(), NOW), unprobed]);
  assert.equal(partial.state, "unavailable");
  assert.equal(partial.backlogIsPartial, true);
  assert.equal(classifyQueueFleet([]).state, "not_measured");
  assert.equal(classifyQueueFleet([unprobed]).state, "not_measured");
});

test("OA-09: every rule in the catalog declares what measures it", () => {
  for (const rule of OPERATIONAL_ALERT_THRESHOLDS) {
    const m = ALERT_RULE_MEASUREMENTS[rule.id];
    assert.ok(m, `rule ${rule.id} has no declared measurement`);
    assert.ok(m.source.length > 0, rule.id);
    if (m.kind === "not_instrumented") {
      assert.ok(m.justification.length > 40, `${rule.id} needs a written justification`);
    }
  }
  // No declaration for a rule that does not exist.
  const ids = new Set(OPERATIONAL_ALERT_THRESHOLDS.map((r) => r.id));
  for (const id of Object.keys(ALERT_RULE_MEASUREMENTS)) assert.ok(ids.has(id), id);
});

test("OA-09: a rule with no reading is not evaluated — never ok", () => {
  const rules = evaluateAlertRules({});
  assert.equal(rules.length, OPERATIONAL_ALERT_THRESHOLDS.length);
  for (const r of rules) {
    assert.equal(r.status, "not_evaluated", r.id);
    assert.equal(r.evaluated, false);
    assert.equal(r.firing, false);
    assert.equal(r.observedValue, null);
    assert.ok(r.notEvaluatedReason && r.notEvaluatedReason.length > 0, r.id);
    assert.ok(r.source.length > 0, r.id);
  }
  const summary = summariseAlertRules(rules);
  assert.equal(summary.evaluated, 0);
  assert.equal(summary.firing, 0);
  // Nothing firing with nothing evaluated is NOT quiet.
  assert.equal(summary.allEvaluatedAndQuiet, false);
});

test("OA-09: an evaluated rule carries value, source and time; a reading that says 'not evaluated' stays unevaluated", () => {
  const at = "2026-12-05T12:00:00.000Z";
  const rules = evaluateAlertRules({
    critical_severity_incident_open: { evaluated: true, observedValue: 67, source: "incident table", observedAtUtc: at },
    high_severity_incident_open: { evaluated: true, observedValue: 0, source: "incident table", observedAtUtc: at },
    queue_backlog_high: { evaluated: false, source: "queue measurement", reason: "3 of 12 queues did not answer" },
    // A measured rule whose durable record is too old says so, with what is needed.
    audit_chain_drift: { evaluated: false, source: "audit-chain verification", reason: "the newest verification is older than 24 hours" },
  });
  const by = Object.fromEntries(rules.map((r) => [r.id, r]));
  assert.equal(by.critical_severity_incident_open.status, "firing");
  assert.equal(by.critical_severity_incident_open.observedValue, 67);
  assert.equal(by.critical_severity_incident_open.observedAtUtc, at);
  assert.equal(by.high_severity_incident_open.status, "ok");
  assert.equal(by.queue_backlog_high.status, "not_evaluated");
  assert.match(by.queue_backlog_high.notEvaluatedReason, /did not answer/);
  assert.equal(by.audit_chain_drift.status, "not_evaluated");
  assert.equal(by.audit_chain_drift.firing, false);
  assert.match(by.audit_chain_drift.notEvaluatedReason, /older than 24 hours/);
  const summary = summariseAlertRules(rules);
  assert.equal(summary.critical, 1);
  assert.equal(summary.firing, 1);
  assert.equal(summary.allEvaluatedAndQuiet, false);
});

test("OA-12: how many queues answered is one sentence, from one formatter", () => {
  const d = (reachable, unreachable, notProbed) =>
    describeQueueReachability({ queueCount: reachable + unreachable + notProbed, reachable, unreachable, notProbed });
  assert.equal(d(13, 0, 0), "13 of 13 queues answered");
  assert.equal(d(0, 2, 11), "None of 13 queues answered (2 probed and did not answer, 11 not probed after that)");
  assert.equal(d(0, 13, 0), "None of 13 queues answered (13 probed and did not answer)");
  assert.equal(d(11, 2, 0), "11 of 13 queues answered (2 probed and did not answer)");
  assert.equal(d(12, 0, 1), "12 of 13 queues answered (1 not probed)");
  assert.equal(d(0, 0, 0), "No queue was measured");
  // The fleet summary opens with it, whatever the shape.
  const down = classifyQueue({ ...reachable(), reachable: false }, NOW);
  const unprobed = classifyQueue({ ...reachable(), reachable: null }, NOW);
  const fleet = classifyQueueFleet([down, down, ...Array.from({ length: 11 }, () => unprobed)]);
  assert.ok(fleet.summary.startsWith(`${describeQueueReachability(fleet)}; `), fleet.summary);
  assert.doesNotMatch(fleet.summary, /queues of 13 did not answer|were not probed/);
});
