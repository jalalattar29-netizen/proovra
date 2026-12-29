/**
 * Phase EVIDENCE-IA-REVIEW — Review tab.
 *
 * Human review workspace. Workflow status / case assignment / notes /
 * comments / annotations / reviewer actions / AI advisory.
 *
 * Phase REVIEW-TAB-STABILITY — the Review tab renders the SAME sections in
 * the SAME order regardless of reviewer status. Reviewer status changes only
 * swap the hero's title and badge — never the page layout.
 *
 * Phase EVIDENCE-AI-CONSOLIDATION — there is ONE canonical AI categorization
 * surface: <AiCategorizationPanel>.
 *
 * Phase EVIDENCE-DETAIL-REDESIGN — presentation only. Review owns its own
 * hero, section heads, notes boundary and lifecycle card rather than
 * borrowing the generic SectionHeading/KeyValueGrid/note-box set, so a change
 * here cannot ripple into the other six tabs. Every capability gate,
 * eligibility check, disabled reason, confirmation and API call below is the
 * one the previous build used.
 *
 * TRUTHFULNESS. The hero states in its own copy that reviewer status is an
 * internal workflow marker: it does not change integrity results, public
 * verification, authenticity, legal admissibility or factual truth. Lifecycle
 * actions never present optimistically — Move to trash stays disabled with
 * the server's own reason whenever retention or a legal hold blocks it, and
 * the amber notice explains what Archive does WITHOUT claiming deletion.
 */

"use client";
import { confirmationText } from "../../../../../lib/confirmation-copy";
import { displayStatus } from "../../../../../lib/evidence-copy/display-status";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

import { useState, type ReactNode } from "react";
import { useConfirmAction } from "../../../../../components/ui/ConfirmActionModal";
import { BadgeCheck, Trash2 } from "lucide-react";
import type { EvidenceDetailCtx } from "./_lib";
import { AppStatusBadge } from "../../../../../components/app-primitives";
import { formatUserDateTime } from "../../../../../lib/date";
import {
  ARCHIVE_AS_ALTERNATIVE_COPY,
  getEvidenceLifecycle,
  getRetentionPosture,
  getEvidenceDeletionEligibility,
} from "../../lib/evidence-delete-eligibility";
import { canManageEvidenceRelationships } from "../../lib/evidence-relationships-visibility";
import {
  formatReviewerStatusLabel,
  REVIEWER_STATUS_DISCLAIMER,
} from "../../lib/reviewer-status";
import { getWorkflowStatusTone } from "./_lib";
import { useRecordActorCapabilities } from "../../../../../lib/evidence/record-actor-capabilities";
import { ReviewerCommentsPanel } from "../../components/ReviewerCommentsPanel";
import { LegalNotesPanel } from "../../components/LegalNotesPanel";
import { AnnotationPanel } from "../../components/AnnotationPanel";
import { ComparisonPanel } from "../../components/ComparisonPanel";
import { DuplicateDetectionPanel } from "../../components/DuplicateDetectionPanel";
import { AiCategorizationPanel } from "../../components/AiCategorizationPanel";
import { EvidenceRelationshipsSection } from "../components/EvidenceRelationshipsSection";
import { ReviewerWorkflowCard } from "../components/ReviewerWorkflowCard";
import { EvidenceReviewActionsPanel } from "../components/EvidenceReviewActionsPanel";
import { ReviewerAuditTrailSection } from "../components/ReviewerAuditTrailSection";
import { EvidenceCopilotPanel } from "../../../../../components/ai-copilot/EvidenceCopilotPanel";
import { ExternalReviewSubjectPanel } from "../../../../../components/external-review/ExternalReviewSubjectPanel";
// The READ of the one group-responsibility authority, shared with both Case
// detail branches so all three surfaces say the same thing.
import { TeamResponsibilityPanel } from "../../../../../components/collaboration/TeamResponsibilityPanel";

/** Section head: an uppercase label at the logical start, actions at the end. */
function ReviewSectionHead({
  title,
  actions,
  ...rest
}: {
  title: string;
  actions?: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-detail-review-head" {...rest}>
      <h2 className="evidence-detail-review-head__title">{title}</h2>
      {expansionCopy.text(actions ? (
        <div className="evidence-detail-review-head__actions">{actions}</div>
      ) : null)}
    </div>
  );
}

function formatValueDate(iso: string | null | undefined): string {
  if (!iso) return "Not recorded";
  return formatUserDateTime(iso) ?? "Not recorded";
}

export function EvidenceReviewTab({ ctx }: { ctx: EvidenceDetailCtx }) {
  const expansionCopy = useExpansionCopy();
  const {
    workspace,
    evidence,
    evidenceId,
    canSeeReviewerOps,
    canSeeBasicReview,
    canSeeInvestigation,
    actionBusy,
    workflowEvents,
    workflowEventsLoading,
    loadWorkflowEvents,
    removeCase,
    handleRemoveRelationship,
    setSelectedCaseId,
    setAssignCaseOpen,
    setRelationshipOpen,
    setWorkflowOpen,
    routerPush,
    runRecordAction,
    restoreTrash,
    setArchiveOpen,
    setTrashOpen,
  } = ctx;

  // Phase EVIDENCE-RELATIONSHIPS-GATE — hide the Manage button and the
  // per-row Remove buttons on Personal / non-investigation workspaces.
  // Items still render read-only when present.
  const relationshipsVisibility = canManageEvidenceRelationships({
    canSeeInvestigation,
    existingRelationshipCount: workspace.relationships.items.length,
  });

  const reviewerStatus = workspace.reviewWorkflow?.status ?? "NOT_STARTED";

  // T-140 (audit JRN-08 d) — "Restore to active" asks first and shows a busy
  // state; it used to post on the first click with no feedback.
  const { confirm } = useConfirmAction();
  const [restoringArchive, setRestoringArchive] = useState(false);
  const restoreFromArchive = async () => {
    if (restoringArchive) return;
    const ok = await confirm({
      title: confirmationText("Restore this record to active?", expansionCopy.locale),
      description:
        confirmationText("The record returns to Active evidence and its normal actions become available again. Its content, custody history and verification state are unchanged.", expansionCopy.locale),
      confirmLabel: confirmationText("Restore to active", expansionCopy.locale),
    });
    if (!ok) return;
    setRestoringArchive(true);
    try {
      await runRecordAction(`/v1/evidence/${evidence.id}/unarchive`, "Evidence restored to active");
    } finally {
      setRestoringArchive(false);
    }
  };

  // "Open report" is offered only when a report artifact truthfully exists.
  // Without one the control is disabled and says why, rather than routing the
  // reviewer to a tab that has nothing to open.
  const reportAvailable = workspace.artifactStatus.report.available === true;
  const reportPending = workspace.artifactStatus.report.pending === true;

  // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — ONE read of the canonical
  // projection. `archiveDisabled` used to be re-derived here from two
  // timestamps, which made this component a fifth place that decided lifecycle
  // availability; the projection answers it.
  const lifecycle = getEvidenceLifecycle(evidence);
  const eligibility = getEvidenceDeletionEligibility(evidence);
  // B5A-F-03 / A2-14 — what the CALLER may do; the projection says what the record allows.
  const actor = useRecordActorCapabilities(evidence);
  const retention = getRetentionPosture(evidence);
  const trashDisabled = !eligibility.canMoveToTrash;
  const productState = lifecycle?.productState ?? "ACTIVE";
  const productStateLabel =
    productState === "TRASHED"
      ? "In trash"
      : productState === "ARCHIVED"
        ? "Archived"
        : productState === "DESTROYED"
          ? "Destroyed"
          : "Active";

  return (
    <>
      {/* Phase P4 — Evidence Copilot: advisory operational summary for THIS
          record (missing context, integrity/custody/TSA/OTS explanations,
          report/package readiness). Never a truth/authenticity verdict. */}
      <EvidenceCopilotPanel
        evidenceId={evidenceId}
        // THE CONCURRENCY AUTHORITY, carried opaquely.
        //
        // This was a cast to a field the declared type already had, then
        // `?? 0` — which told the route that a record with no verification
        // package was at package version zero. The route collapsed the same
        // way, so nothing broke; it just meant the guard answered a question
        // about a package counter while the panel shows fourteen fields.
        analysisRevision={evidence.analysisRevision ?? undefined}
        onOutputsRequested={() => void ctx.loadWorkspace()}
      />

      {/* (1) Review hero — the reviewer state, its boundary, and the two
          wired actions. The layout is identical for every status. */}
      <section
        className="evidence-detail-review-hero"
        data-evidence-section="review-status"
        data-evidence-reviewer-status={reviewerStatus}
      >
        <span className="evidence-detail-review-hero__icon" aria-hidden="true">
          <BadgeCheck size={22} strokeWidth={2} />
        </span>
        <div className="evidence-detail-review-hero__copy">
          <div className="evidence-detail-review-hero__titles">
            {/* Workflow state and current-round decision — separate facts
                (2026-10-24): a closed, approved review reads "Closed" with
                the decision "Approved", never "Not accepted". */}
            <h2 className="evidence-detail-review-hero__title" data-evidence-review-hero-state>
              {expansionCopy.text(formatReviewerStatusLabel(reviewerStatus))}
            </h2>
            <AppStatusBadge tone={getWorkflowStatusTone(reviewerStatus)}>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-review-hero-decision={workspace.reviewWorkflow.decision ?? "NO_DECISION"}>
                {expansionCopy.text("Decision: ")}{expansionCopy.text(workspace.reviewWorkflow.decisionLabel ?? "No decision")}
              </span>
            </AppStatusBadge>
          </div>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            className="evidence-detail-review-hero__note"
            data-evidence-reviewer-disclaimer="true"
          >
            {expansionCopy.text(REVIEWER_STATUS_DISCLAIMER)}
          </p>
        </div>
        <div
          className="evidence-detail-review-hero__actions"
          data-evidence-review-actions
        >
          {/* PRO-E2-09 (WS-ENT) — linking a case is a write; a VIEWER is
              offered no control the server refuses (A2-14). */}
          {expansionCopy.text(actor.canEditMetadata ? (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-primary-action"
            onClick={() => {
              setSelectedCaseId(workspace.relationships.caseId || "");
              setAssignCaseOpen(true);
            }}
            data-evidence-action="attach-to-case"
          >{expansionCopy.text("Attach to case")}</button>
          ) : null)}
          {expansionCopy.text(canSeeReviewerOps && actor.canEditMetadata ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => setWorkflowOpen(true)}
              data-evidence-action="assign-reviewer"
            >{expansionCopy.text("Assign reviewer")}</button>
          ) : null)}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action"
            // PRO-E2-08 — switch the mounted page to Artifacts (a query-only
            // push does not re-read the initial tab).
            onClick={() => ctx.openArtifacts()}
            disabled={!reportAvailable}
            aria-disabled={!reportAvailable}
            title={
              expansionCopy.text(reportAvailable
                ? undefined
                : reportPending
                  ? "The report is still being generated."
                  : "No report has been generated for this record yet.")
            }
            data-evidence-action="open-report"
            data-evidence-report-available={reportAvailable ? "true" : "false"}
          >{expansionCopy.text("Open report")}</button>
        </div>
      </section>

      {/* (2) The enterprise workflow card keeps its own controls; it renders
          only where reviewer ops are reachable. */}
      {expansionCopy.text(canSeeBasicReview ? (
        <ReviewerWorkflowCard
          workflow={workspace.reviewWorkflow}
          events={workflowEvents}
          eventsLoading={workflowEventsLoading}
          actionBusy={actionBusy}
          onRefreshEvents={() => void loadWorkflowEvents()}
          // PRO-E2-01 — the workflow editor assigns other members (TEAM).
          onOpenEditor={canSeeReviewerOps ? () => setWorkflowOpen(true) : undefined}
          formatDateTime={formatUserDateTime}
        />
      ) : null)}

      <EvidenceRelationshipsSection
        caseName={workspace.relationships.caseName}
        cases={workspace.relationships.cases}
        onRemoveLinkedCase={(caseId) => void removeCase(caseId)}
        relatedEvidenceCount={workspace.relationships.relatedEvidenceCount}
        multipart={workspace.relationships.multipart}
        itemCount={workspace.relationships.itemCount}
        note={workspace.relationships.note}
        items={workspace.relationships.items}
        actionBusy={actionBusy}
        canManageRelationships={relationshipsVisibility.canManage}
        onAssignCase={() => {
          setSelectedCaseId(workspace.relationships.caseId || "");
          setAssignCaseOpen(true);
        }}
        onRemoveCase={workspace.relationships.caseId ? () => void removeCase() : null}
        onOpenRelationshipEditor={() => setRelationshipOpen(true)}
        onOpenLinkedEvidence={(id) => routerPush(`/evidence/${id}`)}
        onRemoveRelationship={handleRemoveRelationship}
        // EP-0389 — Edit (type, note) beside Remove; the section rereads the record after a save.
        evidenceId={evidenceId}
        onRelationshipEdited={() => ctx.loadWorkspace()}
      />

      {canSeeBasicReview ? (
        <EvidenceReviewActionsPanel
          evidenceId={evidenceId}
          teamId={workspace.reviewWorkflow?.teamId ?? null}
          currentStatus={workspace.reviewWorkflow.status ?? null}
          decisionLabel={workspace.reviewWorkflow.decisionLabel ?? null}
          assignedTo={workspace.reviewWorkflow.assignedTo ?? null}
          viewerUserId={workspace.reviewWorkflow.viewerUserId ?? null}
          availableActions={workspace.reviewWorkflow.availableActions}
          workflowUpdatedAt={workspace.reviewWorkflow.updatedAt ?? null}
          // T-008 — where reviewer operations are included, the Review page is
          // the one place to decide; this panel links there (Pro keeps the panel).
          reviewPageHref={
            canSeeReviewerOps && workspace.reviewWorkflow.id
              ? `/reviewer-ops/${encodeURIComponent(workspace.reviewWorkflow.id)}`
              : null
          }
          // THE AUTHORITATIVE RE-READ: the record (status, owner, available
          // actions) AND the history — it used to reload only the history, so
          // the panel kept showing the state from before the click.
          // bumpBaseline: the change is the viewer's own, never a "someone
          // else changed this record" collision.
          onChanged={() =>
            Promise.all([ctx.loadWorkspace({ bumpBaseline: true }), loadWorkflowEvents()]).then(() => undefined)
          }
        />
      ) : null}

      <section
        className="evidence-detail-review-section"
        data-evidence-section="private-notes"
      >
        <ReviewSectionHead title={expansionCopy.text("Private notes & annotations")} />

        <div className="evidence-detail-boundary-callout" role="note">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-boundary-callout__title">{expansionCopy.text("Boundary")}</span>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-boundary-callout__body">{expansionCopy.text("Private review notes are not included in public verification or external packages unless explicitly exported.")}</p>
        </div>

        {/* Phase EVIDENCE-LIBRARY-ENTERPRISE-GATE (FIX 6) — the governance
            note describes the reviewer/legal/annotation posture for the three
            enterprise panels below. When those panels are hidden for
            non-reviewer-ops workspaces, this note has nothing to describe and
            is hidden with them. */}
        {expansionCopy.text(workspace.governance && canSeeBasicReview ? (
          <div className="evidence-detail-boundary-note">
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-boundary-note__title">{expansionCopy.text("Governance")}</span>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-boundary-note__body">
              {expansionCopy.text(workspace.governance.reviewerComments.label)}{expansionCopy.text(",")}{expansionCopy.text(" ")}
              {expansionCopy.text(workspace.governance.legalNotes.label)}{expansionCopy.text(", and")}{expansionCopy.text(" ")}
              {expansionCopy.text(workspace.governance.annotations.label)}{expansionCopy.text(" are internal workspace materials. They are not included in public verification, the fixed PDF report, or the verification package.")}</p>
          </div>
        ) : null)}

        {evidence.internalNotes ? (
          <div className="evidence-detail-boundary-note">
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-boundary-note__title">{expansionCopy.text("Private session note")}</span>
            <p className="evidence-detail-boundary-note__body">
              {evidence.internalNotes}
            </p>
          </div>
        ) : null}

        {/* PRO-R1-01 / DEC-01 — External Review on the record: issue, list,
            inspect and revoke over the existing grant routes. Shown where the
            plan includes it or invitations already exist; the server decides
            role, reach, step-up and lifecycle. */}
        <ExternalReviewSubjectPanel
          teamId={(evidence as { teamId?: string | null }).teamId ?? workspace.reviewWorkflow?.teamId ?? null}
          subject={{ kind: "EVIDENCE", evidenceId: evidence.id }}
        />

        {/* Phase EVIDENCE-LIBRARY-ENTERPRISE-GATE (FIX 6) — Reviewer Comments,
            Legal Notes and Annotations are enterprise / collaboration /
            reviewer-ops features. Personal Space and small-business
            workspaces without reviewer ops hide them entirely. Backend
            authorization is unchanged — this is a visibility gate only. */}
        {canSeeBasicReview ? (
          <div
            className="evidence-detail-embedded-panels"
            data-evidence-review-enterprise-panels
          >
            <ReviewerCommentsPanel evidenceId={evidence.id} />
            <LegalNotesPanel evidenceId={evidence.id} />
            <AnnotationPanel
              evidenceId={evidence.id}
              defaultPartId={workspace.parts[0]?.id ?? null}
            />
          </div>
        ) : null}
      </section>

      {/* Phase EVIDENCE-IA — comparison / duplicate / AI advisory tools. Each
          owns its own canonical disclosure; AI categorization renders ONCE. */}
      <div className="evidence-detail-review-tools" data-evidence-review-tools>
        <ComparisonPanel evidenceId={evidence.id} />
        <DuplicateDetectionPanel evidenceId={evidence.id} />
        <AiCategorizationPanel evidenceId={evidence.id} />
      </div>

      <ReviewerAuditTrailSection
        items={workspace.reviewerAudit ?? []}
        formatDateTime={formatUserDateTime}
      />

      {/* Lifecycle management. EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24):
          every control below is offered or withheld by the canonical
          `evidence.lifecycle` projection, which the server computes from the
          same authority the write path calls. This component decides nothing.

          RETENTION IS REPORTED SEPARATELY, and that separation is the fix. The
          previous version could only ever describe retention as the reason an
          action was missing — it rendered "This record is protected by
          compliance retention until Jun 14, 2034. It cannot be moved to trash
          before that date" over a disabled button, for an operation that
          deletes nothing. Retention now states what it actually constrains
          (physical destruction) as a fact about the record, and the buttons
          state their own availability. */}
      <section
        className="evidence-detail-lifecycle"
        data-evidence-section="record-actions"
      >
        <div className="evidence-detail-lifecycle__head">
          <span className="evidence-detail-lifecycle__icon" aria-hidden="true">
            <Trash2 size={18} strokeWidth={2} />
          </span>
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-lifecycle__title">{expansionCopy.text("Lifecycle management")}</h2>
        </div>

        <div className="evidence-detail-lifecycle__body">
          <div className="evidence-detail-facts-grid" data-evidence-facts-grid>
            {[
              { label: "State", value: productStateLabel },
              { label: "Locked at", value: formatValueDate(evidence.lockedAt) },
              { label: "Archived at", value: formatValueDate(evidence.archivedAt) },
              // "Deleted at" / "Scheduled deletion" were both untrue. Nothing
              // was deleted, and the scheduled date was never a deletion date —
              // it is when the record stops being recoverable by an ordinary
              // user and becomes a destruction CANDIDATE.
              { label: "Moved to trash", value: formatValueDate(evidence.deletedAt) },
              {
                label: "Recoverable until",
                value: formatValueDate(evidence.deleteScheduledForUtc),
              },
            ].map((fact) => (
              <div key={fact.label} className="evidence-detail-fact">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text(fact.label)}</span>
                <span className="evidence-detail-fact__value">{displayStatus(fact.value, expansionCopy.locale)}</span>
              </div>
            ))}
          </div>

          {/* Retention posture — INDEPENDENT of action availability. Compact:
              at most three short lines, and absent entirely when nothing
              retains the record. */}
          {expansionCopy.text(retention.retainedUntilLabel ||
          retention.objectLockLabel ||
          retention.legalHold ? (
            <div
              className="evidence-detail-lifecycle__retention"
              data-evidence-retention-posture
            >
              {expansionCopy.text(retention.retainedUntilLabel ? (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-retained-until>{expansionCopy.text(retention.retainedUntilLabel)}</p>
              ) : null)}
              {expansionCopy.text(retention.objectLockLabel ? (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-object-lock>{expansionCopy.text(retention.objectLockLabel)}</p>
              ) : null)}
              {expansionCopy.text(retention.legalHold ? (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-legal-hold>{expansionCopy.text("Legal hold: active")}</p>
              ) : null)}
              {expansionCopy.text(retention.destructionNote ? (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-destruction-note>{expansionCopy.text(retention.destructionNote)}</p>
              ) : null)}
            </div>
          ) : null)}

          {productState === "DESTROYED" ? (
            /* A tombstone. The record's content is gone and verified gone; what
               remains is the governance fact that it existed and was destroyed.
               No mutable action is offered because none exists — this is the
               one terminal state. */
            <div
              className="app-alert evidence-detail-lifecycle__blocked"
              role="status"
              data-evidence-tombstone
            >
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("This record has been destroyed")}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Its content was permanently removed from storage and the removal was verified. The record is retained as a tombstone so the destruction remains auditable.")}</p>
            </div>
          ) : (
            <>
              <div
                className="evidence-detail-lifecycle__actions"
                data-evidence-record-actions
              >
                {expansionCopy.text(lifecycle?.canUnarchive && actor.canArchive ? (
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    className="app-secondary-action app-secondary-action--filled"
                    onClick={() => void restoreFromArchive()}
                    disabled={restoringArchive || actionBusy}
                    aria-busy={restoringArchive || undefined}
                    data-evidence-action="restore-archive"
                  >
                    {expansionCopy.text(restoringArchive ? "Restoring…" : "Restore to active")}
                  </button>
                ) : null)}

                {expansionCopy.text(lifecycle?.canArchive && actor.canArchive ? (
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    className="app-secondary-action app-secondary-action--filled"
                    onClick={() => setArchiveOpen(true)}
                    data-evidence-action="archive"
                    data-archive-recommended={
                      trashDisabled ? "true" : "false"
                    }
                  >{expansionCopy.text("Archive evidence")}</button>
                ) : null)}

                {expansionCopy.text(lifecycle?.canRestoreFromTrash && actor.canRestoreFromTrash ? (
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    className="app-secondary-action"
                    onClick={() => void restoreTrash()}
                    data-evidence-action="restore-trash"
                  >{expansionCopy.text("Restore from trash")}</button>
                ) : productState !== "TRASHED" && actor.canTrash ? (
                  // Kept visible when disabled so the affordance is stable, but
                  // the click can never reach setTrashOpen — that is exactly the
                  // "modal opens, then 409s" behaviour this replaces.
                  <span
                    data-evidence-trash-wrapper
                    data-evidence-trash-disabled={trashDisabled ? "true" : "false"}
                    title={expansionCopy.text(trashDisabled ? eligibility.message : undefined)}
                  >
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      // The destructive verb reads as destructive: canonical
                      // red TEXT on white, not a red fill. A filled red button
                      // is the loudest thing on the panel, and this action is
                      // recoverable — trash deletes nothing.
                      className="app-secondary-action evidence-detail-danger-action"
                      onClick={() => {
                        if (trashDisabled) return;
                        setTrashOpen(true);
                      }}
                      disabled={trashDisabled}
                      aria-disabled={trashDisabled}
                      aria-describedby={
                        trashDisabled ? "evidence-trash-helper" : undefined
                      }
                      data-evidence-action="trash"
                      data-evidence-trash-reason={
                        eligibility.reasonCode ?? "ELIGIBLE"
                      }
                    >{expansionCopy.text("Move to trash")}</button>
                  </span>
                ) : null)}
              </div>

              {trashDisabled && productState !== "TRASHED" && actor.canTrash ? (
                <div
                  id="evidence-trash-helper"
                  className="app-alert app-alert--warn evidence-detail-lifecycle__blocked"
                  role="status"
                  data-evidence-trash-helper
                  data-evidence-trash-reason={eligibility.reasonCode ?? "UNKNOWN"}
                  // The archive verdict is reported alongside the trash one
                  // rather than inferred from the Archive button's absence —
                  // "the control is not rendered" is not a reason, and a
                  // browser proof cannot assert on something that is missing.
                  data-evidence-archive-reason={
                    lifecycle?.archiveBlockReason ?? "ELIGIBLE"
                  }
                >
                  {/* Under a LEGAL HOLD both lifecycle actions are refused,
                      so "Move to trash is unavailable" would describe half of
                      what the user is looking at — and the Archive button has
                      just disappeared from beside it with no explanation. One
                      heading covering both is the truthful version. */}
                  <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
                    {expansionCopy.text(lifecycle?.trashBlockReason === "LEGAL_HOLD_ACTIVE"
                      ? "Lifecycle changes are unavailable"
                      : "Move to trash is unavailable")}
                  </strong>
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(eligibility.message)}</p>
                  {expansionCopy.text(lifecycle?.canArchive ? (
                    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(ARCHIVE_AS_ALTERNATIVE_COPY)}</p>
                  ) : null)}
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>

      {/*
        WHICH TEAM IS ON THIS RECORD.

        A Collaboration Team could be made responsible for this evidence record
        since the assignment model shipped, and no evidence surface could say
        so — nothing outside the collaboration module read that table. This is
        a READ of the same authority the group's Work tab lists.

        It lives on Review because that is where the operational question
        belongs: responsibility sits beside review state, not beside hashes.
        And it lives in this TAB rather than in `page.tsx` because the page is
        an orchestrator under a byte guard that exists to keep it one — adding
        a panel there is what the guard is for.

        It changes nothing about the record. Custody, integrity, verification,
        lifecycle and access are untouched, and a group being responsible for a
        record grants nobody the right to open it.
      */}
      <TeamResponsibilityPanel targetType="EVIDENCE" targetId={evidence.id} />
    </>
  );
}
