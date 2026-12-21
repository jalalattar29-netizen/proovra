"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

/**
 * StructuredSnapshot — the structured renderer for nested comparison payloads,
 * `trustDecisionSnapshot` above all.
 *
 * The comparison card used to render every value through a `renderValue` whose
 * last line was `JSON.stringify(value)`. A nested object therefore arrived as
 * one uninterrupted symbolic wall, and an object nested inside THAT arrived as
 * `[object Object]`. The data was right; only its presentation was unusable.
 *
 * Nothing is dropped or truncated here. Every key still renders — as a
 * labelled fact, a bounded section or a list — and the complete payload stays
 * reachable verbatim under `View raw snapshot`.
 *
 * This is the ONLY structured/diff renderer on the comparison surface; the
 * group cards, the nested sections and the raw disclosure all come from here
 * rather than from a parallel implementation.
 */

import { useMemo, useState } from "react";
import { findForbiddenCustomerClaims, readStoredTrustDecision } from "@proovra/shared";

/** Which side of a comparison a value fell on. */
export type ChangeKind = "added" | "removed" | "changed" | "unchanged";

/** `fileSha256` -> `File SHA256`; `generatedAtUtc` -> `Generated at UTC`. */
export function humaniseKey(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!spaced) return key;
  // Known acronyms stay upper-cased rather than being title-cased into noise.
  const ACRONYM = /^(utc|id|ids|url|uri|sha|sha256|tsa|ots|ai|pdf|json|mime|api)$/i;
  return spaced
    .split(/\s+/)
    .map((word, index) => {
      if (ACRONYM.test(word)) return word.toUpperCase();
      return index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word.toLowerCase();
    })
    .join(" ");
}

/**
 * Values that must read left-to-right whatever the surrounding direction.
 * A hash, an identifier or an ISO timestamp is not prose and is unreadable
 * once the bidi algorithm reorders it.
 */
const LTR_KEY = /(hash|sha|digest|id$|ids$|utc|time|date|version|token|key|uuid|url|uri)/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Keys a stored trust-decision snapshot written before 2026-10-08 may still
 * carry: a numeric score, weighted points, an overall verdict, a reliance or
 * confidence level and the old signal tallies. PROOVRA no longer states any
 * of them, so they are never rendered — not as a fact, a diff or raw JSON.
 */
const RETIRED_TRUST_CLAIM_KEYS = new Set([
  "score",
  "scoreLabel",
  "maxScore",
  "points",
  "maxPoints",
  "verdict",
  "verdictLabel",
  "shortLabel",
  "relianceLevel",
  "confidenceLabel",
  "degradedButUsable",
  "passedSignals",
  "degradedSignals",
  "failedSignals",
  "primaryReason",
  "narrative",
]);

/**
 * The payload with every retired trust claim removed. A trust-decision
 * snapshot (an object with a `signals` list) has its summary restated through
 * readStoredTrustDecision — the bounded, score-free sentence — and any string
 * that still carries a forbidden claim ("96/100", "Strongly verified", …) is
 * dropped rather than shown.
 */
export function withoutRetiredTrustClaims(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutRetiredTrustClaims);
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (RETIRED_TRUST_CLAIM_KEYS.has(key)) continue;
    if (typeof item === "string" && findForbiddenCustomerClaims(item).length > 0) continue;
    out[key] = withoutRetiredTrustClaims(item);
  }
  if (Array.isArray(value.signals) && typeof value.summary === "string") {
    const decision = readStoredTrustDecision(value);
    if (decision) out.summary = decision.summary;
  }
  return out;
}

/**
 * Structural comparison.
 *
 * Objects are compared KEY BY KEY and arrays element by element, so a payload
 * serialised with its keys in a different order is NOT reported as changed —
 * which comparing formatted strings would do.
 */
export function compareValues(a: unknown, b: unknown): ChangeKind {
  // `a` is what this artifact recorded, `b` what the counterpart recorded:
  // a field only this artifact carries was ADDED, one only the counterpart
  // carries was REMOVED.
  if (a !== undefined && b === undefined) return "added";
  if (a === undefined && b !== undefined) return "removed";
  if (isPlainObject(a) && isPlainObject(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (compareValues(a[key], b[key]) !== "unchanged") return "changed";
    }
    return "unchanged";
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return "changed";
    for (let index = 0; index < a.length; index += 1) {
      if (compareValues(a[index], b[index]) !== "unchanged") return "changed";
    }
    return "unchanged";
  }
  return Object.is(a, b) ? "unchanged" : "changed";
}

const MARK_LABEL: Record<Exclude<ChangeKind, "unchanged">, string> = {
  added: "Added",
  removed: "Removed",
  changed: "Changed",
};

/** Text AND tone — a difference is never signalled by colour alone. */
function ChangeMark({ kind }: { kind: ChangeKind | undefined }) {
  const expansionCopy = useExpansionCopy();
  if (!kind || kind === "unchanged") return null;
  return (
    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="snap-mark" data-snap-mark={kind}>
      {expansionCopy.text(MARK_LABEL[kind])}
    </span>
  );
}

/** Renders a scalar exactly as recorded; a missing value is stated, never invented. */
function formatScalar(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Not recorded";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

/** One label/value row. */
function Fact({
  name,
  value,
  change,
}: {
  name: string;
  value: unknown;
  change?: ChangeKind;
}) {
  const expansionCopy = useExpansionCopy();
  const ltr = LTR_KEY.test(name);
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="snap-fact"
      data-snap-change={change && change !== "unchanged" ? change : undefined}
    >
      <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="snap-fact__label">{expansionCopy.text(humaniseKey(name))}</dt>
      <dd className="snap-fact__value" dir={ltr ? "ltr" : undefined} data-snap-ltr={ltr || undefined}>
        <span className="snap-fact__text">{formatScalar(value)}</span>
        <ChangeMark kind={change} />
      </dd>
    </div>
  );
}

function Node({
  name,
  value,
  other,
  change,
  depth,
}: {
  name: string;
  value: unknown;
  other: unknown;
  /** Decided by the parent, which knows whether a counterpart exists at all. */
  change?: ChangeKind;
  depth: number;
}) {
  const expansionCopy = useExpansionCopy();
  const mark = change && change !== "unchanged" ? change : undefined;

  if (Array.isArray(value)) {
    // An array of objects becomes a list of bounded sections; an array of
    // scalars becomes a plain list. Neither becomes `[object Object]`.
    const counterpart = Array.isArray(other) ? other : undefined;
    return (
      <section className="snap-section" data-snap-change={mark}>
        <h4 className="snap-section__title">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="snap-section__name">{expansionCopy.text(humaniseKey(name))}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="snap-section__count">
            {value.length} {expansionCopy.text(value.length === 1 ? "entry" : "entries")}
          </span>
          <ChangeMark kind={change} />
        </h4>
        {expansionCopy.text(value.length === 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="snap-empty">{expansionCopy.text("Not recorded")}</p>
        ) : (
          <ol className="snap-list">
            {expansionCopy.text(value.map((item, index) => (
              <li key={index} className="snap-list__item">
                {expansionCopy.text(isPlainObject(item) ? (
                  <SnapshotBody
                    data={item}
                    other={
                      counterpart && isPlainObject(counterpart[index])
                        ? (counterpart[index] as Record<string, unknown>)
                        : undefined
                    }
                    strict={Boolean(counterpart)}
                    depth={depth + 1}
                  />
                ) : (
                  <span className="snap-fact__text">{formatScalar(item)}</span>
                ))}
              </li>
            )))}
          </ol>
        ))}
      </section>
    );
  }

  if (isPlainObject(value)) {
    return (
      <section className="snap-section" data-snap-change={mark}>
        <h4 className="snap-section__title">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="snap-section__name">{expansionCopy.text(humaniseKey(name))}</span>
          <ChangeMark kind={change} />
        </h4>
        <SnapshotBody
          data={value}
          other={isPlainObject(other) ? other : undefined}
          strict={isPlainObject(other)}
          depth={depth + 1}
        />
      </section>
    );
  }

  return <Fact name={name} value={value} change={change} />;
}

function SnapshotBody({
  data,
  other,
  strict,
  depth,
}: {
  data: Record<string, unknown>;
  other?: Record<string, unknown>;
  /**
   * `strict` means `other` is a COMPLETE counterpart of `data`, so a key on
   * one side only is genuinely added or removed. When false, `other` carries
   * only the fields that have an equivalent worth aligning, and every other
   * key stays unmarked rather than being reported as a difference that does
   * not exist.
   */
  strict: boolean;
  depth: number;
}) {
  const expansionCopy = useExpansionCopy();
  const entries = Object.entries(data);
  // Scalars first as a facts grid, then nested structures — so the readable
  // summary is not pushed below a long list.
  const scalars = entries.filter(([, value]) => !isPlainObject(value) && !Array.isArray(value));
  const nested = entries.filter(([, value]) => isPlainObject(value) || Array.isArray(value));
  const absent = other ? Object.keys(other).filter((key) => !(key in data)) : [];
  const comparable = (key: string) => Boolean(other && (strict || key in other));

  const absentScalars = absent.filter(
    (key) => !isPlainObject(other?.[key]) && !Array.isArray(other?.[key]),
  );
  const absentNested = absent.filter(
    (key) => isPlainObject(other?.[key]) || Array.isArray(other?.[key]),
  );

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="snap-body" data-snap-depth={depth}>
      {expansionCopy.text(scalars.length > 0 || absentScalars.length > 0 ? (
        <dl className="snap-facts">
          {expansionCopy.text(scalars.map(([key, value]) => (
            <Fact
              key={key}
              name={key}
              value={value}
              change={comparable(key) ? compareValues(value, other?.[key]) : undefined}
            />
          )))}
          {expansionCopy.text(absentScalars.map((key) => (
            <Fact key={`absent-${key}`} name={key} value={other?.[key]} change="removed" />
          )))}
        </dl>
      ) : null)}
      {expansionCopy.text(nested.map(([key, value]) => (
        <Node
          key={key}
          name={key}
          value={value}
          other={other?.[key]}
          change={comparable(key) ? compareValues(value, other?.[key]) : undefined}
          depth={depth}
        />
      )))}
      {/* Present on the counterpart and absent here: shown so the difference
          is visible, with the counterpart's own content. */}
      {expansionCopy.text(absentNested.map((key) => (
        <Node
          key={`absent-${key}`}
          name={key}
          value={other?.[key]}
          other={undefined}
          change="removed"
          depth={depth}
        />
      )))}
    </div>
  );
}

/**
 * The complete payload, verbatim, behind a disclosure. Full fidelity is kept:
 * the structured view above is a presentation, never a replacement.
 */
function RawSnapshot({ data }: { data: unknown }) {
  const expansionCopy = useExpansionCopy();
  const json = useMemo(() => JSON.stringify(data, null, 2), [data]);
  const [copied, setCopied] = useState(false);

  return (
    <details data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="snap-raw" data-snapshot-raw>
      <summary className="evd-disclosure-summary">{expansionCopy.text("View raw snapshot")}</summary>
      <div className="snap-raw__body">
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action snap-raw__copy"
          data-snapshot-copy
          onClick={() => {
            void navigator.clipboard?.writeText(json).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              },
              () => setCopied(false),
            );
          }}
        >
          {expansionCopy.text(copied ? "Copied" : "Copy JSON")}
        </button>
        {/* Bounded region: the raw payload scrolls inside its own box instead
            of stretching the card to whatever length the backend sent. */}
        <pre className="snap-raw__pre" dir="ltr">
          <code>{json}</code>
        </pre>
      </div>
    </details>
  );
}

export function StructuredSnapshot({
  name,
  data: rawData,
  compareWith,
  compareLabel,
}: {
  /** Identifies this snapshot for tests and styling hooks. */
  name: string;
  data: unknown;
  /**
   * The equivalent fields recorded by the other artifact. Only the keys it
   * carries are aligned and marked; everything else renders unmarked.
   */
  compareWith?: Record<string, unknown>;
  /** Names the artifact `compareWith` came from, for the legend. */
  compareLabel?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const shown = useMemo(() => withoutRetiredTrustClaims(rawData), [rawData]);
  const counterpart = useMemo(
    () => (compareWith ? (withoutRetiredTrustClaims(compareWith) as Record<string, unknown>) : undefined),
    [compareWith],
  );
  const data = shown;
  if (data === null || data === undefined) {
    return <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="snap-empty">{expansionCopy.text("Not recorded")}</p>;
  }
  if (!isPlainObject(data)) {
    return (
      <dl className="snap-facts">
        <Fact name={name} value={data} />
      </dl>
    );
  }
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="snap" data-structured-snapshot={name}>
      {expansionCopy.text(counterpart && compareLabel ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="snap-legend" data-snapshot-legend>{expansionCopy.text("Marked fields differ from ")}{compareLabel}{expansionCopy.text(". Unmarked fields match, or have no equivalent to compare.")}</p>
      ) : null)}
      <SnapshotBody data={data} other={counterpart} strict={false} depth={0} />
      <RawSnapshot data={data} />
    </div>
  );
}
