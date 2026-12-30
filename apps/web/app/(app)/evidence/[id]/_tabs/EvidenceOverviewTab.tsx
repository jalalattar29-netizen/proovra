/**
 * Phase EVIDENCE-IA-OVERVIEW — Overview tab.
 *
 * Business-facing record summary. Answers:
 *   - What is this record?
 *   - What files are included?
 *   - Is it usable?
 *
 * The hero (action buttons + status pills + legal boundary) lives in
 * the page orchestrator above all tabs. Risk signals are surfaced in
 * the "What needs attention" strip in the page orchestrator, NOT here.
 *
 * Phase 4 — metadata simplification: the prior Overview had two
 * separate panels ("Technical Review Readiness" + "Verification Proof")
 * + a separate "Record state at a glance" KeyValueGrid + a duplicated
 * "Recommended next actions" block. Consolidated into a single
 * "Record summary" panel that answers what / when / who / size.
 *
 * Phase 1 — duplication removal: "Technical review readiness" and
 * verification-status detail moved to the Integrity tab (single home
 * for verification posture). Public verification + report/package
 * status remain on the hero (top) + Artifacts tab; no longer
 * re-rendered as Overview tiles.
 *
 * Evidence output attention (2026-10-06) — the ONE exception, and it is not a
 * tile: a compact "Evidence outputs" card renders the page's single
 * attention value (current / update available / in progress / recovery /
 * blocked) so a person who never opens Artifacts still learns that newer
 * verification facts exist or that an output needs action. It carries no
 * second classifier, progress view or dialog; it links into Artifacts.
 */

"use client";
import { controlText } from "../../../../../lib/customer-control-labels";
import {evidenceNextAction} from "../../../../../lib/evidence-copy/next-action";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

import { identifierLabel } from "@proovra/shared";
import {
  CaptureTemplateCard,
  PreviewWorkspace,
  RecordSummaryGrid,
  type EvidenceDetailCtx,
} from "./_lib";
import ExternalIntakeSourceCard from "../components/ExternalIntakeSourceCard";
import EvidenceRequestPanel from "../components/EvidenceRequestPanel";
import { GovernanceSummary } from "../../../../../components/governance/GovernanceSummary";
import { GovernanceSnapshotPanel } from "../../../../../components/operational";
import GovernanceIndicators from "../components/GovernanceIndicators";
import { EntityChipGroup } from "../../../../../components/intelligence/EntityChipGroup";
import { EvidenceOutputsCard } from "../../../../../components/evidence-outputs/EvidenceOutputAttention";
import { formatUserDateTime } from "../../../../../lib/date";
import { useRecordActorCapabilities } from "../../../../../lib/evidence/record-actor-capabilities";

function focusLinkedSummary(node: HTMLElement | null) {
  if (!node || window.location.hash !== "#record-summary") return;
  window.requestAnimationFrame(() => {
    if (!node.isConnected || window.location.hash !== "#record-summary") return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "center" });
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  });
}

export function EvidenceOverviewTab({ ctx }: { ctx: EvidenceDetailCtx }) {
  const expansionCopy = useExpansionCopy();
  const {
    workspace,
    evidence,
    evidenceId,
    canSeeGovernance,
    canSeeIntelligence,
    canSeeIntakeLinks,
    intelligence,
    intelligenceLoaded,
    intelligenceUnavailable,
    overviewMetadataItems,
    openOriginal,
    downloadOriginal,
    outputAttention,
  } = ctx;
  // PRO-E2-09 (WS-ENT) — original access is offered only to a caller the
  // download gate accepts (a VIEWER holds no evidence.download_original).
  const actorCaps = useRecordActorCapabilities(ctx.workspace?.evidence ?? null);

  return (
    <>
      {/* Evidence outputs — a compact summary of the SAME attention value the
          Artifacts tab indicator and the banner render. The full experience
          stays on Artifacts; every action here is the canonical one. */}
      {expansionCopy.text(outputAttention ? (
        <EvidenceOutputsCard
          attention={outputAttention}
          onOpenArtifacts={ctx.openArtifacts}
          onGenerateUpdatedReport={ctx.openUpdatedReport}
          onRecover={(action, output) => void ctx.generateOutputs(action, output)}
          busy={ctx.generateOutputsBusy}
          formatDateTime={formatUserDateTime}
        />
      ) : null)}
      {canSeeGovernance ? (
        <>
          <GovernanceSummary variant="evidence" />
          <GovernanceIndicators
            evidenceId={evidenceId}
            teamId={workspace.reviewWorkflow?.teamId ?? null}
          />
          {workspace.reviewWorkflow?.teamId ? (
            <GovernanceSnapshotPanel
              evidenceId={evidenceId}
              teamId={workspace.reviewWorkflow.teamId}
            />
          ) : null}
        </>
      ) : null}
      <ExternalIntakeSourceCard
        evidenceId={evidenceId}
        canAct={actorCaps.canEditMetadata && ctx.canSeeBasicReview}
      />
      {canSeeIntakeLinks ? (
        <EvidenceRequestPanel
          evidenceId={evidenceId}
          // R1-F-02 — the record's OWN workspace; reviewWorkflow.teamId exists
          // only when a reviewer workflow does (EvidenceArtifactsTab pattern).
          teamId={workspace.evidence.teamId ?? workspace.reviewWorkflow?.teamId ?? null}
        />
      ) : null}
      <CaptureTemplateCard
        intakePlanJson={workspace.evidence.intakePlanJson ?? null}
        contentItems={workspace.evidence.contentItems ?? []}
      />
      {evidence.internalNotes ? (
        <section
          className="evidence-detail-section"
          data-evidence-section="capture-note"
        >
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-section-title">{expansionCopy.text("Capture note (private)")}</h2>
          <p className="evidence-detail-capture-note">{evidence.internalNotes}</p>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted evidence-detail-capture-note__hint">{expansionCopy.text("Visible only inside the signed-in app. Excluded from public verification, the fixed PDF report, and the verification package.")}</p>
        </section>
      ) : null}

      <PreviewWorkspace
        workspace={workspace}
        onOpenOriginal={(itemId) => void openOriginal(itemId)}
        onDownloadOriginal={() => void downloadOriginal()}
        canDownloadOriginal={actorCaps.canDownloadOriginal}
        canPrepareRecording={workspace.evidence.combinedRecordingPrepareAllowed === true}
      />

      {/* Phase 4 — single consolidated "Record summary" panel.
          Previously split across two panels + a KeyValueGrid; users
          had to read three different cards to answer "what is this
          record". The same fields land in one card now. The Review
          tab still surfaces workflow detail; the Integrity tab still
          owns verification posture. */}
      <section className="evidence-detail-section" data-evidence-section="record-summary" id="record-summary" tabIndex={-1} ref={focusLinkedSummary}>
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-section-title">{expansionCopy.text("Record Summary")}</h2>
        <RecordSummaryGrid items={overviewMetadataItems} />
      </section>

      {/* Recommended next actions — purple logical-start callout. Rendered
          only from the server-derived list, so it never invents guidance. */}
      {expansionCopy.text(workspace.reviewDecision.nextActions.length > 0 ? (
        <section
          className="evidence-detail-next-actions"
          data-evidence-section="next-actions"
        >
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-next-actions__title">{expansionCopy.text("Recommended next actions")}</h2>
          <ul className="evidence-detail-next-actions__list">
            {expansionCopy.text(workspace.reviewDecision.nextActions.map((item) => (
              <li key={item}>{evidenceNextAction(item, expansionCopy.locale)}</li>
            )))}
          </ul>
        </section>
      ) : null)}

      {expansionCopy.text(canSeeIntelligence ? (
        <section className="evidence-detail-section">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-section-title">{expansionCopy.text("Entities and content summaries")}</h2>
          {expansionCopy.text(!intelligenceLoaded ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted">{expansionCopy.text("Loading extracted entity summary…")}</p>
          ) : intelligenceUnavailable ? (
            // B6-F-47 — never assert an absence the page could not read.
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted" data-evidence-intelligence-unavailable={intelligenceUnavailable}>
              {expansionCopy.text(intelligenceUnavailable === "denied"
                ? "Extracted entities and text summaries are not available to your role in this workspace."
                : "Extracted entities and text summaries could not be loaded just now.")}
            </p>
          ) : (
            <>
              <EntityChipGroup
                entities={intelligence?.entities ?? []}
                emptyMessage={expansionCopy.text("No entities have been extracted from this record yet.")}
              />
              {/* Extraction cards use the same canonical card treatment as
                  Record Summary. The previous build styled them inline with a
                  private slate palette; that presentation is retired. */}
              <div className="evidence-detail-extract-grid">
                {expansionCopy.text((intelligence?.extractedTexts ?? []).length === 0 ? (
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted">{expansionCopy.text("No OCR or transcript extraction has been recorded yet for this record.")}</p>
                ) : (
                  (intelligence?.extractedTexts ?? []).map((text) => (
                    <div key={text.id} className="evidence-detail-extract-card">
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-extract-card__kind">
                        {expansionCopy.text(text.kind.replace(/_/g, " "))}
                      </span>
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-extract-card__line">{expansionCopy.text("Provider: ")}{expansionCopy.text(identifierLabel(text.provider))}
                        {expansionCopy.text(text.providerVersion ? ` (${text.providerVersion})` : "")}
                      </span>
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-extract-card__line">{expansionCopy.text("Status: ")}{expansionCopy.text(identifierLabel(text.status))}
                        {expansionCopy.text(text.wordCount != null
                          ? ` · ${text.wordCount} words`
                          : "")}
                      </span>
                      {expansionCopy.text(text.confidence != null ? (
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-extract-card__line">{expansionCopy.text("Confidence:")}{expansionCopy.text(" ")}
                          {expansionCopy.text(Math.round(
                            Math.max(0, Math.min(1, text.confidence)) * 100,
                          ))}{expansionCopy.text("%")}</span>
                      ) : null)}
                    </div>
                  ))
                ))}
              </div>
              {expansionCopy.text(intelligence?.disclaimer ? (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted evidence-detail-extract-disclaimer">
                  {expansionCopy.text(controlText(intelligence.disclaimer, expansionCopy.locale))}
                </p>
              ) : null)}
            </>
          ))}
        </section>
      ) : null)}
    </>
  );
}
