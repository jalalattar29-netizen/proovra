"use client";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";

/**
 * T-082 (stage D) — CODING ON THE SHARED REVIEW PAGE (and in its focus mode).
 *
 * The Review page could bind a schema but not code: only the Reviewer
 * Workspace coded. This section is the one coding surface: the binding control
 * (`CodingSchemaBindingPanel`) and, once a published schema is bound, the
 * coding fields (`CodingPanel`) reading and writing the existing routes:
 *
 *   GET  /v1/reviewer/work/:id/coding     binding, values, otherSchemaValues,
 *                                         coverage, writable
 *   GET  /v1/coding/schemas/:schemaId     the fields
 *   POST /v1/reviewer/work/:id/code       one value, or { fieldId, clear: true }
 *
 * Review remediation §6 (2026-11-27):
 *   * `writable` decides whether the fields are editable; when not, they are
 *     read-only with the reason (closed review, no permission).
 *   * A bind re-reads the coding at once (`onBound`), so the fields appear
 *     without a reload (F-19).
 *   * Only the bound schema's values are current; values coded against an
 *     earlier schema are listed, collapsed, as not current (F-26).
 *   * A failed load says so, with Retry (it used to be silent).
 *
 * Review remediation A/C (2026-11-27):
 *   * Every write/clear carries the field revision it is based on; a stale
 *     change (another tab, another reviewer) is refused by the server with
 *     "CODING_VALUE_CONFLICT" and shown in plain words, the draft kept.
 *   * The panel is keyed by workspace + review + bound schema, and a read
 *     only lands for the context it was made for, so switching review,
 *     workspace or schema never sends an edit to the wrong one.
 *
 * Team review experience (2026-12-01, diagnosis D-2 / D-3):
 *   * A failed REFRESH (the read after a save, a Reload, a page refresh) never
 *     unmounts a panel that is already shown: the drafts, the save states and
 *     the decision-boundary registration stay; a "Could not refresh" line
 *     offers Retry. Only a first load that fails shows the load failure.
 *   * A schema change made elsewhere (another tab, another reviewer) while the
 *     reviewer has unsaved entries is NOT applied silently: the current panel
 *     stays with the entries visible, and a notice names the new schema and
 *     lets the reviewer switch when ready. With nothing unsaved the new schema
 *     is shown at once, and the change is said.
 *
 * A coded value is the reviewer's assessment, never the decision.
 */

import { reviewerDenialMessage } from "@proovra/shared";
import { useCallback, useEffect, useRef, useState } from "react";

import { apiFetch, type ApiError } from "../../lib/api";
import {
  clearCodingValue,
  fetchSchema,
  writeCodingValue,
  type CodingClearResult,
  type CodingFieldRow,
  type CodingValueRow,
  type CodingWriteResult,
} from "../../lib/reviewer-workspace/reviewer-api";
import {
  CODING_CONFLICT_MESSAGE,
  CodingPanel,
  codingReadSettled,
  codingReadStarted,
  formatCodingValue,
  type CodingWritable,
  type CodingWriteOutcome,
} from "../reviewer-workspace/CodingPanel";
import { CodingSchemaBindingPanel } from "../../app/(app)/reviewer-ops/components/CodingSchemaBindingPanel";

export type OtherSchemaCodingValue = {
  id: string;
  fieldId: string;
  value: Record<string, unknown>;
  updatedAt: string;
  schemaId: string;
  schemaLabel: string | null;
  schemaVersion: number;
  fieldLabel: string;
  fieldType: string;
};

type ReadyLoad = Extract<CodingLoad, { kind: "ready" }>;
type UnboundLoad = Extract<CodingLoad, { kind: "unbound" }>;

type CodingLoad =
  | { kind: "loading" }
  | { kind: "unbound"; otherSchemaValues: OtherSchemaCodingValue[] }
  | {
      kind: "ready";
      /** `teamId:workflowId` the read was made for. */
      context: string;
      schemaId: string;
      revisions: Record<string, number> | undefined;
      schemaLabel: string;
      fields: CodingFieldRow[];
      values: CodingValueRow[];
      otherSchemaValues: OtherSchemaCodingValue[];
      unfulfilled: Set<string>;
      writable: CodingWritable;
    }
  | { kind: "failed" }
  /**
   * The server refused the read for this viewer (plan or permission). It is
   * not a load failure: Retry would only be refused again. The schema card
   * above states the reason.
   */
  | { kind: "refused" };

/** A 403 refusal is a plan or permission answer, not a transient failure. */
function isRefusal(err: unknown): boolean {
  // ApiError carries statusCode; a lost answer is status 0 (NETWORK_ERROR).
  return typeof err === "object" && err !== null && (err as Partial<ApiError>).statusCode === 403;
}

type CodingRead = {
  schemaBinding?: { id: string; label: string } | null;
  values?: CodingValueRow[];
  otherSchemaValues?: OtherSchemaCodingValue[];
  coverage?: { unfulfilledFieldIds?: string[] };
  writable?: CodingWritable;
  /** Review remediation A — field revisions (absent on an older API). */
  revisions?: Record<string, number>;
};

function outcomeFromDenial(denial: string): CodingWriteOutcome {
  if (denial === "NETWORK_ERROR") return { ok: false, kind: "network", message: "" };
  return { ok: false, kind: "refused", message: reviewerDenialMessage(denial) };
}

/** A write/clear answer as the panel's outcome (review remediation A). */
function outcomeOf(res: CodingWriteResult | CodingClearResult): CodingWriteOutcome {
  if (res.ok) return typeof res.revision === "number" ? { ok: true, revision: res.revision } : { ok: true };
  if (res.denial === "CODING_VALUE_CONFLICT") {
    const current = "current" in res ? res.current : null;
    return { ok: false, kind: "conflict", message: CODING_CONFLICT_MESSAGE, ...(current ? { current } : {}) };
  }
  return outcomeFromDenial(res.denial);
}

/** D-3 — what a schema change made elsewhere is called. */
function schemaChangeText(next: ReadyLoad | UnboundLoad): string {
  return next.kind === "unbound"
    ? "The template was removed from this review in another tab or by another reviewer."
    : `This review's template was changed to ${next.schemaLabel} in another tab or by another reviewer.`;
}

export function ReviewCodingSection({
  teamId,
  workflowId,
  refreshKey = 0,
  onUnsavedChange,
}: {
  teamId: string;
  workflowId: string;
  refreshKey?: number;
  /** Review remediation F-16 — lets the page warn before an in-app navigation. */
  onUnsavedChange?: (hasUnsaved: boolean) => void;
}) {
  const closureCopy = useClosureCopy();
  const [load, setLoadState] = useState<CodingLoad>({ kind: "loading" });
  // 2026-12-02 — a reader's own "hide the assessment" choice, remembered per review in this
  // browser only (a convenience; never stored on the review, never unbinds the template).
  const hiddenKey = `proovra:review-assessment-hidden:${workflowId}`;
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    try {
      setHidden(window.localStorage.getItem(hiddenKey) === "1");
    } catch {
      /* storage unavailable: shown */
    }
  }, [hiddenKey]);
  const setHiddenPersisted = useCallback(
    (next: boolean) => {
      setHidden(next);
      try {
        if (next) window.localStorage.setItem(hiddenKey, "1");
        else window.localStorage.removeItem(hiddenKey);
      } catch {
        /* storage unavailable: this page only */
      }
    },
    [hiddenKey],
  );
  const loadRef = useRef<CodingLoad>(load);
  const setLoad = useCallback((next: CodingLoad) => {
    loadRef.current = next;
    setLoadState(next);
  }, []);
  /** D-2 — the last refresh failed; the panel shown stays as it was. */
  const [refreshFailed, setRefreshFailed] = useState(false);
  /** D-3 — a newer binding read while the reviewer had unsaved entries. */
  const [pendingSwitch, setPendingSwitch] = useState<ReadyLoad | UnboundLoad | null>(null);
  /** D-3 — the schema changed elsewhere and the new one is shown. */
  const [schemaNote, setSchemaNote] = useState<string | null>(null);
  const unsavedRef = useRef(false);
  const onUnsavedRef = useRef(onUnsavedChange);
  onUnsavedRef.current = onUnsavedChange;
  const handleUnsaved = useCallback((hasUnsaved: boolean) => {
    unsavedRef.current = hasUnsaved;
    onUnsavedRef.current?.(hasUnsaved);
  }, []);
  const readSeq = useRef(0);
  const context = `${teamId}:${workflowId}`;
  const contextRef = useRef(context);
  contextRef.current = context;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /**
   * Land a successful read. A panel already shown for this review keeps its
   * entries when the binding changed underneath it (D-3).
   */
  const land = useCallback(
    (next: ReadyLoad | UnboundLoad, madeFor: string) => {
      setRefreshFailed(false);
      const prev = loadRef.current;
      const shown = prev.kind === "ready" && prev.context === madeFor ? prev : null;
      const changed = shown !== null && (next.kind === "unbound" || next.schemaId !== shown.schemaId);
      if (shown && changed && unsavedRef.current) {
        setPendingSwitch(next);
        return;
      }
      setPendingSwitch(null);
      if (shown && changed) setSchemaNote(schemaChangeText(next));
      setLoad(next);
    },
    [setLoad],
  );

  const readOnce = useCallback(async (current: () => boolean, madeFor: string) => {
    try {
      const res = (await apiFetch(
        `/v1/reviewer/work/${encodeURIComponent(workflowId)}/coding?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      )) as CodingRead | null;
      const binding = res?.schemaBinding ?? null;
      const otherSchemaValues = Array.isArray(res?.otherSchemaValues) ? res.otherSchemaValues : [];
      if (!binding) {
        if (current()) land({ kind: "unbound", otherSchemaValues }, madeFor);
        return;
      }
      const schema = await fetchSchema(binding.id, teamId);
      if (!current()) return;
      land({
        kind: "ready",
        context: madeFor,
        schemaId: binding.id,
        revisions: res?.revisions && typeof res.revisions === "object" ? res.revisions : undefined,
        schemaLabel: binding.label,
        fields: schema?.fields ?? [],
        values: res?.values ?? [],
        otherSchemaValues,
        unfulfilled: new Set(res?.coverage?.unfulfilledFieldIds ?? []),
        // An older API without `writable` keeps the fields editable; the
        // write door still decides.
        writable: res?.writable ?? { allowed: true, reason: null },
      }, madeFor);
    } catch (err) {
      if (!current()) return;
      // D-2 — a refresh that fails never takes away a panel that is shown
      // (its drafts, save states and decision-boundary registration).
      const prev = loadRef.current;
      if (prev.kind === "ready" && prev.context === madeFor) setRefreshFailed(true);
      else setLoad(isRefusal(err) ? { kind: "refused" } : { kind: "failed" });
    }
  }, [land, setLoad, teamId, workflowId]);

  const read = useCallback(async () => {
    // Only the latest read may land (writes trigger reads that can overlap).
    const seq = ++readSeq.current;
    const madeFor = `${teamId}:${workflowId}`;
    // A read lands only for the review it was made for (a write's follow-up
    // read of a previous review never replaces the current one).
    const current = () => alive.current && seq === readSeq.current && contextRef.current === madeFor;
    // IR-02 — a read started after a recorded decision ends Coding's pause once
    // it has landed (or failed); a superseded read leaves that to the newer one.
    const token = codingReadStarted();
    try {
      await readOnce(current, madeFor);
    } finally {
      if (!alive.current || seq === readSeq.current) codingReadSettled(token);
    }
  }, [readOnce, teamId, workflowId]);

  // A new review / workspace: nothing of the previous one stays editable
  // while the new one loads.
  useEffect(() => {
    setLoad({ kind: "loading" });
    setRefreshFailed(false);
    setPendingSwitch(null);
    setSchemaNote(null);
  }, [context, setLoad]);

  useEffect(() => {
    void read();
  }, [read, refreshKey]);

  const onWrite = useCallback(
    async (input: { fieldId: string; value: Record<string, unknown>; rationale?: string }): Promise<CodingWriteOutcome> => {
      const res = await writeCodingValue({ workflowId, teamId, ...input });
      if (res.ok) void read();
      return outcomeOf(res);
    },
    [read, teamId, workflowId],
  );

  const onClear = useCallback(
    async (input: { fieldId: string; expectedRevision?: number }): Promise<CodingWriteOutcome> => {
      const res = await clearCodingValue({ workflowId, teamId, ...input });
      if (res.ok) void read();
      return outcomeOf(res);
    },
    [read, teamId, workflowId],
  );

  const onBound = useCallback(() => {
    void read();
  }, [read]);

  const onReload = useCallback(() => {
    void read();
  }, [read]);

  const others = load.kind === "ready" || load.kind === "unbound" ? load.otherSchemaValues : [];

  return (
    <div data-closure-ui={closureCopy.locale} className="review-coding-section" data-review-coding-section data-review-coding-state={load.kind}>
      <CodingSchemaBindingPanel teamId={teamId} workflowId={workflowId} onBound={onBound} refreshKey={refreshKey} />
      {load.kind === "failed" ? (
        <div role="alert" className="app-field-error" data-review-coding-load-failed style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span>{closureCopy.text("The assessment for this review could not be loaded.")}</span>
          <button
            type="button"
            className="app-secondary-action"
            data-review-coding-retry
            onClick={() => {
              setLoad({ kind: "loading" });
              void read();
            }}
          >{closureCopy.text("Retry")}</button>
        </div>
      ) : null}
      {load.kind === "refused" ? (
        <p className="app-field-help" data-review-coding-refused>{closureCopy.text("The assessment is not available to you in this workspace.")}</p>
      ) : null}
      {refreshFailed && load.kind === "ready" ? (
        <div role="alert" className="app-field-error" data-review-coding-refresh-failed style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span>{closureCopy.text("Could not refresh the assessment. Your entries are kept.")}</span>
          <button type="button" className="app-secondary-action" data-review-coding-refresh-retry onClick={() => void read()}>{closureCopy.text("Retry")}</button>
        </div>
      ) : null}
      {pendingSwitch && load.kind === "ready" ? (
        <div role="alert" className="app-field-error" data-review-coding-schema-changed style={{ display: "grid", gap: 6, minWidth: 0, overflowWrap: "anywhere" }}>
          <span>
            {schemaChangeText(pendingSwitch)}{closureCopy.text(" Your unsaved entries below are kept, but they may not save to the old template. Copy what you need, then show the new template.")}</span>
          <span>
            <button
              type="button"
              className="app-secondary-action"
              data-review-coding-switch-schema
              onClick={() => {
                const next = pendingSwitch;
                setPendingSwitch(null);
                setSchemaNote(schemaChangeText(next));
                setLoad(next);
              }}
            >{closureCopy.text("Show the new template")}</button>
          </span>
        </div>
      ) : null}
      {schemaNote && !pendingSwitch ? (
        <p className="app-field-help" data-review-coding-schema-note style={{ marginTop: 0, overflowWrap: "anywhere" }}>
          {schemaNote}
        </p>
      ) : null}
      {load.kind === "ready" && load.context === context ? (
        <section className="app-panel" aria-labelledby="review-coding-title" data-review-coding-panel>
          <div className="app-panel__head" style={{ flexWrap: "wrap" }}>
            <h2 id="review-coding-title" className="app-panel__title">{closureCopy.text("Assessment")}</h2>
            <span className="app-field-help" style={{ marginLeft: "auto", minWidth: 0, overflowWrap: "anywhere" }}>{load.schemaLabel}</span>
            <button
              type="button"
              className="app-ghost-action"
              aria-expanded={!hidden}
              aria-controls="review-coding-body"
              data-review-coding-visibility={hidden ? "hidden" : "shown"}
              onClick={() => setHiddenPersisted(!hidden)}
            >
              {hidden ? closureCopy.text("Show assessment") : closureCopy.text("Hide assessment")}
            </button>
          </div>
          {/* Hiding only collapses the view: the panel stays mounted (drafts, saves and the
              leave-page guard keep working) and the template stays in use. */}
          <div id="review-coding-body" className="app-panel__body" style={{ minWidth: 0 }} hidden={hidden}>
            <p className="app-field-help" data-review-coding-shared-note style={{ marginTop: 0 }}>{closureCopy.text("Your assessment does not decide the review. Everyone on this review edits the same values; each recorded decision keeps a copy.")}</p>
            <CodingPanel
              key={`${load.context}:${load.schemaId}`}
              contextKey={`${load.context}:${load.schemaId}`}
              revisions={load.revisions}
              onReload={onReload}
              fields={load.fields}
              values={load.values}
              unfulfilledFieldIds={load.unfulfilled}
              onWrite={onWrite}
              onClear={onClear}
              writable={load.writable}
              onUnsavedChange={handleUnsaved}
            />
          </div>
        </section>
      ) : null}
      {others.length > 0 ? (
        <details className="app-panel" data-review-coding-other-schema style={{ marginTop: 12 }}>
          <summary style={{ cursor: "pointer", padding: "10px 14px" }}>{closureCopy.text("Values from an earlier template (not current) — ")}{others.length}
          </summary>
          <dl style={{ margin: 0, padding: "0 14px 12px", display: "grid", gap: 6 }}>
            {others.map((o) => (
              <div key={o.id} data-review-coding-other-value={o.fieldId} style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                <dt style={{ fontWeight: 600, fontSize: 12 }}>
                  {o.fieldLabel}
                  <span className="app-field-help" style={{ marginLeft: 6 }}>
                    {o.schemaLabel ?? closureCopy.text("Earlier template")}{closureCopy.text(" (version ")}{o.schemaVersion}{closureCopy.text(")")}</span>
                </dt>
                <dd style={{ margin: 0, fontSize: 13 }}>
                  {formatCodingValue({ fieldType: o.fieldType as CodingFieldRow["fieldType"], options: null }, o.value)}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
}
