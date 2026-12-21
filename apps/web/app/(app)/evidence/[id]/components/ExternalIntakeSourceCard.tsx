"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

/**
 * Phase 6 — Source card + minimal review controls for evidence created
 * via external intake.
 *
 * Rendered on the authenticated evidence detail page. Returns null when the
 * evidence did not come from external intake (the common case), so the
 * existing evidence page is unaffected for every authenticated capture
 * record.
 *
 * Privacy contract:
 *   - The backend route /v1/evidence/:id/external-intake-summary returns
 *     only authenticated-safe metadata. No token, no token hash, no
 *     contributor IP, no raw user agent. See
 *     services/api/src/services/external-intake-source-summary.service.ts.
 *   - The card itself never reads from any public endpoint and never
 *     surfaces anything beyond what the authenticated summary returns.
 *   - Review controls call the EXISTING /v1/evidence/:id/reviewer-workflow
 *     PATCH endpoint (built before Phase 6). No new review surface was
 *     created; this UI is a thin client over what's already there.
 *
 * Language:
 *   - Reviewer status labels use legally-safe wording (e.g. "Accepted for
 *     internal review", "Needs additional context") rather than truth
 *     claims.
 */

import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { StepUpModal, useStepUpAction } from "../../../../../components/identity-security/StepUpModal";
import { useActiveWorkspaceId } from "../../../../../lib/platform-context";
import { useEffect, useMemo, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { formatUserDateTime } from "../../../../../lib/date";
import {
  REVIEWER_DECISION_ACTIONS,
  REVIEWER_ROUTING_ACTION_LABELS,
  REVIEWER_STATUS_LABEL,
  REVIEWER_STATUS_PRIMARY_ACTIONS,
  REVIEWER_STATUS_DISCLAIMER,
} from "../../lib/reviewer-status";

type Summary = {
  source: "external_intake";
  intakeMode: string;
  isAnonymous: boolean;
  workflowTemplateSlug: string;
  workflowTemplateName: string;
  workflowTemplateVersion: number;
  caseId: string | null;
  link: {
    id: string;
    status: string;
    expiresAtUtc: string;
    usedCount: number;
    maxUses: number;
    createdAt: string;
    createdByUserId: string;
    recipientLabel: string | null;
    customerId: string | null;
    recipientEmailMasked: string | null;
    recipientPhoneMasked: string | null;
    /** Raw, present only when the server resolved this caller as authorized. */
    recipientEmail: string | null;
    recipientPhone: string | null;
    hasRecipientEmail: boolean;
    hasRecipientPhone: boolean;
    /**
     * Whether this caller may ASK for the raw contact. The raw values are not
     * in this payload for anybody — the card fetches them, once, when a
     * reader activates the control.
     */
    recipientContactRevealAuthorized: boolean;
    revokedAtUtc: string | null;
  };
  session: {
    id: string;
    status: string;
    submitterDisplayName: string | null;
    submitterEmail: string | null;
    submitterPhone: string | null;
    pseudonym: string | null;
    openedAtUtc: string | null;
    uploadStartedAtUtc: string | null;
    uploadCompletedAtUtc: string | null;
    submittedAtUtc: string | null;
    consentAcceptedAtUtc: string | null;
    consentPolicyVersion: string | null;
  };
};

// P0 bugfix — the reviewer-workflow GET/PATCH endpoints return the
// shape produced by `toWorkflowSummary` in services/api/src/services/
// evidence-review/reviewer-workflow.service.ts:
//
//   { available: boolean; workflow: { id, status, priority, ... } | null }
//
// Before this fix the card read `review?.status` directly, which was
// always undefined (the actual status lives at `review.workflow.status`).
// That made every button appear inert: the PATCH ran successfully, but
// the local state used to drive the active-style + currentStatusLabel
// never updated, so the UI never visibly reflected the change.
type ReviewWorkflowDetails = {
  id?: string | null;
  status?: string | null;
  /** The shared presenter's state label and the current-round decision (2026-10-24). */
  workflowStateLabel?: string | null;
  decision?: "NO_DECISION" | "APPROVED" | "NOT_ACCEPTED" | null;
  decisionLabel?: string | null;
  priority?: string | null;
  assignedTo?: { id?: string; displayName?: string | null } | null;
  note?: string | null;
  updatedAt?: string | null;
};
type ReviewSummary = {
  available: boolean;
  workflow: ReviewWorkflowDetails | null;
};

// Reviewer status labels + the actionable subset live in the shared
// reviewer-status helper so every surface (this card, the Reviewer
// Workflow card, the audit pins) reads the same map. See
// apps/web/app/(app)/evidence/lib/reviewer-status.ts.
const STATUS_LABEL = REVIEWER_STATUS_LABEL;
const ACTIONABLE_STATUSES = REVIEWER_STATUS_PRIMARY_ACTIONS;

export default function ExternalIntakeSourceCard({
  evidenceId,
  canAct = true,
}: {
  evidenceId: string;
  /**
   * PRO-E2-09 (WS-ENT) — the reviewer status and decision buttons are writes
   * the server refuses a VIEWER (permission) and a plan without record-level
   * review (reviewer_operations_not_included). Without both they are not
   * offered; the current status and decision stay readable.
   */
  canAct?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const stepUp = useStepUpAction({ teamId: useActiveWorkspaceId() });
  const [summary, setSummary] = useState<Summary | null | undefined>(undefined);
  const [review, setReview] = useState<ReviewSummary | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/v1/evidence/${encodeURIComponent(evidenceId)}/external-intake-summary`, {
      method: "GET",
    })
      .then((res: { summary: Summary | null }) => {
        if (cancelled) return;
        setSummary(res?.summary ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        setSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [evidenceId]);

  // Only the PRESENCE of the intake summary gates this fetch, never its
  // identity — extracted so the dependency is statically checkable and the
  // reviewer-workflow read does not re-fire when an unrelated field changes.
  const hasIntakeSummary = summary !== undefined && summary !== null;
  useEffect(() => {
    if (!hasIntakeSummary) return;
    let cancelled = false;
    apiFetch(`/v1/evidence/${encodeURIComponent(evidenceId)}/reviewer-workflow`, {
      method: "GET",
    })
      .then((res: ReviewSummary) => {
        if (cancelled) return;
        setReview(res ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        setReview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [evidenceId, hasIntakeSummary]);

  // Read status from the nested workflow object — see the type comment
  // above for the response shape. Defaults to NOT_STARTED when no
  // workflow row exists yet (first click creates it via PATCH).
  const currentStatus = review?.workflow?.status ?? "NOT_STARTED";
  const currentStatusLabel = useMemo(() => {
    return review?.workflow?.workflowStateLabel ?? STATUS_LABEL[currentStatus] ?? currentStatus;
  }, [currentStatus, review?.workflow?.workflowStateLabel]);
  const currentDecision = review?.workflow?.decision ?? "NO_DECISION";
  const currentDecisionLabel = review?.workflow?.decisionLabel ?? "No decision";

  const [savedFlashStatus, setSavedFlashStatus] = useState<string | null>(null);
  /** The verdict awaiting its required written reason, and that reason. */
  const [pendingDecision, setPendingDecision] = useState<
    (typeof REVIEWER_DECISION_ACTIONS)[number]["decision"] | null
  >(null);
  const [pendingReason, setPendingReason] = useState("");
  /*
   * Whether the reader has asked to see the raw recipient contact rather than
   * the mask. Declared HERE, with the other hooks, because the component
   * returns early for a record that did not arrive through intake — a hook
   * below those returns runs on some renders and not others, which React
   * reports as "rendered more hooks than during the previous render" and which
   * took down the whole evidence page.
   */
  /*
   * The raw recipient contact, once a reader with the authority has asked
   * for it. Null until then, because the server does not send it until then:
   * there is nothing here to find in the HTML, the hydration state or a
   * React prop before the request is made.
   */
  const [rawRecipient, setRawRecipient] = useState<{
    recipientEmail: string | null;
    recipientPhone: string | null;
  } | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);

  /** Refresh the workflow projection after any server-side change. */
  async function reloadReview() {
    const res: ReviewSummary = await apiFetch(
      `/v1/evidence/${encodeURIComponent(evidenceId)}/reviewer-workflow`,
    );
    setReview(res);
  }

  /**
   * PHASE 12 POINT 4 PASS C1 — record a reviewer VERDICT.
   *
   * The browser names the DECISION, never the resulting status: the server
   * appends the immutable decision row and derives `workflow.status` from the
   * decision log in the same transaction. The workspace is derived from the
   * record server-side, so no tenant id is sent.
   */
  /**
   * Which verdicts the server refuses without a written reason.
   *
   * `recordReviewDecision` requires a non-empty rationale for every decision
   * except APPROVE — `if (rationale.length === 0 && input.decision !== "APPROVE")
   * throw rationale_required` — and answers 422. This card sent `note: null`
   * for all three buttons, so two of them could never succeed and the reviewer
   * was told "Please review your input and try again", which describes an
   * input they were never asked for.
   */
  // Team remediation T-010 — every verdict carries a written rationale (the
  // decision authority refuses an empty one on every door), approval included.
  const DECISION_REQUIRES_REASON: ReadonlySet<string> = new Set([
    "APPROVE_INTERNAL",
    "REQUEST_MORE_INFO",
    "REJECT_INSUFFICIENT",
  ]);

  const REASON_PROMPT: Record<string, string> = {
    REQUEST_MORE_INFO: "What additional context is needed?",
    REJECT_INSUFFICIENT: "Why is this submission insufficient?",
  };

  /**
   * PHASE 12 POINT 4 PASS C1 — record a reviewer VERDICT.
   *
   * The browser names the DECISION, never the resulting status: the server
   * appends the immutable decision row and derives `workflow.status` from the
   * decision log in the same transaction. The workspace is derived from the
   * record server-side, so no tenant id is sent.
   */
  async function recordDecision(
    decision: (typeof REVIEWER_DECISION_ACTIONS)[number]["decision"],
    note?: string,
  ) {
    setReviewBusy(true);
    setReviewError(null);
    try {
      /*
       * THE DECISION ENDPOINT NEEDS A WORKFLOW ROW TO EXIST.
       *
       * It derives the authorization subject from the persisted workflow
       * (`findUnique({ where: { evidenceId } })` → 404 when absent), which is
       * the right contract — the workspace must come from the record, not from
       * the caller. But an external-intake record that nobody has triaged yet
       * has no workflow row, so all three verdict buttons answered 404 on a
       * freshly submitted piece of evidence: exactly the case this card exists
       * for.
       *
       * The routing PATCH upserts that row, so a verdict on an untriaged
       * record opens the workflow at IN_REVIEW first. That is not a
       * side-effect invented here — it is the state a reviewer is in by
       * definition at the moment they record a verdict, and it is the same
       * transition the "In review" button performs.
       */
      if (!review?.workflow?.id) {
        await apiFetch(
          `/v1/evidence/${encodeURIComponent(evidenceId)}/reviewer-workflow`,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ status: "IN_REVIEW", note: null }),
          },
        );
      }
      await stepUp.runStepUpAction((headers) =>
        apiFetch(
          `/v1/review-operations/evidence/${encodeURIComponent(evidenceId)}/decision`,
          {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({ decision, note: note ?? null }),
          },
        ),
      );
      await reloadReview();
      setSavedFlashStatus(decision);
      setTimeout(() => setSavedFlashStatus(null), 2400);
    } catch (err) {
      const e = err as { message?: string };
      setReviewError(
        toSafeUserError(e, { message: "Could not record the review decision." })
          .message,
      );
    } finally {
      setReviewBusy(false);
    }
  }

  /** Start (or cancel) the reason a verdict requires before it can be sent. */
  function beginDecision(
    decision: (typeof REVIEWER_DECISION_ACTIONS)[number]["decision"],
  ) {
    if (!DECISION_REQUIRES_REASON.has(decision)) {
      void recordDecision(decision);
      return;
    }
    setReviewError(null);
    setPendingDecision(decision);
    setPendingReason("");
  }

  async function submitPendingDecision() {
    if (!pendingDecision) return;
    const reason = pendingReason.trim();
    if (reason.length === 0) return;
    const decision = pendingDecision;
    setPendingDecision(null);
    setPendingReason("");
    await recordDecision(decision, reason);
  }

  async function patchReviewStatus(nextStatus: string, note?: string) {
    setReviewBusy(true);
    setReviewError(null);
    try {
      const res: ReviewSummary = await apiFetch(
        `/v1/evidence/${encodeURIComponent(evidenceId)}/reviewer-workflow`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            status: nextStatus,
            note: note ?? null,
          }),
        },
      );
      setReview(res);
      // Brief success flash next to the active label. Independent of
      // the active-button style so a reviewer who clicked the same
      // status twice still gets a visible "saved" confirmation.
      setSavedFlashStatus(nextStatus);
      setTimeout(() => setSavedFlashStatus(null), 2400);
    } catch (err) {
      const e = err as { message?: string };
      setReviewError(toSafeUserError(e, { message: "Could not update review status." }).message);
    } finally {
      setReviewBusy(false);
    }
  }

  // Render nothing while still loading or when the evidence is not external.
  if (summary === undefined) return null;
  if (summary === null) return null;

  // Resolve a real contributor identity. Returns null when nothing
  // was collected — most intake-link workflows do not require name,
  // email, phone, or alias, and rendering "Contributor: Not provided"
  // creates confusion ("was something supposed to be collected?
  // did the upload fail?"). When null we hide the entire row.
  /*
   * WHO SUBMITTED — only what the submitter actually provided.
   *
   * Most intake workflows collect nothing, and rendering "Contributor: not
   * provided" invites the reader to wonder whether something failed. When
   * there is nothing, the row is absent.
   *
   * The link's recipient fields are deliberately NOT considered here. An
   * address a request was sent to is not evidence of who used the link.
   */
  const submitterProvided: string | null = (() => {
    if (summary.session.pseudonym) return `Pseudonym: ${summary.session.pseudonym}`;
    if (!summary.isAnonymous) {
      const parts = [
        summary.session.submitterDisplayName,
        summary.session.submitterEmail,
        summary.session.submitterPhone,
      ].filter((v): v is string => !!v && v.trim().length > 0);
      if (parts.length > 0) return parts.join(" · ");
    }
    return null;
  })();

  /*
   * WHO IT WAS SENT TO — delivery metadata, labelled as such.
   *
   * Stored on the intake link when it was created and never projected before,
   * so a reviewer could not see who the request had been addressed to. It says
   * where the request went; it says nothing about who answered it.
   */
  const recipientAddressed: string | null = (() => {
    const parts = [
      summary.link.recipientLabel,
    ].filter((v): v is string => !!v && v.trim().length > 0);
    return parts.length > 0 ? parts.join(" · ") : null;
  })();

  /*
   * The contact the request was DELIVERED to. The payload carries the masked
   * form only; `raw` is filled in from the reveal response and is null until
   * a reader with the authority activates it.
   */
  const recipientContacts: Array<{ kind: string; masked: string; raw: string | null }> =
    [
      summary.link.recipientEmailMasked
        ? {
            kind: "Email",
            masked: summary.link.recipientEmailMasked,
            raw:
              summary.link.recipientEmail ??
              rawRecipient?.recipientEmail ??
              null,
          }
        : null,
      summary.link.recipientPhoneMasked
        ? {
            kind: "Phone",
            masked: summary.link.recipientPhoneMasked,
            raw:
              summary.link.recipientPhone ??
              rawRecipient?.recipientPhone ??
              null,
          }
        : null,
    ].filter((v): v is { kind: string; masked: string; raw: string | null } => v !== null);
  /*
   * A reader without the authority is shown the mask and no control at all —
   * not a disabled one. Offering an action that can only fail tells them
   * about a capability they do not have and invites them to go looking for
   * it.
   *
   * An AUTHORIZED reader is simply shown the address. They were sent it, so
   * there is nothing left to reveal, and a button that swaps a string they
   * already have for the same string is not a privacy control. The control
   * survives only for the case it can still change: authorized, but the
   * server sent masks (an older payload, or a caller that came through a
   * projection which had not resolved the decision).
   */
  const canRevealRecipient =
    summary.link.recipientContactRevealAuthorized &&
    recipientContacts.length > 0 &&
    recipientContacts.every((c) => c.raw === null);

  async function revealRecipient(linkId: string) {
    // Hiding is local — the value is dropped from state and has to be
    // fetched again, and audited again, to come back.
    if (rawRecipient) {
      setRawRecipient(null);
      return;
    }
    setRevealBusy(true);
    setRevealError(null);
    try {
      const body = (await apiFetch(
        `/v1/workflow/intake-links/${encodeURIComponent(linkId)}/recipient-contact`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        },
      )) as {
        recipientContact: { recipientEmail: string | null; recipientPhone: string | null };
      };
      setRawRecipient(body.recipientContact);
    } catch (err) {
      setRevealError(
        toSafeUserError(err, {
          message: "Could not show the full recipient contact.",
        }).message,
      );
    } finally {
      setRevealBusy(false);
    }
  }

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evd-panel" aria-label={expansionCopy.text("External intake source")}>
      <header className="evd-header">
        <div>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text("Source")}</p>
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-title">{expansionCopy.text("External intake")}</h3>
        </div>
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-badge">
          {expansionCopy.text(summary.intakeMode.replace("EXTERNAL_", "").replace(/_/g, " ").toLowerCase())}
        </span>
      </header>

      <dl className="evd-grid">
        <Detail label={expansionCopy.text("Workflow")}>
          {summary.workflowTemplateName}{expansionCopy.text(" (v")}{summary.workflowTemplateVersion}{expansionCopy.text(")")}</Detail>
        <Detail label={expansionCopy.text("Submitted at")}>
          {expansionCopy.text(summary.session.submittedAtUtc
            ? formatUserDateTime(summary.session.submittedAtUtc)
            : "—")}
        </Detail>
        {/*
          CUSTOMER ID — the organization's own identifier, not ours.
          Contextual business metadata, rendered like any other detail rather
          than as a badge, because it asserts nothing about integrity or
          identity. Absent means the row is not rendered at all.
        */}
        {expansionCopy.text(summary.link.customerId ? (
          <Detail label={expansionCopy.text("Customer ID")}>
            <span className="evd-mono evd-wrap">{summary.link.customerId}</span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-hint">{expansionCopy.text("Supplied by the organization that created this intake.")}</span>
          </Detail>
        ) : null)}
        {recipientAddressed || recipientContacts.length > 0 ? (
          <Detail label={expansionCopy.text("Intake sent to")}>
            {recipientAddressed}
            {expansionCopy.text(recipientContacts.map((contact) => (
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} key={contact.kind} className="evd-recipient-line">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text(identifierLabel(contact.kind))}</span>{expansionCopy.text(" ")}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-mono evd-wrap">
                  {expansionCopy.text(contact.raw ?? contact.masked)}
                </span>
              </span>
            )))}
            {canRevealRecipient ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="evd-linkbtn"
                onClick={() => void revealRecipient(summary.link.id)}
                disabled={revealBusy}
                data-intake-recipient-reveal
              >
                {expansionCopy.text(revealBusy
                  ? "Loading…"
                  : rawRecipient
                    ? "Hide full contact"
                    : "Show full contact")}
              </button>
            ) : null}
            {expansionCopy.text(revealError ? (
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-hint" role="alert">
                {expansionCopy.text(revealError)}
              </span>
            ) : null)}
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-hint">{expansionCopy.text("Delivery address on the intake link. Not proof of who submitted.")}</span>
          </Detail>
        ) : null}
        {expansionCopy.text(submitterProvided ? (
          <Detail label={expansionCopy.text("Submitter provided")}>{submitterProvided}</Detail>
        ) : null)}
        <Detail label={expansionCopy.text("Upload Agreement")}>
          {expansionCopy.text(summary.session.consentAcceptedAtUtc
            ? `Accepted ${formatUserDateTime(summary.session.consentAcceptedAtUtc)}` +
              (summary.session.consentPolicyVersion
                ? ` · v${summary.session.consentPolicyVersion}`
                : "")
            : "Not recorded")}
        </Detail>
        {expansionCopy.text(summary.session.openedAtUtc ? (
          <Detail label={expansionCopy.text("Link opened")}>
            {formatUserDateTime(summary.session.openedAtUtc)}
          </Detail>
        ) : null)}
        <Detail label={expansionCopy.text("Session status")}>{expansionCopy.text(identifierLabel(summary.session.status))}</Detail>
        <Detail label={expansionCopy.text("Link status")}>
          {expansionCopy.text(identifierLabel(summary.link.status))}{expansionCopy.text(" (used ")}{summary.link.usedCount}{expansionCopy.text("/")}{summary.link.maxUses}{expansionCopy.text(")")}<span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-hint">{expansionCopy.text("Expires ")}{formatUserDateTime(summary.link.expiresAtUtc)}
          </span>
        </Detail>
        {/* Identifiers a reviewer needs to correlate this record with the
            intake surface and with support requests. */}
        <Detail label={expansionCopy.text("Intake reference")}>
          <span className="evd-mono">{summary.link.id}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-hint">{expansionCopy.text("Session ")}{summary.session.id}</span>
        </Detail>
        {expansionCopy.text(summary.caseId ? (
          <Detail label={expansionCopy.text("Case / matter")}>{summary.caseId}</Detail>
        ) : null)}
      </dl>

      <div className="evd-stack">
        <header className="evd-block--foot">
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted">{expansionCopy.text("Reviewer status")}</p>
          <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            className="evd-subtitle"
            data-evidence-reviewer-current-status={currentStatus}
          >
            {expansionCopy.text(currentStatusLabel)}
          </h4>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-muted" data-evidence-reviewer-current-decision={currentDecision}>{expansionCopy.text("Decision: ")}{expansionCopy.text(currentDecisionLabel)}
          </p>
        </header>
        {expansionCopy.text(reviewError ? <div className="evd-error">{expansionCopy.text(reviewError)}</div> : null)}
        {expansionCopy.text(canAct ? (
        <div className="evd-actions">
          {expansionCopy.text(ACTIONABLE_STATUSES.map((s) => {
            const active = currentStatus === s;
            return (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                key={s}
                type="button"
                className={
                  active
                    ? "app-secondary-action app-secondary-action--filled"
                    : "app-secondary-action"
                }
                disabled={reviewBusy}
                onClick={() => patchReviewStatus(s)}
                data-evidence-reviewer-status-btn={s}
                data-evidence-reviewer-status-active={active ? "true" : "false"}
                aria-pressed={active}
              >
                {expansionCopy.text(reviewBusy && savedFlashStatus === null ? "…" : "")}
                {expansionCopy.text(REVIEWER_ROUTING_ACTION_LABELS[s] ?? STATUS_LABEL[s] ?? s)}
              </button>
            );
          }))}
        </div>
        ) : null)}
        {/* Verdicts are recorded as DECISIONS; the status they produce is
            derived by the server from the immutable decision log. */}
        {expansionCopy.text(canAct ? (
        <div
          className="evd-actions evd-actions--top"
          data-evidence-reviewer-decisions="true"
        >
          {expansionCopy.text(REVIEWER_DECISION_ACTIONS.map((action) => {
            const satisfied =
              action.verdict !== null
                ? currentDecision === action.verdict
                : currentStatus === action.resultingStatus;
            return (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                key={action.decision}
                type="button"
                className={
                  satisfied
                    ? "app-secondary-action app-secondary-action--filled"
                    : "app-secondary-action"
                }
                disabled={reviewBusy}
                onClick={() => beginDecision(action.decision)}
                data-evidence-reviewer-decision-btn={action.decision}
                data-evidence-reviewer-decision-active={
                  satisfied ? "true" : "false"
                }
                aria-pressed={satisfied}
              >
                {expansionCopy.text(action.label)}
              </button>
            );
          }))}
        </div>
        ) : null)}

        {/*
          THE REASON THE SERVER REQUIRES, ASKED FOR.

          Two of the three verdicts are refused without a written rationale.
          The reviewer is asked here, inline, rather than being sent an invalid
          request and told to "review your input" — and the confirm button
          stays disabled until there is something to send, so the 422 is now
          unreachable from this surface.
        */}
        {expansionCopy.text(canAct && pendingDecision ? (
          <div
            className="evd-stack"
            data-evidence-reviewer-reason-for={pendingDecision}
          >
            <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evd-field__label" htmlFor="intake-decision-reason">
              {expansionCopy.text(REASON_PROMPT[pendingDecision])}
            </label>
            <textarea
              id="intake-decision-reason"
              className="evd-input"
              rows={2}
              maxLength={2000}
              autoFocus
              value={pendingReason}
              onChange={(e) => setPendingReason(e.target.value)}
              placeholder={expansionCopy.text("Recorded with the decision. Internal to this workspace.")}
              data-evidence-reviewer-reason-input="true"
            />
            <div className="evd-actions">
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-primary-action"
                disabled={reviewBusy || pendingReason.trim().length === 0}
                onClick={() => void submitPendingDecision()}
                data-evidence-reviewer-reason-submit="true"
              >{expansionCopy.text("Record decision")}</button>
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-secondary-action"
                disabled={reviewBusy}
                onClick={() => {
                  setPendingDecision(null);
                  setPendingReason("");
                }}
                data-evidence-reviewer-reason-cancel="true"
              >{expansionCopy.text("Cancel")}</button>
            </div>
          </div>
        ) : null)}

        {/*
          SAVED, ON ITS OWN LINE.

          This sat inside the `<h4>` immediately after the status label, and
          `.evd-flash` is a padded block — so the confirmation rendered glued
          to the words "In review" and pushed the heading wider as it appeared
          and narrower as it left. It now belongs to the controls it confirms,
          in a row whose height is reserved whether or not the flash is
          showing, so nothing moves.
        */}
        <div className="evd-saved-slot" aria-live="polite">
          {expansionCopy.text(savedFlashStatus ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              className="evd-flash evd-flash--inline"
              data-evidence-reviewer-saved-flash="true"
            >{expansionCopy.text("Saved")}</span>
          ) : null)}
        </div>

        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          className="evd-muted"
          data-evidence-reviewer-disclaimer="true"
        >
          {expansionCopy.text(REVIEWER_STATUS_DISCLAIMER)}
        </p>
      </div>
      <StepUpModal control={stepUp} />
    </section>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}>
      <dt className="evd-field__label">{label}</dt>
      <dd className="evd-field__value">{children}</dd>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Styles — self-contained so this component does not depend on the existing
// evidence-detail.css. A future polish phase can move to the design system.
// -----------------------------------------------------------------------------
