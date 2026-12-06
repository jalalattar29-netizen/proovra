/**
 * PRA-D-04 / PRA-D-06 (post-release audit, 2026-12-06) — unit level.
 *
 * D-04: production had 35 open "Trusted timestamp missing" incidents for two
 * populations — 31 records stored FAILED with an EMPTY-STRING token (no token)
 * and 4 with a real kept token never validated. Each stored-failed timestamp
 * fact is now its own condition class, read through `resolveTsaProofStatus`:
 * no token (null or '') / pending / kept-not-validated / validation failed /
 * validated.
 *
 * D-06: a record-probed condition's "current" reading states the last probe
 * confirmation, and only a confirmation (never a failed or skipped probe).
 */
import { describe, expect, it } from "vitest";
import {
  renderConditionMessage,
  TSA_VALIDATION_FAILED_CODE_LIST,
} from "@proovra/shared";
import { classifyIncidentCurrency } from "@proovra/shared-runtime";

import {
  INTEGRITY_CLASSES,
  currentTsaClassOf,
  hasRecovered,
  isCurrentlyFailing,
  parseIntegrityFingerprint,
  tsaIntegrityClassOf,
  tsaTokenKept,
} from "../src/services/operations/evidence-integrity-conditions.service.js";
import { entryForIncident } from "../src/services/operations/remediation-registry.js";
import { isTsaValidationFailure } from "../src/services/admin/evidence-health-cohorts.service.js";

const REFUSED = TSA_VALIDATION_FAILED_CODE_LIST[0];
const TOKEN = "dG9rZW4=";

type Shape = {
  name: string;
  tsaStatus: string | null;
  tsaTokenBase64: string | null;
  tsaFailureCode: string | null;
  tsaValidatedAtUtc: Date | null;
  expected: ReturnType<typeof tsaIntegrityClassOf>;
};

const SHAPES: Shape[] = [
  { name: "never requested", tsaStatus: null, tsaTokenBase64: null, tsaFailureCode: null, tsaValidatedAtUtc: null, expected: null },
  { name: "pending", tsaStatus: "PENDING", tsaTokenBase64: null, tsaFailureCode: null, tsaValidatedAtUtc: null, expected: null },
  { name: "validated", tsaStatus: "STAMPED", tsaTokenBase64: TOKEN, tsaFailureCode: null, tsaValidatedAtUtc: new Date(), expected: null },
  // A legacy token recorded STAMPED before validation existed: not validated,
  // never stored as a failure, never a condition.
  { name: "legacy stamped, not validated", tsaStatus: "STAMPED", tsaTokenBase64: TOKEN, tsaFailureCode: null, tsaValidatedAtUtc: null, expected: null },
  { name: "FAILED, null token", tsaStatus: "FAILED", tsaTokenBase64: null, tsaFailureCode: "tsa_provider_unreachable", tsaValidatedAtUtc: null, expected: "tsa_failure" },
  // THE PRODUCTION SHAPE: an empty-string token is NO token.
  { name: "FAILED, empty-string token", tsaStatus: "FAILED", tsaTokenBase64: "", tsaFailureCode: null, tsaValidatedAtUtc: null, expected: "tsa_failure" },
  { name: "FAILED, empty-string token, refusal code", tsaStatus: "FAILED", tsaTokenBase64: "", tsaFailureCode: REFUSED, tsaValidatedAtUtc: null, expected: "tsa_failure" },
  { name: "UNAVAILABLE", tsaStatus: "UNAVAILABLE", tsaTokenBase64: null, tsaFailureCode: null, tsaValidatedAtUtc: null, expected: "tsa_failure" },
  // THE OTHER PRODUCTION SHAPE: a real kept token never validated.
  { name: "FAILED, kept token, no code", tsaStatus: "FAILED", tsaTokenBase64: TOKEN, tsaFailureCode: null, tsaValidatedAtUtc: null, expected: "tsa_not_validated" },
  { name: "FAILED, kept token, no trust anchor", tsaStatus: "FAILED", tsaTokenBase64: TOKEN, tsaFailureCode: "tsa_trust_anchor_not_configured", tsaValidatedAtUtc: null, expected: "tsa_not_validated" },
  { name: "FAILED, kept token, refused", tsaStatus: "FAILED", tsaTokenBase64: TOKEN, tsaFailureCode: REFUSED, tsaValidatedAtUtc: null, expected: "tsa_validation_failed" },
];

const classRowOf = (s: Shape) => ({
  tsaStatus: s.tsaStatus,
  tsaValidatedAtUtc: s.tsaValidatedAtUtc,
  tsaFailureCode: s.tsaFailureCode,
  tsaTokenKept: tsaTokenKept(s.tsaTokenBase64),
});

describe("PRA-D-04 — one timestamp class per stored fact", () => {
  for (const s of SHAPES) {
    it(`${s.name} → ${s.expected ?? "no condition"}`, () => {
      expect(tsaIntegrityClassOf(classRowOf(s))).toBe(s.expected);
      expect(currentTsaClassOf(s)).toBe(s.expected);
    });
  }

  it("a record is in at most one TSA class, and isCurrentlyFailing agrees with the class", () => {
    for (const s of SHAPES) {
      const row = { ...classRowOf(s), otsStatus: null, otsProofBase64: null, otsHash: null, fingerprintHash: null, otsCalendar: null, otsUpgradedAtUtc: null, otsAnchoredAtUtc: null };
      const held = INTEGRITY_CLASSES.filter((c) => c.startsWith("tsa_") && isCurrentlyFailing(row as never, c));
      expect(held, s.name).toEqual(s.expected ? [s.expected] : []);
    }
  });

  it("an empty string is never a kept token", () => {
    expect(tsaTokenKept("")).toBe(false);
    expect(tsaTokenKept(null)).toBe(false);
    expect(tsaTokenKept(undefined)).toBe(false);
    expect(tsaTokenKept(TOKEN)).toBe(true);
    // The Evidence-ops "validation failures" row reading agrees.
    expect(isTsaValidationFailure({ tsaStatus: "FAILED", tsaTokenBase64: "", tsaFailureCode: REFUSED })).toBe(false);
    expect(isTsaValidationFailure({ tsaStatus: "FAILED", tsaTokenBase64: TOKEN, tsaFailureCode: REFUSED })).toBe(true);
  });

  it("every TSA class recovers only when the timestamp is validated", () => {
    for (const c of ["tsa_failure", "tsa_not_validated", "tsa_validation_failed"] as const) {
      expect(hasRecovered({ tsaStatus: "FAILED", tsaValidatedAtUtc: null } as never, c)).toBe(false);
      expect(hasRecovered({ tsaStatus: "PENDING", tsaValidatedAtUtc: null } as never, c)).toBe(false);
      expect(hasRecovered({ tsaStatus: "STAMPED", tsaValidatedAtUtc: null } as never, c)).toBe(false);
      expect(hasRecovered({ tsaStatus: "STAMPED", tsaValidatedAtUtc: new Date() } as never, c)).toBe(true);
    }
  });

  it("the fingerprints parse back, and every class has the no-safe-remediation entry", () => {
    const id = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
    for (const c of ["tsa_failure", "tsa_not_validated", "tsa_validation_failed"] as const) {
      expect(parseIntegrityFingerprint(`${c}:${id}`)).toEqual({ integrityClass: c, evidenceId: id });
      const entry = entryForIncident({ sourceId: "evidence_integrity.tsa_failed", category: "EVIDENCE_INTEGRITY", fingerprint: `${c}:${id}` });
      expect(entry?.disposition, c).toBe("NO_SAFE_REMEDIATION_AUTHORITY");
    }
  });

  it("each class has its own title; only the no-token class says 'missing'", () => {
    const params = { recordTitle: "Roof", recordRef: "9f1d2c3b", failureClass: "UNKNOWN" };
    const missing = renderConditionMessage("en", "ops.evidence_integrity.tsa_failed", params)!;
    const kept = renderConditionMessage("en", "ops.evidence_integrity.tsa_not_validated", params)!;
    const refused = renderConditionMessage("en", "ops.evidence_integrity.tsa_validation_failed", params)!;
    expect(missing.title).toBe('Trusted timestamp missing for "Roof"');
    expect(kept.title).toBe('Timestamp kept, not validated for "Roof"');
    expect(refused.title).toBe('Trusted timestamp validation failed for "Roof"');
    expect(kept.title).not.toMatch(/missing/i);
    expect(kept.summary).not.toMatch(/no trusted timestamp/i);
    expect(refused.title).not.toMatch(/missing/i);
  });
});

describe("PRA-D-06 — a record-probed condition states its last confirmation", () => {
  const NOW = Date.parse("2026-12-06T12:00:00Z");
  const row = {
    sourceId: "evidence_integrity.tsa_failed",
    category: "EVIDENCE_INTEGRITY",
    fingerprint: "tsa_failure:aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
    lastSeenAtUtc: new Date("2026-09-01T00:00:00Z"),
  };

  it("with a recorded confirmation: current, and the reason names when", () => {
    const r = classifyIncidentCurrency({ ...row, lastConfirmedAtUtc: new Date("2026-12-06T11:55:00Z") }, NOW);
    expect(r.currency).toBe("current");
    expect(r.rule).toBe("RECORD_PROBE_CONFIRMED");
    expect(r.reason).toContain("2026-12-06T11:55:00.000Z");
  });

  it("without one: current as before, and the reason says none is recorded yet", () => {
    for (const lastConfirmedAtUtc of [null, undefined, "not a date"]) {
      const r = classifyIncidentCurrency({ ...row, lastConfirmedAtUtc }, NOW);
      expect(r.currency).toBe("current");
      expect(r.rule).toBe("RECORD_PROBED_EACH_SWEEP");
      expect(r.reason).toMatch(/no probe confirmation has been recorded/);
    }
  });

  it("an aggregate sweep-observed source is unaffected by a confirmation", () => {
    const r = classifyIncidentCurrency(
      {
        sourceId: "platform.worker_heartbeat_stale",
        category: "WORKER",
        fingerprint: "dashboard:worker:heartbeat_stale:t",
        lastSeenAtUtc: new Date(NOW - 24 * 60 * 60 * 1000),
        lastConfirmedAtUtc: new Date(NOW),
      },
      NOW,
    );
    expect(r.currency).toBe("stale");
  });
});
