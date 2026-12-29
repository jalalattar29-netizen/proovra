"use client";
import { controlText } from "../../../../lib/customer-control-labels";
import { monitoringLabel } from "../../../../lib/monitoring-option-copy";
import {usePublicCompletionCopy as useExpansionCopy} from "../../../../lib/public-completion-copy/use-public-completion-copy";

/**
 * Monitoring → Escalations (`/reviewer-ops/sla?section=escalations`;
 * `/reviewer-ops/escalations` redirects here and keeps `?escalationId=`).
 *
 * WHAT AN ESCALATION ACTION IS (2026-12-01)
 * ---------------------------------------------------------------------------
 * Review decisions assess evidence. Escalation moves (acknowledge, reassign,
 * resolve, suppress) manage a REVIEW CONDITION — they never approve evidence,
 * record a decision or finish the review. A HIGH / CRITICAL escalation also
 * shows as an operational incident in Operations; that incident closes in the
 * same request when the escalation is resolved or suppressed here, and each
 * record shows its own status with a link to the other.
 *
 * THE ROW
 * ---------------------------------------------------------------------------
 * A compact row: review reference (the link that opens the review), severity
 * and status, the reason in one line with short restriction indicators, the
 * raised date (exact instant on hover / in `<time dateTime>`), and ONE
 * accessible Actions menu (AppRowMenu: arrows, Home/End, Escape returns focus
 * to the trigger). Everything else — summary, origin, assignee, resolution
 * note or suppression reason, exact timestamps, history, the linked incident
 * and every restriction in full — lives in the row's Details disclosure.
 * Below 900px the table stacks: each escalation is a card with the reference
 * and its Actions menu on the first line.
 *
 * RESTRICTIONS ARE CLASSED BY THE SERVER, NOT GUESSED HERE
 * ---------------------------------------------------------------------------
 * Every move in `viewerActions` carries `class`: state (the escalation's own
 * status rules it out), permission (the viewer's role), independence (the
 * two-person rule) or other. A closed escalation says "Resolved — no further
 * actions" to everyone; "View only" is shown only to a viewer whose role
 * cannot act on escalations at all (`viewerCanAct: false`) on an ACTIVE row.
 * The old rule treated "every move refused as not active" as view-only and
 * told owners their role could not act on any resolved escalation.
 * A permission or independence refusal is a disabled menu item whose short
 * reason is its accessible description; the full sentence is in Details.
 *
 * DIALOGS keep the typed text and show a refusal INSIDE the dialog; a success
 * names the escalation. Resolving or suppressing an escalation that requires
 * an independent second decision says that requirement will be lifted.
 *
 * DEEP LINKS (`?escalationId=`) open the list on All; an escalation beyond the
 * first page is read by id and shown first. The linked row is scrolled into
 * view, focused, highlighted and its details opened. A failed read says it
 * could not be loaded and offers Retry; only an empty answer says the
 * escalation is not visible here.
 */

import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ReassignDialog } from "../[reviewId]/_components/InspectorDialogs";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { MoreHorizontal } from "lucide-react";

import { apiFetch } from "../../../../lib/api";
import {
  StepUpModal,
  isStepUpCancelled,
  stepUpCancelMessage,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import { useActiveSpaceId } from "../../../../lib/platform-context";
import {
  NoEscalationsEmptyState,
  RuntimeStatusBanner,
} from "../../../../components/operational";
import {
  ReviewerReasonModal,
  type ReviewerReasonKind,
} from "../components/ReviewerReasonModal";
import { formatUserDateTime, formatUserDateTimeCompact } from "../../../../lib/date";
import { AppRowMenu, type AppRowAction } from "../../../../components/app-primitives";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import type { AppTone } from "../../../../components/app-primitives/AppStatusBadge";
import { escalationSeverityLabel, escalationSeverityTone } from "../../../../lib/reviewer-workspace/review-status";
import { FilterBar } from "../../../../components/ui/FilterBar";
import { recordReference } from "../../../../lib/short-id";
import "../../../../components/reviewer-experience/review-surfaces.css";
import {
  REVIEW_REFUSAL_MESSAGES,
  escalationRefusalClass,
  presentReviewEscalationSummary,
  secondReviewCauseLabel,
  type EscalationRefusalClass,
} from "@proovra/shared";
import type {
  EscalationHistoryEntry,
  EscalationRowRemediation,
  EscalationViewerAction,
} from "../../../../lib/reviewer-workspace/reviewer-api";
import { escalationReasonLabel } from "../../../../lib/labels/governanceReviewLabels";
import { useReviewDestinationResolver } from "../../../../components/reviewer-experience/reviewDestination";
import {
  ESCALATION_STATUS_FILTERS,
  type EscalationStatusFilter,
} from "../../../../components/reviewer-experience/monitoringDisplay";

type EscalationStatus =
  | "OPEN"
  | "ACKNOWLEDGED"
  | "REASSIGNED"
  | "RESOLVED"
  | "SUPPRESSED";

type EscalationProjection = {
  id: string;
  teamId: string;
  workflowId: string;
  evidenceId: string | null;
  reason: string;
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  status: EscalationStatus;
  safeSummary: string;
  createdAt: string;
  updatedAt: string;
  acknowledgedAtUtc: string | null;
  resolvedAtUtc: string | null;
  resolutionNote: string | null;
  suppressedAtUtc: string | null;
  suppressionReason: string | null;
  assignedToUserId: string | null;
  incidentId: string | null;
  /** Display name of the person who raised it; null for an automatic escalation. */
  createdByName?: string | null;
} & EscalationRowRemediation;

type EscalationMove = EscalationViewerAction["action"];
const MOVES: ReadonlyArray<EscalationMove> = ["acknowledge", "reassign", "resolve", "suppress"];

// ---------------------------------------------------------------------------
// Copy. Escalation wording WINS over the generic review refusal copy for an
// escalation move ("Only the assigned reviewer…" is about a review decision).
// ---------------------------------------------------------------------------

/** The full sentence for a refusal reason (Details, dialogs, page alerts). */
const ESCALATION_REFUSAL_COPY: Readonly<Record<string, string>> = {
  escalation_not_active: "This escalation is closed; there is nothing further to do on it.",
  already_acknowledged: "This escalation is already acknowledged.",
  review_escalation_terminal:
    "This escalation was already resolved or suppressed, so nothing was changed. Reload to see its current state.",
  review_invalid_transition:
    "This escalation changed while you were working on it, so nothing was changed. Reload and try again.",
  reviewer_required:
    "Your role can view escalations but not act on them. An owner, admin or member with review permission can.",
  review_assign_required:
    "Reassigning an escalation needs assignment permission (owner, admin or assignment manager).",
  review_bulk_required: "Only a workspace owner or admin can suppress an escalation.",
  owner_or_admin_required: "Only a workspace owner or admin can suppress an escalation.",
  independent_resolver_required:
    "This escalation requires an independent second decision; only an owner or admin who is not the review's reviewer can resolve or suppress it.",
  resolver_is_assignee:
    "You are assigned to this review, and this escalation requires an independent second decision; another owner or admin must resolve or suppress it.",
  resolver_decided_this_round:
    "You decided this review in its current round, and this escalation requires an independent second decision; another owner or admin must resolve or suppress it.",
  review_note_required: "A note is required. Write what was done or why, then try again.",
  review_assignee_not_eligible:
    "That person cannot take this escalation (membership, review permission or access to the record). Choose someone else.",
  review_assignee_not_placed:
    "That person is not in a Collaboration Team yet, so they cannot be given work. Choose someone else or place them first.",
  review_escalation_not_found: "This escalation is no longer visible to you here. Reload the list.",
};

/** The short reason shown under a disabled menu item (its accessible description). */
const ESCALATION_REFUSAL_SHORT: Readonly<Record<string, string>> = {
  reviewer_required: "Your role can view only",
  review_assign_required: "Needs assignment permission",
  review_bulk_required: "Owner or admin only",
  owner_or_admin_required: "Owner or admin only",
  independent_resolver_required: "Needs an independent owner or admin",
  resolver_is_assignee: "Needs an independent owner or admin",
  resolver_decided_this_round: "Needs an independent owner or admin",
};

export function escalationMoveReason(reason: string | null | undefined): string {
  const key = (reason ?? "").trim();
  return (
    ESCALATION_REFUSAL_COPY[key] ??
    REVIEW_REFUSAL_MESSAGES[key] ??
    "This move is not available on this escalation right now."
  );
}

function shortReason(reason: string | null | undefined): string {
  const key = (reason ?? "").trim();
  return ESCALATION_REFUSAL_SHORT[key] ?? escalationMoveReason(key);
}

/** A verdict's class: the server's when present, else from the shared reason catalog. */
function verdictClass(a: EscalationViewerAction): EscalationRefusalClass | null {
  if (a.allowed) return null;
  return a.class ?? escalationRefusalClass(a.reason);
}

/** The refusal reason a thrown move error carries, wherever the route put it. */
function refusalReasonOf(err: unknown): string | null {
  const x = (err ?? {}) as {
    code?: unknown;
    details?: { reason?: unknown } | null;
    body?: { error?: { reason?: unknown; details?: { reason?: unknown } | null } };
  };
  const reason = x.details?.reason ?? x.body?.error?.details?.reason ?? x.body?.error?.reason;
  if (typeof reason === "string" && reason) return reason;
  const code = typeof x.code === "string" ? x.code.toLowerCase() : "";
  return ESCALATION_REFUSAL_COPY[code] ? code : null;
}

/** The sentence for a failed move: escalation copy, then review copy, then the safe generic. */
function describeMoveFailure(err: unknown, fallback: string): string {
  const reason = refusalReasonOf(err);
  if (reason && (ESCALATION_REFUSAL_COPY[reason] || REVIEW_REFUSAL_MESSAGES[reason])) return escalationMoveReason(reason);
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "NETWORK_ERROR") {
    return "The connection dropped before the server answered. Reload to check whether the escalation changed before trying again.";
  }
  return toSafeUserError(err, { message: fallback }).message;
}

/** F-03 — whether the escalation requires an independent second decision, in words. */
function independenceText(e: EscalationProjection): string | null {
  if (e.independenceCause === undefined) return null;
  if (e.independenceCause === null) return "Administrative — does not change who decides the review.";
  const cause = secondReviewCauseLabel(e.independenceCause);
  return `Requires an independent second decision${cause ? ` because ${cause}` : ""}.`;
}

const SEVERITY_FILTERS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "All severities" },
  { value: "INFO", label: "Info" },
  { value: "WARNING", label: "Warning" },
  { value: "HIGH", label: "High" },
  { value: "CRITICAL", label: "Critical" },
];

const STATUS_LABEL: Record<EscalationStatus, string> = {
  OPEN: "Open",
  ACKNOWLEDGED: "Acknowledged",
  REASSIGNED: "Reassigned",
  RESOLVED: "Resolved",
  SUPPRESSED: "Suppressed",
};

const INCIDENT_STATUS_LABEL: Readonly<Record<string, string>> = {
  OPEN: "Open",
  ACKNOWLEDGED: "Acknowledged",
  RESOLVED: "Resolved",
  SUPPRESSED: "Suppressed",
};

const HISTORY_LABEL: Record<EscalationHistoryEntry["event"], string> = {
  raised: "Raised",
  acknowledged: "Acknowledged",
  reassigned: "Reassigned",
  resolved: "Resolved",
  suppressed: "Suppressed",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isClosed(e: EscalationProjection): boolean {
  return e.status === "RESOLVED" || e.status === "SUPPRESSED";
}

/** The ref a person reads ("Evidence ref …" / "Review ref …"). */
function escalationRef(e: EscalationProjection): string {
  return e.evidenceId ? recordReference("Evidence", e.evidenceId) : recordReference("Review", e.workflowId);
}

/**
 * The viewer cannot act on escalations at all (role), on an ACTIVE row. Never
 * true for a closed row: there the state is the answer.
 */
function viewOnly(e: EscalationProjection): boolean {
  if (isClosed(e)) return false;
  if (typeof e.viewerCanAct === "boolean") return !e.viewerCanAct;
  // Older API: every move refused for the viewer's role.
  return (
    Array.isArray(e.viewerActions) &&
    e.viewerActions.length > 0 &&
    e.viewerActions.every((a) => !a.allowed && a.reason === "reviewer_required")
  );
}

/** The verdict for one move, from the server; an older API without verdicts keeps the status rule. */
function verdictFor(e: EscalationProjection, move: EscalationMove): EscalationViewerAction {
  const a = e.viewerActions?.find((x) => x.action === move);
  if (a) return a;
  // A server that projected moves but not this one does not offer it.
  if (Array.isArray(e.viewerActions)) return { action: move, allowed: false, reason: "not_projected", class: "state" };
  if (isClosed(e)) return { action: move, allowed: false, reason: "escalation_not_active", class: "state" };
  if (move === "acknowledge" && e.status === "ACKNOWLEDGED") {
    return { action: move, allowed: false, reason: "already_acknowledged", class: "state" };
  }
  return { action: move, allowed: true };
}

/**
 * The Escalations section of Monitoring. The Monitoring page applies the
 * `review.sla` gate and shows this section only where `review.escalations`
 * resolves for the actor (PERSONAL_OR_ORG + reviewer operations, TEAM-SPEC R1).
 */
export function EscalationsSection() {
  const expansionCopy = useExpansionCopy();
  const teamId = useActiveSpaceId();
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawEscalationId = searchParams?.get("escalationId") ?? null;
  const focusEscalationId =
    rawEscalationId && UUID_RE.test(rawEscalationId) ? rawEscalationId : null;
  const resolveDestination = useReviewDestinationResolver();
  const inspectorDestination = resolveDestination("review.queue_detail");
  const operationsDestination = resolveDestination("workspace.operations");
  const [rows, setRows] = useState<EscalationProjection[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  // A deep link opens on All so the linked escalation is found whatever its state.
  const [status, setStatus] = useState<EscalationStatusFilter>(
    focusEscalationId ? "ALL" : "ACTIVE",
  );
  const [severity, setSeverity] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reasonModal, setReasonModal] = useState<{
    kind: ReviewerReasonKind;
    escalation: EscalationProjection;
  } | null>(null);
  /** A refusal of the open dialog's request, shown INSIDE the dialog. */
  const [modalError, setModalError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [reassignFor, setReassignFor] = useState<EscalationProjection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);
  const toggleExpanded = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  // Every read carries a generation; a slower response for an older filter is dropped.
  const loadGenerationRef = useRef(0);

  const load = useCallback(() => {
    if (!teamId) return;
    const generation = ++loadGenerationRef.current;
    const qs = new URLSearchParams();
    qs.set("teamId", teamId);
    qs.set("status", status);
    if (severity) qs.set("severity", severity);
    qs.set("limit", "100");
    apiFetch(`/v1/reviewer-ops/escalations?${qs.toString()}`, {
      method: "GET",
    })
      .then((r: { escalations?: EscalationProjection[]; total?: number }) => {
        if (generation !== loadGenerationRef.current) return;
        const list = r.escalations ?? [];
        setRows(list);
        setTotal(typeof r.total === "number" && Number.isFinite(r.total) ? r.total : list.length);
        setError(null);
      })
      .catch((err: { message?: string }) => {
        if (generation !== loadGenerationRef.current) return;
        setError(toSafeUserError(err, { message: "Could not load escalations." }).message);
      });
  }, [teamId, status, severity]);

  useEffect(() => {
    setRows(null);
    load();
  }, [load]);

  // A linked escalation outside the listed page (beyond the first 100, or
  // filtered out) is read by id and shown first. A FAILED read is said as
  // such, with Retry; only an empty answer means "not visible to you here".
  type Linked =
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "found"; row: EscalationProjection }
    | { kind: "none" }
    | { kind: "failed" };
  const [linked, setLinked] = useState<Linked>({ kind: "idle" });
  const [linkAttempt, setLinkAttempt] = useState(0);
  const listedHasLink = focusEscalationId !== null && rows !== null && rows.some((r) => r.id === focusEscalationId);
  useEffect(() => {
    if (!teamId || !focusEscalationId || rows === null) return;
    if (listedHasLink) {
      setLinked({ kind: "idle" });
      return;
    }
    let live = true;
    setLinked((prev) => (prev.kind === "found" ? prev : { kind: "loading" }));
    apiFetch(
      `/v1/reviewer-ops/escalations?teamId=${encodeURIComponent(teamId)}&status=ALL&id=${encodeURIComponent(focusEscalationId)}&limit=1`,
      { method: "GET" },
    )
      .then((r: { escalations?: EscalationProjection[] }) => {
        if (!live) return;
        const row = r.escalations?.find((x) => x.id === focusEscalationId) ?? null;
        setLinked(row ? { kind: "found", row } : { kind: "none" });
      })
      .catch(() => {
        if (live) setLinked({ kind: "failed" });
      });
    return () => {
      live = false;
    };
  }, [teamId, focusEscalationId, rows, listedHasLink, linkAttempt]);

  const linkedRow = linked.kind === "found" ? linked.row : null;
  const shownRows =
    rows !== null && linkedRow && !rows.some((r) => r.id === linkedRow.id) ? [linkedRow, ...rows] : rows;
  const linkedRendered = focusEscalationId !== null && (shownRows ?? []).some((r) => r.id === focusEscalationId);

  // Bring the linked escalation to the person ONCE per link: scroll it into
  // view, move focus to it (announced by its accessible name) and open its
  // details.
  const arrivedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusEscalationId || !linkedRendered || arrivedForRef.current === focusEscalationId) return;
    arrivedForRef.current = focusEscalationId;
    setExpanded((prev) => (prev.has(focusEscalationId) ? prev : new Set(prev).add(focusEscalationId)));
    const el = document.getElementById(`escalation-${focusEscalationId}`);
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center" });
    const anchor = el?.querySelector<HTMLElement>("[data-escalation-anchor]");
    anchor?.focus();
  }, [focusEscalationId, linkedRendered]);

  // T-032 — resolve and suppress are step-up gated; the shared dialog runs
  // here, in place, and the reason dialog keeps its text meanwhile.
  const stepUp = useStepUpAction({ teamId });
  /**
   * Run a move. Resolves to null on success, or the refusal sentence. While a
   * dialog is open the sentence is shown INSIDE it (the caller decides); a
   * move started from the menu shows it as a page alert.
   */
  const act = useCallback(
    async (
      move: EscalationMove,
      e: EscalationProjection,
      body: Record<string, unknown>,
    ): Promise<string | null> => {
      if (!teamId) return "Workspace not ready.";
      setBusy(`${e.id}:${move}`);
      setNotice(null);
      setError(null);
      try {
        await stepUp.runStepUpAction((headers) =>
          apiFetch(
            `/v1/reviewer-ops/escalations/${encodeURIComponent(e.id)}/${move}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json", ...(headers ?? {}) },
              body: JSON.stringify({ teamId, ...body }),
            },
          ),
        );
        const leaves =
          status === "ACTIVE" && (move === "resolve" || move === "suppress")
            ? ` It is now listed under ${move === "resolve" ? "Resolved" : "Suppressed"}.`
            : "";
        setNotice(`Escalation on ${escalationRef(e)} ${MOVE_DONE[move]}.${leaves}`);
        load();
        return null;
      } catch (err) {
        return isStepUpCancelled(err)
          ? stepUpCancelMessage(
              err,
              `The escalation was not ${move === "suppress" ? "suppressed" : move === "resolve" ? "resolved" : "changed"}: identity confirmation was cancelled.`,
            )
          : describeMoveFailure(err, `Could not ${move} the escalation.`);
      } finally {
        setBusy(null);
      }
    },
    [teamId, load, stepUp, status],
  );

  // After a success the confirmation takes focus (the acted row may have left
  // the filtered list, taking the menu trigger with it).
  useEffect(() => {
    if (notice && noticeRef.current) noticeRef.current.focus();
  }, [notice]);

  const startMove = useCallback(
    (e: EscalationProjection, move: EscalationMove) => {
      setModalError(null);
      if (move === "acknowledge") {
        void act("acknowledge", e, {}).then((failure) => {
          if (failure) setError(failure);
        });
      } else if (move === "reassign") setReassignFor(e);
      else if (move === "resolve") setReasonModal({ kind: "ESCALATION_RESOLVE", escalation: e });
      else setReasonModal({ kind: "ESCALATION_SUPPRESS", escalation: e });
    },
    [act],
  );

  if (!teamId) {
    return <p className="app-field-help" data-escalations-loading>{expansionCopy.text("Loading workspace…")}</p>;
  }

  const shown = rows?.length ?? 0;
  const linkedPrepended = linkedRow !== null && rows !== null && !rows.some((r) => r.id === linkedRow.id);
  const linkedMissing = focusEscalationId !== null && rows !== null && !listedHasLink && linked.kind === "none";
  const linkedFailed = focusEscalationId !== null && rows !== null && !listedHasLink && linked.kind === "failed";
  const dialogEscalation = reasonModal?.escalation ?? null;

  return (
    <div className="review-monitoring-section" data-monitoring-section-body="escalations">
      <div className="review-toolbar review-monitoring-section__head">
        <p className="app-field-help" style={{ margin: 0 }}>{expansionCopy.text("Reviews that passed their deadline or were raised by a person. Open, acknowledged and reassigned escalations count toward deadline pressure.")}</p>
        <span className="review-toolbar__spacer" />
        <button
          type="button"
          className="app-secondary-action"
          onClick={load}
          disabled={busy !== null}
          data-escalations-refresh
        >{expansionCopy.text("Refresh")}</button>
      </div>

      <FilterBar>
        <FilterBar.Select
          label={expansionCopy.text("Status")}
          value={status}
          onChange={(v) => setStatus(v as EscalationStatusFilter)}
          options={ESCALATION_STATUS_FILTERS.map((s) => ({ value: s.value, label: monitoringLabel(s.label, expansionCopy.locale) }))}
        />
        <FilterBar.Select
          label={expansionCopy.text("Severity")}
          value={severity}
          onChange={setSeverity}
          options={SEVERITY_FILTERS.map((s) => ({ value: s.value, label: monitoringLabel(s.label, expansionCopy.locale) }))}
        />
      </FilterBar>

      {rows !== null && total !== null ? (
        <p className="app-field-help" data-escalations-count role="status">{expansionCopy.text("Showing ")}{shown}{expansionCopy.text(" of ")}{total}{expansionCopy.text(total === 1 ? " escalation" : " escalations")}{expansionCopy.text(".")}{status === "ACTIVE" ? expansionCopy.text(" Active means open, acknowledged or reassigned.") : ""}
          {linkedPrepended ? expansionCopy.text(" The linked escalation is shown first.") : ""}
        </p>
      ) : null}

      {linkedMissing ? (
        <div className="app-alert" role="status" data-escalation-link-missing>{expansionCopy.text("The linked escalation is not visible to you in this workspace. It may have been removed, or its review may be one you cannot open.")}</div>
      ) : null}
      {linkedFailed ? (
        <div className="app-alert app-alert--danger" role="alert" data-escalation-link-failed>{expansionCopy.text("The linked escalation could not be loaded.")}{" "}
          <button
            type="button"
            className="app-secondary-action"
            onClick={() => setLinkAttempt((n) => n + 1)}
            data-escalation-link-retry
          >{expansionCopy.text("Retry")}</button>
        </div>
      ) : null}

      {error ? (
        <div className="app-alert app-alert--danger" role="alert" data-escalations-error>
          {expansionCopy.text(error)}
        </div>
      ) : null}
      {notice ? (
        <div className="app-alert app-alert--ok" role="status" tabIndex={-1} ref={noticeRef} data-escalation-notice>
          {notice}
        </div>
      ) : null}

      <RuntimeStatusBanner requires={["reviewAutomation"]} />

      {rows === null ? (
        <p className="app-field-help" aria-live="polite" data-escalations-loading-rows>{expansionCopy.text("Loading escalations…")}</p>
      ) : (shownRows ?? []).length === 0 ? (
        <section className="app-panel app-panel__body">
          <NoEscalationsEmptyState filter={status} severityFiltered={severity !== ""} />
        </section>
      ) : (
        <div className="app-table-surface app-table-surface--scroll">
          <table
            className="app-table review-escalation-table"
            aria-label={expansionCopy.text("Escalations")}
            data-escalations-table
            data-responsive="stacked"
          >
            <thead>
              <tr>
                <th scope="col">{expansionCopy.text("Review")}</th>
                <th scope="col">{expansionCopy.text("Status")}</th>
                <th scope="col">{expansionCopy.text("Reason")}</th>
                <th scope="col">{expansionCopy.text("Raised")}</th>
                <th scope="col">
                  <span className="app-visually-hidden">{expansionCopy.text("Actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(shownRows ?? []).map((e) => (
                <EscalationRow
                  key={e.id}
                  e={e}
                  highlighted={e.id === focusEscalationId}
                  isOpen={expanded.has(e.id)}
                  busy={busy}
                  reviewHref={inspectorDestination ? `/reviewer-ops/${encodeURIComponent(e.workflowId)}` : null}
                  operationsHref={operationsDestination ? operationsDestination.href : null}
                  onToggle={() => toggleExpanded(e.id)}
                  onMove={(m) => startMove(e, m)}
                  onOpenReview={(href) => router.push(href)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ReviewerReasonModal
        kind={reasonModal?.kind ?? null}
        open={reasonModal !== null}
        error={modalError}
        titleOverride={
          dialogEscalation
            ? `${reasonModal?.kind === "ESCALATION_SUPPRESS" ? "Suppress" : "Resolve"} the escalation on ${escalationRef(dialogEscalation)}`
            : undefined
        }
        context={dialogEscalation ? <MoveDialogContext e={dialogEscalation} move={reasonModal?.kind === "ESCALATION_SUPPRESS" ? "suppress" : "resolve"} /> : null}
        onCancel={() => {
          setReasonModal(null);
          setModalError(null);
        }}
        onSubmit={async (text) => {
          if (!reasonModal) return;
          const { kind, escalation } = reasonModal;
          setModalError(null);
          const failure =
            kind === "ESCALATION_RESOLVE"
              ? await act("resolve", escalation, { resolutionNote: text })
              : await act("suppress", escalation, { suppressionReason: text });
          if (failure) setModalError(failure);
          else setReasonModal(null);
        }}
      />
      <ReassignDialog
        open={reassignFor !== null}
        teamId={teamId}
        handoff={false}
        excludeUserId={null}
        currentAssigneeUserId={reassignFor?.assignedToUserId ?? null}
        escalationId={reassignFor?.id ?? null}
        titleOverride={reassignFor ? `Reassign the escalation on ${escalationRef(reassignFor)}` : "Reassign this escalation"}
        confirmLabelOverride="Reassign escalation"
        onCancel={() => setReassignFor(null)}
        describeError={(err) => describeMoveFailure(err, "Could not load the people this escalation can go to.")}
        onSubmit={async (userId) => {
          if (!reassignFor) return null;
          const failure = await act("reassign", reassignFor, { newAssigneeUserId: userId });
          if (!failure) setReassignFor(null);
          return failure;
        }}
      />
      <StepUpModal control={stepUp} />
    </div>
  );
}

/** What the dialog says before a resolve / suppress: which escalation, and what it changes. */
function MoveDialogContext({ e, move }: { e: EscalationProjection; move: "resolve" | "suppress" }) {
  const expansionCopy = useExpansionCopy();
  const lifts = Boolean(e.forcesIndependentReview ?? e.independenceCause) && !isClosed(e);
  return (
    <div className="review-escalation-dialog__context">
      <p className="app-field-help" style={{ margin: 0 }} data-escalation-dialog-subject>
        {expansionCopy.text(escalationReasonLabel(e.reason))}{expansionCopy.text(" · ")}{expansionCopy.text(escalationSeverityLabel(e.severity))}{expansionCopy.text(" · ")}{expansionCopy.text(STATUS_LABEL[e.status])}{expansionCopy.text(". This")}{move === "resolve" ? expansionCopy.text(" closes") : expansionCopy.text(" silences")}{expansionCopy.text(" the escalation; it does not decide the review or approve evidence.")}{e.incident && e.incident.status !== "RESOLVED" ? expansionCopy.text(" Its operational incident closes with it.") : ""}
      </p>
      {lifts ? (
        <p className="app-alert app-alert--warn" style={{ margin: "6px 0 0" }} data-escalation-dialog-independence>{expansionCopy.text("This escalation requires an independent second decision on the review. Once it is ")}{move === "resolve" ? expansionCopy.text("resolved") : expansionCopy.text("suppressed")}{expansionCopy.text(", that requirement no longer comes from it (other reasons, such as a recorded disagreement, still apply).")}</p>
      ) : null}
    </div>
  );
}

function TimeStamp({ iso }: { iso: string | null | undefined }) {
  const expansionCopy = useExpansionCopy();
  if (!iso) return <>{expansionCopy.text("—")}</>;
  return <time dateTime={iso}>{formatUserDateTime(iso)}</time>;
}

function EscalationRow({
  e,
  highlighted,
  isOpen,
  busy,
  reviewHref,
  operationsHref,
  onToggle,
  onMove,
  onOpenReview,
}: {
  e: EscalationProjection;
  highlighted: boolean;
  isOpen: boolean;
  busy: string | null;
  reviewHref: string | null;
  operationsHref: string | null;
  onToggle: () => void;
  onMove: (move: EscalationMove) => void;
  onOpenReview: (href: string) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const ref = escalationRef(e);
  const detailsId = `escalation-${e.id}-details`;
  const closed = isClosed(e);
  const readOnly = viewOnly(e);
  const verdicts = MOVES.map((m) => verdictFor(e, m));
  const independenceBlocked = !closed && verdicts.some((v) => verdictClass(v) === "independence");

  const actions: AppRowAction[] = [];
  if (reviewHref) actions.push({ key: "open", label: "Open review", onSelect: () => onOpenReview(reviewHref) });
  if (!closed && !readOnly) {
    let firstMove = true;
    for (const v of verdicts) {
      const cls = verdictClass(v);
      // A move the escalation's own state rules out is not offered at all
      // (an acknowledged escalation is not "acknowledged again").
      if (cls === "state") continue;
      const separated = firstMove && actions.length > 0;
      firstMove = false;
      actions.push({
        key: v.action,
        label: MOVE_LABEL[v.action],
        onSelect: () => onMove(v.action),
        danger: v.action === "suppress",
        disabled: !v.allowed || busy !== null,
        pending: busy === `${e.id}:${v.action}`,
        ...(v.allowed ? {} : { description: shortReason(v.reason) }),
        separated,
      });
    }
  }
  actions.push({
    key: "details",
    label: isOpen ? "Hide details" : "Show details",
    onSelect: onToggle,
    separated: actions.length > 0,
  });

  // Full sentences for every refused move, grouped by class (Details).
  const refusals = verdicts.filter((v) => !v.allowed && verdictClass(v) !== "state");
  const byClass = new Map<string, { classLabel: string; reason: string; moves: string[] }>();
  for (const v of refusals) {
    const key = `${verdictClass(v)}:${v.reason}`;
    const entry = byClass.get(key) ?? {
      classLabel: CLASS_LABEL[verdictClass(v) ?? "other"],
      reason: escalationMoveReason(v.reason),
      moves: [],
    };
    entry.moves.push(MOVE_LABEL[v.action]);
    byClass.set(key, entry);
  }

  const lifts = Boolean(e.forcesIndependentReview ?? e.independenceCause) && !closed;

  return (
    <Fragment>
      <tr
        id={`escalation-${e.id}`}
        data-escalation-row={e.id}
        data-escalation-status={e.status}
        data-escalation-highlighted={highlighted ? "true" : undefined}
        data-review-row-selected={highlighted ? "true" : undefined}
        className="review-escalation-table__row"
      >
        <th scope="row" data-review-cell="ref" data-label={controlText("Review", expansionCopy.locale)}>
          <span
            className="review-escalation-table__anchor"
            tabIndex={-1}
            data-escalation-anchor
          >
            {highlighted ? <span className="app-visually-hidden">{expansionCopy.text("Linked escalation: ")}</span> : null}
            {reviewHref ? (
              <Link href={reviewHref} className="review-rows__ref review-escalation-table__ref" data-escalation-open-review>
                {expansionCopy.text(ref)}
              </Link>
            ) : (
              <span className="review-rows__ref review-escalation-table__ref">{expansionCopy.text(ref)}</span>
            )}
          </span>
        </th>
        <td data-review-cell="status" data-label="Status">
          <span className="app-status-text-row">
            <AppStatusText tone={escalationSeverityTone(e.severity)}>{expansionCopy.text(escalationSeverityLabel(e.severity))}</AppStatusText>
            <AppStatusText tone={statusTone(e.status)}>{expansionCopy.text(STATUS_LABEL[e.status] ?? "Unknown status")}</AppStatusText>
            {highlighted ? <AppStatusText tone="blue">{expansionCopy.text("Linked")}</AppStatusText> : null}
          </span>
        </td>
        <td data-review-cell="extra" data-label={controlText("Reason", expansionCopy.locale)}>
          <span className="review-escalation-table__reason">{expansionCopy.text(escalationReasonLabel(e.reason))}</span>
          <span className="review-escalation-table__flags">
            {closed ? (
              <span className="review-escalation-table__flag" data-escalation-terminal>
                {expansionCopy.text(STATUS_LABEL[e.status])}{expansionCopy.text(" — no further actions")}</span>
            ) : readOnly ? (
              <span className="review-escalation-table__flag" data-escalation-view-only data-escalation-restriction="view-only">{expansionCopy.text("View only")}<span className="app-visually-hidden">{expansionCopy.text(" — ")}{expansionCopy.text(escalationMoveReason("reviewer_required"))}</span>
              </span>
            ) : independenceBlocked ? (
              <span className="review-escalation-table__flag" data-escalation-restriction="independence">{expansionCopy.text("Independent closer needed")}</span>
            ) : null}
            {e.independenceCause && !closed ? (
              <span className="review-escalation-table__flag" data-escalation-independence={e.independenceCause}>{expansionCopy.text("Needs an independent decision")}</span>
            ) : null}
          </span>
        </td>
        <td data-review-cell="due" data-label={controlText("Raised", expansionCopy.locale)}>
          <time
            className="app-table__muted review-escalation-table__date"
            dateTime={e.createdAt}
            title={formatUserDateTime(e.createdAt)}
          >
            {formatUserDateTimeCompact(e.createdAt)}
          </time>
        </td>
        <td data-review-cell="actions" data-label={controlText("Actions", expansionCopy.locale)}>
          <AppRowMenu
            actions={actions.map(action => ({...action, label: expansionCopy.text(action.label), description: expansionCopy.text(action.description)}))}
            label={expansionCopy.text(`Actions for the escalation on ${expansionCopy.text(ref)}`)}
            dataPrefix="escalation"
            triggerLabel={expansionCopy.text("Actions")}
            triggerLabelClassName="review-escalation-table__menu-word"
            icon={<MoreHorizontal size={16} aria-hidden="true" />}
          />
        </td>
      </tr>
      {isOpen ? (
        <tr id={detailsId} data-escalation-details={e.id} className="review-escalation-table__details-row">
          <td colSpan={5}>
            <dl className="app-kv-list review-escalation-table__details">
              <div className="app-kv-row">
                <dt className="app-kv-key">{expansionCopy.text("Summary")}</dt>
                <dd className="app-kv-value">{presentReviewEscalationSummary(e.safeSummary)}</dd>
              </div>
              <div className="app-kv-row">
                <dt className="app-kv-key">{expansionCopy.text("Origin")}</dt>
                <dd className="app-kv-value">
                  {e.createdByName ? expansionCopy.text(`Raised by ${e.createdByName}`) : expansionCopy.text("Raised automatically")}{expansionCopy.text(" on ")}<TimeStamp iso={e.createdAt} />
                </dd>
              </div>
              {e.assignedToUserId ? (
                <div className="app-kv-row">
                  <dt className="app-kv-key">{expansionCopy.text("Assigned to")}</dt>
                  <dd className="app-kv-value">{e.assignedToName ?? expansionCopy.text("a workspace member")}</dd>
                </div>
              ) : null}
              {e.status === "RESOLVED" ? (
                <div className="app-kv-row" data-escalation-outcome="resolved">
                  <dt className="app-kv-key">{expansionCopy.text("Resolved")}</dt>
                  <dd className="app-kv-value">
                    <TimeStamp iso={e.resolvedAtUtc} />
                    {e.resolvedByName ? expansionCopy.text(` by ${e.resolvedByName}`) : expansionCopy.text(" by PROOVRA when the review was finished")}
                    {e.resolutionNote ? (
                      <span className="review-escalation-table__note" data-escalation-resolution-note>
                        {e.resolutionNote}
                      </span>
                    ) : null}
                  </dd>
                </div>
              ) : null}
              {e.status === "SUPPRESSED" ? (
                <div className="app-kv-row" data-escalation-outcome="suppressed">
                  <dt className="app-kv-key">{expansionCopy.text("Suppressed")}</dt>
                  <dd className="app-kv-value">
                    <TimeStamp iso={e.suppressedAtUtc} />
                    {e.suppressedByName ? expansionCopy.text(` by ${e.suppressedByName}`) : ""}
                    {e.suppressionReason ? (
                      <span className="review-escalation-table__note" data-escalation-suppression-reason>
                        {e.suppressionReason}
                      </span>
                    ) : null}
                  </dd>
                </div>
              ) : null}
              <div className="app-kv-row">
                <dt className="app-kv-key">{expansionCopy.text("History")}</dt>
                <dd className="app-kv-value">
                  <ol className="review-escalation-table__history" data-escalation-history>
                    {historyOf(e).map((h, i) => (
                      <li key={`${h.event}-${i}`} data-escalation-history-event={h.event}>
                        {expansionCopy.text(HISTORY_LABEL[h.event])} <TimeStamp iso={h.atUtc} />
                        {h.actorName ? expansionCopy.text(` by ${h.actorName}`) : h.event === "raised" ? expansionCopy.text(" automatically") : ""}
                        {h.event === "reassigned" && h.targetName ? expansionCopy.text(` to ${h.targetName}`) : ""}
                      </li>
                    ))}
                  </ol>
                </dd>
              </div>
              {independenceText(e) ? (
                <div className="app-kv-row">
                  <dt className="app-kv-key">{expansionCopy.text("Independence")}</dt>
                  <dd className="app-kv-value" data-escalation-independence-text>
                    {expansionCopy.text(independenceText(e))}
                    {e.independenceNote ? expansionCopy.text(` Note: ${e.independenceNote}`) : ""}
                    {lifts ? expansionCopy.text(" Resolving or suppressing this escalation lifts that requirement.") : ""}
                  </dd>
                </div>
              ) : null}
              {e.incidentId ? (
                <div className="app-kv-row">
                  <dt className="app-kv-key">{expansionCopy.text("Operational incident")}</dt>
                  <dd className="app-kv-value">
                    <span data-escalation-incident-status>
                      {e.incident ? expansionCopy.text(`Incident ${(INCIDENT_STATUS_LABEL[e.incident.status] ?? "status unknown").toLowerCase()}`) : expansionCopy.text("Incident status unavailable")}
                    </span>
                    {operationsHref ? (
                      <>
                        {" · "}
                        <Link
                          href={`${operationsHref}?incident=${encodeURIComponent(e.incidentId)}`}
                          className="app-inline-link"
                          data-escalation-incident-link
                        >{expansionCopy.text("Open in Operations")}</Link>
                      </>
                    ) : null}
                    <span className="review-escalation-table__note">{expansionCopy.text("The incident tracks this escalation in Operations. It closes when the escalation is resolved or suppressed here, and cannot be closed there while the escalation is active.")}</span>
                  </dd>
                </div>
              ) : null}
              {byClass.size > 0 ? (
                <div className="app-kv-row">
                  <dt className="app-kv-key">{expansionCopy.text("Restrictions")}</dt>
                  <dd className="app-kv-value" data-escalation-restrictions>
                    <ul className="review-escalation-table__history">
                      {Array.from(byClass.entries()).map(([key, r]) => (
                        <li key={key} data-escalation-action-reason={r.moves.join(",")} data-escalation-restriction-class={key.split(":")[0]}>
                          {r.moves.join(" and ")}{expansionCopy.text(" (")}{r.classLabel}{expansionCopy.text("): ")}{r.reason}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              ) : null}
            </dl>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

/** The server's history, or (older API) what the row's own timestamps prove. */
function historyOf(e: EscalationProjection): EscalationHistoryEntry[] {
  if (Array.isArray(e.history) && e.history.length > 0) return e.history;
  const out: EscalationHistoryEntry[] = [{ event: "raised", atUtc: e.createdAt, actorName: e.createdByName ?? null }];
  if (e.acknowledgedAtUtc) out.push({ event: "acknowledged", atUtc: e.acknowledgedAtUtc, actorName: e.acknowledgedByName ?? null });
  if (e.resolvedAtUtc) out.push({ event: "resolved", atUtc: e.resolvedAtUtc, actorName: e.resolvedByName ?? null });
  if (e.suppressedAtUtc) out.push({ event: "suppressed", atUtc: e.suppressedAtUtc, actorName: e.suppressedByName ?? null });
  return out;
}

const CLASS_LABEL: Record<EscalationRefusalClass, string> = {
  state: "state",
  permission: "your role",
  independence: "independence rule",
  input: "input",
  other: "not available",
};

const MOVE_LABEL: Record<EscalationMove, string> = {
  acknowledge: "Acknowledge",
  reassign: "Reassign",
  resolve: "Resolve",
  suppress: "Suppress",
};
const MOVE_DONE: Record<EscalationMove, string> = {
  acknowledge: "acknowledged",
  reassign: "reassigned",
  resolve: "resolved",
  suppress: "suppressed",
};

function statusTone(status: EscalationStatus): AppTone {
  switch (status) {
    case "OPEN":
      return "red";
    case "ACKNOWLEDGED":
      return "amber";
    case "REASSIGNED":
      return "blue";
    case "RESOLVED":
      return "green";
    case "SUPPRESSED":
    default:
      return "slate";
  }
}
