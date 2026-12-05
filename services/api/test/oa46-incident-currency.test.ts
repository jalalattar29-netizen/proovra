/**
 * OA-46 — is an unresolved incident a current condition, a stale one, or history?
 *
 * The rule is derived from the source lifecycle registry and nothing else.
 * These tests pin it against the production shapes recorded in
 * PRODUCTION-BACKLOG-DIAGNOSIS.md, and against EVERY registered source so a
 * source added later cannot fall outside the three readings.
 */
import { describe, expect, it } from "vitest";
import {
  classifyIncidentCurrency,
  describeIncidentCurrency,
  INCIDENT_CURRENCY_STALE_AFTER_MS,
  OPERATIONS_FRESHNESS_WINDOW_MS,
  OPERATIONS_SOURCE_LIFECYCLES,
  summariseIncidentCurrency,
} from "@proovra/shared-runtime";

const NOW = Date.parse("2026-12-05T12:50:00.000Z");
const at = (iso: string) => new Date(iso);

describe("OA-46 — incident currency", () => {
  it("the stale rule IS the existing Operations freshness window, not a new number", () => {
    expect(INCIDENT_CURRENCY_STALE_AFTER_MS).toBe(OPERATIONS_FRESHNESS_WINDOW_MS);
  });

  it("a per-record condition is current while open, however long ago it was last observed", () => {
    // "Trusted timestamp missing", first seen in August: still true of the record.
    const r = classifyIncidentCurrency(
      { sourceId: "evidence_integrity.tsa_failed", fingerprint: "tsa_failure:abc", lastSeenAtUtc: at("2026-08-25T00:00:00Z") },
      NOW,
    );
    expect(r.currency).toBe("current");
    expect(r.rule).toBe("RECORD_PROBED_EACH_SWEEP");
    // Report generation failed in September: applicable until the output exists.
    expect(
      classifyIncidentCurrency(
        { sourceId: "pipeline.report_generation_failed", fingerprint: "x", lastSeenAtUtc: at("2026-09-20T00:00:00Z") },
        NOW,
      ).currency,
    ).toBe("current");
  });

  it("a workspace copy of the worker heartbeat last observed two months ago is STALE", () => {
    const r = classifyIncidentCurrency(
      {
        sourceId: "platform.worker_heartbeat_stale",
        fingerprint: "dashboard:worker:heartbeat_stale:team-1",
        lastSeenAtUtc: at("2026-10-01T00:00:00Z"),
      },
      NOW,
    );
    expect(r.currency).toBe("stale");
    expect(r.rule).toBe("SWEEP_OBSERVED_NOT_REOBSERVED");
    // The same row written before `source_id` existed: claimed by its fingerprint.
    expect(
      classifyIncidentCurrency(
        { sourceId: null, fingerprint: "dashboard:worker:heartbeat_stale:team-1", lastSeenAtUtc: at("2026-10-01T00:00:00Z") },
        NOW,
      ).currency,
    ).toBe("stale");
  });

  it("the same sweep-observed condition re-recorded inside the window is CURRENT", () => {
    const inside = new Date(NOW - INCIDENT_CURRENCY_STALE_AFTER_MS + 1000);
    const outside = new Date(NOW - INCIDENT_CURRENCY_STALE_AFTER_MS - 1000);
    const base = { sourceId: "platform.worker_heartbeat_stale", fingerprint: "platform:worker_heartbeat_stale" };
    expect(classifyIncidentCurrency({ ...base, lastSeenAtUtc: inside }, NOW).currency).toBe("current");
    expect(classifyIncidentCurrency({ ...base, lastSeenAtUtc: outside }, NOW).currency).toBe("stale");
  });

  it("a retired source is HISTORICAL even when it was 'observed' a second ago", () => {
    for (const row of [
      { sourceId: "platform.telemetry_stale", fingerprint: "dashboard:telemetry:queue_stale:t" },
      { sourceId: "queue.retry_storm", fingerprint: "dashboard:reliability:retry_storms:t" },
      // Legacy rows with no source id are claimed by their fingerprint prefix.
      { sourceId: null, fingerprint: "dashboard:telemetry:queue_stale:t" },
      { sourceId: null, fingerprint: "dashboard:reliability:retry_storms:t" },
    ]) {
      const r = classifyIncidentCurrency({ ...row, lastSeenAtUtc: new Date(NOW - 1000) }, NOW);
      expect(r.currency, JSON.stringify(row)).toBe("historical");
      expect(r.rule).toBe("SOURCE_HAS_NO_PRODUCER");
    }
  });

  it("a row no registered source claims is HISTORICAL: nothing can observe it recovering", () => {
    expect(
      classifyIncidentCurrency({ sourceId: null, fingerprint: "nobody:knows:this", lastSeenAtUtc: new Date(NOW) }, NOW).currency,
    ).toBe("historical");
  });

  it("an event waiting for an operator's decision does not go stale by ageing", () => {
    const r = classifyIncidentCurrency(
      { sourceId: "governance.retention_unverified", fingerprint: "x", lastSeenAtUtc: at("2026-10-15T00:00:00Z") },
      NOW,
    );
    expect(r.currency).toBe("current");
    expect(r.rule).toBe("EVENT_AWAITS_DECISION");
  });

  it("every registered source reads as exactly one currency, decided by registry facts", () => {
    const old = new Date(NOW - 90 * 24 * 60 * 60 * 1000);
    for (const s of OPERATIONS_SOURCE_LIFECYCLES) {
      const r = classifyIncidentCurrency({ sourceId: s.sourceId, fingerprint: "probe", lastSeenAtUtc: old }, NOW);
      const noProducer = ["RETIRED", "HISTORICAL", "NOT_YET_DISCOVERED"].includes(s.discoveryState);
      const sweepObserved =
        s.cardinality === "AGGREGATE" && s.observationModel === "STATE" && s.recoveryPolicy === "PROBE_AUTO_RESOLVE";
      expect(r.currency, s.sourceId).toBe(noProducer ? "historical" : sweepObserved ? "stale" : "current");
      // A source with no producer never has a producer listed, and vice versa for retired ones.
      if (s.discoveryState === "RETIRED") expect(s.producers, s.sourceId).toEqual([]);
    }
  });

  it("the summary and the headline keep the three populations apart and add up", () => {
    const rows = [
      ...Array.from({ length: 35 }, (_, i) => ({ severity: "CRITICAL", sourceId: "evidence_integrity.tsa_failed", fingerprint: `tsa_failure:${i}`, lastSeenAtUtc: new Date(NOW) })),
      ...Array.from({ length: 33 }, (_, i) => ({ severity: "CRITICAL", sourceId: "platform.worker_heartbeat_stale", fingerprint: `dashboard:worker:heartbeat_stale:${i}`, lastSeenAtUtc: at("2026-10-01T00:00:00Z") })),
      ...Array.from({ length: 18 }, (_, i) => ({ severity: "HIGH", sourceId: "platform.telemetry_stale", fingerprint: `dashboard:telemetry:queue_stale:${i}`, lastSeenAtUtc: at("2026-10-09T00:00:00Z") })),
      ...Array.from({ length: 12 }, (_, i) => ({ severity: "HIGH", sourceId: "pipeline.report_generation_failed", fingerprint: `r:${i}`, lastSeenAtUtc: at("2026-09-20T00:00:00Z") })),
      ...Array.from({ length: 18 }, (_, i) => ({ severity: "WARNING", sourceId: "queue.retry_storm", fingerprint: `dashboard:reliability:retry_storms:${i}`, lastSeenAtUtc: at("2026-10-09T00:00:00Z") })),
    ];
    const s = summariseIncidentCurrency(rows, NOW);
    expect(s.bySeverity.CRITICAL).toEqual({ current: 35, stale: 33, historical: 0 });
    expect(s.bySeverity.HIGH).toEqual({ current: 12, stale: 0, historical: 18 });
    expect(s.bySeverity.WARNING).toEqual({ current: 0, stale: 0, historical: 18 });
    expect(s.total.current + s.total.stale + s.total.historical).toBe(rows.length);
    expect(describeIncidentCurrency(s)).toBe(
      "35 critical current, 33 critical stale (not re-observed); 12 high current, 18 high historical (source retired)",
    );
    expect(describeIncidentCurrency(summariseIncidentCurrency([], NOW))).toBe("none");
  });
});
