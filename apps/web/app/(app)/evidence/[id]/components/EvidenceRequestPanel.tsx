"use client";
import { filterOptionLabel } from "../../../../../lib/filter-option-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

/**
 * Phase 7 — Linked evidence requests panel.
 *
 * Renders the list of EvidenceRequests linked to the current evidence. Lets
 * authenticated workspace users create a new request (with optional intake
 * link generation) and shows responses + deliverable status as compact
 * cards. Renders nothing when there are no linked requests AND the
 * "Request additional evidence" affordance is opt-in.
 *
 * Privacy:
 *   - Calls only authenticated endpoints. Workspace-internal fields are
 *     OK to render here (reviewer notes, recipient email, etc.); they
 *     are scoped by membership server-side.
 *   - The raw intake-link token is captured in a one-shot reveal modal
 *     after creating + sending a request to an external recipient. The
 *     URL is held in component state ONLY while the dialog is open.
 */

import {
  canTransitionEvidenceRequest,
  identifierLabel,
  isTerminalEvidenceRequestStatus,
  type EvidenceRequestStatus,
} from "@proovra/shared";
import { AppListbox } from "../../../../../components/app-primitives";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { useEffect, useId, useRef, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
// PHASE 7 §10 — canonical context-safety primitives.
import {
  WorkspaceContextBanner,
  useWorkspaceContextSafety,
} from "../../../../../lib/platform-context";
import { formatUserDateTime } from "../../../../../lib/date";
import { EditDraftRequestDialog } from "../../../../../components/evidence-requests/EditDraftRequestDialog";
import {
  LEGACY_NEEDS_MORE_INFO_COPY,
  reviewerNoteStaysInternal,
  type NeedsMoreInfoDelivery,
} from "../../../../../lib/evidence/needs-more-info-delivery";

type RequestRow = {
  id: string;
  status: string;
  priority: string;
  requestType: string;
  title: string;
  instructions: string;
  dueAtUtc: string | null;
  recipientMode: string;
  recipientLabel: string | null;
  recipientEmail: string | null;
  intakeLinkId: string | null;
  reviewerNote: string | null;
  sentAtUtc: string | null;
  firstOpenedAtUtc: string | null;
  closedAtUtc: string | null;
  cancelledAtUtc: string | null;
  createdAt: string;
  deliverables: Array<{
    id: string;
    title: string;
    description: string;
    required: boolean;
    status: string;
    workflowStepId: string | null;
  }>;
  responses: Array<{
    id: string;
    status: string;
    responseEvidenceId: string | null;
    submittedAtUtc: string;
    submittedByExternalLabel: string | null;
    reviewerNote: string | null;
  }>;
  /** PRO-I1-01 — absent on an older API, which still emails the reviewer note. */
  needsMoreInfoDelivery?: NeedsMoreInfoDelivery;
};

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  OPEN: "Open",
  SENT: "Sent",
  VIEWED: "Viewed",
  IN_PROGRESS: "In progress",
  RESPONSE_RECEIVED: "Response received",
  UNDER_REVIEW: "Under internal review",
  PARTIALLY_FULFILLED: "Partially fulfilled",
  FULFILLED: "Fulfilled",
  NEEDS_MORE_INFO: "Needs additional context",
  CANCELLED: "Cancelled",
  CLOSED: "Closed",
};

const RESPONSE_STATUS_LABEL: Record<string, string> = {
  RECEIVED: "Received",
  UNDER_REVIEW: "Under internal review",
  ACCEPTED: "Accepted for internal review",
  NEEDS_MORE_INFO: "Needs additional context",
  REJECTED: "Rejected as insufficient",
};

const DELIVERABLE_LABEL: Record<string, string> = {
  PENDING: "Pending",
  PARTIALLY_FULFILLED: "Partially fulfilled",
  FULFILLED: "Fulfilled",
  WAIVED: "Waived",
  REJECTED: "Rejected as insufficient",
};

/**
 * R1-F-01 — a card offers only the transitions the shared state machine
 * allows (packages/shared evidence-request.ts), never a hard-coded predicate
 * that let DRAFT offer Close and OPEN/SENT offer Needs more info (409).
 */
function canMove(from: string, to: EvidenceRequestStatus): boolean {
  try {
    return canTransitionEvidenceRequest(from as EvidenceRequestStatus, to).ok;
  } catch {
    return false;
  }
}

/** A response may be decided only while it is undecided and its request is live. */
function responseDecidable(requestStatus: string, responseStatus: string): boolean {
  if (isTerminalEvidenceRequestStatus(requestStatus as EvidenceRequestStatus)) return false;
  return responseStatus === "RECEIVED" || responseStatus === "UNDER_REVIEW";
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const RECIPIENT_MODE_LABEL: Record<string, string> = {
  INTERNAL_USER: "Internal user",
  EXTERNAL_CONTRIBUTOR: "External contributor",
  ANONYMOUS_SOURCE: "Anonymous source",
  PSEUDONYMOUS_SOURCE: "Pseudonymous source",
};

export default function EvidenceRequestPanel({
  evidenceId,
  teamId,
}: {
  evidenceId: string;
  teamId: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const [requests, setRequests] = useState<RequestRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // T-143 (audit JRN-08 g) — a refused action is said inline, never in alert().
  const [actionError, setActionError] = useState<string | null>(null);
  const [featureDisabled, setFeatureDisabled] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [reveal, setReveal] = useState<{ url: string; followUp?: boolean } | null>(null);
  const revealTitleId = useId();
  const [noteDialog, setNoteDialog] = useState<{
    action: "cancel" | "close" | "needs-more-info" | "review" | "request-more";
    requestId: string;
    responseId?: string;
    status?: string;
    label: string;
    /** PRO-I1-01 — needs-more-info only: the API confirmed the note is not emailed. */
    noteStaysInternal?: boolean;
  } | null>(null);
  const [timelineFor, setTimelineFor] = useState<string | null>(null);
  // EP-0343 — the DRAFT being edited (PATCH /v1/evidence-requests/:id).
  const [editingDraft, setEditingDraft] = useState<string | null>(null);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    apiFetch(
      `/v1/evidence-requests?teamId=${encodeURIComponent(teamId)}&evidenceId=${encodeURIComponent(evidenceId)}`,
      { method: "GET" },
    )
      .then((res: { requests: RequestRow[] }) => {
        if (cancelled) return;
        setRequests(res.requests ?? []);
        setFeatureDisabled(false);
      })
      .catch((err: { message?: string; code?: string; statusCode?: number }) => {
        if (cancelled) return;
        // R1-F-07 — only the server's FEATURE_DISABLED hides the panel. Any
        // other 503 (overload SERVER_BUSY, maintenance) is retryable and is
        // said, not read as "the feature is switched off" until remount.
        if (err?.code === "FEATURE_DISABLED") {
          setFeatureDisabled(true);
          setRequests([]);
          return;
        }
        setError(toSafeUserError(err, { message: "Unable to load evidence requests." }).message);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, evidenceId]);

  async function reload() {
    if (!teamId) return;
    const res: { requests: RequestRow[] } = await apiFetch(
      `/v1/evidence-requests?teamId=${encodeURIComponent(teamId)}&evidenceId=${encodeURIComponent(evidenceId)}`,
      { method: "GET" },
    );
    setRequests(res.requests ?? []);
  }

  async function sendRequest(req: RequestRow) {
    try {
      const res: { rawToken: string | null; intakeUrl: string | null } =
        await apiFetch(`/v1/evidence-requests/${req.id}/send`, {
          method: "POST",
        });
      if (res.intakeUrl) setReveal({ url: res.intakeUrl });
    } catch (err) {
      const e = err as { message?: string };
      setActionError(toSafeUserError(e, { message: "Could not send request." }).message);
      return;
    }
    // R1-F-01 — the request WAS sent; a failed refresh is not "Could not send".
    try {
      await reload();
    } catch {
      setError("The request was sent, but the list could not be refreshed. Reload the page to see it.");
    }
  }

  async function reviewResponse(
    requestId: string,
    responseId: string,
    status: string,
    reviewerNote?: string | null,
  ) {
    try {
      await apiFetch(
        `/v1/evidence-requests/${requestId}/responses/${responseId}/review`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status, reviewerNote: reviewerNote ?? null }),
        },
      );
      await reload();
    } catch (err) {
      const e = err as { message?: string };
      setActionError(toSafeUserError(e, { message: "Could not update response." }).message);
    }
  }

  /**
   * R1-F-01 / EP-0377 — "Needs additional context" on a response is the
   * canonical request-more flow (the route the request page uses): the server
   * marks the response NEEDS_MORE_INFO and issues a fresh single-use intake
   * link in the same thread, revealed here once. Nothing is sent to the
   * contributor from this panel; the reviewer shares the link.
   */
  async function requestMoreEvidence(requestId: string, responseId: string, note: string) {
    const res: { rawToken?: string | null } | null = await apiFetch(
      `/v1/evidence-requests/${encodeURIComponent(requestId)}/responses/${encodeURIComponent(responseId)}/request-more`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reviewerNote: note, notifyContributor: false }),
      },
    );
    setNoteDialog(null);
    if (res?.rawToken) {
      const origin =
        typeof window !== "undefined" && window.location
          ? `${window.location.protocol}//${window.location.host}`
          : "";
      setReveal({ url: `${origin}/intake/${encodeURIComponent(res.rawToken)}`, followUp: true });
    }
    // The follow-up WAS created; a failed refresh is not "Could not create".
    try {
      await reload();
    } catch {
      setError("The follow-up link was created, but the list could not be refreshed. Reload the page to see it.");
    }
  }

  async function executeNoteAction(note: string, contributorMessage = "") {
    if (!noteDialog) return;
    if (noteDialog.action === "request-more") {
      if (!noteDialog.responseId) return;
      try {
        await requestMoreEvidence(noteDialog.requestId, noteDialog.responseId, note);
      } catch (err) {
        setActionError(toSafeUserError(err as { message?: string }, { message: "Could not create follow-up link." }).message);
      }
      return;
    }
    try {
      // D20 — cancel and close require a justification; the note the dialog
      // collected was never sent, so both were refused every time.
      if (noteDialog.action === "cancel") {
        await apiFetch(`/v1/evidence-requests/${noteDialog.requestId}/cancel`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reviewerNote: note }),
        });
      } else if (noteDialog.action === "close") {
        await apiFetch(`/v1/evidence-requests/${noteDialog.requestId}/close`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reviewerNote: note }),
        });
      } else if (noteDialog.action === "needs-more-info") {
        await apiFetch(
          `/v1/evidence-requests/${noteDialog.requestId}/needs-more-info`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            // PRO-I1-01 — the note stays internal; only contributorMessage is
            // emailed. An older API emails the note and is sent the note alone.
            body: JSON.stringify(
              contributorMessage && noteDialog.noteStaysInternal === true
                ? { reviewerNote: note, contributorMessage }
                : { reviewerNote: note },
            ),
          },
        );
      } else if (
        noteDialog.action === "review" &&
        noteDialog.responseId &&
        noteDialog.status
      ) {
        await reviewResponse(
          noteDialog.requestId,
          noteDialog.responseId,
          noteDialog.status,
          note,
        );
      }
      setNoteDialog(null);
      await reload();
    } catch (err) {
      const e = err as { message?: string };
      setActionError(toSafeUserError(e, { message: "Could not complete action." }).message);
    }
  }

  if (!teamId) return null;

  // Phase 7.5 — when the feature is disabled at the server, hide the
  // panel entirely so the evidence page stays clean. Authenticated users
  // are not blocked from anything else on the page.
  if (featureDisabled) return null;

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evd-panel" aria-label={expansionCopy.text("Evidence requests")}>
      <header className="evd-header">
        <div>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text("Evidence requests")}</p>
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-title">{expansionCopy.text("Linked requests")}</h3>
        </div>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-primary-action"
          onClick={() => setShowCreate(true)}
        >{expansionCopy.text("New request")}</button>
      </header>

      {expansionCopy.text(error ? <div className="evd-error">{expansionCopy.text(error)}</div> : null)}
      {expansionCopy.text(actionError ? (
        <div className="app-alert app-alert--danger" role="alert" data-evidence-request-action-error>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(actionError)}</p>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-ghost-action" onClick={() => setActionError(null)}>{expansionCopy.text("Dismiss")}</button>
        </div>
      ) : null)}

      {expansionCopy.text(requests !== null && requests.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text("No linked requests yet. Use “New request” to ask a contributor or reviewer for additional evidence or context.")}</p>
      ) : null)}

      {requests?.map((req) => (
        <article key={req.id} className="evd-card">
          <div className="evd-card-header">
            <div>
              <strong>{req.title}</strong>
              <div className="evd-muted">
                {req.requestType}{expansionCopy.text(" · ")}{expansionCopy.text(RECIPIENT_MODE_LABEL[req.recipientMode] ?? req.recipientMode)}
                {expansionCopy.text(req.recipientLabel ? ` · ${req.recipientLabel}` : "")}
              </div>
            </div>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-status-badge" data-tone={requestStatusTone(req.status)}>
              {expansionCopy.text(STATUS_LABEL[req.status] ?? identifierLabel(req.status))}
            </span>
          </div>

          {expansionCopy.text(req.instructions ? (
            <p className="evd-paragraph">{req.instructions}</p>
          ) : null)}

          {expansionCopy.text(req.deliverables.length > 0 ? (
            <ul className="evd-list">
              {expansionCopy.text(req.deliverables.map((d) => (
                <li key={d.id} className="evd-list-item">
                  <span className="evd-strong">{d.title}</span>
                  {expansionCopy.text(d.required ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-badge evd-badge--accent">{expansionCopy.text("Required")}</span>
                  ) : null)}
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-status-badge" data-tone={deliverableStatusTone(d.status)}>
                    {expansionCopy.text(DELIVERABLE_LABEL[d.status] ?? identifierLabel(d.status))}
                  </span>
                </li>
              )))}
            </ul>
          ) : null)}

          {req.responses.length > 0 ? (
            <div className="evd-block--tight">
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text("Responses")}</p>
              {req.responses.map((r) => (
                <div key={r.id} className="evd-card">
                  <div className="evd-grow">
                    <div>
                      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
                        {expansionCopy.text(r.submittedByExternalLabel ?? "External contributor")}
                      </strong>{expansionCopy.text(" ")}
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text("· ")}{formatUserDateTime(r.submittedAtUtc)}
                      </span>
                    </div>
                    <div className="evd-muted">{expansionCopy.text("Status: ")}{expansionCopy.text(RESPONSE_STATUS_LABEL[r.status] ?? identifierLabel(r.status))}
                    </div>
                  </div>
                  {responseDecidable(req.status, r.status) ? (
                  <div className="evd-actions">
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      className="app-ghost-action"
                      onClick={() => reviewResponse(req.id, r.id, "ACCEPTED")}
                    >
                      {expansionCopy.text(RESPONSE_STATUS_LABEL.ACCEPTED)}
                    </button>
                    {(["NEEDS_MORE_INFO", "REJECTED"] as const).map((s) => (
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        key={s}
                        type="button"
                        className="app-ghost-action"
                        onClick={() =>
                          setNoteDialog(
                            s === "NEEDS_MORE_INFO"
                              ? {
                                  action: "request-more",
                                  requestId: req.id,
                                  responseId: r.id,
                                  label: "Request additional context",
                                }
                              : {
                                  action: "review",
                                  requestId: req.id,
                                  responseId: r.id,
                                  status: s,
                                  label: RESPONSE_STATUS_LABEL[s],
                                },
                          )
                        }
                      >
                        {expansionCopy.text(RESPONSE_STATUS_LABEL[s])}
                      </button>
                    ))}
                  </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          <div className="evd-actions">
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => setTimelineFor(req.id)}
            >{expansionCopy.text("Activity")}</button>
            {/* EP-0343 — a DRAFT can be corrected before it is sent; the API
                refuses any other status (409 request_not_editable). */}
            {expansionCopy.text(req.status === "DRAFT" ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-secondary-action"
                onClick={() => setEditingDraft(req.id)}
                data-request-action="edit-draft"
              >{expansionCopy.text("Edit draft")}</button>
            ) : null)}
            {expansionCopy.text(canMove(req.status, "OPEN") || canMove(req.status, "SENT") ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-secondary-action"
                onClick={() => sendRequest(req)}
              >{expansionCopy.text("Send")}</button>
            ) : null)}
            {canMove(req.status, "NEEDS_MORE_INFO") ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-secondary-action"
                onClick={() =>
                  setNoteDialog({
                    action: "needs-more-info",
                    requestId: req.id,
                    label: "Mark as needs additional context",
                    noteStaysInternal: reviewerNoteStaysInternal(req),
                  })
                }
              >{expansionCopy.text("Needs more info")}</button>
            ) : null}
            {canMove(req.status, "CLOSED") ? (
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  className="app-secondary-action"
                  onClick={() =>
                    setNoteDialog({
                      action: "close",
                      requestId: req.id,
                      label: "Close request",
                    })
                  }
                >{expansionCopy.text("Close")}</button>
            ) : null}
            {canMove(req.status, "CANCELLED") ? (
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  className="app-secondary-action evidence-detail-destructive-action"
                  onClick={() =>
                    setNoteDialog({
                      action: "cancel",
                      requestId: req.id,
                      label: "Cancel request",
                    })
                  }
                >{expansionCopy.text("Cancel")}</button>
            ) : null}
          </div>
        </article>
      ))}

      {showCreate ? (
        <CreateRequestDialog
          teamId={teamId}
          evidenceId={evidenceId}
          onClose={() => setShowCreate(false)}
          onCreated={async () => {
            setShowCreate(false);
            await reload();
          }}
        />
      ) : null}

      {expansionCopy.text(noteDialog ? (
        <NoteDialog
          label={noteDialog.label}
          onCancel={() => setNoteDialog(null)}
          onConfirm={executeNoteAction}
          withContributorMessage={
            noteDialog.action === "needs-more-info" && noteDialog.noteStaysInternal === true
          }
          noteIsEmailed={
            noteDialog.action === "needs-more-info" && noteDialog.noteStaysInternal !== true
          }
        />
      ) : null)}

      {editingDraft ? (
        <EditDraftRequestDialog
          requestId={editingDraft}
          onClose={() => setEditingDraft(null)}
          onSaved={async () => {
            setEditingDraft(null);
            try {
              await reload();
            } catch {
              setError("The draft was saved, but the list could not be refreshed. Reload the page to see it.");
            }
          }}
        />
      ) : null}

      {timelineFor ? (
        <ActivityTimelineDrawer
          requestId={timelineFor}
          onClose={() => setTimelineFor(null)}
        />
      ) : null}

      {expansionCopy.text(reveal ? (
        <div className="evd-dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby={revealTitleId}>
          <div className="evd-dialog">
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-title" id={revealTitleId}>
              {expansionCopy.text(reveal.followUp ? "Follow-up link created" : "Intake link created")}
            </h3>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-paragraph">
              {expansionCopy.text(reveal.followUp
                ? "The response is marked as needing additional context. Share this new link with the contributor so they can add what is needed. It will not be shown again."
                : "Send this link to the intended recipient. It will not be shown again.")}
            </p>
            <input
              className="app-form-input evd-input evd-mono"
              readOnly
              value={reveal.url}
              onClick={(e) => (e.target as HTMLInputElement).select()}
            />
            <div className="evd-actions evd-actions--end evd-actions--top">
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-primary-action"
                onClick={() => {
                  navigator.clipboard?.writeText(reveal.url).catch(() => {});
                }}
              >{expansionCopy.text("Copy")}</button>
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-secondary-action"
                onClick={() => setReveal(null)}
              >{expansionCopy.text("Close (forget link)")}</button>
            </div>
          </div>
        </div>
      ) : null)}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Create dialog
// -----------------------------------------------------------------------------

function CreateRequestDialog({
  teamId,
  evidenceId,
  onClose,
  onCreated,
}: {
  teamId: string;
  evidenceId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [requestType, setRequestType] = useState("ADDITIONAL_EVIDENCE");
  const [priority, setPriority] = useState("NORMAL");
  const [recipientMode, setRecipientMode] = useState("EXTERNAL_CONTRIBUTOR");
  const [recipientLabel, setRecipientLabel] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [dueInHours, setDueInHours] = useState<number | "">(72);
  const [deliverables, setDeliverables] = useState<
    Array<{
      title: string;
      description: string;
      required: boolean;
      acceptedKinds: string[];
    }>
  >([
    {
      title: "Primary evidence",
      description: "",
      required: true,
      acceptedKinds: ["PHOTO", "VIDEO", "AUDIO", "DOCUMENT"],
    },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // PHASE 7 §10.1/§10.3 — the request form holds unsaved workspace-scoped
  // work; register it dirty + guard the create against a mid-flight switch.
  const { runGuarded } = useWorkspaceContextSafety({
    isDirty:
      title.trim().length > 0 ||
      instructions.trim().length > 0 ||
      recipientEmail.trim().length > 0,
    dirtyLabel: "Unsaved evidence request",
  });

  function updateDeliverable(idx: number, patch: Partial<(typeof deliverables)[number]>) {
    setDeliverables((prev) =>
      prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)),
    );
  }

  async function submit() {
    if (busy) return;
    // R1-F-01 — the server's own rules, checked first so the form can name the
    // field instead of a flat 400 (native requestDraftError parity).
    const blank = deliverables.findIndex((d) => !d.title.trim());
    if (blank >= 0) {
      setError(`Deliverable ${blank + 1} needs a title.`);
      return;
    }
    if (recipientMode === "EXTERNAL_CONTRIBUTOR" && recipientEmail.trim() && !EMAIL_RE.test(recipientEmail.trim())) {
      setError("Enter a valid recipient email, or leave it empty.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const dueAtUtc =
        dueInHours === ""
          ? null
          : new Date(Date.now() + Number(dueInHours) * 3600 * 1000).toISOString();
      await runGuarded(
        () =>
          apiFetch("/v1/evidence-requests", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              teamId,
              evidenceId,
              requestType,
              title: title || "Additional evidence needed",
              instructions,
              priority,
              dueAtUtc,
              recipientMode,
              recipientLabel: recipientLabel || null,
              // Only an external contributor has an email: a value typed and
              // then hidden by switching mode is never posted (R1-F-01).
              recipientEmail:
                recipientMode === "EXTERNAL_CONTRIBUTOR" ? recipientEmail.trim() || null : null,
              createIntakeLink: true,
              deliverables: deliverables.map((d, idx) => ({
                title: d.title.trim(),
                description: d.description,
                required: d.required,
                acceptedKinds: d.acceptedKinds,
                minCount: 1,
                locationRequirement: "optional",
                captureAfterRequest: false,
                sortOrder: idx,
              })),
            }),
          }),
        () => onCreated(),
      );
    } catch (err) {
      const e = err as { message?: string };
      setError(toSafeUserError(e, { message: "Could not create request." }).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evd-dialog-backdrop" role="dialog" aria-modal="true">
      <div className="evd-dialog">
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-title">{expansionCopy.text("New evidence request")}</h3>
        {/* PHASE 7 §10.5 — this request + its intake link land in the
            owning workspace/org; show it before submission. */}
        <WorkspaceContextBanner action="Evidence request will be created in" />
        {expansionCopy.text(error ? <div className="evd-error">{expansionCopy.text(error)}</div> : null)}

        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Title")}</label>
        <input
          className="app-form-input evd-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />

        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Instructions")}</label>
        <textarea
          className="app-form-input evd-input evd-textarea"
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />

        <div className="evd-row">
          <div className="evd-grow">
            <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Type")}</label>
            <AppListbox
              value={requestType}
              ariaLabel={expansionCopy.text("Request type")}
              onChange={(next) => setRequestType(next)}
              options={[
                { value: "ADDITIONAL_EVIDENCE", label: filterOptionLabel("Additional evidence", expansionCopy.locale) },
                { value: "CLARIFICATION", label: filterOptionLabel("Clarification", expansionCopy.locale) },
                { value: "REPLACEMENT_FILE", label: filterOptionLabel("Replacement file", expansionCopy.locale) },
                { value: "WITNESS_STATEMENT", label: filterOptionLabel("Witness statement", expansionCopy.locale) },
                { value: "DOCUMENT", label: filterOptionLabel("Document", expansionCopy.locale) },
                { value: "OTHER", label: filterOptionLabel("Other", expansionCopy.locale) },
              ]}
            />
          </div>
          <div className="evd-grow">
            <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Priority")}</label>
            <AppListbox
              value={priority}
              ariaLabel={expansionCopy.text("Priority")}
              onChange={(next) => setPriority(next)}
              options={[
                { value: "LOW", label: filterOptionLabel("Low", expansionCopy.locale) },
                { value: "NORMAL", label: filterOptionLabel("Normal", expansionCopy.locale) },
                { value: "HIGH", label: filterOptionLabel("High", expansionCopy.locale) },
                { value: "URGENT", label: filterOptionLabel("Urgent", expansionCopy.locale) },
              ]}
            />
          </div>
        </div>

        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Recipient")}</label>
        <AppListbox
          value={recipientMode}
          ariaLabel={expansionCopy.text("Recipient")}
          onChange={(next) => setRecipientMode(next)}
          // R1-F-01 — "Internal team member" is not offered: the server requires
          // an assignee for it (internal_recipient_requires_assignee, 422) and
          // this form has no assignee control.
          options={[
            { value: "EXTERNAL_CONTRIBUTOR", label: filterOptionLabel("External contributor", expansionCopy.locale) },
            { value: "ANONYMOUS_SOURCE", label: filterOptionLabel("Anonymous source", expansionCopy.locale) },
            { value: "PSEUDONYMOUS_SOURCE", label: filterOptionLabel("Pseudonymous source", expansionCopy.locale) },
          ]}
        />

        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Recipient label (optional)")}</label>
        <input
          className="app-form-input evd-input"
          value={recipientLabel}
          onChange={(e) => setRecipientLabel(e.target.value.slice(0, 180))}
          placeholder={expansionCopy.text("e.g. John Smith — claim 4842")}
        />

        {recipientMode === "EXTERNAL_CONTRIBUTOR" ? (
          <>
            <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Recipient email (optional)")}</label>
            <input
              className="app-form-input evd-input"
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value.slice(0, 320))}
            />
          </>
        ) : null}

        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Due in (hours)")}</label>
        <input
          className="app-form-input evd-input"
          type="number"
          min={1}
          max={24 * 365}
          value={dueInHours}
          onChange={(e) =>
            setDueInHours(e.target.value === "" ? "" : Number(e.target.value))
          }
        />

        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-label">{expansionCopy.text("Deliverables")}</label>
        {expansionCopy.text(deliverables.map((d, idx) => (
          <div
            key={idx}
            className="evd-card"
          >
            <input
              className="app-form-input evd-input"
              value={d.title}
              placeholder={expansionCopy.text("Title (e.g. Damage close-up)")}
              onChange={(e) => updateDeliverable(idx, { title: e.target.value })}
            />
            <input
              className="app-form-input evd-input"
              value={d.description}
              placeholder={expansionCopy.text("Description (optional)")}
              onChange={(e) =>
                updateDeliverable(idx, { description: e.target.value })
              }
            />
            <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              className="evd-checkbox"
            >
              <input
                type="checkbox"
                checked={d.required}
                onChange={(e) =>
                  updateDeliverable(idx, { required: e.target.checked })
                }
              />{expansionCopy.text("Required")}</label>
          </div>
        )))}
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action"
          onClick={() =>
            setDeliverables((prev) => [
              ...prev,
              {
                title: "",
                description: "",
                required: false,
                acceptedKinds: ["PHOTO", "VIDEO", "AUDIO", "DOCUMENT"],
              },
            ])
          }
        >{expansionCopy.text("Add deliverable")}</button>

        <div className="evd-actions evd-actions--end evd-actions--top">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action"
            onClick={onClose}
            disabled={busy}
          >{expansionCopy.text("Cancel")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-primary-action"
            onClick={submit}
            disabled={busy || !title.trim()}
          >
            {expansionCopy.text(busy ? "Creating…" : "Create request")}
          </button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Styles
// -----------------------------------------------------------------------------






/**
 * Request / deliverable status -> canonical badge tone. Both helpers used to
 * build a private three-colour palette per status; app-status-badge already
 * owns that vocabulary. The status groupings below are unchanged.
 */
function requestStatusTone(
  status: string,
): "green" | "blue" | "amber" | "red" | "slate" {
  switch (status) {
    case "FULFILLED":
      return "green";
    case "OPEN":
    case "SENT":
    case "VIEWED":
    case "IN_PROGRESS":
      return "blue";
    case "RESPONSE_RECEIVED":
    case "UNDER_REVIEW":
    case "PARTIALLY_FULFILLED":
    case "NEEDS_MORE_INFO":
      return "amber";
    case "CANCELLED":
      return "red";
    case "DRAFT":
    case "CLOSED":
    default:
      return "slate";
  }
}

function deliverableStatusTone(
  status: string,
): "green" | "amber" | "red" | "slate" {
  switch (status) {
    case "FULFILLED":
      return "green";
    case "PARTIALLY_FULFILLED":
      return "amber";
    case "REJECTED":
      return "red";
    case "PENDING":
    case "WAIVED":
    default:
      return "slate";
  }
}

// -----------------------------------------------------------------------------
// NoteDialog — required reviewer note for sensitive actions. The backend
// enforces note presence; this UI surfaces the rule before the API call.
// -----------------------------------------------------------------------------

function NoteDialog({
  label,
  onCancel,
  onConfirm,
  withContributorMessage = false,
  noteIsEmailed = false,
}: {
  label: string;
  onCancel: () => void;
  onConfirm: (note: string, contributorMessage: string) => void | Promise<void>;
  /** PRO-I1-01 — needs-more-info only: an optional message the contributor IS emailed. */
  withContributorMessage?: boolean;
  /**
   * PRO-I1-01 (release order) — needs-more-info against an API that still
   * emails the note: the dialog says so instead of "internal".
   */
  noteIsEmailed?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const [note, setNote] = useState("");
  const [contributorMessage, setContributorMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // A ref, not only state: two clicks in one frame both read the old state.
  const inFlight = useRef(false);
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evd-dialog-backdrop" role="dialog" aria-modal="true">
      <div className="evd-dialog">
        <h3 className="evd-title">{label}</h3>
        {expansionCopy.text(noteIsEmailed ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-paragraph" data-note-delivery="emailed">{expansionCopy.text("Please add a short note explaining what more is needed.")}{expansionCopy.text(" ")}
            {expansionCopy.text(LEGACY_NEEDS_MORE_INFO_COPY.explanation)}
          </p>
        ) : (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-paragraph" data-note-delivery="internal">{expansionCopy.text("Please add a short reviewer note explaining the decision. The note is internal — it is not shared with the contributor or any public surface.")}</p>
        ))}
        <textarea
          className="app-form-input evd-input evd-textarea evd-textarea--tall"
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 4000))}
          aria-label={expansionCopy.text(noteIsEmailed ? LEGACY_NEEDS_MORE_INFO_COPY.noteLabel : "Reviewer note (internal)")}
          autoFocus
        />
        {withContributorMessage ? (
          <>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-paragraph">{expansionCopy.text("Optional message to the contributor. If the request has an email recipient, this text is emailed to them; without it they receive a standard sentence saying more information is needed.")}</p>
            <textarea
              className="app-form-input evd-input evd-textarea"
              value={contributorMessage}
              onChange={(e) => setContributorMessage(e.target.value.slice(0, 1000))}
              aria-label={expansionCopy.text("Message to the contributor (sent by email, optional)")}
              data-evidence-request-contributor-message
            />
          </>
        ) : null}
        <div className="evd-actions evd-actions--end evd-actions--top">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onCancel}>{expansionCopy.text("Cancel")}</button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-primary-action"
            disabled={note.trim().length === 0 || submitting}
            onClick={async () => {
              // R1-F-01 — one request per confirmation: a double click sent two.
              if (inFlight.current) return;
              inFlight.current = true;
              setSubmitting(true);
              try {
                await onConfirm(note.trim(), contributorMessage.trim());
              } finally {
                inFlight.current = false;
                setSubmitting(false);
              }
            }}
          >
            {expansionCopy.text(submitting ? "Saving…" : "Confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// ActivityTimelineDrawer — authenticated-only activity log for a request.
// -----------------------------------------------------------------------------

type ActivityEvent = {
  id: string;
  eventType: string;
  actorUserId: string | null;
  payload: Record<string, unknown> | null;
  createdAt: string;
};

const ACTIVITY_LABEL: Record<string, string> = {
  EVIDENCE_REQUEST_CREATED: "Request created",
  EVIDENCE_REQUEST_EDITED: "Request edited",
  EVIDENCE_REQUEST_OPEN: "Opened",
  EVIDENCE_REQUEST_SENT: "Sent to recipient",
  EVIDENCE_REQUEST_VIEWED: "Recipient viewed",
  EVIDENCE_REQUEST_IN_PROGRESS: "In progress",
  EVIDENCE_REQUEST_RESPONSE_RECEIVED: "Response received",
  EVIDENCE_REQUEST_UNDER_REVIEW: "Under internal review",
  EVIDENCE_REQUEST_PARTIALLY_FULFILLED: "Partially fulfilled",
  EVIDENCE_REQUEST_FULFILLED: "Fulfilled",
  EVIDENCE_REQUEST_NEEDS_MORE_INFO: "Marked needs additional context",
  EVIDENCE_REQUEST_CANCELLED: "Cancelled",
  EVIDENCE_REQUEST_CLOSED: "Closed",
  EVIDENCE_REQUEST_LINK_CREATED: "Intake link issued",
  EVIDENCE_REQUEST_ASSIGNED: "Reviewer assigned",
  EVIDENCE_REQUEST_UNASSIGNED: "Reviewer unassigned",
  EVIDENCE_REQUEST_DELIVERABLE_WAIVED: "Deliverable waived",
  EVIDENCE_REQUEST_RESPONSE_ACCEPTED: "Response accepted for internal review",
  EVIDENCE_REQUEST_RESPONSE_REJECTED: "Response rejected as insufficient",
  EVIDENCE_REQUEST_RESPONSE_UNDER_REVIEW: "Response under review",
};

function ActivityTimelineDrawer({
  requestId,
  onClose,
}: {
  requestId: string;
  onClose: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/v1/evidence-requests/${requestId}/events`, { method: "GET" })
      .then((res: { events: ActivityEvent[] }) => {
        if (cancelled) return;
        setEvents(res.events ?? []);
      })
      .catch((err: { message?: string }) => {
        if (cancelled) return;
        setError(toSafeUserError(err, { message: "Unable to load activity timeline." }).message);
      });
    return () => {
      cancelled = true;
    };
  }, [requestId]);

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evd-dialog-backdrop" role="dialog" aria-modal="true">
      <div className="evd-dialog">
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-title">{expansionCopy.text("Request activity")}</h3>
        {expansionCopy.text(error ? (
          <div className="evd-error">{expansionCopy.text(error)}</div>
        ) : events === null ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text("Loading…")}</p>
        ) : events.length === 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text("No activity yet.")}</p>
        ) : (
          <ul className="evd-list">
            {expansionCopy.text(events.map((e) => (
              <li
                key={e.id}
                className="evd-activity-row"
              >
                <div className="evd-strong">
                  {expansionCopy.text(ACTIVITY_LABEL[e.eventType] ?? identifierLabel(e.eventType))}
                </div>
                <div className="evd-muted">
                  {formatUserDateTime(e.createdAt)}
                </div>
              </li>
            )))}
          </ul>
        ))}
        <div className="evd-actions evd-actions--end evd-actions--top">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onClose}>{expansionCopy.text("Close")}</button>
        </div>
      </div>
    </div>
  );
}
