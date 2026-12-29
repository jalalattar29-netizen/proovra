"use client";
import { filterOptionLabel } from "../../lib/filter-option-copy";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";

/**
 * PROOVRA Phase 2A — Coding panel renderer.
 *
 * Schema-driven coding panel. Renders each `CodingField` per its bounded type
 * with the right widget and saves each change through `onWrite` / `onClear`.
 *
 * Review remediation §6 (2026-11-27, F-13..F-17, F-24, F-25):
 *   * Inputs are CONTROLLED and show the server value; a new server value is
 *     shown as soon as it arrives, unless the reviewer is editing that field
 *     or a save for it is in flight / failed (their text is never replaced).
 *   * Each field has a save state — idle | saving | saved | failed — shown
 *     next to it ("Saving…", "Saved", "Not saved — Retry"), and ONE polite
 *     live region announces saves and failures. A lost connection reads
 *     "Not saved — no connection."; a refusal reads the server's message.
 *   * Retry re-sends exactly what the reviewer entered.
 *   * A per-field request sequence: a response older than the latest request
 *     sent for that field is ignored. Inputs are never disabled while a save
 *     is pending.
 *   * Values can be cleared explicitly: an emptied text/number field, "Not
 *     set" in a choice, or the Clear control sends a clear (never "nothing").
 *   * Booleans are Not set / Yes / No; confidence shows "Not set" until
 *     chosen (no fake 50), is debounced (~400 ms) and always sends the final
 *     value.
 *   * REVIEWER_VERDICT fields are the reviewer's ASSESSMENT (a
 *     recommendation), never the decision.
 *   * When writes would be refused (`writable.allowed === false`) the values
 *     are shown read-only with the reason.
 *   * While a save is pending, failed or a field is being edited, leaving the
 *     page asks for confirmation (`beforeunload`), and the panel reports it
 *     through `onUnsavedChange`, the `CODING_UNSAVED_EVENT` window event and
 *     `hasUnsavedCoding()` so an in-app navigation can warn too.
 *
 * Team review experience (2026-12-01):
 *   * Autosave is explained ("Changes save automatically. Text and numbers
 *     save when you leave the field.") and ONE panel-level state says where
 *     the coding stands: Unsaved changes / Saving… / All changes saved /
 *     Could not save N fields. "All changes saved" needs server confirmation
 *     and no draft (a focused field being typed included), request, failure
 *     or conflict left.
 *   * A field changed again after a save reads "Unsaved", never "Saved".
 *   * "Save now" (and Mod+S inside the panel) runs flushAll — the same lanes,
 *     checks, revisions and conflict handling as autosave and the decision
 *     boundary; it re-sends connection/server failures, never a conflict.
 *   * Length, bounds and required are checked inline (aria-invalid +
 *     aria-describedby); an entry failing them is never sent. A conflict shows
 *     the value stored now ("Their value: …") with Reload / Keep mine.
 *
 * Hard rules:
 *   * Bounded vocabulary — every option list comes from the field's
 *     `options` blob or from the canonical shared enum.
 *   * NEVER asserts authenticity — labels and help text describe
 *     what the operator is recording, never the truth of content.
 */

import { AppListbox } from "../app-primitives/AppListbox";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import {
  CONFIDENCE_SCORE_RANGE,
  ESCALATION_LEVELS,
  REVIEWER_RISK_LEVELS,
  REVIEWER_VERDICTS,
} from "@proovra/shared";

import type {
  CodingFieldRow,
  CodingValueRow,
} from "../../lib/reviewer-workspace/reviewer-api";

// =============================================================================
// Public contract
// =============================================================================

/**
 * What a save attempt came to. `void` (older callers) reads as saved.
 *
 * Review remediation A (2026-11-27): a success may carry the field's new
 * `revision`; a `conflict` means the server refused the change because the
 * field changed since the revision it was based on (another tab or another
 * reviewer) — nothing was written, and `current` is what is stored now.
 */
export type CodingWriteOutcome =
  | { ok: true; revision?: number }
  | { ok: false; kind: "network" | "refused"; message: string }
  | {
      ok: false;
      kind: "conflict";
      message: string;
      current?: { revision: number; value: Record<string, unknown> | null };
    };

/** The plain-words conflict message (review remediation A). */
export const CODING_CONFLICT_MESSAGE =
  "Changed in another tab or by another reviewer — reload to see the current value.";

/** GET /v1/reviewer/work/:id/coding → `writable`. */
export type CodingWritable = {
  allowed: boolean;
  reason: "workflow_closed" | "not_included" | "no_permission" | "no_schema" | (string & {}) | null;
};

export type CodingPanelProps = {
  fields: ReadonlyArray<CodingFieldRow>;
  values: ReadonlyArray<CodingValueRow>;
  unfulfilledFieldIds: ReadonlySet<string>;
  /**
   * `expectedRevision` (review remediation A) is the field revision this
   * change is based on; present only when the panel knows it (from
   * `revisions` / `values[].revision` or an earlier save's answer).
   */
  onWrite: (input: {
    fieldId: string;
    value: Record<string, unknown>;
    rationale?: string;
    expectedRevision?: number;
  }) => Promise<CodingWriteOutcome | void>;
  /** Explicit clear. Without it, the "Not set" / Clear controls are not offered. */
  onClear?: (input: { fieldId: string; expectedRevision?: number }) => Promise<CodingWriteOutcome | void>;
  /** Default: writable. */
  writable?: CodingWritable;
  /** Called whenever "something is pending, failed or being edited" changes. */
  onUnsavedChange?: (hasUnsaved: boolean) => void;
  /**
   * Review remediation A — every field's server revision (`fieldId → n`,
   * absent = 0) from the same read as `values`. Without it (older API) the
   * panel sends no expected revision and the server keeps last-writer-wins.
   */
  revisions?: Readonly<Record<string, number>>;
  /** Re-read the coding (offered on a conflict as "Reload"). */
  onReload?: () => void;
  /**
   * Which review / workspace / schema these fields belong to. When it
   * changes, queued edits of the previous context are never sent through the
   * new context's callbacks (each queued edit keeps the callback it was made
   * with) and the save states start fresh. Callers should also key the panel.
   */
  contextKey?: string;
};

/** Window event dispatched with `detail: { hasUnsaved: boolean }`. */
export const CODING_UNSAVED_EVENT = "proovra:coding-unsaved";

const unsavedPanels = new Set<string>();

/** The result of {@link flushPendingCoding}. */
export type CodingFlushResult = { ok: true } | { ok: false; fields: string[] };

const panelFlushers = new Map<string, () => Promise<CodingFlushResult>>();

/** How long a decision waits for coding saves to settle before holding. */
export const CODING_FLUSH_TIMEOUT_MS = 20_000;

/**
 * Review remediation IR-02 (2026-11-28) — before a decision is recorded, the
 * page asks every mounted coding panel to save what the reviewer has entered:
 * an edited text / number field is committed, a debounced confidence change
 * is sent at once, and the call waits until each field's save has settled.
 * `ok: false` names the fields whose latest entry is NOT stored (a failed,
 * refused or conflicting save, or one still saving at the timeout); the page
 * then holds the decision and says why, and the panel keeps those drafts.
 * Coding stays optional: an untouched or cleared field never holds anything.
 */
export async function flushPendingCoding(): Promise<CodingFlushResult> {
  const results = await Promise.all(Array.from(panelFlushers.values(), (f) => f()));
  const fields = results.flatMap((r) => (r.ok ? [] : r.fields));
  return fields.length === 0 ? { ok: true } : { ok: false, fields };
}

// -----------------------------------------------------------------------------
// IR-02 (closure, 2026-11-28) — the decision-submission boundary.
//
// From the moment a verdict / adjudication is submitted until it is recorded,
// held, refused or cancelled, Coding is paused: every mounted panel renders its
// fields inside a disabled fieldset, so no edit can enter the UI and then be
// left out of the round's coding snapshot. The interval covers the coding
// flush, the identity confirmation (step-up) and the decision request. Edits
// accepted BEFORE the boundary are saved first (flush); a failed, conflicting
// or timed-out save holds the decision and releases the pause with every draft
// kept. After a recorded decision the pause lasts until Coding has been re-read
// (the panel then shows the server's state: read-only once the review is
// closed). Only one submission can be active at a time.
// -----------------------------------------------------------------------------

/** Where an active decision submission is (null = none). */
export type CodingSubmissionPhase = "saving" | "recording" | "recorded";
type SubmissionState = { id: number; phase: CodingSubmissionPhase } | null;

let submissionState: SubmissionState = null;
let submissionSeq = 0;
let codingReadSeq = 0;
let recordedAtRead = 0;
let recordedTimer: ReturnType<typeof setTimeout> | null = null;
const submissionListeners = new Set<() => void>();

/** Safety net: a recorded submission never pauses Coding longer than this. */
export const CODING_RECORDED_RELEASE_MS = 10_000;

function setSubmission(next: SubmissionState) {
  submissionState = next;
  for (const l of Array.from(submissionListeners)) l();
}

function getSubmissionSnapshot(): SubmissionState {
  return submissionState;
}

function getServerSubmissionSnapshot(): SubmissionState {
  return null;
}

function subscribeSubmission(l: () => void): () => void {
  submissionListeners.add(l);
  return () => {
    submissionListeners.delete(l);
  };
}

/** The active submission's phase, or null. */
export function codingSubmissionPhase(): CodingSubmissionPhase | null {
  return submissionState?.phase ?? null;
}

export type CodingSubmission = {
  /** Save every entry made before the boundary; wait until settled. */
  flush(): Promise<CodingFlushResult>;
  /** Coding is stored: the decision (with any step-up) is being sent. */
  recording(): void;
  /** The decision was recorded: stay paused until Coding is re-read. */
  recorded(): void;
  /** Held, refused, failed or cancelled: Coding is editable again. */
  release(): void;
};

/**
 * Start the decision-submission boundary. Returns null while another
 * submission is active (a repeated click never starts an overlapping one).
 */
export function beginCodingSubmission(): CodingSubmission | null {
  if (submissionState) return null;
  const id = ++submissionSeq;
  setSubmission({ id, phase: "saving" });
  const mine = () => submissionState?.id === id;
  const release = () => {
    if (!mine()) return;
    if (recordedTimer !== null) {
      clearTimeout(recordedTimer);
      recordedTimer = null;
    }
    setSubmission(null);
  };
  return {
    flush: () => flushPendingCoding(),
    recording: () => {
      if (mine()) setSubmission({ id, phase: "recording" });
    },
    recorded: () => {
      if (!mine()) return;
      if (panelFlushers.size === 0) {
        release();
        return;
      }
      recordedAtRead = codingReadSeq;
      setSubmission({ id, phase: "recorded" });
      recordedTimer = setTimeout(release, CODING_RECORDED_RELEASE_MS);
    },
    release,
  };
}

/** The coding host starts reading the stored coding; pass the token back when settled. */
export function codingReadStarted(): number {
  return ++codingReadSeq;
}

/** A coding read finished (applied or failed): a read started after a recorded decision ends the pause. */
export function codingReadSettled(token: number): void {
  if (submissionState?.phase !== "recorded" || token <= recordedAtRead) return;
  if (recordedTimer !== null) {
    clearTimeout(recordedTimer);
    recordedTimer = null;
  }
  setSubmission(null);
}

/** The line a paused panel shows. */
export function codingSubmissionNote(phase: CodingSubmissionPhase): string {
  switch (phase) {
    case "saving":
      return "Saving your assessment before the decision is recorded. The assessment is paused until the decision is recorded or held.";
    case "recording":
      return "Recording the decision. The assessment is paused until it is recorded or cancelled.";
    case "recorded":
      return "Decision recorded. Updating the assessment…";
  }
}

/** The line a held decision shows (IR-02). */
export function codingHoldMessage(fields: readonly string[]): string {
  const names = fields.length === 1 ? fields[0] : `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
  return `Not recorded yet: your assessment of ${names} ${fields.length === 1 ? "is" : "are"} not saved. Retry or reload ${fields.length === 1 ? "that field" : "those fields"} in the assessment (your entry is kept), then record the decision again.`;
}

/** True while any mounted coding panel has a pending, failed or edited field. */
export function hasUnsavedCoding(): boolean {
  return unsavedPanels.size > 0;
}

/** The reviewer-facing reason a read-only panel shows. */
export function codingReadOnlyMessage(reason: string | null | undefined): string {
  switch (reason) {
    case "workflow_closed":
      return "This review is closed. The assessment is read-only.";
    case "not_included":
      return "Assessments are not included in this workspace's plan. The assessment is read-only.";
    case "no_permission":
      return "Your role does not allow editing this assessment. It is read-only.";
    case "no_schema":
      return "This review has no template, so there is no assessment to fill.";
    default:
      return "The assessment is read-only.";
  }
}

/**
 * Closure 2026-11-29 (RP-14) — a stored enum value (APPROVE, CRITICAL,
 * NEEDS_MORE_INFO) read as words; the value sent and stored is unchanged.
 */
export function codingEnumLabel(value: string): string {
  const words = value.toLowerCase().replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : value;
}

/** Closure 2026-11-29 (RP-14) — the server's TEXT limit (options.maxLength, else 2,000). */
export function codingTextMax(field: Pick<CodingFieldRow, "options">): number {
  const o = (field.options ?? {}) as Record<string, unknown>;
  return typeof o["maxLength"] === "number" ? (o["maxLength"] as number) : 2000;
}

/** Closure 2026-11-29 (RP-14) — the server's NUMERIC bounds (options.min / options.max). */
export function codingNumericBounds(field: Pick<CodingFieldRow, "options">): { min: number | null; max: number | null } {
  const o = (field.options ?? {}) as Record<string, unknown>;
  return {
    min: typeof o["min"] === "number" ? (o["min"] as number) : null,
    max: typeof o["max"] === "number" ? (o["max"] as number) : null,
  };
}

/**
 * 2026-12-02 — customer wording: the reviewer's verdict field is their RECOMMENDATION.
 * The default templates label it "Verdict"; that catalog label is shown as
 * "Recommendation". A label a template author wrote is shown as written.
 */
export const RECOMMENDATION_HELP = "Your recommendation. The review decision is recorded separately.";

/** The label a field is shown with. */
export function codingFieldDisplayLabel(field: Pick<CodingFieldRow, "label" | "fieldType">): string {
  if (field.fieldType === "REVIEWER_VERDICT" && field.label.trim().toLowerCase() === "verdict") return "Recommendation";
  return field.label;
}

/** The help shown under a field: the template's, else (for the recommendation) the separation note. */
export function codingFieldHelp(field: Pick<CodingFieldRow, "fieldType" | "helpText">): string | null {
  if (field.helpText) return field.helpText;
  return field.fieldType === "REVIEWER_VERDICT" ? RECOMMENDATION_HELP : null;
}

// =============================================================================
// Save state
// =============================================================================

type SaveOp = { kind: "write"; value: Record<string, unknown> } | { kind: "clear" };

/** `invalid`: refused by the panel's own checks (length, bounds); nothing was sent. */
type FailKind = "network" | "refused" | "conflict" | "invalid";

type FieldStatus =
  | { kind: "idle" }
  | { kind: "queued" }
  | { kind: "saving"; op: SaveOp }
  | { kind: "saved"; op: SaveOp }
  | {
      kind: "failed";
      failKind: FailKind;
      message: string;
      op: SaveOp | null;
      /** conflict only: the revision stored now ("Keep mine" bases on it). */
      currentRevision?: number;
      /** conflict only: the value stored now (someone else's), when the server sent it. */
      currentValue?: Record<string, unknown> | null;
    };

const IDLE: FieldStatus = { kind: "idle" };

function outcomeFromError(err: unknown): CodingWriteOutcome {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "NETWORK_ERROR" || err instanceof TypeError) {
    return { ok: false, kind: "network", message: "" };
  }
  const message = (err as { message?: unknown } | null)?.message;
  return {
    ok: false,
    kind: "refused",
    message: typeof message === "string" && message ? message : "The value was not saved.",
  };
}

function opKey(op: SaveOp | null | undefined): string {
  if (!op) return "";
  return op.kind === "clear" ? "clear" : `write:${JSON.stringify(op.value)}`;
}

/** Whether a stored value is exactly what `op` would store. */
function storedMatches(op: SaveOp, value: Record<string, unknown> | null | undefined): boolean {
  if (op.kind === "clear") return value === null || value === undefined;
  return value !== null && value !== undefined && JSON.stringify(value) === JSON.stringify(op.value);
}

/*
 * Review remediation A (2026-11-27) — PERSISTED-WRITE ORDERING, NOT JUST
 * RESPONSE ORDERING.
 *
 * Each field has ONE save lane: at most one request in flight. An edit made
 * while a request is in flight does not start a second request; it replaces
 * the lane's single pending "latest intent" (so five rapid choices send at
 * most two requests: the one in flight and the last choice). When the
 * in-flight request settles, the pending intent is sent if it differs from
 * what was just stored. The server therefore receives this session's writes
 * and clears for a field strictly in order, and the last one it receives is
 * the user's latest intent.
 *
 * Every request carries the field revision it is based on (`expectedRevision`,
 * from the coding read, then from each save's answer). The server refuses a
 * change based on a superseded revision (another tab, another reviewer) with
 * a conflict instead of overwriting silently; the panel then keeps the draft,
 * says so in plain words and offers Reload / Keep mine.
 *
 * "Saved" is shown only when the lane is empty (nothing pending behind the
 * request that succeeded), so it never stands for a value an older request
 * could still overwrite. Retry sends the field's CURRENT intended value (the
 * widget's draft), never a superseded operation.
 *
 * Each queued operation keeps the callbacks it was made with, so a review /
 * workspace / schema switch (`contextKey`, and the caller's `key`) can never
 * send an edit through the next context's callbacks.
 */
type QueuedOp = {
  op: SaveOp;
  /** The callbacks of the context the edit was made in. */
  write: CodingPanelProps["onWrite"];
  clear: CodingPanelProps["onClear"];
};

type Lane = {
  inFlight: QueuedOp | null;
  pending: QueuedOp | null;
  /** The revision what the reviewer sees is based on (undefined = unknown). */
  revision: number | undefined;
};

/** The server revision of a field in a read (undefined when the API sends none). */
function serverRevisionOf(
  fieldId: string,
  revisions: Readonly<Record<string, number>> | undefined,
  row: CodingValueRow | undefined,
): number | undefined {
  if (revisions && typeof revisions[fieldId] === "number") return revisions[fieldId];
  if (row && typeof row.revision === "number") return row.revision;
  return revisions ? 0 : undefined;
}

// =============================================================================
// Panel
// =============================================================================

export function CodingPanel({
  fields,
  values,
  unfulfilledFieldIds,
  onWrite,
  onClear,
  writable,
  onUnsavedChange,
  revisions,
  onReload,
  contextKey = "",
}: CodingPanelProps) {
  const closureCopy = useClosureCopy();
  const panelKey = useId();
  const valueMap = useMemo(() => new Map(values.map((v) => [v.fieldId, v])), [values]);
  const [statuses, setStatuses] = useState<Record<string, FieldStatus>>({});
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [resync, setResync] = useState<Record<string, number>>({});
  const [announcement, setAnnouncement] = useState("");
  const lanesRef = useRef(new Map<string, Lane>());
  /** Synchronous mirrors of the save states / editing flags (IR-02 flush). */
  const statusRef = useRef<Record<string, FieldStatus>>({});
  const editingRef = useRef<Record<string, boolean>>({});
  /** Each text / number / confidence widget's "save what is entered now". */
  const commitRef = useRef(new Map<string, () => void>());
  const idleWaitersRef = useRef(new Set<() => void>());
  /** Each widget's current intended operation (for Retry). */
  const intentRef = useRef(new Map<string, () => SaveOp | null>());
  const alive = useRef(true);
  const contextRef = useRef(contextKey);
  const onWriteRef = useRef(onWrite);
  const onClearRef = useRef(onClear);
  const onUnsavedRef = useRef(onUnsavedChange);
  onWriteRef.current = onWrite;
  onClearRef.current = onClear;
  onUnsavedRef.current = onUnsavedChange;
  const serverRevRef = useRef<(fieldId: string) => number | undefined>(() => undefined);
  serverRevRef.current = (fieldId) => serverRevisionOf(fieldId, revisions, valueMap.get(fieldId));

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // A new context: fresh lanes and states. In-flight requests of the old
  // context finish against the old context and never start its pending edit
  // through the new one (their lane is detached below).
  if (contextRef.current !== contextKey) {
    contextRef.current = contextKey;
    lanesRef.current = new Map();
  }
  // 2026-11-30 — a LAYOUT effect: this reset must land in the commit that shows
  // the new context. As a passive effect it could run after the reviewer had
  // started typing and wipe the edit the decision flush must save.
  useLayoutEffect(() => {
    statusRef.current = {};
    editingRef.current = {};
    setStatuses({});
    setEditing({});
  }, [contextKey]);

  const setStatus = useCallback((fieldId: string, status: FieldStatus) => {
    if (!alive.current) return;
    statusRef.current = { ...statusRef.current, [fieldId]: status };
    setStatuses((prev) => ({ ...prev, [fieldId]: status }));
  }, []);

  const setFieldEditing = useCallback((fieldId: string, on: boolean) => {
    editingRef.current = { ...editingRef.current, [fieldId]: on };
    setEditing((prev) => (Boolean(prev[fieldId]) === on ? prev : { ...prev, [fieldId]: on }));
  }, []);

  const allLanesIdle = useCallback(() => {
    for (const lane of lanesRef.current.values()) if (lane.inFlight || lane.pending) return false;
    return true;
  }, []);

  const notifyIfIdle = useCallback(() => {
    if (!allLanesIdle()) return;
    const waiters = Array.from(idleWaitersRef.current);
    idleWaitersRef.current.clear();
    for (const w of waiters) w();
  }, [allLanesIdle]);

  const laneOf = useCallback((fieldId: string): Lane => {
    let lane = lanesRef.current.get(fieldId);
    if (!lane) {
      lane = { inFlight: null, pending: null, revision: serverRevRef.current(fieldId) };
      lanesRef.current.set(fieldId, lane);
    }
    return lane;
  }, []);

  /** Send the lane's in-flight op; on settle, send the latest pending intent. */
  const run = useCallback(
    async (field: CodingFieldRow, lane: Lane, lanes: Map<string, Lane>, q: QueuedOp) => {
      lane.inFlight = q;
      lane.pending = null;
      if (lanes === lanesRef.current) setStatus(field.id, { kind: "saving", op: q.op });
      const rev = lane.revision;
      const revArg = rev === undefined ? {} : { expectedRevision: rev };
      let outcome: CodingWriteOutcome;
      try {
        const res =
          q.op.kind === "clear"
            ? await (q.clear
                ? q.clear({ fieldId: field.id, ...revArg })
                : Promise.resolve<CodingWriteOutcome>({
                    ok: false,
                    kind: "refused",
                    message: "Clearing is not available here.",
                  }))
            : await q.write({ fieldId: field.id, value: q.op.value, ...revArg });
        outcome = res ?? { ok: true };
      } catch (err) {
        outcome = outcomeFromError(err);
      }
      // A lost answer that DID commit (retried) comes back as a conflict whose
      // stored value is exactly this op: that is a success, not a conflict.
      if (!outcome.ok && outcome.kind === "conflict" && outcome.current && storedMatches(q.op, outcome.current.value)) {
        outcome = { ok: true, revision: outcome.current.revision };
      }
      lane.inFlight = null;
      try {
      // The context changed while this was in flight: its lane is detached;
      // nothing more is sent from it and no state of the new context changes.
      const detached = lanes !== lanesRef.current;
      // Read after the await: edits made meanwhile replaced the pending intent.
      const next = lane.pending as QueuedOp | null;
      const label = field.label;
      if (outcome.ok) {
        if (typeof outcome.revision === "number") lane.revision = outcome.revision;
        if (next && opKey(next.op) !== opKey(q.op)) {
          // Saved, but a newer intent is waiting: never show "Saved" for a
          // value the next request is about to replace.
          void run(field, lane, lanes, next);
          return;
        }
        lane.pending = null;
        if (detached) return;
        setStatus(field.id, { kind: "saved", op: q.op });
        setAnnouncement(`${label}: ${q.op.kind === "clear" ? "cleared" : "saved"}.`);
        return;
      }
      if (outcome.kind === "conflict") {
        // Never send the pending intent on a stale base; keep the draft.
        lane.pending = null;
        if (detached) return;
        setStatus(field.id, {
          kind: "failed",
          failKind: "conflict",
          message: CODING_CONFLICT_MESSAGE,
          op: next?.op ?? q.op,
          currentRevision: outcome.current?.revision,
          ...(outcome.current ? { currentValue: outcome.current.value } : {}),
        });
        setAnnouncement(`${label}: not saved — ${CODING_CONFLICT_MESSAGE}`);
        return;
      }
      if (next && opKey(next.op) !== opKey(q.op)) {
        // A newer intent supersedes the one that failed: send that instead.
        void run(field, lane, lanes, next);
        return;
      }
      lane.pending = null;
      if (detached) return;
      setStatus(field.id, { kind: "failed", failKind: outcome.kind, message: outcome.message, op: q.op });
      setAnnouncement(
        outcome.kind === "network"
          ? `${label}: not saved — no connection. Retry when you are back online.`
          : `${label}: not saved — ${outcome.message}`,
      );
      } finally {
        // IR-02 — a waiting decision learns when every field has settled (a
        // chained request above has already marked its lane in flight).
        notifyIfIdle();
      }
    },
    [setStatus, notifyIfIdle],
  );

  /** Record the reviewer's latest intent for a field and save it in order. */
  const send = useCallback(
    async (field: CodingFieldRow, op: SaveOp) => {
      const lanes = lanesRef.current;
      const lane = laneOf(field.id);
      const q: QueuedOp = { op, write: onWriteRef.current, clear: onClearRef.current };
      if (lane.inFlight) {
        // One request per field: the newest intent replaces any pending one.
        lane.pending = opKey(op) === opKey(lane.inFlight.op) ? null : q;
        setStatus(field.id, { kind: "saving", op });
        return;
      }
      await run(field, lane, lanes, q);
    },
    [laneOf, run, setStatus],
  );

  /** Retry: send the field's CURRENT intended value, never a superseded op. */
  const retry = useCallback(
    (field: CodingFieldRow, fallback: SaveOp | null, baseRevision?: number) => {
      const intent = intentRef.current.get(field.id);
      const op = intent ? intent() : fallback;
      if (!op) {
        // The current entry cannot be sent (it fails the panel's checks):
        // commit it so the reason is shown, never an older value instead.
        commitRef.current.get(field.id)?.();
        return;
      }
      // "Keep mine" after a conflict bases the change on what is stored now.
      if (baseRevision !== undefined) laneOf(field.id).revision = baseRevision;
      // The entry being sent IS the reviewer's current draft: it is no longer
      // "unsaved" (its save state now says what happens to it).
      setFieldEditing(field.id, false);
      void send(field, op);
    },
    [laneOf, send, setFieldEditing],
  );

  /** Conflict → Reload: show the stored value again (the draft is replaced). */
  const reload = useCallback(
    (field: CodingFieldRow) => {
      const lane = laneOf(field.id);
      lane.revision = undefined;
      setStatus(field.id, IDLE);
      setResync((prev) => ({ ...prev, [field.id]: (prev[field.id] ?? 0) + 1 }));
      onReload?.();
    },
    [laneOf, onReload, setStatus],
  );

  const registerIntent = useCallback((fieldId: string, get: (() => SaveOp | null) | null) => {
    if (get) intentRef.current.set(fieldId, get);
    else intentRef.current.delete(fieldId);
  }, []);

  /** A debounced field announces that a save is about to be sent. */
  const queue = useCallback(
    (fieldId: string) => {
      setStatus(fieldId, { kind: "queued" });
    },
    [setStatus],
  );

  const failLocally = useCallback(
    (field: CodingFieldRow, message: string) => {
      setStatus(field.id, { kind: "failed", failKind: "invalid", message, op: null });
      setAnnouncement(`${field.label}: not saved — ${message}`);
    },
    [setStatus],
  );

  // A field the reviewer is not editing, with nothing pending or failed, adopts
  // a NEWER server revision (its draft re-syncs to that value at the same
  // time). An OLDER server revision never replaces what this session saved.
  useEffect(() => {
    for (const f of fields) {
      const lane = lanesRef.current.get(f.id);
      if (!lane || lane.inFlight || lane.pending) continue;
      const s = statuses[f.id];
      if (editing[f.id] || s?.kind === "failed" || s?.kind === "queued") continue;
      const rev = serverRevRef.current(f.id);
      if (rev !== undefined && (lane.revision === undefined || rev > lane.revision)) {
        lane.revision = rev;
        // IR-01 — "Saved" stood for this session's last save; a NEWER stored
        // value (another tab, another reviewer) replaces it, so the old save
        // no longer describes the field and must not suppress the next send.
        if (s?.kind === "saved" && !storedMatches(s.op, valueMap.get(f.id)?.value)) setStatus(f.id, IDLE);
      }
    }
  }, [fields, values, valueMap, revisions, statuses, editing, setStatus]);

  /**
   * IR-01 — True when the value the panel was given is at least as new as the
   * revision this session last saved or adopted: it then IS the acknowledged
   * stored state, and a no-op check must compare with it (not with an older
   * operation of this session). False when revisions are unknown.
   */
  const isCurrent = useCallback((fieldId: string): boolean => {
    const lane = lanesRef.current.get(fieldId);
    const rev = serverRevRef.current(fieldId);
    return lane?.revision !== undefined && rev !== undefined && rev >= lane.revision;
  }, []);

  const registerCommit = useCallback((fieldId: string, commit: (() => void) | null) => {
    if (commit) commitRef.current.set(fieldId, commit);
    else commitRef.current.delete(fieldId);
  }, []);

  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;

  /** IR-02 — save everything entered, wait until settled, report what is not stored. */
  const flushAll = useCallback(async (): Promise<CodingFlushResult> => {
    for (const [fieldId, commit] of commitRef.current) {
      const st = statusRef.current[fieldId];
      if (editingRef.current[fieldId] || st?.kind === "queued") commit();
    }
    if (!allLanesIdle()) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          idleWaitersRef.current.delete(done);
          resolve();
        }, CODING_FLUSH_TIMEOUT_MS);
        idleWaitersRef.current.add(done);
      });
    }
    // An entry still being edited at this point (one the boundary did not
    // capture) is reported too: never ok while the UI holds an unsaved draft.
    const notStored = fieldsRef.current.filter((f) => {
      const st = statusRef.current[f.id];
      const lane = lanesRef.current.get(f.id);
      return (
        st?.kind === "failed" ||
        st?.kind === "queued" ||
        Boolean(editingRef.current[f.id]) ||
        Boolean(lane?.inFlight || lane?.pending)
      );
    });
    return notStored.length === 0 ? { ok: true } : { ok: false, fields: notStored.map((f) => f.label) };
  }, [allLanesIdle]);

  // 2026-11-30 — registered in the commit that shows the fields (layout, not
  // passive): a decision submitted before a passive effect ran found no panel,
  // so its coding was not flushed (seen as an intermittent render-test failure).
  useLayoutEffect(() => {
    panelFlushers.set(panelKey, flushAll);
    return () => {
      panelFlushers.delete(panelKey);
    };
  }, [panelKey, flushAll]);

  /** True when the server's value for a field is older than what this session saved. */
  const isStale = useCallback((fieldId: string): boolean => {
    const lane = lanesRef.current.get(fieldId);
    const rev = serverRevRef.current(fieldId);
    return lane?.revision !== undefined && rev !== undefined && rev < lane.revision;
  }, []);

  const hasUnsaved =
    Object.values(statuses).some((s) => s.kind === "saving" || s.kind === "queued" || s.kind === "failed") ||
    Object.values(editing).some(Boolean);

  useEffect(() => {
    if (hasUnsaved) unsavedPanels.add(panelKey);
    else unsavedPanels.delete(panelKey);
    onUnsavedRef.current?.(hasUnsaved);
    if (typeof window !== "undefined") {
      try {
        window.dispatchEvent(new CustomEvent(CODING_UNSAVED_EVENT, { detail: { hasUnsaved: hasUnsavedCoding() } }));
      } catch {
        // CustomEvent unavailable — the callback and the registry still work.
      }
    }
    if (!hasUnsaved || typeof window === "undefined") return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Legacy browsers need a returnValue to show the prompt.
      e.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [hasUnsaved, panelKey]);

  useEffect(
    () => () => {
      unsavedPanels.delete(panelKey);
    },
    [panelKey],
  );

  const readOnly = writable ? !writable.allowed : false;
  const submission = useSyncExternalStore(subscribeSubmission, getSubmissionSnapshot, getServerSubmissionSnapshot);
  const paused = !readOnly && submission !== null;

  /**
   * Team review experience (2026-12-01) — "Save now": the SAME path as
   * autosave and the decision boundary (flushAll: the field lanes, the
   * panel's checks, expectedRevision, conflict handling). It also re-sends a
   * field whose last save failed for a connection or server reason (the
   * reviewer's current entry, as Retry does). A conflict is never
   * overwritten here: that takes the field's own "Keep mine".
   */
  const saveNow = useCallback(async (): Promise<CodingFlushResult | null> => {
    if (submissionState) return null;
    for (const f of fieldsRef.current) {
      const st = statusRef.current[f.id];
      if (st?.kind !== "failed" || st.failKind === "conflict" || st.failKind === "invalid") continue;
      // An entry being edited is committed (and re-checked) by flushAll.
      if (editingRef.current[f.id]) continue;
      retry(f, st.op);
    }
    return flushAll();
  }, [flushAll, retry]);

  // The panel-level state (one line). Precedence: a failure, then an entry
  // not yet sent, then a request in flight; "All changes saved" only when the
  // server confirmed this session's saves and nothing else remains.
  let failedCount = 0;
  let conflictCount = 0;
  let unsavedAny = false;
  let savingAny = false;
  let savedAny = false;
  let saveNowUseful = false;
  for (const f of fields) {
    const st = statuses[f.id];
    const ed = Boolean(editing[f.id]);
    if (st?.kind === "failed" && !(st.failKind === "invalid" && ed)) {
      failedCount += 1;
      if (st.failKind === "conflict") conflictCount += 1;
      if (st.failKind === "network" || st.failKind === "refused") saveNowUseful = true;
    } else if (ed) {
      unsavedAny = true;
    }
    if (ed || st?.kind === "queued") saveNowUseful = true;
    if (st?.kind === "saving" || st?.kind === "queued") savingAny = true;
    if (st?.kind === "saved") savedAny = true;
    const lane = lanesRef.current.get(f.id);
    if (lane?.inFlight || lane?.pending) savingAny = true;
  }
  const panelState: "failed" | "unsaved" | "saving" | "saved" | "idle" =
    failedCount > 0 ? "failed" : unsavedAny ? "unsaved" : savingAny ? "saving" : savedAny ? "saved" : "idle";
  const fieldsWord = (n: number) => `${n} field${n === 1 ? "" : "s"}`;
  // 2026-12-02 — SAVED is not COMPLETE: the required fields still empty (the
  // server's coverage, re-read after every save) are stated beside the save state.
  const requiredRemaining = fields.filter((f) => f.required && unfulfilledFieldIds.has(f.id)).length;
  const completionText =
    fields.some((f) => f.required)
      ? requiredRemaining > 0
        ? `${requiredRemaining} required field${requiredRemaining === 1 ? "" : "s"} remaining`
        : "All required fields filled"
      : "";
  const panelStateText =
    panelState === "failed"
      ? conflictCount === failedCount
        ? `Could not save ${fieldsWord(failedCount)} — changed by someone else`
        : `Could not save ${fieldsWord(failedCount)}`
      : panelState === "unsaved"
        ? "Unsaved changes"
        : panelState === "saving"
          ? "Saving…"
          : panelState === "saved"
            ? requiredRemaining > 0
              ? `Saved · ${completionText}`
              : "All changes saved"
            : "";

  return (
    <section data-closure-ui={closureCopy.locale}
      data-coding-panel
      data-coding-read-only={readOnly ? "true" : "false"}
      onKeyDown={(e) => {
        // Mod+S (the shared SAVE hotkey) inside Coding: save now, never the browser's "save page".
        if (readOnly || paused) return;
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void saveNow();
        }
      }}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        padding: "14px 16px",
        background: "rgba(15, 23, 42, 0.03)",
        borderRadius: 12,
        border: "1px solid rgba(15, 23, 42, 0.08)",
        minWidth: 0,
      }}
    >
      <header style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <strong style={{ fontSize: 13, letterSpacing: 0.4 }}>{closureCopy.text("Assessment")}</strong>
        <small style={{ color: "#475569" }} data-coding-completion={requiredRemaining > 0 ? "incomplete" : "complete"}>
          {completionText || closureCopy.text(`${fields.length} field${fields.length === 1 ? "" : "s"}`)}
        </small>
      </header>
      {readOnly ? (
        <p data-coding-read-only-reason style={{ margin: 0, fontSize: 12, color: "#334155" }}>
          {codingReadOnlyMessage(writable?.reason ?? null)}
        </p>
      ) : (
        <div
          data-coding-save-bar
          style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}
        >
          <p data-coding-autosave-help style={{ margin: 0, fontSize: 12, color: "#475569", flex: "1 1 200px", minWidth: 0 }}>{closureCopy.text("Saves automatically. Text and numbers save when you leave the field.")}</p>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {/* Visible state only: the one polite live region below announces changes. */}
            <span
              data-coding-panel-state={panelState}
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: panelState === "failed" ? "#b91c1c" : panelState === "saved" ? "#15803d" : "#334155",
                overflowWrap: "anywhere",
              }}
            >
              {panelStateText}
            </span>
            <button
              type="button"
              data-coding-save-now
              className="app-secondary-action"
              aria-keyshortcuts="Control+S Meta+S"
              disabled={paused || !saveNowUseful}
              onClick={() => void saveNow()}
              style={{ minHeight: 32 }}
            >{closureCopy.text("Save now")}</button>
          </div>
        </div>
      )}
      {paused ? (
        <p
          role="status"
          data-coding-submission-note={submission!.phase}
          style={{ margin: 0, fontSize: 12, color: "#334155", overflowWrap: "anywhere" }}
        >
          {codingSubmissionNote(submission!.phase)}
        </p>
      ) : null}
      {/* IR-02 — a disabled fieldset pauses every control (inputs, Retry,
          Reload) during a decision submission; drafts stay as entered. */}
      <fieldset
        disabled={paused}
        data-coding-fields
        data-coding-paused={paused ? "true" : "false"}
        aria-busy={paused || undefined}
        style={{ display: "flex", flexDirection: "column", gap: 12, border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
      {fields.map((f) => {
        const current = valueMap.get(f.id);
        const isMissing = f.required && unfulfilledFieldIds.has(f.id);
        return (
          <FieldRow
            key={f.id}
            field={f}
            current={current}
            isMissing={isMissing}
            readOnly={readOnly}
            canClear={Boolean(onClear)}
            status={statuses[f.id] ?? IDLE}
            editing={Boolean(editing[f.id])}
            stale={isStale(f.id)}
            serverCurrent={isCurrent(f.id)}
            resyncToken={resync[f.id] ?? 0}
            canReload={Boolean(onReload)}
            send={send}
            queue={queue}
            failLocally={failLocally}
            setEditing={setFieldEditing}
            retry={retry}
            reload={reload}
            registerIntent={registerIntent}
            registerCommit={registerCommit}
          />
        );
      })}
      </fieldset>
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-coding-live
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0 0 0 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        {announcement}
      </p>
    </section>
  );
}

// =============================================================================
// Field row
// =============================================================================

type RowApi = {
  send: (field: CodingFieldRow, op: SaveOp) => Promise<void>;
  queue: (fieldId: string) => void;
  failLocally: (field: CodingFieldRow, message: string) => void;
  setEditing: (fieldId: string, on: boolean) => void;
  /** Register the widget's CURRENT intended op (Retry sends it). */
  registerIntent: (fieldId: string, get: (() => SaveOp | null) | null) => void;
  /** IR-02 — register "save what is entered now" (a decision flushes it). */
  registerCommit: (fieldId: string, commit: (() => void) | null) => void;
};

type StatusApi = {
  retry: (field: CodingFieldRow, fallback: SaveOp | null, baseRevision?: number) => void;
  reload: (field: CodingFieldRow) => void;
};

function FieldRow({
  field,
  current,
  isMissing,
  readOnly,
  canClear,
  status,
  editing,
  stale,
  serverCurrent,
  resyncToken,
  canReload,
  send,
  queue,
  failLocally,
  setEditing,
  retry,
  reload,
  registerIntent,
  registerCommit,
}: {
  field: CodingFieldRow;
  current: CodingValueRow | undefined;
  isMissing: boolean;
  readOnly: boolean;
  canClear: boolean;
  status: FieldStatus;
  /** The reviewer has changed the entry and it is not sent yet. */
  editing: boolean;
  /** The server value is older than what this session saved: not shown. */
  stale: boolean;
  /** IR-01 — the server value is the acknowledged stored state. */
  serverCurrent: boolean;
  resyncToken: number;
  canReload: boolean;
} & RowApi &
  StatusApi) {
  const closureCopy = useClosureCopy();
  const labelId = codingLabelId(field.id);
  const displayLabel = codingFieldDisplayLabel(field);
  // Layout fix 2 (2026-12-01): the server's "missing" flag is only as fresh as
  // the last read. While the reviewer holds a draft, or a value is on its way,
  // the row does not repeat it; the widget then says "Required" only when its
  // own draft is empty (draft-aware).
  const pendingWrite =
    status.kind === "queued" ||
    ((status.kind === "saving" || status.kind === "saved") && status.op.kind === "write");
  const showServerMissing = isMissing && (readOnly || (!editing && !pendingWrite));
  return (
    <div data-closure-ui={closureCopy.locale}
      data-coding-field-row
      data-coding-field-id={field.id}
      data-coding-field-required={field.required ? "true" : "false"}
      data-coding-field-missing={isMissing ? "true" : "false"}
      style={{ display: "grid", gap: 4, minWidth: 0 }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}>
        {/* PRO-076: the label names the widget below it (aria-labelledby). */}
        <label id={labelId} style={{ fontSize: 12, color: "#0f172a", fontWeight: 600 }}>
          {displayLabel}
          {field.required ? (
            <span aria-hidden="true" style={{ color: "#b91c1c", marginLeft: 4 }}>{closureCopy.text("*")}</span>
          ) : null}
        </label>
        {readOnly ? null : (
          <FieldStatusLine field={field} status={status} editing={editing} retry={retry} reload={reload} canReload={canReload} />
        )}
      </div>
      {codingFieldHelp(field) ? <small style={{ color: "#64748b", fontSize: 11 }}>{codingFieldHelp(field)}</small> : null}
      {readOnly ? (
        // Layout fix 1: keep the stored line breaks and let each value pick
        // its own direction (Arabic/Hebrew read right-to-left).
        <p
          data-coding-read-only-value
          dir="auto"
          style={{
            margin: 0,
            fontSize: 13,
            color: "#0f172a",
            overflowWrap: "anywhere",
            whiteSpace: "pre-wrap",
            unicodeBidi: "plaintext",
            textAlign: "start",
          }}
        >
          {formatCodingValue(field, current?.value)}
        </p>
      ) : (
        <FieldWidget
          field={field}
          current={current}
          status={status}
          isMissing={showServerMissing}
          stale={stale}
          serverCurrent={serverCurrent}
          resyncToken={resyncToken}
          canClear={canClear}
          send={send}
          queue={queue}
          failLocally={failLocally}
          setEditing={setEditing}
          registerIntent={registerIntent}
          registerCommit={registerCommit}
        />
      )}
      {showServerMissing ? (
        <small data-coding-required-warning style={{ color: "#b45309", fontSize: 11 }}>{closureCopy.text("Required — the assessment is incomplete without it.")}</small>
      ) : null}
    </div>
  );
}

const statusButtonStyle = {
  fontSize: 11,
  padding: "2px 8px",
  minHeight: 24,
  borderRadius: 6,
  border: "1px solid #b91c1c",
  background: "#fff",
  color: "#b91c1c",
  cursor: "pointer",
};

function FieldStatusLine({
  field,
  status,
  editing,
  retry,
  reload,
  canReload,
}: {
  field: CodingFieldRow;
  status: FieldStatus;
  editing: boolean;
  canReload: boolean;
} & StatusApi) {
  const closureCopy = useClosureCopy();
  // Diagnosis D-1 — a field changed again after a save is NOT saved: it never
  // keeps the green "Saved" while the reviewer is typing. A failure stays
  // visible (with its action) unless the reviewer is correcting an entry the
  // panel's own checks refused. A debounced (queued) field is about to send.
  const failureShown = status.kind === "failed" && !(status.failKind === "invalid" && editing);
  if (!failureShown && status.kind !== "queued" && editing) {
    return (
      <small data-closure-ui={closureCopy.locale} data-coding-field-status="unsaved" style={{ fontSize: 11, color: "#92400e" }}>{closureCopy.text("Unsaved — saves when you leave the field")}</small>
    );
  }
  if (status.kind === "idle") return null;
  if (status.kind === "saving" || status.kind === "queued") {
    return (
      <small data-closure-ui={closureCopy.locale} data-coding-field-status="saving" style={{ fontSize: 11, color: "#475569" }}>{closureCopy.text("Saving…")}</small>
    );
  }
  if (status.kind === "saved") {
    return (
      <small data-closure-ui={closureCopy.locale} data-coding-field-status="saved" style={{ fontSize: 11, color: "#15803d" }}>{closureCopy.text("Saved")}</small>
    );
  }
  if (status.kind !== "failed") return null;
  const op = status.op;
  if (status.failKind === "invalid") {
    // The exact reason is shown under the entry (aria-describedby).
    return (
      <small data-closure-ui={closureCopy.locale} data-coding-field-status="failed" data-coding-field-failure="invalid" style={{ fontSize: 11, color: "#b91c1c" }}>{closureCopy.text("Not saved — fix the entry.")}</small>
    );
  }
  if (status.failKind === "conflict") {
    // Review remediation A — the server refused a stale change; the draft is
    // kept. Reload shows the stored value; Keep mine re-sends the reviewer's
    // current value based on what is stored now (an explicit overwrite).
    const base = status.currentRevision;
    return (
      <small data-closure-ui={closureCopy.locale}
        data-coding-field-status="failed"
        data-coding-field-failure="conflict"
        style={{ fontSize: 11, color: "#b91c1c", display: "inline-flex", gap: 6, alignItems: "baseline", flexWrap: "wrap" }}
      >
        <span>{closureCopy.text("Not saved — ")}{status.message}</span>
        {status.currentValue !== undefined ? (
          <span data-coding-conflict-current style={{ color: "#334155", overflowWrap: "anywhere" }}>{closureCopy.text("Their value: ")}{formatCodingValue(field, status.currentValue)}
          </span>
        ) : null}
        {canReload ? (
          <button
            type="button"
            data-coding-field-reload
            onClick={() => reload(field)}
            aria-label={closureCopy.text(`Reload ${field.label}`)}
            style={statusButtonStyle}
          >{closureCopy.text("Reload")}</button>
        ) : null}
        {base !== undefined ? (
          <button
            type="button"
            data-coding-field-keep-mine
            onClick={() => retry(field, op, base)}
            aria-label={closureCopy.text(`Save my value for ${field.label} anyway`)}
            style={statusButtonStyle}
          >{closureCopy.text("Keep mine")}</button>
        ) : null}
      </small>
    );
  }
  return (
    <small data-closure-ui={closureCopy.locale}
      data-coding-field-status="failed"
      data-coding-field-failure={status.failKind}
      style={{ fontSize: 11, color: "#b91c1c", display: "inline-flex", gap: 6, alignItems: "baseline", flexWrap: "wrap" }}
    >
      <span>
        {status.failKind === "network" ? closureCopy.text("Not saved — no connection.") : closureCopy.text(`Not saved — ${status.message}`)}
      </span>
      {op ? (
        <button
          type="button"
          data-coding-field-retry
          // Retry sends the field's CURRENT intended value (the draft), not
          // the operation that failed.
          onClick={() => retry(field, op)}
          aria-label={closureCopy.text(`Retry saving ${field.label}`)}
          style={statusButtonStyle}
        >{closureCopy.text("Retry")}</button>
      ) : null}
    </small>
  );
}

function codingLabelId(fieldId: string): string {
  return `coding-field-label-${fieldId}`;
}

// =============================================================================
// Draft handling
// =============================================================================

/**
 * The value an input shows. Follows the server value whenever it changes,
 * except while the reviewer is editing the field or its save is in flight /
 * failed — then the reviewer's own entry stays.
 */
function useDraft<T>(server: T, serverKey: string, status: FieldStatus, sync: DraftSync) {
  const [draft, setDraftState] = useState<T>(server);
  const dirty = useRef(false);
  const lockedRef = useRef(false);
  const staleRef = useRef(false);
  const tokenRef = useRef(sync.resyncToken);
  lockedRef.current = status.kind === "saving" || status.kind === "queued" || status.kind === "failed";
  // Review remediation A — a server value OLDER than what this session saved
  // (a read that started before the save) never replaces the newer input.
  staleRef.current = sync.stale;
  useEffect(() => {
    if (tokenRef.current !== sync.resyncToken) {
      // Reload after a conflict: show the stored value again.
      tokenRef.current = sync.resyncToken;
      dirty.current = false;
      setDraftState(server);
      return;
    }
    if (dirty.current || lockedRef.current || staleRef.current) return;
    setDraftState(server);
    // Only a NEW server value re-syncs (serverKey), never a status change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverKey, sync.resyncToken]);
  const setDraft = useCallback((v: T) => {
    dirty.current = true;
    setDraftState(v);
  }, []);
  const settle = useCallback(() => {
    dirty.current = false;
  }, []);
  return { draft, setDraft, settle, dirty };
}

/**
 * Review remediation A — register what the widget would save NOW, so Retry
 * sends the current intended value (an edit made after a failure included).
 */
function useIntent(fieldId: string, register: RowApi["registerIntent"], get: () => SaveOp | null) {
  const getRef = useRef(get);
  getRef.current = get;
  // Layout, like the panel flusher: registered before the field can be used.
  useLayoutEffect(() => {
    register(fieldId, () => getRef.current());
    return () => register(fieldId, null);
  }, [fieldId, register]);
}

// =============================================================================
// Widgets
// =============================================================================

function FieldWidget({
  field,
  current,
  status,
  isMissing,
  stale,
  serverCurrent,
  resyncToken,
  canClear,
  send,
  queue,
  failLocally,
  setEditing,
  registerIntent,
  registerCommit,
}: {
  field: CodingFieldRow;
  current: CodingValueRow | undefined;
  status: FieldStatus;
  isMissing: boolean;
  stale: boolean;
  serverCurrent: boolean;
  resyncToken: number;
  canClear: boolean;
} & RowApi) {
  const v = (current?.value ?? {}) as Record<string, unknown>;
  const labelId = codingLabelId(field.id);
  const sync: DraftSync = { stale, current: serverCurrent, resyncToken };
  const props = { field, v, labelId, status, isMissing, sync, canClear, send, queue, failLocally, setEditing, registerIntent, registerCommit };
  switch (field.fieldType) {
    case "TEXT":
      return <TextWidget {...props} />;
    case "NUMERIC":
      return <NumericWidget {...props} />;
    case "BOOLEAN":
      return <BooleanWidget {...props} />;
    case "CONFIDENCE_SCORE":
      return <ConfidenceWidget {...props} />;
    case "REVIEWER_VERDICT":
      return (
        <ChoiceWidget
          {...props}
          payloadKey="verdict"
          options={REVIEWER_VERDICTS.map((x) => ({ value: x, label: codingEnumLabel(x) }))}
          serverValue={typeof v["verdict"] === "string" ? (v["verdict"] as string) : ""}
          toPayload={(val) => val}
        />
      );
    case "RISK_LEVEL":
      return (
        <ChoiceWidget
          {...props}
          payloadKey="risk"
          options={REVIEWER_RISK_LEVELS.map((x) => ({ value: x, label: codingEnumLabel(x) }))}
          serverValue={typeof v["risk"] === "string" ? (v["risk"] as string) : ""}
          toPayload={(val) => val}
        />
      );
    case "ESCALATION_LEVEL":
      return (
        <ChoiceWidget
          {...props}
          payloadKey="escalation"
          options={ESCALATION_LEVELS.map((x) => ({ value: String(x), label: `Level ${x}` }))}
          serverValue={typeof v["escalation"] === "number" ? String(v["escalation"]) : ""}
          toPayload={(val) => Number(val)}
        />
      );
    case "SINGLE_SELECT":
      return (
        <ChoiceWidget
          {...props}
          payloadKey="single"
          options={selectOptions(field)}
          serverValue={typeof v["single"] === "string" ? (v["single"] as string) : ""}
          toPayload={(val) => val}
        />
      );
    case "MULTI_SELECT":
      return <MultiWidget {...props} />;
  }
  return null;
}

/** How a widget's draft follows the server value (review remediation A). */
type DraftSync = {
  stale: boolean;
  /** IR-01 — the server value is the acknowledged stored state (not older). */
  current: boolean;
  resyncToken: number;
};

type WidgetProps = {
  field: CodingFieldRow;
  v: Record<string, unknown>;
  labelId: string;
  status: FieldStatus;
  /** The row already shows the server's "missing" warning (no draft held, nothing being sent). */
  isMissing: boolean;
  sync: DraftSync;
  canClear: boolean;
} & RowApi;

function selectOptions(field: CodingFieldRow): Array<{ value: string; label: string }> {
  const raw = (field.options ?? {})["options"];
  return Array.isArray(raw) ? (raw as Array<{ value: string; label: string }>) : [];
}

/**
 * The value the field is known to hold (or about to): the latest intent being
 * saved, or what the last successful save sent (the parent may not have
 * re-read yet), otherwise the server value. Review remediation A: emptying a
 * field whose first value is still saving must send a clear, not nothing.
 */
function knownValue(
  status: FieldStatus,
  key: string,
  server: string,
  format: (v: unknown) => string,
  serverCurrent: boolean,
): string {
  // IR-01 — once the server value is at least as new as this session's last
  // save, IT is what is stored: a "saved" operation of this session may have
  // been replaced since (another tab), so it never stands in for the server.
  if (status.kind === "saving" || (status.kind === "saved" && !serverCurrent)) {
    return status.op.kind === "clear" ? "" : format(status.op.value[key]);
  }
  return server;
}

/**
 * Skip a send identical to the one already saving, or saved when nothing
 * newer has been read since (IR-01: a newer stored value makes it obsolete).
 */
function alreadySent(status: FieldStatus, op: SaveOp, serverCurrent: boolean): boolean {
  if (status.kind === "saving") return opKey(status.op) === opKey(op);
  return status.kind === "saved" && !serverCurrent && opKey(status.op) === opKey(op);
}

/** IR-02 — register the widget's "save what is entered now" (latest closure). */
function useCommit(fieldId: string, register: RowApi["registerCommit"], commit: () => void) {
  const ref = useRef(commit);
  ref.current = commit;
  // Layout, like the panel flusher: registered before the field can be used.
  useLayoutEffect(() => {
    register(fieldId, () => ref.current());
    return () => register(fieldId, null);
  }, [fieldId, register]);
}

/** The text a TEXT entry over its limit shows (inline and on save). */
function textTooLongMessage(max: number): string {
  return `Too long — keep it to ${max.toLocaleString()} characters.`;
}

/** Ids for an entry's inline messages (aria-describedby). */
const fieldErrorId = (fieldId: string) => `coding-field-error-${fieldId}`;
const fieldRequiredId = (fieldId: string) => `coding-field-required-${fieldId}`;
const fieldHelpId = (fieldId: string) => `coding-field-help-${fieldId}`;
const REQUIRED_EMPTY_TEXT = "Required — the assessment is incomplete without it.";

function TextWidget({ field, v, labelId, status, isMissing, sync, canClear, send, failLocally, setEditing, registerIntent, registerCommit }: WidgetProps) {
  const closureCopy = useClosureCopy();
  const serverText = typeof v["text"] === "string" ? (v["text"] as string) : "";
  const { draft, setDraft, settle } = useDraft(serverText, serverText, status, sync);
  useIntent(field.id, registerIntent, () =>
    draft.trim().length === 0
      ? canClear
        ? { kind: "clear" }
        : null
      : draft.length > codingTextMax(field)
        ? null
        : { kind: "write", value: { text: draft } },
  );
  function commit() {
    settle();
    setEditing(field.id, false);
    const known = knownValue(status, "text", serverText, (x) => (typeof x === "string" ? x : ""), sync.current);
    if (draft.trim().length === 0) {
      // An emptied field is an explicit clear (when something was stored).
      if (known.length === 0 && status.kind !== "failed") return;
      if (!canClear) return;
      const op: SaveOp = { kind: "clear" };
      if (!alreadySent(status, op, sync.current)) void send(field, op);
      return;
    }
    if (draft.length > codingTextMax(field)) {
      failLocally(field, textTooLongMessage(codingTextMax(field)));
      return;
    }
    const op: SaveOp = { kind: "write", value: { text: draft } };
    if (draft === known && status.kind !== "failed") return;
    if (alreadySent(status, op, sync.current)) return;
    void send(field, op);
  }
  useCommit(field.id, registerCommit, commit);
  const max = codingTextMax(field);
  const tooLong = draft.length > max;
  const requiredEmpty = field.required && !isMissing && draft.trim().length === 0;
  const describedBy = [tooLong ? fieldErrorId(field.id) : null, requiredEmpty ? fieldRequiredId(field.id) : null, fieldHelpId(field.id)]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <textarea
        aria-labelledby={labelId}
        aria-describedby={describedBy}
        rows={3}
        value={draft}
        aria-invalid={tooLong || undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setEditing(field.id, true);
        }}
        onBlur={commit}
        style={widgetStyle}
      />
      {tooLong ? (
        <span id={fieldErrorId(field.id)} className="app-field-error" data-coding-field-error={field.id} style={{ margin: 0 }}>
          {textTooLongMessage(max)}
        </span>
      ) : null}
      {requiredEmpty ? (
        <small id={fieldRequiredId(field.id)} data-coding-field-required-empty={field.id} style={{ color: "#b45309", fontSize: 11 }}>
          {REQUIRED_EMPTY_TEXT}
        </small>
      ) : null}
      <span
        id={fieldHelpId(field.id)}
        className={tooLong ? "app-field-error" : "app-field-help"}
        data-coding-text-count={field.id}
        style={{ margin: 0 }}
      >
        {draft.length.toLocaleString()}{closureCopy.text(" / ")}{max.toLocaleString()}{closureCopy.text(" characters")}</span>
    </>
  );
}

/** Why a number entry cannot be saved (null when it can, or when it is empty). */
function numericEntryError(raw: string, field: Pick<CodingFieldRow, "options">): string | null {
  const s = raw.trim();
  if (s.length === 0) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return "Enter a number.";
  const b = codingNumericBounds(field);
  if ((b.min !== null && n < b.min) || (b.max !== null && n > b.max)) return numericRangeText(b);
  return null;
}

function NumericWidget({ field, v, labelId, status, isMissing, sync, canClear, send, failLocally, setEditing, registerIntent, registerCommit }: WidgetProps) {
  const serverNum = typeof v["number"] === "number" ? String(v["number"] as number) : "";
  const { draft, setDraft, settle } = useDraft(serverNum, serverNum, status, sync);
  useIntent(field.id, registerIntent, () => {
    const raw = draft.trim();
    if (raw.length === 0) return canClear ? { kind: "clear" } : null;
    return numericEntryError(raw, field) ? null : { kind: "write", value: { number: Number(raw) } };
  });
  function commit() {
    settle();
    setEditing(field.id, false);
    const raw = draft.trim();
    const known = knownValue(status, "number", serverNum, (x) => (typeof x === "number" ? String(x) : ""), sync.current);
    if (raw.length === 0) {
      if (known.length === 0 && status.kind !== "failed") return;
      if (!canClear) return;
      const op: SaveOp = { kind: "clear" };
      if (!alreadySent(status, op, sync.current)) void send(field, op);
      return;
    }
    const invalid = numericEntryError(raw, field);
    if (invalid) {
      failLocally(field, invalid);
      return;
    }
    const next = Number(raw);
    const op: SaveOp = { kind: "write", value: { number: next } };
    if (known !== "" && Number(known) === next && status.kind !== "failed") return;
    if (alreadySent(status, op, sync.current)) return;
    void send(field, op);
  }
  useCommit(field.id, registerCommit, commit);
  const bounds = codingNumericBounds(field);
  const hasBounds = bounds.min !== null || bounds.max !== null;
  const entryError = numericEntryError(draft, field);
  const requiredEmpty = field.required && !isMissing && draft.trim().length === 0;
  const describedBy = [
    entryError ? fieldErrorId(field.id) : null,
    requiredEmpty ? fieldRequiredId(field.id) : null,
    hasBounds && !entryError ? fieldHelpId(field.id) : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
    <input
      aria-labelledby={labelId}
      aria-describedby={describedBy || undefined}
      aria-invalid={entryError ? true : undefined}
      type="number"
      inputMode="decimal"
      min={bounds.min ?? undefined}
      max={bounds.max ?? undefined}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        setEditing(field.id, true);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
      style={widgetStyle}
    />
    {entryError ? (
      <span id={fieldErrorId(field.id)} className="app-field-error" data-coding-field-error={field.id} style={{ margin: 0 }}>
        {entryError}
      </span>
    ) : hasBounds ? (
      <span id={fieldHelpId(field.id)} className="app-field-help" data-coding-numeric-range={field.id} style={{ margin: 0 }}>
        {numericRangeText(bounds)}
      </span>
    ) : null}
    {requiredEmpty ? (
      <small id={fieldRequiredId(field.id)} data-coding-field-required-empty={field.id} style={{ color: "#b45309", fontSize: 11 }}>
        {REQUIRED_EMPTY_TEXT}
      </small>
    ) : null}
    </>
  );
}

function numericRangeText(b: { min: number | null; max: number | null }): string {
  if (b.min !== null && b.max !== null) return `Enter a number from ${b.min} to ${b.max}.`;
  if (b.min !== null) return `Enter a number of at least ${b.min}.`;
  if (b.max !== null) return `Enter a number of at most ${b.max}.`;
  return "Enter a number.";
}

function BooleanWidget({ field, v, labelId, status, sync, canClear, send }: WidgetProps) {
 const closureCopy = useClosureCopy();
  const serverChoice = v["boolean"] === true ? "yes" : v["boolean"] === false ? "no" : "unset";
  const { draft, setDraft, settle } = useDraft(serverChoice, serverChoice, status, sync);
  const name = `coding-boolean-${field.id}`;
  function choose(next: "unset" | "yes" | "no") {
    setDraft(next);
    settle();
    const op: SaveOp = next === "unset" ? { kind: "clear" } : { kind: "write", value: { boolean: next === "yes" } };
    void send(field, op);
  }
  const choices: Array<{ value: "unset" | "yes" | "no"; label: string }> = [
    ...(canClear || serverChoice === "unset" ? [{ value: "unset" as const, label: "Not set" }] : []),
    { value: "yes", label: "Yes" },
    { value: "no", label: "No" },
  ];
  return (
    <div role="radiogroup" aria-labelledby={labelId} data-coding-boolean style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
      {choices.map((c) => (
        <label key={c.value} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 13, minHeight: 32 }}>
          <input
            type="radio"
            name={name}
            value={c.value}
            checked={draft === c.value}
            disabled={c.value === "unset" && !canClear}
            onChange={() => choose(c.value)}
          />
          {closureCopy.text(c.label)}
        </label>
      ))}
    </div>
  );
}

const CONFIDENCE_DEBOUNCE_MS = 400;

function ConfidenceWidget({ field, v, labelId, status, sync, canClear, send, queue, setEditing, registerIntent, registerCommit }: WidgetProps) {
  const closureCopy = useClosureCopy();
  const serverConf = typeof v["confidence"] === "number" ? (v["confidence"] as number) : null;
  const { draft, setDraft, settle } = useDraft<number | null>(serverConf, String(serverConf), status, sync);
  useIntent(field.id, registerIntent, () =>
    draft === null ? (canClear ? { kind: "clear" } : null) : { kind: "write", value: { confidence: draft } },
  );
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<number | null>(draft);
  latest.current = draft;

  const flush = useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    settle();
    setEditing(field.id, false);
    const value = latest.current;
    if (value === null) return;
    void send(field, { kind: "write", value: { confidence: value } });
  }, [field, send, settle, setEditing]);
  useCommit(field.id, registerCommit, flush);

  useEffect(
    () => () => {
      // Unmount: the final value is still sent.
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
        const value = latest.current;
        if (value !== null) void send(field, { kind: "write", value: { confidence: value } });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function change(raw: string) {
    if (raw.trim() === "") return;
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    const clamped = Math.min(CONFIDENCE_SCORE_RANGE.max, Math.max(CONFIDENCE_SCORE_RANGE.min, Math.round(n)));
    setDraft(clamped);
    latest.current = clamped;
    setEditing(field.id, true);
    queue(field.id);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, CONFIDENCE_DEBOUNCE_MS);
  }

  function clear() {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setDraft(null);
    latest.current = null;
    settle();
    setEditing(field.id, false);
    void send(field, { kind: "clear" });
  }

  const unset = draft === null;
  const numberId = `${labelId}-number`;
  return (
    <div data-closure-ui={closureCopy.locale} data-coding-confidence data-coding-confidence-unset={unset ? "true" : "false"} style={{ display: "grid", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {/* Team experience 2026-11-29 — a range input always has a thumb, so
            with nothing stored it showed (and recorded, on a click or an arrow
            key) a midpoint the reviewer never chose. With no stored value only
            the number field is offered; the slider appears once a value exists. */}
        {unset ? null : (
          <input
            aria-labelledby={labelId}
            type="range"
            min={CONFIDENCE_SCORE_RANGE.min}
            max={CONFIDENCE_SCORE_RANGE.max}
            step={1}
            value={draft ?? CONFIDENCE_SCORE_RANGE.min}
            aria-valuetext={String(draft)}
            onChange={(e) => change(e.target.value)}
            onPointerUp={flush}
            onBlur={flush}
            data-coding-confidence-range
            style={{ flex: "1 1 160px" }}
          />
        )}
        <input
          id={numberId}
          aria-label={`${field.label} (0–100)`}
          type="number"
          min={CONFIDENCE_SCORE_RANGE.min}
          max={CONFIDENCE_SCORE_RANGE.max}
          step={1}
          value={draft ?? ""}
          placeholder={closureCopy.text("—")}
          onChange={(e) => change(e.target.value)}
          onBlur={flush}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              flush();
            }
          }}
          style={{ ...widgetStyle, width: 72 }}
        />
        <span data-coding-confidence-display style={{ fontSize: 12, color: "#334155" }}>
          {unset ? closureCopy.text("Not set — type a value from 0 to 100") : `${draft}`}
        </span>
        {canClear && !unset ? (
          <button type="button" data-coding-field-clear onClick={clear} style={clearButtonStyle}>{closureCopy.text("Clear")}</button>
        ) : null}
      </div>
    </div>
  );
}

function ChoiceWidget({
  field,
  labelId,
  status,
  sync,
  canClear,
  send,
  options,
  serverValue,
  payloadKey,
  toPayload,
}: WidgetProps & {
  options: ReadonlyArray<{ value: string; label: string }>;
  serverValue: string;
  payloadKey: string;
  toPayload: (val: string) => unknown;
}) {
  const closureCopy = useClosureCopy();
  const { draft, setDraft, settle } = useDraft(serverValue, serverValue, status, sync);
  return (
    <AppListbox
      ariaLabelledby={labelId}
      value={draft}
      options={[
        // "Not set" clears; offered whenever clearing is possible.
        ...(canClear || draft === "" ? [{ value: "", label: filterOptionLabel("Not set", closureCopy.locale) }] : []),
        ...options.map((o) => ({ value: o.value, label: o.label })),
      ]}
      onChange={(next) => {
        if (next === draft) return;
        setDraft(next);
        settle();
        if (next === "") {
          if (canClear) void send(field, { kind: "clear" });
          return;
        }
        void send(field, { kind: "write", value: { [payloadKey]: toPayload(next) } });
      }}
    />
  );
}

function MultiWidget({ field, v, labelId, status, sync, canClear, send }: WidgetProps) {
  const closureCopy = useClosureCopy();
  const serverSel = (Array.isArray(v["multi"]) ? (v["multi"] as unknown[]) : []).filter(
    (x): x is string => typeof x === "string",
  );
  const { draft, setDraft, settle } = useDraft<string[]>(serverSel, JSON.stringify(serverSel), status, sync);
  const opts = selectOptions(field);
  function commit(next: string[]) {
    setDraft(next);
    settle();
    if (next.length === 0) {
      if (canClear) void send(field, { kind: "clear" });
      else void send(field, { kind: "write", value: { multi: [] } });
      return;
    }
    void send(field, { kind: "write", value: { multi: next } });
  }
  return (
    <div data-closure-ui={closureCopy.locale} role="group" aria-labelledby={labelId} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {opts.map((o) => {
        const isOn = draft.includes(o.value);
        return (
          <button data-closure-ui={closureCopy.locale}
            key={o.value}
            type="button"
            aria-pressed={isOn}
            onClick={() => commit(isOn ? draft.filter((x) => x !== o.value) : [...draft, o.value])}
            style={{
              padding: "4px 10px",
              minHeight: 32,
              borderRadius: 999,
              border: `1px solid ${isOn ? "#0f172a" : "#cbd5e1"}`,
              background: isOn ? "#0f172a" : "#fff",
              color: isOn ? "#fafafa" : "#0f172a",
              fontSize: 11,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {o.label}
          </button>
        );
      })}
      {canClear && draft.length > 0 ? (
        <button type="button" data-coding-field-clear onClick={() => commit([])} style={clearButtonStyle}>{closureCopy.text("Clear")}</button>
      ) : null}
    </div>
  );
}

// =============================================================================
// Read-only formatting
// =============================================================================

/** A stored coding payload as plain text ("Not set" when absent). */
export function formatCodingValue(
  field: Pick<CodingFieldRow, "fieldType" | "options">,
  value: unknown,
): string {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const optLabel = (val: string) =>
    selectOptions(field as CodingFieldRow).find((o) => o.value === val)?.label ?? val;
  switch (field.fieldType) {
    case "TEXT":
      return typeof v["text"] === "string" && v["text"] ? (v["text"] as string) : "Not set";
    case "NUMERIC":
      return typeof v["number"] === "number" ? String(v["number"]) : "Not set";
    case "BOOLEAN":
      return v["boolean"] === true ? "Yes" : v["boolean"] === false ? "No" : "Not set";
    case "CONFIDENCE_SCORE":
      return typeof v["confidence"] === "number" ? `${v["confidence"]} / 100` : "Not set";
    case "REVIEWER_VERDICT":
      return typeof v["verdict"] === "string" ? codingEnumLabel(v["verdict"] as string) : "Not set";
    case "RISK_LEVEL":
      return typeof v["risk"] === "string" ? codingEnumLabel(v["risk"] as string) : "Not set";
    case "ESCALATION_LEVEL":
      return typeof v["escalation"] === "number" ? `Level ${v["escalation"]}` : "Not set";
    case "SINGLE_SELECT":
      return typeof v["single"] === "string" ? optLabel(v["single"] as string) : "Not set";
    case "MULTI_SELECT": {
      const sel = Array.isArray(v["multi"]) ? (v["multi"] as unknown[]).filter((x): x is string => typeof x === "string") : [];
      return sel.length ? sel.map(optLabel).join(", ") : "Not set";
    }
  }
  return "Not set";
}

const widgetStyle = {
  padding: "6px 8px",
  fontSize: 13,
  borderRadius: 6,
  border: "1px solid #cbd5e1",
  background: "#fff",
  width: "100%",
  boxSizing: "border-box" as const,
};

const clearButtonStyle = {
  fontSize: 11,
  padding: "4px 10px",
  minHeight: 32,
  borderRadius: 6,
  border: "1px solid #cbd5e1",
  background: "#fff",
  color: "#0f172a",
  cursor: "pointer",
};
