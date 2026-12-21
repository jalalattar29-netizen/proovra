"use client";
import {usePublicCompletionCopy as useExpansionCopy} from "../../../../lib/public-completion-copy/use-public-completion-copy";

/**
 * Phase C3 — Evidence Request inspector.
 *
 * Authenticated reviewer surface for a single Phase 7 EvidenceRequest.
 * Surfaces:
 *   * request header (title / status / priority / due date)
 *   * deliverable checklist with per-deliverable fulfillment progress
 *   * response timeline (which evidence was submitted via the intake
 *     session, when, current review state)
 *   * bounded reviewer actions: mark needs-more-info, waive a
 *     deliverable, review an individual response
 *
 * Hard rules:
 *   * Every mutation routes through the existing audited Phase 7
 *     backend endpoints. The inspector never bypasses the audit
 *     surface.
 *   * Workspace-scoped — the backend's `requireMember` gate is the
 *     authoritative isolation check. The frontend never tries to
 *     infer workspace from URL params.
 *   * Vocabulary: operational language only. No "chat", no
 *     overclaim, no "approved as authentic" wording.
 *   * The inspector renders an explicit empty/degraded state for
 *     every meaningful UI condition (loading, error, not found,
 *     no deliverables, no responses yet).
 */

import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ContextualDeliveryStatus } from "../../../../components/notifications/ContextualDeliveryStatus";

import { apiFetch } from "../../../../lib/api";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { useRouteAccess } from "../../../../lib/navigation/useRouteDestination";
import { OperationalBreadcrumb } from "../../../../components/navigation/OperationalBreadcrumb";
import { EvidenceRequestEventsTab } from "../../../../components/hidden-feature-panels/HiddenFeaturePanels";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { canTransitionEvidenceRequest, identifierLabel, type EvidenceRequestStatus } from "@proovra/shared";
import { EvidenceRequestAssignment } from "./_components/EvidenceRequestAssignment";
import { EvidenceRequestRecipientContact } from "./_components/EvidenceRequestRecipientContact";
import { EditDraftRequestDialog } from "../../../../components/evidence-requests/EditDraftRequestDialog";
import {
  LEGACY_NEEDS_MORE_INFO_COPY,
  reviewerNoteStaysInternal,
  type NeedsMoreInfoDelivery,
} from "../../../../lib/evidence/needs-more-info-delivery";

type AuthRequestView = {
  id: string;
  teamId: string;
  evidenceId: string | null;
  caseId: string | null;
  workflowTemplateSlug: string | null;
  workflowStepId: string | null;
  requestType: string;
  status: string;
  priority: string;
  title: string;
  instructions: string;
  dueAtUtc: string | null;
  recipientMode: string;
  recipientLabel: string | null;
  requestedByUserId: string;
  assignedReviewerUserId: string | null;
  intakeLinkId: string | null;
  reviewerNote: string | null;
  sentAtUtc: string | null;
  firstOpenedAtUtc: string | null;
  closedAtUtc: string | null;
  createdAt: string;
  updatedAt: string;
  deliverables: Array<{
    id: string;
    title: string;
    description: string;
    required: boolean;
    acceptedKinds: string[];
    minCount: number;
    maxCount: number | null;
    locationRequirement: string;
    captureAfterRequest: boolean;
    workflowStepId: string | null;
    sortOrder: number;
    status: string;
    waivedReason: string | null;
    fulfilledCount: number;
  }>;
  responses: Array<{
    id: string;
    intakeSessionId: string | null;
    responseEvidenceId: string | null;
    submittedByUserId: string | null;
    submittedByExternalLabel: string | null;
    status: string;
    submittedAtUtc: string;
    reviewedAtUtc: string | null;
    reviewedByUserId: string | null;
    reviewerNote: string | null;
  }>;
  /** PRO-I1-01 — absent on an older API, which still emails the reviewer note. */
  needsMoreInfoDelivery?: NeedsMoreInfoDelivery;
  /** DEC-14 / NEW-RG-19-1 — the contact is always masked; the reveal is a separate audited call. */
  recipientEmailMasked?: string | null;
  recipientPhoneMasked?: string | null;
  hasRecipientEmail?: boolean;
  hasRecipientPhone?: boolean;
  recipientContactRevealAuthorized?: boolean;
};

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  } catch {
    return iso;
  }
}

// A1-03 (Free-user audit, 2026-11-14) — READING a request is gated as the API
// reads it: `GET /v1/evidence-requests/:id` asks `evidence.read`, mobile shows
// it to the same people, and the inbox sends viewers here. The page used to
// sit behind `workspace.intake_links` (INTAKE_LINKS_MANAGE + intakeIncluded),
// so a viewer — or anyone after a downgrade — opened an inbox item onto a
// refusal. The page now loads under `workspace.evidence_requests`
// (EVIDENCE_VIEW, no plan key: retained requests stay readable), and the
// MANAGEMENT actions keep exactly the old gate (`canManage` below).
// Server-side, `requireMember` on the request's teamId is the authoritative
// isolation gate for both.
export default function EvidenceRequestInspectorPage() {
  return (
    <PageRouteGate routeId="workspace.evidence_requests">
      <Inner />
    </PageRouteGate>
  );
}

function Inner() {
  const expansionCopy = useExpansionCopy();
  const params = useParams<{ id?: string | string[] }>();
  const router = useRouter();
  const raw = params?.id;
  const requestId = Array.isArray(raw) ? raw[0] : raw;

  const [data, setData] = useState<AuthRequestView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [reviewerNote, setReviewerNote] = useState("");
  // PRO-I1-01 — the ONLY text emailed to the contributor; the note stays
  // internal. Offered only when the API confirmed that behaviour (below).
  const [contributorMessage, setContributorMessage] = useState("");
  // Bumped after an assignment change so the activity timeline rereads.
  const [eventsRevision, setEventsRevision] = useState(0);
  // EP-0343 — the DRAFT edit dialog (PATCH /v1/evidence-requests/:id).
  const [editingDraft, setEditingDraft] = useState(false);
  const { confirm, askReason } = useConfirmAction();
  // A1-03 — assigning, re-requesting, waiving and reviewing stay with the
  // people the inspector always admitted: the intake-links route decision.
  const canManage = useRouteAccess("workspace.intake_links")?.canLoad === true;

  const load = useCallback(async () => {
    if (!requestId) return;
    setLoading(true);
    setError(null);
    try {
      // Phase O-blockers / D-1 — apiFetch already returns parsed JSON.
      const json = (await apiFetch(
        `/v1/evidence-requests/${encodeURIComponent(requestId)}`,
      )) as { request: AuthRequestView };
      setData(json.request);
    } catch (err) {
      const e = err as { message?: string; statusCode?: number };
      setError(toSafeUserError(e, { message: "Could not load this evidence request." }).message);
    } finally {
      setLoading(false);
    }
  }, [requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  // PRO-I1-01 (release order) — true only on the API's own confirmation. An
  // older API emails the note and drops `contributorMessage`, so the page
  // then says the note is emailed and offers no second field.
  const noteStaysInternal = reviewerNoteStaysInternal(data);

  const markNeedsMoreInfo = useCallback(async () => {
    if (!requestId) return;
    setActionBusy("needs-more-info");
    try {
      await apiFetch(
        `/v1/evidence-requests/${encodeURIComponent(requestId)}/needs-more-info`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reviewerNote: reviewerNote.trim() || undefined,
            contributorMessage: noteStaysInternal
              ? contributorMessage.trim() || undefined
              : undefined,
          }),
        },
      );
      setReviewerNote("");
      setContributorMessage("");
      await load();
    } catch (err) {
      // The typed text is kept so the operator can retry.
      const e = err as { message?: string };
      setError(toSafeUserError(e, { message: "Could not mark request as needing more info." }).message);
    } finally {
      setActionBusy(null);
    }
  }, [contributorMessage, load, noteStaysInternal, requestId, reviewerNote]);

  const waiveDeliverable = useCallback(
    async (deliverableId: string) => {
      if (!requestId) return;
      const reason = await askReason({
        title: expansionCopy.text("Waive this deliverable?"),
        description: expansionCopy.text("The reason is visible only to workspace members."),
        reasonLabel: "Reason for waiving",
        confirmLabel: expansionCopy.text("Waive"),
        testId: "evidence-request-waive",
      });
      if (!reason) return;
      setActionBusy(`waive:${deliverableId}`);
      try {
        await apiFetch(
          `/v1/evidence-requests/${encodeURIComponent(
            requestId,
          )}/deliverables/${encodeURIComponent(deliverableId)}/waive`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: reason.trim() }),
          },
        );
        await load();
      } catch (err) {
        const e = err as { message?: string };
        setError(toSafeUserError(e, { message: "Could not waive deliverable." }).message);
      } finally {
        setActionBusy(null);
      }
    },
    [load, requestId, askReason, expansionCopy],
  );

  const reviewResponse = useCallback(
    async (responseId: string, status: string) => {
      if (!requestId) return;
      const note =
        status === "ACCEPTED"
          ? null
          : await askReason({
              title: expansionCopy.text("Reviewer note"),
              description: expansionCopy.text("Internal: visible only to workspace members. You may leave it empty."),
              reasonLabel: "Note",
              reasonOptional: true,
              confirmLabel: expansionCopy.text("Record decision"),
              testId: "evidence-request-review-note",
            });
      if (status !== "ACCEPTED" && note === null) return;
      // Phase IA-intake-completion — when rejecting, offer to notify the
      // external contributor via SMS. The backend ignores the flag when
      // the link has no recipientPhone, so this is safe to default true.
      const notifyContributor =
        status === "REJECTED"
          ? await confirm({
              title: expansionCopy.text("Notify the contributor?"),
              description:
                expansionCopy.text("Send an SMS letting the contributor know their submission was not accepted. The reviewer note stays internal — the SMS only carries a short, neutral message."),
              confirmLabel: expansionCopy.text("Notify by SMS"),
              cancelLabel: expansionCopy.text("Don't notify"),
              tone: "danger",
              testId: "evidence-request-reject-notify",
            })
          : false;
      setActionBusy(`review:${responseId}:${status}`);
      try {
        await apiFetch(
          `/v1/evidence-requests/${encodeURIComponent(
            requestId,
          )}/responses/${encodeURIComponent(responseId)}/review`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              status,
              reviewerNote: note?.trim() || undefined,
              notifyContributor,
              notifyChannel: "SMS",
            }),
          },
        );
        await load();
      } catch (err) {
        const e = err as { message?: string };
        setError(toSafeUserError(e, { message: "Could not record review decision." }).message);
      } finally {
        setActionBusy(null);
      }
    },
    // `confirm` is memoised once by ConfirmActionProvider — stable identity.
    [load, requestId, confirm, askReason, expansionCopy],
  );

  const [requestMoreReveal, setRequestMoreReveal] = useState<{
    intakeUrl: string;
    sentViaMessage: boolean;
  } | null>(null);

  const requestMoreEvidence = useCallback(
    async (responseId: string) => {
      if (!requestId) return;
      const note = await askReason({
        title: expansionCopy.text("Request more information"),
        description: expansionCopy.text("An internal note, not sent to the contributor. You may leave it empty."),
        reasonLabel: "What additional information do you need?",
        reasonOptional: true,
        confirmLabel: expansionCopy.text("Continue"),
        testId: "evidence-request-request-more",
      });
      if (note === null) return;
      const notifyContributor = await confirm({
        title: expansionCopy.text("Send the new link to the contributor?"),
        description:
          expansionCopy.text("We'll text the contributor a fresh intake link so they can respond with the additional information you need."),
        confirmLabel: expansionCopy.text("Send by SMS"),
        cancelLabel: expansionCopy.text("I'll share the link manually"),
        tone: "neutral",
        testId: "evidence-request-request-more-notify",
      });
      setActionBusy(`request-more:${responseId}`);
      try {
        const res: {
          rawToken: string;
          newIntakeLinkId: string;
          communicationMessageId: string | null;
        } = await apiFetch(
          `/v1/evidence-requests/${encodeURIComponent(
            requestId,
          )}/responses/${encodeURIComponent(responseId)}/request-more`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              reviewerNote: note.trim() || undefined,
              notifyContributor,
              notifyChannel: "SMS",
            }),
          },
        );
        const base =
          typeof window !== "undefined" && window.location
            ? `${window.location.protocol}//${window.location.host}`
            : "";
        setRequestMoreReveal({
          intakeUrl: `${base}/intake/${encodeURIComponent(res.rawToken)}`,
          sentViaMessage: Boolean(res.communicationMessageId),
        });
        await load();
      } catch (err) {
        const e = err as { message?: string };
        setError(toSafeUserError(e, { message: "Could not create follow-up link." }).message);
      } finally {
        setActionBusy(null);
      }
    },
    [load, requestId, confirm, askReason, expansionCopy],
  );

  if (loading) {
    return (
      <div style={mainStyle} data-evidence-request-loading>
        <p>{expansionCopy.text("Loading evidence request…")}</p>
      </div>
    );
  }
  if (error || !data) {
    return (
      <div style={mainStyle} data-evidence-request-error role="alert">
        <h1 style={titleStyle}>{expansionCopy.text("Evidence request unavailable")}</h1>
        <p>{error ?? expansionCopy.text("Not found.")}</p>
        {data?.caseId ? (
          <Link href={`/cases/${encodeURIComponent(data.caseId)}`}>{expansionCopy.text("Return to matter")}</Link>
        ) : null}
      </div>
    );
  }

  // -----------------------------------------------------------------
  // Deterministic completion summary mirrored on the frontend (same
  // logic as the backend `completion` summary) — for the readiness
  // chip and counts. The authenticated projection does NOT include
  // the summary directly, so we recompute from the deliverables
  // array. Keep the predicate identical to the backend.
  // -----------------------------------------------------------------
  const isSatisfied = (s: string) => s === "FULFILLED" || s === "WAIVED";
  const required = data.deliverables.filter((d) => d.required);
  const optional = data.deliverables.filter((d) => !d.required);
  const requiredFulfilled = required.filter((d) => isSatisfied(d.status)).length;
  const optionalFulfilled = optional.filter((d) => isSatisfied(d.status)).length;
  const allSatisfied = data.deliverables.filter((d) =>
    isSatisfied(d.status),
  ).length;
  const completionPercent =
    data.deliverables.length === 0
      ? 0
      : Math.round((allSatisfied / data.deliverables.length) * 100);
  const reviewReady = required.length === 0 || requiredFulfilled === required.length;

  return (
    <div style={mainStyle} data-evidence-request={data.id}>
      {/* Phase B — operational breadcrumb keeps the workspace + Phase B
          group context visible while operators move between
          intake/matter surfaces. */}
      <OperationalBreadcrumb
        routeId="workspace.evidence_requests"
        items={[
          ...(data.caseId
            ? [
                {
                  label: expansionCopy.text("Case"),
                  href: `/cases/${encodeURIComponent(data.caseId)}`,
                },
              ]
            : []),
          { label: data.title },
        ]}
      />
      <header style={{ marginBottom: 16 }}>
        <p style={mutedStyle}>{expansionCopy.text("Evidence Request · ")}{data.requestType.toLowerCase().replace(/_/g, " ")}
        </p>
        <h1 style={titleStyle}>{data.title}</h1>
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            marginTop: 6,
            fontSize: 13,
          }}
        >
          <Chip label={expansionCopy.text(`Status: ${identifierLabel(data.status)}`)} tone="info" />
          <Chip label={expansionCopy.text(`Priority: ${identifierLabel(data.priority)}`)} tone="info" />
          {data.dueAtUtc ? (
            <Chip label={expansionCopy.text(`Due ${formatDateTime(data.dueAtUtc)}`)} tone="warning" />
          ) : null}
          {reviewReady ? (
            <Chip label={expansionCopy.text("Review-ready")} tone="success" />
          ) : (
            <Chip label={expansionCopy.text("Required items remaining")} tone="warning" />
          )}
          {data.status === "NEEDS_MORE_INFO" ? (
            <Chip label={expansionCopy.text("Needs more info")} tone="danger" />
          ) : null}
        </div>
      </header>

      {data.instructions ? (
        <p style={paragraphStyle}>{data.instructions}</p>
      ) : null}

      {/* EP-0343 — a DRAFT is corrected before it is sent, by the people who
          manage requests; the API refuses any other status or role. */}
      {canManage && data.status === "DRAFT" ? (
        <button
          type="button"
          onClick={() => setEditingDraft(true)}
          style={secondaryButtonStyle}
          data-action="edit-draft"
        >{expansionCopy.text("Edit draft")}</button>
      ) : null}
      {editingDraft ? (
        <EditDraftRequestDialog
          requestId={data.id}
          onClose={() => setEditingDraft(false)}
          onSaved={async () => {
            setEditingDraft(false);
            setEventsRevision((value) => value + 1);
            await load();
          }}
        />
      ) : null}

      {/* NEW-RG-19-1 — masked contact; an audited, stepped-up reveal where the
          API authorizes it and the request has no intake link. */}
      <EvidenceRequestRecipientContact request={data} />

      {canManage ? (
        <EvidenceRequestAssignment
          request={data}
          onSaved={(fresh) => {
            setData(fresh);
            setEventsRevision((value) => value + 1);
          }}
        />
      ) : (
        <p style={mutedStyle} data-evidence-request-read-only>{expansionCopy.text("You can view this request. Assigning, reviewing and re-requesting are done by the workspace’s owners, admins and members on a plan that includes intake.")}</p>
      )}

      {/* Reviewer action — mark as needs-more-info */}
      {/* PRO-I1-11 — shown exactly where the shared state machine allows it. */}
      {canManage &&
      canTransitionEvidenceRequest(data.status as EvidenceRequestStatus, "NEEDS_MORE_INFO").ok ? (
        <section
          data-evidence-request-rerequest
          style={{
            border: "1px solid #e2e8f0",
            borderRadius: 8,
            padding: 12,
            marginTop: 16,
          }}
        >
          <strong style={{ fontSize: 14 }}>{expansionCopy.text("Request more information")}</strong>
          <p style={{ ...mutedStyle, margin: "4px 0 8px" }}>{expansionCopy.text("Flag this request as needing more information from the contributor. The contributor's intake page will show a re-request banner pointing at the unfulfilled deliverables.")}{" "}
            {noteStaysInternal
              ? expansionCopy.text("When the request has an email recipient, they are told more is needed: with your message to the contributor if you write one, otherwise with a standard sentence. The reviewer note stays inside the workspace and is attached to the audit event.")
              : LEGACY_NEEDS_MORE_INFO_COPY.explanation}
          </p>
          <textarea
            value={reviewerNote}
            onChange={(e) => setReviewerNote(e.target.value)}
            placeholder={
              noteStaysInternal
                ? expansionCopy.text("Reviewer note (workspace-internal, optional)")
                : LEGACY_NEEDS_MORE_INFO_COPY.noteLabel
            }
            aria-label={
              noteStaysInternal
                ? expansionCopy.text("Reviewer note (workspace-internal, optional)")
                : LEGACY_NEEDS_MORE_INFO_COPY.noteLabel
            }
            rows={2}
            maxLength={4000}
            style={textareaStyle}
            data-evidence-request-reviewer-note
            data-note-delivery={noteStaysInternal ? "internal" : "emailed"}
          />
          {noteStaysInternal ? (
            <textarea
              value={contributorMessage}
              onChange={(e) => setContributorMessage(e.target.value)}
              placeholder={expansionCopy.text("Message to the contributor (sent by email, optional)")}
              aria-label={expansionCopy.text("Message to the contributor (sent by email, optional)")}
              rows={2}
              maxLength={1000}
              style={textareaStyle}
              data-evidence-request-contributor-message
            />
          ) : null}
          <button
            type="button"
            onClick={markNeedsMoreInfo}
            // The older API refuses an empty note (it is the emailed reason).
            disabled={
              actionBusy !== null ||
              (!noteStaysInternal && reviewerNote.trim().length === 0)
            }
            style={primaryButtonStyle}
            data-action="mark-needs-more-info"
          >
            {actionBusy === "needs-more-info"
              ? expansionCopy.text("Recording…")
              : expansionCopy.text("Mark as needs more info")}
          </button>
        </section>
      ) : null}

      {/* Completion */}
      <section
        data-evidence-request-completion
        style={{
          marginTop: 16,
          padding: 12,
          border: "1px solid #e2e8f0",
          borderRadius: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginBottom: 6,
          }}
        >
          <strong>{expansionCopy.text("Completion")}</strong>
          <span>{completionPercent}{expansionCopy.text("%")}</span>
        </div>
        <div
          aria-hidden="true"
          style={{
            width: "100%",
            height: 8,
            background: "#f1f5f9",
            borderRadius: 999,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${completionPercent}%`,
              height: "100%",
              background: reviewReady ? "#16a34a" : "#2563eb",
            }}
          />
        </div>
        <div
          style={{
            display: "flex",
            gap: 12,
            marginTop: 8,
            fontSize: 13,
            color: "#475569",
          }}
        >
          <span>{expansionCopy.text("Required: ")}{requiredFulfilled}{expansionCopy.text(" / ")}{required.length}
          </span>
          <span>{expansionCopy.text("Optional: ")}{optionalFulfilled}{expansionCopy.text(" / ")}{optional.length}
          </span>
        </div>
      </section>

      {/* Deliverables */}
      <section style={{ marginTop: 16 }}>
        <h2 style={sectionTitleStyle}>{expansionCopy.text("Deliverables")}</h2>
        {data.deliverables.length === 0 ? (
          <p style={mutedStyle} data-evidence-request-empty="no-deliverables">{expansionCopy.text("This request has no deliverable checklist. It accepts free-form uploads only.")}</p>
        ) : (
          <ol
            data-evidence-request-deliverables
            style={{ listStyle: "none", padding: 0, margin: 0 }}
          >
            {data.deliverables.map((d) => (
              <li
                key={d.id}
                data-evidence-request-deliverable={d.id}
                data-deliverable-status={d.status}
                style={{
                  padding: "10px 12px",
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                  marginBottom: 8,
                  background:
                    d.status === "FULFILLED"
                      ? "#ecfdf5"
                      : d.status === "WAIVED"
                        ? "#f8fafc"
                        : d.status === "REJECTED"
                          ? "#fef2f2"
                          : "#fff",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "baseline",
                    flexWrap: "wrap",
                  }}
                >
                  <strong>{d.title}</strong>
                  <Chip
                    label={d.required ? expansionCopy.text("Required") : expansionCopy.text("Optional")}
                    tone={d.required ? "danger" : "neutral"}
                  />
                  <Chip label={expansionCopy.text(identifierLabel(d.status))} tone="info" />
                </div>
                {d.description ? (
                  <p style={paragraphStyle}>{d.description}</p>
                ) : null}
                <div
                  style={{ fontSize: 12, color: "#475569", marginTop: 4 }}
                >
                  {d.fulfilledCount}{expansionCopy.text(" of ")}{d.minCount}{expansionCopy.text(" received")}{typeof d.maxCount === "number" && d.maxCount > 0
                    ? expansionCopy.text(` (up to ${d.maxCount})`)
                    : ""}
                  {d.acceptedKinds.length > 0
                    ? expansionCopy.text(` · Accepts ${d.acceptedKinds.join(", ")}`)
                    : ""}
                  {d.waivedReason
                    ? expansionCopy.text(` · Waived: ${d.waivedReason}`)
                    : ""}
                </div>
                {canManage &&
                d.status !== "WAIVED" &&
                d.status !== "FULFILLED" &&
                data.status !== "CLOSED" ? (
                  <button
                    type="button"
                    onClick={() => waiveDeliverable(d.id)}
                    disabled={actionBusy !== null}
                    style={secondaryButtonStyle}
                    data-action={`waive:${d.id}`}
                  >
                    {actionBusy === `waive:${d.id}` ? expansionCopy.text("Waiving…") : expansionCopy.text("Waive")}
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Responses */}
      <section style={{ marginTop: 16 }}>
        <h2 style={sectionTitleStyle}>{expansionCopy.text("Responses received")}</h2>
        {data.responses.length === 0 ? (
          <p style={mutedStyle} data-evidence-request-empty="no-responses">{expansionCopy.text("No responses received yet. Responses appear here once the contributor submits via the intake link.")}</p>
        ) : (
          <ol
            data-evidence-request-responses
            style={{ listStyle: "none", padding: 0, margin: 0 }}
          >
            {data.responses.map((r) => (
              <li
                key={r.id}
                data-evidence-request-response={r.id}
                data-response-status={r.status}
                style={{
                  padding: "10px 12px",
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                  marginBottom: 8,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    gap: 8,
                    flexWrap: "wrap",
                    alignItems: "baseline",
                  }}
                >
                  <strong style={{ fontSize: 13 }}>
                    {r.submittedByUserId ??
                      r.submittedByExternalLabel ??
                      expansionCopy.text("External contributor")}
                  </strong>
                  <Chip label={expansionCopy.text(identifierLabel(r.status))} tone="info" />
                  <span style={mutedStyle}>
                    {formatDateTime(r.submittedAtUtc)}
                  </span>
                </div>
                {r.responseEvidenceId ? (
                  <Link
                    href={`/evidence/${encodeURIComponent(r.responseEvidenceId)}`}
                    style={{ fontSize: 13 }}
                  >{expansionCopy.text("Open evidence")}</Link>
                ) : null}
                {r.reviewerNote ? (
                  <p
                    style={{
                      ...mutedStyle,
                      marginTop: 4,
                      borderLeft: "2px solid #cbd5e1",
                      paddingLeft: 8,
                    }}
                  >{expansionCopy.text("Reviewer note: ")}{r.reviewerNote}
                  </p>
                ) : null}
                {canManage && (r.status === "RECEIVED" || r.status === "UNDER_REVIEW") ? (
                  <div
                    style={{ display: "flex", gap: 6, marginTop: 8 }}
                    data-response-actions
                  >
                    <button
                      type="button"
                      onClick={() => reviewResponse(r.id, "ACCEPTED")}
                      disabled={actionBusy !== null}
                      style={primaryButtonStyle}
                      data-action={`accept:${r.id}`}
                    >{expansionCopy.text("Accept")}</button>
                    <button
                      type="button"
                      onClick={() => requestMoreEvidence(r.id)}
                      disabled={actionBusy !== null}
                      style={secondaryButtonStyle}
                      data-action={`request-more:${r.id}`}
                    >{expansionCopy.text("Request more")}</button>
                    <button
                      type="button"
                      onClick={() => reviewResponse(r.id, "REJECTED")}
                      disabled={actionBusy !== null}
                      style={secondaryButtonStyle}
                      data-action={`reject:${r.id}`}
                    >{expansionCopy.text("Reject")}</button>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Phase Final-Hidden-Feature-Surfacing — EvidenceRequestEvent
          activity timeline. Wired to the existing
          `/v1/evidence-requests/:id/events` endpoint; real backend
          data, no mock. */}
      <section style={{ marginTop: 24 }}>
        <EvidenceRequestEventsTab requestId={data.id} key={eventsRevision} />
      </section>

      <footer style={{ marginTop: 24 }}>
        {data.caseId ? (
          <Link
            href={`/cases/${encodeURIComponent(data.caseId)}`}
            data-action="back-to-matter"
          >{expansionCopy.text("← Back to matter")}</Link>
        ) : (
          <button
            type="button"
            onClick={() => router.back()}
            style={secondaryButtonStyle}
          >{expansionCopy.text("Back")}</button>
        )}
      </footer>

      {requestMoreReveal ? (
        <div
          role="dialog"
          aria-modal
          data-request-more-reveal
          style={revealBackdropStyle}
        >
          <div style={revealCardStyle}>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{expansionCopy.text("Follow-up link created")}</h2>
            <p style={{ marginTop: 8, fontSize: 14, color: "#475569" }}>
              {requestMoreReveal.sentViaMessage
                ? expansionCopy.text("An SMS with this link has been queued for the contributor. You can also share it directly:")
                : expansionCopy.text("Copy the link below and share it directly with the contributor. This link will not be shown again.")}
            </p>
            <input
              readOnly
              value={requestMoreReveal.intakeUrl}
              data-request-more-reveal-url
              style={{
                display: "block",
                width: "100%",
                padding: 8,
                marginTop: 12,
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                fontFamily: "monospace",
                fontSize: 12,
                boxSizing: "border-box",
              }}
              onClick={(e) => (e.target as HTMLInputElement).select()}
            />
            <div
              style={{
                display: "flex",
                gap: 8,
                marginTop: 16,
                justifyContent: "flex-end",
              }}
            >
              <button
                type="button"
                style={primaryButtonStyle}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(requestMoreReveal.intakeUrl);
                  } catch {
                    /* clipboard may be unavailable */
                  }
                }}
              >{expansionCopy.text("Copy link")}</button>
              <button
                type="button"
                style={secondaryButtonStyle}
                onClick={() => setRequestMoreReveal(null)}
              >{expansionCopy.text("Close")}</button>
            </div>
          </div>
        </div>
      ) : null}
      {requestId ? <ContextualDeliveryStatus requestId={requestId} /> : null}
    </div>
  );
}

const revealBackdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.6)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 1000,
  padding: 16,
};
const revealCardStyle: React.CSSProperties = {
  background: "white",
  borderRadius: 12,
  padding: 24,
  maxWidth: 560,
  width: "100%",
  boxShadow: "0 20px 60px rgba(15, 23, 42, 0.25)",
};

function Chip({
  label,
  tone,
}: {
  label: string;
  tone: "info" | "success" | "warning" | "danger" | "neutral";
}) {
  const tones: Record<
    typeof tone,
    { bg: string; fg: string; border: string }
  > = {
    info: { bg: "#eff6ff", fg: "#1e3a8a", border: "#bfdbfe" },
    success: { bg: "#dcfce7", fg: "#166534", border: "#bbf7d0" },
    warning: { bg: "#fef3c7", fg: "#78350f", border: "#fcd34d" },
    danger: { bg: "#fef2f2", fg: "#991b1b", border: "#fecaca" },
    neutral: { bg: "#f1f5f9", fg: "#475569", border: "#cbd5e1" },
  };
  const t = tones[tone];
  return (
    <span
      style={{
        fontSize: 12,
        padding: "2px 8px",
        borderRadius: 999,
        background: t.bg,
        color: t.fg,
        border: `1px solid ${t.border}`,
        fontWeight: 600,
      }}
    >
      {label}
    </span>
  );
}

const mainStyle: React.CSSProperties = {
  padding: "1.5rem",
  maxWidth: 920,
  margin: "0 auto",
};

const titleStyle: React.CSSProperties = {
  fontSize: 22,
  fontWeight: 700,
  margin: 0,
};

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 600,
  margin: "16px 0 8px",
};

const paragraphStyle: React.CSSProperties = {
  fontSize: 14,
  color: "#334155",
  margin: "8px 0",
  whiteSpace: "pre-wrap",
};

const mutedStyle: React.CSSProperties = {
  fontSize: 12,
  color: "#64748b",
};

const primaryButtonStyle: React.CSSProperties = {
  padding: "8px 14px",
  fontSize: 13,
  fontWeight: 600,
  color: "var(--btn-primary-color)",
  background: "var(--btn-primary-bg)",
  border: 0,
  borderRadius: 6,
  cursor: "pointer",
};

const secondaryButtonStyle: React.CSSProperties = {
  padding: "8px 14px",
  fontSize: 13,
  fontWeight: 600,
  color: "#0f172a",
  background: "#f1f5f9",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  cursor: "pointer",
};

const textareaStyle: React.CSSProperties = {
  width: "100%",
  resize: "vertical",
  padding: "8px 10px",
  fontFamily: "inherit",
  fontSize: 13,
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  marginBottom: 8,
};
