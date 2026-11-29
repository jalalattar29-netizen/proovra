"use client";

/**
 * Phase 25 — Escalation Console, now Monitoring → Escalations (stage D,
 * T-078): rendered as a section of the one Monitoring page
 * (`/reviewer-ops/sla?section=escalations`); `/reviewer-ops/escalations`
 * redirects there and keeps `?escalationId=`.
 *
 * Operator surface for the escalation lifecycle:
 *   - Filter by status / severity
 *   - Acknowledge / reassign / resolve / suppress
 *   - Link back to the review
 *   - Optional link to the operational incident
 *
 * TEAM-SPEC §2 item 7 / §3 (2026-11-23):
 *   - The default filter is "Active" (`status=ACTIVE`: open, acknowledged and
 *     reassigned), the same definition the SLA dashboard, analytics and the
 *     inspector use for "open escalation". It used to be exactly OPEN, so an
 *     acknowledged escalation counted on the SLA page and was missing here.
 *   - The API returns `total` under the same filters; the page says
 *     "Showing N of total".
 *   - The empty state names the filter ("No active escalations").
 *   - `?escalationId=` (from notifications and Operations rows) is honoured:
 *     the list opens on All, and the row is highlighted and scrolled to.
 *   - Links go through `reviewDestination`; no worker jargon in the copy.
 *
 * TEAM-UI-SPEC §1/§4 (round 3): the list is an `.app-table` riding the shared
 * `[data-responsive]` card cutover (no horizontal scroll on a phone; compact
 * row = review ref + severity, status + created, then actions). Row actions
 * are secondary (Acknowledge, Reassign, Resolve) and Suppress is the
 * destructive entry point (`app-secondary-action--danger`) — its dialog owns
 * the confirm. No row carries a primary.
 *
 * Review remediation 2026-11-27 (F-03): every Acknowledge / Reassign /
 * Resolve / Suppress control follows the row's `viewerActions` (the same
 * independence rule the mutation enforces); a closed control stays visible,
 * disabled, with its reason. Each row says whether the escalation requires an
 * independent second decision, and a refusal shows the review refusal copy.
 * The reassign target is still typed as a member id (ReviewerReasonModal) —
 * a picker is a follow-up.
 */

import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ReassignDialog } from "../[reviewId]/_components/InspectorDialogs";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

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
import { formatCellDateTime } from "../../../../lib/date";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import type { AppTone } from "../../../../components/app-primitives/AppStatusBadge";
import { escalationSeverityLabel, escalationSeverityTone } from "../../../../lib/reviewer-workspace/review-status";
import { FilterBar } from "../../../../components/ui/FilterBar";
import { recordReference } from "../../../../lib/short-id";
import "../../../../components/reviewer-experience/review-surfaces.css";
import {
  REVIEW_REFUSAL_MESSAGES,
  presentReviewEscalationSummary,
  secondReviewCauseLabel,
} from "@proovra/shared";
import type {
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

/** Why a move on an escalation is closed, in words (F-03). */
const ESCALATION_MOVE_REASONS: Readonly<Record<string, string>> = {
  already_acknowledged: "Already acknowledged.",
  escalation_not_active: "This escalation is no longer active.",
  owner_or_admin_required: "Only a workspace owner or admin can suppress an escalation.",
  review_assign_required: "Reassigning an escalation needs assignment permission (owner, admin or assignment manager).",
  reviewer_required: "Your workspace role can view escalations but not act on them. An owner, admin or member with review permission can.",
};

export function escalationMoveReason(reason: string | null | undefined): string {
  const key = (reason ?? "").trim();
  return (
    REVIEW_REFUSAL_MESSAGES[key] ??
    ESCALATION_MOVE_REASONS[key] ??
    "You cannot do this on this escalation."
  );
}

/**
 * F-03 — the control state of one move. With `viewerActions` (current API)
 * the server decides; without it (older API) the old status rule applies.
 * "hidden" for a move that does not apply to the escalation's state at all.
 */
/** Every move on this row is refused only because the viewer may not act on escalations. */
function viewOnlyEscalation(e: EscalationProjection): boolean {
  return (
    Array.isArray(e.viewerActions) &&
    e.viewerActions.length > 0 &&
    e.viewerActions.every((a) => !a.allowed && (a.reason === "reviewer_required" || a.reason === "escalation_not_active"))
  );
}

function moveState(
  e: EscalationProjection,
  move: EscalationMove,
): { kind: "open" } | { kind: "closed"; reason: string } | { kind: "hidden" } {
  const live = !["RESOLVED", "SUPPRESSED"].includes(e.status);
  if (Array.isArray(e.viewerActions)) {
    const a = e.viewerActions.find((x) => x.action === move);
    if (!a) return { kind: "hidden" };
    if (a.allowed) return { kind: "open" };
    if (a.reason === "escalation_not_active" || (move === "acknowledge" && a.reason === "already_acknowledged")) {
      return { kind: "hidden" };
    }
    return { kind: "closed", reason: escalationMoveReason(a.reason) };
  }
  if (move === "acknowledge") return e.status === "OPEN" ? { kind: "open" } : { kind: "hidden" };
  return live ? { kind: "open" } : { kind: "hidden" };
}

/** F-03 — whether the escalation requires an independent second decision, in words. */
function independenceText(e: EscalationProjection): string | null {
  if (e.independenceCause === undefined) return null;
  if (e.independenceCause === null) return "Administrative — does not change who decides the review.";
  const cause = secondReviewCauseLabel(e.independenceCause);
  return `Requires an independent second decision${cause ? ` because ${cause}` : ""}.`;
}

/** The refusal sentence for a move (details.reason first), else null. */
function escalationRefusal(err: unknown): string | null {
  const x = (err ?? {}) as { details?: { reason?: unknown } | null; body?: { error?: { details?: { reason?: unknown } | null } } };
  const reason = x.details?.reason ?? x.body?.error?.details?.reason;
  return typeof reason === "string" && REVIEW_REFUSAL_MESSAGES[reason] ? REVIEW_REFUSAL_MESSAGES[reason]! : null;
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Escalations section of Monitoring. The Monitoring page applies the
 * `review.sla` gate and shows this section only where `review.escalations`
 * resolves for the actor (PERSONAL_OR_ORG + reviewer operations, TEAM-SPEC R1).
 */
export function EscalationsSection() {
  // The ACTIVE workspace (personal or organization), from the canonical envelope.
  const teamId = useActiveSpaceId();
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
  // Phase 2.4 — structured reason modal replaces 3 window.prompt calls
  // (reassign / resolve / suppress). `reasonModal` holds the kind +
  // the escalation id the action targets.
  const [reasonModal, setReasonModal] = useState<{
    kind: ReviewerReasonKind;
    escalationId: string;
  } | null>(null);
  // Closure 2026-11-29 (UX-10 / E-2 / E-4) — expanded rows, the member picker
  // for Reassign, and a confirmation after every successful move.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [reassignFor, setReassignFor] = useState<EscalationProjection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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

  // Closure 2026-11-29 (E-3) — a linked escalation outside the listed page
  // (beyond the first 100, or filtered out) is read by id and shown above the
  // list; only when that read finds nothing does the page say it is not
  // visible here.
  const [linkedRow, setLinkedRow] = useState<EscalationProjection | null | "none">(null);
  useEffect(() => {
    if (!teamId || !focusEscalationId || rows === null) return;
    if (rows.some((r) => r.id === focusEscalationId)) {
      setLinkedRow(null);
      return;
    }
    let live = true;
    apiFetch(
      `/v1/reviewer-ops/escalations?teamId=${encodeURIComponent(teamId)}&status=ALL&id=${encodeURIComponent(focusEscalationId)}&limit=1`,
      { method: "GET" },
    )
      .then((r: { escalations?: EscalationProjection[] }) => {
        if (live) setLinkedRow(r.escalations?.[0] ?? "none");
      })
      .catch(() => {
        if (live) setLinkedRow("none");
      });
    return () => {
      live = false;
    };
  }, [teamId, focusEscalationId, rows]);

  // Scroll the linked escalation into view once it is rendered.
  useEffect(() => {
    if (!focusEscalationId || !rows) return;
    const el = document.getElementById(`escalation-${focusEscalationId}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "center" });
    }
  }, [focusEscalationId, rows]);

  // T-032 (stage B) — resolve and suppress are step-up gated (escalation
  // checkbox, session risk) and age gated (re-sign-in). The shared dialog runs
  // here, in place: a challenge retries once without re-typing, and a refusal
  // keeps the reason modal and its text open.
  const stepUp = useStepUpAction({ teamId });
  const act = useCallback(
    async (
      label: string,
      id: string,
      path: string,
      body: Record<string, unknown>,
    ): Promise<boolean> => {
      // PRO-R2-16 — true only on success, so the reason modal keeps its text on a refusal.
      if (!teamId) return false;
      setBusy(`${id}:${label}`);
      setNotice(null);
      setError(null);
      try {
        await stepUp.runStepUpAction((headers) =>
          apiFetch(
            `/v1/reviewer-ops/escalations/${encodeURIComponent(id)}/${path}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json", ...(headers ?? {}) },
              body: JSON.stringify({ teamId, ...body }),
            },
          ),
        );
        setNotice(MOVE_DONE[label] ?? "Escalation updated.");
        load();
        return true;
      } catch (err) {
        setError(
          isStepUpCancelled(err)
            ? stepUpCancelMessage(err, `The escalation was not ${label === "suppress" ? "suppressed" : label === "resolve" ? "resolved" : "changed"}: identity confirmation was cancelled.`)
            : escalationRefusal(err) ?? toSafeUserError(err, { message: `Could not ${label} the escalation.` }).message,
        );
        return false;
      } finally {
        setBusy(null);
      }
    },
    [teamId, load, stepUp],
  );

  const startMove = useCallback(
    (e: EscalationProjection, move: EscalationMove) => {
      if (move === "acknowledge") void act("acknowledge", e.id, "acknowledge", {});
      else if (move === "reassign") setReassignFor(e);
      else if (move === "resolve") setReasonModal({ kind: "ESCALATION_RESOLVE", escalationId: e.id });
      else setReasonModal({ kind: "ESCALATION_SUPPRESS", escalationId: e.id });
    },
    [act],
  );

  // While the envelope is still hydrating, render the bounded loading shell.
  if (!teamId) {
    return <p className="app-field-help" data-escalations-loading>Loading workspace…</p>;
  }

  const shown = rows?.length ?? 0;
  const linkedMissing =
    focusEscalationId !== null && rows !== null && !rows.some((r) => r.id === focusEscalationId) && linkedRow === "none";
  const shownRows =
    rows !== null && linkedRow && linkedRow !== "none" && !rows.some((r) => r.id === linkedRow.id) ? [linkedRow, ...rows] : rows;

  return (
    <div className="review-monitoring-section" data-monitoring-section-body="escalations">
      <div className="review-toolbar review-monitoring-section__head">
        <p className="app-field-help" style={{ margin: 0 }}>
          Reviews that passed their deadline or were raised by a person. Open, acknowledged and reassigned escalations count toward deadline pressure.
        </p>
        <span className="review-toolbar__spacer" />
        <button
          type="button"
          className="app-secondary-action"
          onClick={load}
          disabled={busy !== null}
          data-escalations-refresh
        >
          Refresh
        </button>
      </div>

      <FilterBar>
        <FilterBar.Select
          label="Status"
          value={status}
          onChange={(v) => setStatus(v as EscalationStatusFilter)}
          options={ESCALATION_STATUS_FILTERS.map((s) => ({ value: s.value, label: s.label }))}
        />
        <FilterBar.Select
          label="Severity"
          value={severity}
          onChange={setSeverity}
          options={SEVERITY_FILTERS.map((s) => ({ value: s.value, label: s.label }))}
        />
      </FilterBar>

      {rows !== null && total !== null ? (
        <p className="app-field-help" data-escalations-count role="status">
          Showing {shown} of {total} escalation{total === 1 ? "" : "s"}.
          {status === "ACTIVE" ? " Active means open, acknowledged or reassigned." : ""}
        </p>
      ) : null}

      {linkedMissing ? (
        <div className="app-alert" role="status" data-escalation-link-missing>
          The linked escalation is not visible to you in this workspace. It may have been removed, or
          its review may be one you cannot open.
        </div>
      ) : null}

      {error ? (
        <div className="app-alert app-alert--danger" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="app-alert app-alert--ok" role="status" data-escalation-notice>
          {notice}
        </div>
      ) : null}

      {/* Review automation only: a stale review automation pass is said here,
          in one line. Global service status lives in the header indicator. */}
      <RuntimeStatusBanner requires={["reviewAutomation"]} />

      {rows === null ? (
        <p className="app-field-help" aria-live="polite" data-escalations-loading-rows>
          Loading escalations…
        </p>
      ) : rows.length === 0 ? (
        <section className="app-panel app-panel__body">
          <NoEscalationsEmptyState filter={status} severityFiltered={severity !== ""} />
        </section>
      ) : (
        <div className="app-table-surface app-table-surface--scroll">
          {/* Closure 2026-11-29 (UX-10) — a concise primary row (review,
              severity + status, reason, raised, actions) and the secondary
              facts (summary, origin, independence, incident) behind a Details
              toggle. Only the moves this viewer may make are buttons; a move
              the server refuses is explained ONCE per row, not under every
              button. Reassign picks an eligible member (E-2). */}
          <table className="app-table review-escalation-table" aria-label="Escalations" data-escalations-table>
            <thead>
              <tr>
                <th scope="col">Review</th>
                <th scope="col">Severity and status</th>
                <th scope="col">Reason</th>
                <th scope="col">Raised</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(shownRows ?? []).map((e) => {
                const highlighted = e.id === focusEscalationId;
                const ref = e.evidenceId
                  ? recordReference("Evidence", e.evidenceId)
                  : recordReference("Review", e.workflowId);
                const reviewHref = `/reviewer-ops/${encodeURIComponent(e.workflowId)}`;
                const detailsId = `escalation-${e.id}-details`;
                const isOpen = expanded.has(e.id);
                const moves = (["acknowledge", "reassign", "resolve", "suppress"] as const).map((m) => ({ m, st: moveState(e, m) }));
                const allowedMoves = moves.filter((x) => x.st.kind === "open");
                const closedMoves = moves.filter((x): x is { m: EscalationMove; st: { kind: "closed"; reason: string } } => x.st.kind === "closed");
                // One explanation per distinct reason, naming the moves it blocks.
                const blocked = Array.from(
                  closedMoves.reduce((acc, x) => {
                    const list = acc.get(x.st.reason) ?? [];
                    list.push(MOVE_LABEL[x.m]);
                    acc.set(x.st.reason, list);
                    return acc;
                  }, new Map<string, string[]>()),
                );
                return (
                  <Fragment key={e.id}>
                  <tr
                    id={`escalation-${e.id}`}
                    data-escalation-row={e.id}
                    data-escalation-highlighted={highlighted ? "true" : undefined}
                    data-review-row-selected={highlighted ? "true" : undefined}
                  >
                    <th scope="row" data-review-cell="ref" data-label="Review">
                      {inspectorDestination ? (
                        <Link href={reviewHref} className="review-rows__ref review-escalation-table__ref">
                          {ref}
                        </Link>
                      ) : (
                        <span className="review-rows__ref review-escalation-table__ref">{ref}</span>
                      )}
                    </th>
                    <td data-review-cell="status" data-label="Severity and status">
                      <span className="app-status-text-row">
                        <AppStatusText tone={escalationSeverityTone(e.severity)}>{escalationSeverityLabel(e.severity)}</AppStatusText>
                        <AppStatusText tone={statusTone(e.status)}>{STATUS_LABEL[e.status] ?? "Unknown status"}</AppStatusText>
                        {highlighted ? <AppStatusText tone="blue">Linked</AppStatusText> : null}
                      </span>
                    </td>
                    <td data-review-cell="extra" data-label="Reason">
                      <span className="app-table__muted">{escalationReasonLabel(e.reason)}</span>
                      {e.independenceCause ? (
                        <span className="app-field-help review-escalation-table__tag" data-escalation-independence={e.independenceCause}>
                          Needs an independent decision
                        </span>
                      ) : null}
                    </td>
                    <td data-review-cell="due" data-label="Raised">
                      <span className="app-table__muted review-escalation-table__date">{formatCellDateTime(e.createdAt)}</span>
                      <span className="app-field-help review-escalation-table__tag" data-escalation-raised-by={e.createdByName ? "person" : "automatic"}>
                        {e.createdByName ? `by ${e.createdByName}` : "automatically"}
                      </span>
                    </td>
                    <td data-review-cell="actions" data-label="">
                      <div className="app-table__actions review-escalation-table__actions">
                        {inspectorDestination ? (
                          <Link href={reviewHref} className="app-ghost-action" data-escalation-action-open>
                            Open
                          </Link>
                        ) : null}
                        {viewOnlyEscalation(e)
                          ? null
                          : allowedMoves.map(({ m }) => (
                              <button
                                key={m}
                                type="button"
                                className={m === "suppress" ? "app-secondary-action app-secondary-action--danger" : "app-secondary-action"}
                                data-row-action
                                disabled={busy !== null}
                                onClick={() => startMove(e, m)}
                                {...{ [`data-escalation-action-${m}`]: "" }}
                                data-escalation-action-allowed="true"
                              >
                                {MOVE_LABEL[m]}
                              </button>
                            ))}
                        <button
                          type="button"
                          className="app-ghost-action"
                          aria-expanded={isOpen}
                          aria-controls={detailsId}
                          onClick={() => toggleExpanded(e.id)}
                          data-escalation-details-toggle
                        >
                          {isOpen ? "Hide details" : "Details"}
                        </button>
                      </div>
                      {viewOnlyEscalation(e) ? (
                        <p className="app-field-help review-escalation-table__blocked" data-escalation-view-only>
                          {escalationMoveReason("reviewer_required")}
                        </p>
                      ) : blocked.length > 0 ? (
                        <p className="app-field-help review-escalation-table__blocked" data-escalation-blocked>
                          {blocked.map(([reason, labels]) => (
                            <span key={reason} data-escalation-action-reason={labels.join(",")} style={{ display: "block" }}>
                              {labels.join(" and ")}: {reason}
                            </span>
                          ))}
                        </p>
                      ) : null}
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr id={detailsId} data-escalation-details={e.id} className="review-escalation-table__details-row">
                      <td colSpan={5}>
                        <dl className="app-kv-list review-escalation-table__details">
                          <div className="app-kv-row">
                            <dt className="app-kv-key">Summary</dt>
                            <dd className="app-kv-value">{presentReviewEscalationSummary(e.safeSummary)}</dd>
                          </div>
                          <div className="app-kv-row">
                            <dt className="app-kv-key">Origin</dt>
                            <dd className="app-kv-value">
                              {e.createdByName ? `Raised by ${e.createdByName}` : "Raised automatically"} on {formatCellDateTime(e.createdAt)}
                              {e.incidentId && operationsDestination ? (
                                <>
                                  {" · "}
                                  <Link href={operationsDestination.href}>View the related incident</Link>
                                </>
                              ) : null}
                            </dd>
                          </div>
                          {independenceText(e) ? (
                            <div className="app-kv-row">
                              <dt className="app-kv-key">Independence</dt>
                              <dd className="app-kv-value" data-escalation-independence-text>
                                {independenceText(e)}
                                {e.independenceNote ? ` Note: ${e.independenceNote}` : ""}
                              </dd>
                            </div>
                          ) : null}
                        </dl>
                      </td>
                    </tr>
                  ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Phase 2.4 — structured reason modal for reassign / resolve /
          suppress. Replaces 3 window.prompt calls. */}
      <ReviewerReasonModal
        kind={reasonModal?.kind ?? null}
        open={reasonModal !== null}
        onCancel={() => setReasonModal(null)}
        onSubmit={async (reason) => {
          if (!reasonModal) return;
          const { kind, escalationId } = reasonModal;
          let ok = false;
          if (kind === "ESCALATION_REASSIGN") {
            ok = await act("reassign", escalationId, "reassign", {
              newAssigneeUserId: reason,
            });
          } else if (kind === "ESCALATION_RESOLVE") {
            ok = await act("resolve", escalationId, "resolve", {
              resolutionNote: reason,
            });
          } else if (kind === "ESCALATION_SUPPRESS") {
            ok = await act("suppress", escalationId, "suppress", {
              suppressionReason: reason,
            });
          }
          if (ok) setReasonModal(null);
        }}
      />
      <ReassignDialog
        open={reassignFor !== null}
        teamId={teamId}
        handoff={false}
        excludeUserId={null}
        currentAssigneeUserId={reassignFor?.assignedToUserId ?? null}
        titleOverride="Reassign this escalation"
        confirmLabelOverride="Reassign escalation"
        onCancel={() => setReassignFor(null)}
        describeError={(err) => escalationRefusal(err) ?? toSafeUserError(err, { message: "Could not reassign the escalation." }).message}
        onSubmit={async (userId) => {
          if (!reassignFor) return null;
          const ok = await act("reassign", reassignFor.id, "reassign", { newAssigneeUserId: userId });
          if (ok) {
            setReassignFor(null);
            return null;
          }
          return "The escalation was not reassigned. The reason is shown above the table.";
        }}
      />
      <StepUpModal control={stepUp} />
    </div>
  );
}

const MOVE_LABEL: Record<EscalationMove, string> = {
  acknowledge: "Acknowledge",
  reassign: "Reassign",
  resolve: "Resolve",
  suppress: "Suppress",
};
const MOVE_DONE: Record<string, string> = {
  acknowledge: "Escalation acknowledged.",
  reassign: "Escalation reassigned.",
  resolve: "Escalation resolved.",
  suppress: "Escalation suppressed.",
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
