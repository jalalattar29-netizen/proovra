/**
 * IS AN UNRESOLVED INCIDENT A CURRENT CONDITION? (OA-46)
 *
 * "67 critical open incidents" was one number for three different things:
 *
 *   current     its source is live and still stands behind it;
 *   stale       its source is live, re-records the condition on every sweep
 *               while it holds, and has NOT re-recorded this row inside the
 *               Operations freshness window — nothing currently observes it;
 *   historical  its source has no producer any more (retired, kept only as
 *               history, or never registered), so nothing can ever observe it
 *               recovering. Only a person can close it.
 *
 * In production 35 critical incidents were current (records with no trusted
 * timestamp), 33 were stale per-workspace copies of a worker heartbeat that
 * had recovered two months earlier, and 36 came from two retired sources.
 *
 * THIS IS A READING, NOT A TRANSITION. It changes no stored state, resolves
 * nothing and hides nothing: every unresolved incident keeps its status and
 * stays listed and counted — in its own column.
 *
 * THE RULES COME FROM THE SOURCE REGISTRY, not from a per-source table here:
 *
 *   historical  `discoveryState` is RETIRED, HISTORICAL or NOT_YET_DISCOVERED
 *               (which includes a row no registered source claims).
 *   stale       the source is an AGGREGATE STATE source with PROBE_AUTO_RESOLVE
 *               — a standing fact its producer re-records once per Operations
 *               sweep while it is true — and the row's `lastSeenAtUtc` is older
 *               than `OPERATIONS_FRESHNESS_WINDOW_MS`, the existing rule for
 *               how old a sweep's picture may be before it stops counting as
 *               current.
 *   current     everything else. A PER_RECORD condition is checked by its
 *               recovery probe every sweep and closes itself when its record
 *               recovers, so while it is open it is current whatever its
 *               last-observed time; an EVENT is a thing that happened and
 *               waits for a person, so it does not go stale by ageing.
 *
 * PRA-D-06 — WHAT "CURRENT" RESTS ON FOR A RECORD-PROBED CONDITION. The list
 * showed "Current" beside a last-seen date months old, because the probe that
 * keeps it current recorded nothing when it confirmed the condition. The
 * recovery sweep now stamps `lastConfirmedAtUtc` when — and only when — its
 * probe positively observes the condition still holding (ACTIVE). A probe that
 * could not check (UNKNOWN) or found no subject never stamps it. The reading
 * states the confirmation (rule RECORD_PROBE_CONFIRMED) or that none has been
 * recorded yet (RECORD_PROBED_EACH_SWEEP). The CURRENCY is unchanged: the
 * sweep is bounded and resumable, so a confirmation older than one freshness
 * window is not evidence that nothing observes the row, and calling it stale
 * would be a second, undeclared rule.
 */

import { OPERATIONS_FRESHNESS_WINDOW_MS } from "../workspace-operations-reconciliation.js";
import { resolveConditionSource, type OperationsSourceLifecycle } from "./source-lifecycle.js";

export const INCIDENT_CURRENCIES = ["current", "stale", "historical"] as const;
export type IncidentCurrency = (typeof INCIDENT_CURRENCIES)[number];

/** A sweep-observed standing condition not re-recorded for this long is stale. */
export const INCIDENT_CURRENCY_STALE_AFTER_MS = OPERATIONS_FRESHNESS_WINDOW_MS;

export type IncidentCurrencyInput = {
  sourceId?: string | null;
  category?: string;
  fingerprint?: string;
  lastSeenAtUtc: Date | string;
  /** PRA-D-06 — the last probe confirmation, when one was recorded. */
  lastConfirmedAtUtc?: Date | string | null;
};

export type IncidentCurrencyReading = {
  currency: IncidentCurrency;
  /** Which registry fact decided it. Stable, for tests and for the payload. */
  rule:
    | "SOURCE_HAS_NO_PRODUCER"
    | "SWEEP_OBSERVED_NOT_REOBSERVED"
    | "SWEEP_OBSERVED_REOBSERVED"
    | "RECORD_PROBED_EACH_SWEEP"
    | "RECORD_PROBE_CONFIRMED"
    | "EVENT_AWAITS_DECISION"
    | "OBSERVED_BY_ITS_EMITTER";
  /** One operator-facing sentence. */
  reason: string;
};

/** True for a source whose producer re-records the condition every sweep while it holds. */
export function sourceIsSweepObservedState(lifecycle: OperationsSourceLifecycle): boolean {
  return (
    lifecycle.cardinality === "AGGREGATE" &&
    lifecycle.observationModel === "STATE" &&
    lifecycle.recoveryPolicy === "PROBE_AUTO_RESOLVE"
  );
}

export function sourceHasNoProducer(lifecycle: OperationsSourceLifecycle): boolean {
  return (
    lifecycle.discoveryState === "RETIRED" ||
    lifecycle.discoveryState === "HISTORICAL" ||
    lifecycle.discoveryState === "NOT_YET_DISCOVERED"
  );
}

export function classifyIncidentCurrency(
  row: IncidentCurrencyInput,
  nowMs: number,
): IncidentCurrencyReading {
  const { lifecycle } = resolveConditionSource({
    sourceId: row.sourceId,
    category: row.category,
    fingerprint: row.fingerprint,
  });

  if (sourceHasNoProducer(lifecycle)) {
    return {
      currency: "historical",
      rule: "SOURCE_HAS_NO_PRODUCER",
      reason:
        "Nothing produces or re-checks this condition any more, so it cannot be observed recovering. It is history until a person closes it.",
    };
  }

  if (sourceIsSweepObservedState(lifecycle)) {
    const seenMs = row.lastSeenAtUtc instanceof Date ? row.lastSeenAtUtc.getTime() : Date.parse(row.lastSeenAtUtc);
    const fresh = Number.isFinite(seenMs) && nowMs - seenMs <= INCIDENT_CURRENCY_STALE_AFTER_MS;
    return fresh
      ? {
          currency: "current",
          rule: "SWEEP_OBSERVED_REOBSERVED",
          reason: "Its source re-recorded it inside the Operations freshness window.",
        }
      : {
          currency: "stale",
          rule: "SWEEP_OBSERVED_NOT_REOBSERVED",
          reason: `Its source re-records this condition on every sweep while it holds, and has not re-recorded this one in the last ${Math.round(INCIDENT_CURRENCY_STALE_AFTER_MS / 60_000)} minutes. Nothing currently observes it.`,
        };
  }

  if (lifecycle.recoveryPolicy === "PROBE_AUTO_RESOLVE") {
    const confirmed = row.lastConfirmedAtUtc == null
      ? null
      : row.lastConfirmedAtUtc instanceof Date
        ? row.lastConfirmedAtUtc
        : new Date(row.lastConfirmedAtUtc);
    if (confirmed && Number.isFinite(confirmed.getTime())) {
      return {
        currency: "current",
        rule: "RECORD_PROBE_CONFIRMED",
        reason: `Its recovery probe last confirmed it still holds at ${confirmed.toISOString()}; it closes itself when its record recovers.`,
      };
    }
    return {
      currency: "current",
      rule: "RECORD_PROBED_EACH_SWEEP",
      reason:
        "Its recovery probe checks it every sweep and closes it when its record recovers; no probe confirmation has been recorded for it yet.",
    };
  }
  if (lifecycle.observationModel === "EVENT") {
    return {
      currency: "current",
      rule: "EVENT_AWAITS_DECISION",
      reason: "Something that happened and is waiting for a person's decision.",
    };
  }
  return {
    currency: "current",
    rule: "OBSERVED_BY_ITS_EMITTER",
    reason: "Its emitter records and clears it; it has not cleared it.",
  };
}

export type IncidentCurrencyCounts = Record<IncidentCurrency, number>;

export type IncidentCurrencySummary = {
  /** Unresolved incidents by currency. */
  total: IncidentCurrencyCounts;
  /** The same, per severity (upper-case severity word). */
  bySeverity: Record<string, IncidentCurrencyCounts>;
};

const zero = (): IncidentCurrencyCounts => ({ current: 0, stale: 0, historical: 0 });

export function summariseIncidentCurrency(
  rows: ReadonlyArray<IncidentCurrencyInput & { severity: string }>,
  nowMs: number,
): IncidentCurrencySummary {
  const out: IncidentCurrencySummary = {
    total: zero(),
    bySeverity: { CRITICAL: zero(), HIGH: zero(), WARNING: zero(), INFO: zero() },
  };
  for (const row of rows) {
    const { currency } = classifyIncidentCurrency(row, nowMs);
    const severity = String(row.severity).toUpperCase();
    out.total[currency] += 1;
    (out.bySeverity[severity] ??= zero())[currency] += 1;
  }
  return out;
}

/**
 * The headline for unresolved incidents at one or more severities, with the
 * three populations kept apart: "35 critical current, 33 critical stale;
 * 18 high historical". Severities with nothing unresolved are omitted; an
 * empty result says so.
 */
export function describeIncidentCurrency(
  summary: IncidentCurrencySummary,
  severities: ReadonlyArray<string> = ["CRITICAL", "HIGH"],
): string {
  const parts: string[] = [];
  for (const severity of severities) {
    const c = summary.bySeverity[severity.toUpperCase()];
    if (!c) continue;
    const word = severity.toLowerCase();
    const bits: string[] = [];
    if (c.current > 0) bits.push(`${c.current} ${word} current`);
    if (c.stale > 0) bits.push(`${c.stale} ${word} stale (not re-observed)`);
    if (c.historical > 0) bits.push(`${c.historical} ${word} historical (source retired)`);
    if (bits.length > 0) parts.push(bits.join(", "));
  }
  return parts.length > 0 ? parts.join("; ") : "none";
}
