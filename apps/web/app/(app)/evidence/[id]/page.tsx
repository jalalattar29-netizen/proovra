"use client";
import { confirmationText } from "../../../../lib/confirmation-copy";
import { filterOptionLabel } from "../../../../lib/filter-option-copy"; import { verificationPageDisplay } from "../../../../lib/translation-closure-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";

/**
 * Phase EVIDENCE-IA — Evidence Detail page orchestrator.
 *
 * State, callbacks, hero, tabs navigation, sidebar, and modals only.
 * Tab bodies live in `./_tabs/*` and consume a single `EvidenceDetailCtx`
 * prop bag.
 *
 * Previously this file was 3,614 lines / 147 KB. Phase 0 extracted
 * the 7 tab bodies into separate components without behavior change;
 * subsequent phases (Phase 1–6) trimmed duplication, restructured
 * information architecture into the agreed 5-layer model, rewrote
 * copy for legal safety + plain language, and moved every technical
 * structure to the Technical Appendix tab.
 *
 * 5-layer IA:
 *   Layer 1 — Hero (top of page)                — name, status, actions, legal boundary
 *   Layer 2 — Review workspace                   — Review tab
 *   Layer 3 — Evidence content                   — Overview tab (preview + metadata)
 *   Layer 4 — Verification & preservation        — Integrity tab
 *   Layer 5 — Technical Appendix / advanced     — Technical Appendix tab
 *
 * The "What needs attention" risk strip lives directly below the hero
 * (Phase 3) so users see problems BEFORE any tab body renders.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { evidenceRecordStatusLabel, multipartRecordKindLabel, reviewStatusLabel } from "@proovra/shared";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ClipboardCheck,
  FileText,
  History,
  LayoutGrid,
  MessageSquare,
  Package,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useToast } from "../../../../components/ui";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import {
  useEnterpriseSurfaceAccess,
  usePlanFeature,
  usePlanFeatureGate,
} from "../../../../lib/platform-context";
import { apiFetch } from "../../../../lib/api";
import { listAllCases } from "../../../../lib/cases/listAllCases";
import { claimAndBeginReview } from "./components/EvidenceReviewActionsPanel";
import { CLAIM_PLACEMENT_REFUSAL_TEXT, isPlacementRefusal } from "../../../../lib/members/placement";
import { getEvidenceDeletionEligibility } from "../lib/evidence-delete-eligibility";
import { captureException } from "../../../../lib/sentry";
import { formatUserDateTime } from "../../../../lib/date";
import type { CaseOption } from "../lib/evidence-library-types";
// PHASE 12 POINT 4 PASS C1 — routing statuses vs server-derived verdicts.
import { isRoutingReviewerStatus } from "../lib/reviewer-status";
import type { ReviewWorkspaceResponse } from "./review-workspace-types";
import {
  readEvidenceIntelligence,
  type IntelligenceEvidenceResponse,
} from "../../../../lib/api/intelligence";
import { ExportPackageEligibilityBadge } from "../../../../components/operational";
import { PresenceIndicator } from "../../../../components/presence/PresenceIndicator";
import { CollisionWarning } from "../../../../components/presence/CollisionWarning";
import "./evidence-detail.css";
import {
  resolveCanonicalVerificationLink,
  buildTechnicalReadinessSummary,
  describeOtsStatus,
  describeVerificationPageState,
  describeReportArtifactStatus,
  OUTPUT_STATE_COPY,
  describeVerificationPackageStatus,
  formatBytes,
  formatValue,
  isOtsTerminal,
  shortId,
  shouldPollArtifactReadiness,
  recordDownloadBlock,
  type EvidenceDetailCtx,
  type EvidenceDetailTab,
  EvidenceHeroIconActions,
  EvidenceTrashBanner,
} from "./_tabs/_lib";
import { getRecordStatusBadgeTone } from "../lib/evidence-library-status";
import { useArtifactReadinessPoll } from "./_hooks/useArtifactReadinessPoll";
import { useEvidenceArtifactActions } from "./_hooks/useEvidenceArtifactActions";
import { useOriginalDownload } from "./_hooks/useOriginalDownload";
import { EvidenceOverviewTab } from "./_tabs/EvidenceOverviewTab";
import { EvidenceIntegrityTab } from "./_tabs/EvidenceIntegrityTab";
import { EvidenceCustodyTab } from "./_tabs/EvidenceCustodyTab";
import { EvidenceRecordRail } from "./_tabs/EvidenceRecordRail";
import { Modal as PortalModal } from "../../../../components/cases-experience/matter-modals/Modal";
import { EvidenceRelationshipDialog } from "./components/EvidenceRelationshipDialog";
import { AppListbox } from "../../../../components/app-primitives";
import { EvidenceReviewTab } from "./_tabs/EvidenceReviewTab";
import { EvidenceArtifactsTab } from "./_tabs/EvidenceArtifactsTab";
import { EvidenceTrashConsequence } from "./_tabs/EvidenceTrashConsequence";
import { AssignCaseDialogBody, EvidenceLoadErrorCard, EvidenceRefreshBanner, classifyEvidenceLoadFailure, type EvidenceLoadFailure } from "./components/EvidenceLoadStates";
import { OwnerDestructionApprovalPanel } from "./components/OwnerDestructionApprovalPanel";
import { EvidenceDiscussionTab } from "./_tabs/EvidenceDiscussionTab";
import { EvidenceDerivedReviewTab } from "./_tabs/EvidenceDerivedReviewTab";
import { EvidenceTechnicalAppendixTab } from "./_tabs/EvidenceTechnicalAppendixTab";
import { WhatNeedsAttentionStrip } from "./_tabs/WhatNeedsAttentionStrip";
import { UpdatedReportDialogHost } from "./_tabs/UpdatedReportDialogHost";
import { useArtifactsNavigation } from "./_hooks/useArtifactsNavigation";
import { lockRefusalMessage } from "../../../../lib/evidence/lock-refusal";
import { integrityRejectedSlotNote } from "../../../../lib/evidence/integrity-rejected-slot";
import { deriveEvidenceOutputAttention } from "../../../../components/evidence-outputs/output-attention";
import { EvidenceOutputAttentionBanner, OutputAttentionTabIndicator, outputAttentionTabName } from "../../../../components/evidence-outputs/EvidenceOutputAttention";
import { KeyCompromiseNotice } from "../../../../components/evidence-outputs/KeyCompromiseNotice";
import { WorkspaceMemberSelect } from "./components/WorkspaceMemberSelect";

const DETAIL_TABS: Array<{ id: EvidenceDetailTab; label: string; icon: LucideIcon }> = [
  { id: "overview", label: "Overview", icon: LayoutGrid },
  { id: "integrity", label: "Integrity", icon: ShieldCheck },
  { id: "custody", label: "Custody", icon: History },
  { id: "review", label: "Review", icon: ClipboardCheck },
  { id: "artifacts", label: "Artifacts", icon: Package },
  { id: "discussion", label: "Discussion", icon: MessageSquare },
  { id: "derived", label: "Derived Review", icon: Sparkles },
  { id: "technical", label: "Technical Appendix", icon: FileText },
];

/** The workflow PATCH refusals, said in words (2026-10-23). */
const WORKFLOW_REFUSAL_COPY: Readonly<Record<string, string>> = {
  stale_workflow: "Someone changed this review since you opened it. It now shows the current state; make your change again.",
  invalid_stage_transition: "That review state is not reachable from the current one.",
  lifecycle_decision_required: "Escalate and Reopen are review decisions with a reason. Use the Review tab.",
};

/** The eligibility reason is a code; the page states it in a sentence. */
function downloadBlockedLabel(reason: string | null | undefined): string | null {
  if (reason === "active_legal_hold") return "A legal hold on this record blocks downloads until it is released.";
  return reason ? "Governance policy currently blocks this download." : null;
}

export default function EvidenceDetailPage() {
  return (
    <PageRouteGate routeId="workspace.evidence">
      <EvidenceDetailPageInner />
    </PageRouteGate>
  );
}

function EvidenceDetailPageInner() {
  const expansionCopy = useExpansionCopy();
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { addToast } = useToast();
  // PRO-E1C-05 — removing a record from a case is confirmed, with its access consequence.
  const { confirm: confirmRemoveCase } = useConfirmAction();
  const evidenceId = params?.id ?? "";

  // Track 1A — governance / intelligence / investigation are Enterprise
  // surfaces (isEnterpriseWorkspace / isPlatformAdmin). Reviewer ops are
  // not: TEAM+, the field the server itself enforces.
  const enterpriseSurfaces = useEnterpriseSurfaceAccess();
  const canSeeReviewerOps = usePlanFeatureGate("reviewerOperationsIncluded");
  // PRO-E2-01 (WS-ENT) — the record-level review (claim, verdict, close,
  // reopen, notes) is Pro and above; reviewer OPERATIONS (assigning another
  // member, queues) stays TEAM. An API that does not project the field yet
  // keeps the previous answer (unknown is never an automatic allow).
  const basicReviewGate = usePlanFeatureGate("basicRecordReviewIncluded");
  const basicReviewProjected = usePlanFeature("basicRecordReviewIncluded");
  const canSeeBasicReview = basicReviewProjected === null ? canSeeReviewerOps : basicReviewGate;
  const canSeeGovernance = enterpriseSurfaces;
  const canSeeIntelligence = enterpriseSurfaces;
  // Intake links are a COMMERCIAL entitlement — the SERVER-projected
  // `planFeatures.intakeIncluded` boolean decides (platform admins pass).
  const canSeeIntakeLinks = usePlanFeatureGate("intakeIncluded");
  // Phase EVIDENCE-RELATIONSHIPS-GATE — Manage Relationships (evidence-graph)
  // is enterprise machinery: outside it, the Manage + per-row Remove buttons
  // are hidden while the read-only Linked-evidence list still shows.
  const canSeeInvestigation = enterpriseSurfaces;

  const initialTab: EvidenceDetailTab = (() => {
    const raw = searchParams?.get("tab");
    switch (raw) {
      case "overview":
      case "integrity":
      case "custody":
      case "review":
      case "artifacts":
      case "discussion":
      case "derived":
      case "technical":
        return raw as EvidenceDetailTab;
      default:
        return "overview";
    }
  })();
  const initialThreadId = searchParams?.get("thread") ?? null;

  const [activeTab, setActiveTab] = useState<EvidenceDetailTab>(initialTab);
  const [workspace, setWorkspace] = useState<ReviewWorkspaceResponse | null>(null);
  const [cases, setCases] = useState<CaseOption[]>([]);
  const [loading, setLoading] = useState(true);
  // T-137/T-145 — a first-load failure (typed) vs a background-refresh one.
  const [error, setError] = useState<EvidenceLoadFailure | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [casesFailed, setCasesFailed] = useState(false);
  const loadedIdRef = useRef<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");
  const [editingLabel, setEditingLabel] = useState(false);
  const [selectedCaseId, setSelectedCaseId] = useState("");
  const [assignCaseOpen, setAssignCaseOpen] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  // Phase EVIDENCE-LIFECYCLE-UNLOCK — controlled unlock UI. Reason is
  // optional but encouraged; passes through to the audit log entry.
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockReasonDraft, setUnlockReasonDraft] = useState("");
  const [archiveOpen, setArchiveOpen] = useState(false);
  // Phase EVIDENCE-LIFECYCLE-RESTORE-ARCHIVED — modal for the restore
  // counterpart so success follows the same close-and-refresh flow as
  // every other lifecycle action (previously fired immediately on click).
  const [restoreArchivedOpen, setRestoreArchivedOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  const [workflowStatusDraft, setWorkflowStatusDraft] = useState("NOT_STARTED");
  const [workflowPriorityDraft, setWorkflowPriorityDraft] = useState("NORMAL");
  const [workflowAssigneeDraft, setWorkflowAssigneeDraft] = useState("");
  const [workflowDueAtDraft, setWorkflowDueAtDraft] = useState("");
  const [workflowNoteDraft, setWorkflowNoteDraft] = useState("");
  const [workflowEvents, setWorkflowEvents] = useState<
    Array<{
      id: string;
      eventType: string;
      note: string | null;
      previousValue: unknown;
      nextValue: unknown;
      createdAt: string;
      actor: { id: string; email: string | null; displayName: string | null } | null;
    }>
  >([]);
  const [workflowEventsLoading, setWorkflowEventsLoading] = useState(false);
  const [relationshipOpen, setRelationshipOpen] = useState(false);
  const [exportDisabled, setExportDisabled] = useState(false);
  const [packageDisabled, setPackageDisabled] = useState(false);
  // The governance reason behind a disabled download. Kept beside the boolean
  // so the control can say WHY rather than only appearing faded.
  const [exportBlockedReason, setExportBlockedReason] = useState<string | null>(null);
  const [packageBlockedReason, setPackageBlockedReason] = useState<string | null>(null);
  // PRO-E1C-02 (WS-ENT) — stable callbacks: the badge's effect depends on its
  // callback, and an inline arrow re-fetched the snapshot on every render.
  type EligibilitySignal = { eligible: boolean; loading: boolean; unknown: boolean; reason: string | null };
  const onExportEligibility = useCallback((s: EligibilitySignal) => {
    setExportDisabled(!s.loading && !s.unknown && !s.eligible);
    setExportBlockedReason(s.eligible ? null : downloadBlockedLabel(s.reason));
  }, []);
  const onPackageEligibility = useCallback((s: EligibilitySignal) => {
    setPackageDisabled(!s.loading && !s.unknown && !s.eligible);
    setPackageBlockedReason(s.eligible ? null : downloadBlockedLabel(s.reason));
  }, []);
  const [initialUpdatedAtUtc, setInitialUpdatedAtUtc] = useState<string | null>(null);
  const [intelligence, setIntelligence] = useState<IntelligenceEvidenceResponse | null>(null);
  const [intelligenceLoaded, setIntelligenceLoaded] = useState(false);
  // B6-F-47 — a refused or failed read is not "nothing extracted".
  const [intelligenceUnavailable, setIntelligenceUnavailable] = useState<"denied" | "failed" | null>(null);
  const [pollStartedAt, setPollStartedAt] = useState<number | null>(null);
  const [stalePending, setStalePending] = useState(false);


  const loadWorkflowEvents = useCallback(async () => {
    if (!evidenceId) return;
    setWorkflowEventsLoading(true);
    try {
      const response = (await apiFetch(`/v1/evidence/${evidenceId}/reviewer-workflow/events`)) as {
        items?: Array<{
          id: string;
          eventType: string;
          note: string | null;
          previousValue: unknown;
          nextValue: unknown;
          createdAt: string;
          actor: { id: string; email: string | null; displayName: string | null } | null;
        }>;
      };
      setWorkflowEvents(Array.isArray(response.items) ? response.items : []);
    } catch (loadError) {
      captureException(loadError, {
        feature: "web_evidence_workflow_events_load",
        evidenceId,
      });
      addToast("Failed to load workflow history", "error");
    } finally {
      setWorkflowEventsLoading(false);
    }
  }, [evidenceId, addToast]);

  /**
   * Phase EVIDENCE-STALE-BANNER-FIX — load (or reload) the review
   * workspace. The optional `bumpBaseline` parameter is the load-
   * bearing knob that distinguishes:
   *
   *   bumpBaseline: false (default, on first mount + background
   *     polling) — `initialUpdatedAtUtc` is set only once and never
   *     moves. This is what powers the "another operator changed
   *     this record" warning — subsequent loads that surface a
   *     newer `reviewWorkflow.updatedAt` trigger CollisionWarning.
   *
   *   bumpBaseline: true (passed by saveWorkflow on success, by the
   *     CollisionWarning Reload click, and by any other action the
   *     CURRENT user initiated that they expect to advance the
   *     baseline) — `initialUpdatedAtUtc` is replaced with the new
   *     post-fetch value so the warning clears. This is what fixes
   *     the false positive where a user's own self-initiated
   *     workflow save was being interpreted as a foreign update.
   *
   * Backend conflict protection is unchanged — PATCH routes still
   * reject stale writes server-side (409). This pass only fixes
   * the client-side baseline so the warning surface stops shouting
   * at users about their own writes.
   */
  const liveEvidenceId = useRef(evidenceId);
  liveEvidenceId.current = evidenceId;
  const loadWorkspace = useCallback(async (opts?: { bumpBaseline?: boolean }) => {
    if (!evidenceId) return;
    setLoading(true);
    setError(null);
    try {
      // Phase ASSIGN-CASE-ELIGIBILITY — request the eligibility-narrowed
      // case list for this specific evidence. The server-side filter
      // returns only cases in the same workspace as the evidence,
      // excluding archived/deleted cases and inactive-member teams,
      // so the dropdown can no longer offer a case the attach gate
      // would reject. The attach backend gate is unchanged and still
      // authoritative if a client bypasses the UI.
      const [workspaceResult, casesResult] = await Promise.allSettled([
        apiFetch(`/v1/evidence/${evidenceId}/review-workspace`),
        // F-21 — every page: the selector stopped at the newest 200 cases.
        listAllCases((cursorParam) =>
          apiFetch(
            `/v1/cases?eligibleForEvidenceId=${encodeURIComponent(evidenceId)}${cursorParam ? `&${cursorParam}` : ""}`,
          ),
        ),
      ]);
      if (liveEvidenceId.current !== evidenceId) return;
      if (workspaceResult.status !== "fulfilled") throw workspaceResult.reason;
      const workspaceData = workspaceResult.value as ReviewWorkspaceResponse;
      setWorkspace(workspaceData);
      loadedIdRef.current = evidenceId;
      setRefreshError(null);
      const newUpdatedAt = workspaceData.reviewWorkflow.updatedAt ?? null;
      if (opts?.bumpBaseline) {
        setInitialUpdatedAtUtc(newUpdatedAt);
      } else {
        setInitialUpdatedAtUtc((prev) => prev ?? newUpdatedAt);
      }
      setLabelDraft(workspaceData.evidence.displayTitle || workspaceData.evidence.title);
      setWorkflowStatusDraft(workspaceData.reviewWorkflow.status || "NOT_STARTED");
      setWorkflowPriorityDraft(workspaceData.reviewWorkflow.priority || "NORMAL");
      setWorkflowAssigneeDraft(workspaceData.reviewWorkflow.assignedTo?.id || "");
      setWorkflowDueAtDraft(
        workspaceData.reviewWorkflow.dueAt
          ? workspaceData.reviewWorkflow.dueAt.slice(0, 16)
          : "",
      );
      setWorkflowNoteDraft("");
      if (casesResult.status === "fulfilled") {
        const items = Array.isArray(casesResult.value?.items)
          ? (casesResult.value.items as CaseOption[])
          : [];
        setCases(items);
      }
      setCasesFailed(casesResult.status !== "fulfilled");
    } catch (loadError) {
      const failure = classifyEvidenceLoadFailure(loadError);
      // T-137 — a record already on screen stays; the failure is a banner.
      if (loadedIdRef.current === evidenceId) setRefreshError(failure.message);
      else setError(failure);
      captureException(loadError, {
        feature: "web_evidence_review_workspace_load",
        evidenceId,
      });
    } finally {
      setLoading(false);
    }
  }, [evidenceId]);

  /**
   * Start review = claim it, then begin it (claimAndBeginReview); the record
   * is re-read so the strip, the rail and the Review tab agree. A refusal is
   * said, never swallowed.
   */
  const startReview = useCallback(async () => {
    const teamId = workspace?.reviewWorkflow?.teamId ?? null;
    if (!evidenceId || !teamId) return;
    try {
      const { beginError } = await claimAndBeginReview(evidenceId, teamId);
      await Promise.all([loadWorkspace({ bumpBaseline: true }), loadWorkflowEvents()]);
      if (!beginError) {
        addToast("Review started. You own it and can record a verdict.", "success");
      } else {
        addToast(
          `You now own this review, but it could not be moved to In review: ${
            toSafeUserError(beginError, { message: "try Begin review on the Review tab." }).message
          }`,
          "error",
        );
      }
    } catch (claimError) {
      await loadWorkspace({ bumpBaseline: true });
      addToast(
        // T-098 — the placement prerequisite, said as itself.
        isPlacementRefusal(claimError)
          ? CLAIM_PLACEMENT_REFUSAL_TEXT
          : toSafeUserError(claimError, { message: "The review could not be started. Try again." }).message,
        "error",
      );
    }
  }, [evidenceId, workspace, loadWorkspace, loadWorkflowEvents, addToast]);


  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (!evidenceId) return;
    void loadWorkflowEvents();
  }, [evidenceId, loadWorkflowEvents]);

  useEffect(() => {
    const teamId = workspace?.reviewWorkflow?.teamId ?? null;
    if (!evidenceId || !teamId) return;
    let cancelled = false;
    void (async () => {
      const res = await readEvidenceIntelligence(evidenceId, teamId);
      if (cancelled) return;
      setIntelligence(res.kind === "ok" ? res.data : null);
      setIntelligenceUnavailable(res.kind === "unavailable" ? "denied" : res.kind === "failed" ? "failed" : null);
      setIntelligenceLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [evidenceId, workspace?.reviewWorkflow?.teamId]);

  // Phase 32.5 — Artifact-readiness polling. Extracted to its own hook in
  // Phase 12 Point 4: the orchestrator holds orchestration, not mechanisms.
  useArtifactReadinessPoll({
    evidenceId,
    shouldPoll: shouldPollArtifactReadiness(workspace),
    workspace,
    pollStartedAt,
    setPollStartedAt,
    setStalePending,
    reloadWorkspace: loadWorkspace,
  });

  // Evidence output attention: ONE value per render, read by the Overview card,
  // the Artifacts tab indicator, the banner and the Artifacts tab alike.
  const outputAttention = useMemo(
    () =>
      deriveEvidenceOutputAttention({
        evidenceId,
        statusEvidenceId: workspace?.evidence.id,
        status: workspace?.artifactStatus,
        stalled: stalePending,
      }),
    [evidenceId, workspace, stalePending],
  );
  const openArtifacts = useArtifactsNavigation({
    activeTab,
    setActiveTab,
    ready: Boolean(workspace),
    initialFocus: searchParams?.get("focus"),
  });
  const [updatedReportOpen, setUpdatedReportOpen] = useState(false);
  const evidence = workspace?.evidence ?? null;
  const workspaceCaps = workspace?.workspaceCapabilitySnapshot ?? null;

  const verificationPageState = useMemo(
    () => (workspace ? describeVerificationPageState(workspace.publicVerificationSummary) : null),
    [workspace],
  );
  const otsStatusPresentation = useMemo(
    () => (workspace ? describeOtsStatus(workspace) : null),
    [workspace],
  );
  const technicalReadinessSummary = useMemo(
    () => (workspace ? buildTechnicalReadinessSummary(workspace) : ""),
    [workspace],
  );

  // Phase 4 — single consolidated metadata grid for the Overview
  // "Record summary" card. Same fields the previous two-panel
  // layout exposed, in one place.
  const overviewMetadataItems = useMemo(() => {
    if (!workspace) return [];
    return [
      { label: "Created", value: formatUserDateTime(workspace.evidence.createdAt) },
      {
        // AUD-25 (2026-10-20): capturedAtUtc is when PROOVRA received the bytes.
        label: "Received by PROOVRA",
        value: formatValue(formatUserDateTime(workspace.evidence.capturedAtUtc)),
      },
      // A multipart record is a package of items: its first part's MIME type
      // would describe one item, not the record.
      workspace.relationships.itemCount > 1
        ? { label: "Record type", value: multipartRecordKindLabel(workspace.relationships.itemCount) }
        : { label: "MIME type", value: workspace.evidence.mimeType || "Not recorded" },
      { label: "File size", value: formatBytes(workspace.evidence.sizeBytes) },
      { label: "Workspace", value: workspaceCaps?.workspaceName || "Not recorded" },
      { label: "Case", value: workspace.relationships.caseName || (expansionCopy.locale === "de" ? "Nicht zugewiesen" : "Unassigned") },
      {
        label: "Review workflow",
        // PRO-R2-13 / DEC-15 — a review decided only by the record's own
        // owner is shown as what it is.
        value: workspace.reviewWorkflow.status
          ? `${workspace.reviewWorkflow.status.replace(/_/g, " ")}${
              workspace.reviewWorkflow.selfAttested === true
                ? " · self-attested by the record owner (not an independent review)"
                : ""
            }`
          : "Not started",
      },
      {
        label: "Original filename",
        value:
          workspace.evidence.originalFileName ||
          workspace.evidence.displayFileName ||
          "Not recorded",
      },
    ];
  }, [workspace, workspaceCaps, expansionCopy.locale]);

  const reviewReadinessItems = useMemo(() => {
    if (!workspace) return [];
    return [
      {
        label: "Report artifact",
        value: describeReportArtifactStatus(workspace.artifactStatus),
      },
      {
        label: "Verification package",
        value: describeVerificationPackageStatus(
          workspace.artifactStatus,
          workspaceCaps?.verificationPackageIncluded ?? false,
        ),
      },
      {
        label: "Verification page",
        value: verificationPageDisplay(verificationPageState?.label, expansionCopy.locale),
      },
      {
        label: "Case assignment",
        value: workspace.relationships.caseName || (expansionCopy.locale === "de" ? "Nicht zugewiesen" : "Unassigned"),
      },
    ];
  }, [verificationPageState, workspace, workspaceCaps, expansionCopy.locale]);

  const saveWorkflow = async () => {
    if (!evidenceId) return;
    setActionBusy(true);
    try {
      await apiFetch(`/v1/evidence/${evidenceId}/reviewer-workflow`, {
        method: "PATCH",
        body: JSON.stringify({
          // PRO-E2-12 — the assignee is sent only when it was changed, so
          // saving another field never unassigns the review by accident.
          ...((workflowAssigneeDraft || null) !== (workspace?.reviewWorkflow?.assignedTo?.id ?? null)
            ? { assignedToUserId: workflowAssigneeDraft || null }
            : {}),
          // PHASE 12 POINT 4 PASS C1 — this administrative save carries a
          // status ONLY when it is a routing state. A record already resolved
          // to a verdict keeps that derived status: editing its priority or
          // assignee here must never silently overwrite a recorded decision,
          // and the server refuses verdict statuses on this route anyway.
          ...(isRoutingReviewerStatus(workflowStatusDraft)
            ? { status: workflowStatusDraft }
            : {}),
          priority: workflowPriorityDraft,
          dueAt: workflowDueAtDraft ? new Date(workflowDueAtDraft).toISOString() : null,
          note: workflowNoteDraft || null,
          // The version this edit was based on: a change someone else made
          // since is refused (409), never silently overwritten.
          ...(workspace?.reviewWorkflow.updatedAt ? { expectedUpdatedAt: workspace.reviewWorkflow.updatedAt } : {}),
        }),
      });
      addToast("Reviewer workflow updated", "success");
      setWorkflowOpen(false);
      // Phase EVIDENCE-STALE-BANNER-FIX — bump the baseline so the
      // user's own successful save is NOT interpreted by
      // CollisionWarning as "another operator changed this record".
      // External changes between this baseline-bump and the next
      // render still trip the warning because the bump only fires
      // on user-initiated paths.
      await Promise.all([
        loadWorkspace({ bumpBaseline: true }),
        loadWorkflowEvents(),
      ]);
    } catch (saveError) {
      captureException(saveError, {
        feature: "web_evidence_workflow_update",
        evidenceId,
      });
      const reason = (saveError as { body?: { error?: { details?: { reason?: string } } } })?.body?.error?.details?.reason;
      addToast(
        reason && WORKFLOW_REFUSAL_COPY[reason]
          ? WORKFLOW_REFUSAL_COPY[reason]!
          : toSafeUserError(saveError, { message: "Failed to update workflow" }).message,
        "error",
      );
      // The refusal is about the record as it is NOW: show that.
      if (reason === "stale_workflow" || reason === "invalid_stage_transition") {
        await loadWorkspace({ bumpBaseline: true });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleRemoveRelationship = async (relationshipId: string) => {
    if (!evidenceId) return;
    setActionBusy(true);
    try {
      await apiFetch(`/v1/evidence/${evidenceId}/relationships/${relationshipId}`, {
        method: "DELETE",
      });
      addToast("Relationship removed", "success");
      await loadWorkspace();
    } catch (deleteError) {
      captureException(deleteError, {
        feature: "web_evidence_relationship_delete",
        evidenceId,
        relationshipId,
      });
      addToast(
        toSafeUserError(deleteError, { message: "Failed to remove relationship" }).message,
        "error",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveLabel = async () => {
    if (!evidenceId || !labelDraft.trim()) return;
    setActionBusy(true);
    try {
      await apiFetch(`/v1/evidence/${evidenceId}/label`, {
        method: "PATCH",
        body: JSON.stringify({ label: labelDraft.trim() }),
      });
      setEditingLabel(false);
      addToast("Evidence label updated", "success");
      await loadWorkspace();
    } catch (updateError) {
      captureException(updateError, {
        feature: "web_evidence_detail_update_label",
        evidenceId,
      });
      addToast(
        toSafeUserError(updateError, { message: "Failed to update label" }).message,
        "error",
      );
    } finally {
      setActionBusy(false);
    }
  };

  // "Open original" / "Download original" — wire contract D lives in the hook.
  const { openOriginal, downloadOriginal } = useOriginalDownload({
    evidenceId: evidenceId ?? null,
    addToast,
  });

  /**
   * The three artifact ACTIONS — download report, download verification
   * package, request generation of both — live in one hook so this page stays
   * an orchestrator. See its header for the commercial contract they enforce:
   * downloading an artifact that EXISTS is not a commercial question.
   */
  const {
    downloadReport,
    downloadVerificationPackage,
    downloadReportVersion,
    downloadVerificationPackageVersion,
    downloadExternalDisclosurePackageVersion,
    generateOutputs,
    createNewVersion,
    generateOutputsBusy,
    missingStoredArtifacts,
  } = useEvidenceArtifactActions({
    evidenceId: evidenceId ?? null,
    addToast,
    reloadWorkspace: loadWorkspace,
    // RGA-02 — every output request carries the signed offer it was shown.
    getOfferRevision: () => workspace?.artifactStatus?.outputs?.offer?.revision ?? null,
  });



  /**
   * Phase EVIDENCE-LIFECYCLE-MODALS — enterprise modal close-on-success.
   *
   * Previously the action handlers fired the request + toast + reload,
   * but the parent modal stayed open and the user had to click Cancel
   * after the success toast appeared. That looks broken. The fix is
   * an optional `onSuccess` callback fired AFTER the mutation +
   * reload complete — call sites pass `() => setXxxOpen(false)` (and
   * any draft-state resets) so the modal closes only on a real
   * success. On failure the modal stays open with the error toast.
   *
   * Optional `body` lets the unlock modal pass a reason payload while
   * archive/lock/etc. continue to POST an empty body. The default
   * `{}` body matches the existing behaviour.
   */
  const runRecordAction = async (
    path: string,
    successMessage: string,
    options?: {
      onSuccess?: () => void;
      body?: Record<string, unknown>;
      /** A specific sentence for a refusal the shared catalog does not name yet. */
      refusalMessage?: (error: unknown) => string | null;
    },
  ) => {
    if (!evidenceId) return;
    setActionBusy(true);
    try {
      await apiFetch(path, {
        method: "POST",
        body: JSON.stringify(options?.body ?? {}),
      });
      addToast(successMessage, "success");
      await loadWorkspace();
      options?.onSuccess?.();
    } catch (runError) {
      addToast(
        options?.refusalMessage?.(runError) ??
          toSafeUserError(runError, { message: "Action failed" }).message,
        "error",
      );
      captureException(runError, {
        feature: "web_evidence_record_action",
        evidenceId,
        path,
      });
    } finally {
      setActionBusy(false);
    }
  };

  const moveToTrash = async (options?: { onSuccess?: () => void }) => {
    if (!evidenceId) return;
    setActionBusy(true);
    try {
      await apiFetch(`/v1/evidence/${evidenceId}`, { method: "DELETE" });
      addToast("Evidence moved to trash", "success");
      await loadWorkspace();
      options?.onSuccess?.();
    } catch (runError) {
      addToast(toSafeUserError(runError, { message: "Delete failed" }).message, "error");
      captureException(runError, { feature: "web_evidence_move_to_trash", evidenceId });
    } finally {
      setActionBusy(false);
    }
  };

  const restoreTrash = async () => {
    if (!evidenceId) return;
    setActionBusy(true);
    try {
      await apiFetch(`/v1/evidence/${evidenceId}/restore`, {
        method: "POST",
        body: JSON.stringify({ restore: true }),
      });
      addToast("Evidence restored from trash", "success");
      await loadWorkspace();
    } catch (runError) {
      addToast(toSafeUserError(runError, { message: "Restore failed" }).message, "error");
      captureException(runError, { feature: "web_evidence_restore_trash", evidenceId });
    } finally {
      setActionBusy(false);
    }
  };

  const assignCase = async () => {
    if (!evidenceId || !selectedCaseId) return;
    setActionBusy(true);
    try {
      await apiFetch(`/v1/cases/${selectedCaseId}/evidence`, {
        method: "POST",
        body: JSON.stringify({ evidenceId }),
      });
      addToast("Evidence added to case", "success");
      setAssignCaseOpen(false);
      await loadWorkspace();
    } catch (runError) {
      addToast(
        toSafeUserError(runError, { message: "Assignment failed" }).message,
        "error",
      );
      captureException(runError, { feature: "web_evidence_assign_case", evidenceId });
    } finally {
      setActionBusy(false);
    }
  };

  // UC-CASE-005 — unlink ONE named case (a record may be linked to several);
  // without an argument, the deprecated single-case alias.
  const removeCase = async (caseId?: string) => {
    const targetCaseId = caseId ?? workspace?.relationships.caseId ?? null;
    if (!evidenceId || !targetCaseId) return;
    const linked = workspace?.relationships.cases?.find((c) => c.caseId === targetCaseId);
    const caseLabel = linked?.caseName || "this case";
    // PRO-E1C-05 — a restricted case keeps this record closed to everyone off
    // its list; removing it re-opens the record to the whole workspace. When
    // an older API does not say, the copy names the possibility.
    const restrictedNote =
      linked?.caseRestricted === true
        ? " This case is restricted: once removed, everyone in the workspace who can read records will be able to open this one."
        : linked?.caseRestricted === false
          ? ""
          : " If the case is restricted, removing the record opens it to everyone in the workspace who can read records.";
    const ok = await confirmRemoveCase({
      title: `Remove this record from "${caseLabel}"?`,
      description: `The record itself is preserved and can be linked again.${restrictedNote}`,
      confirmLabel: confirmationText("Remove from case", expansionCopy.locale),
      tone: "danger",
      testId: "evidence-remove-case",
    });
    if (!ok) return;
    setActionBusy(true);
    try {
      await apiFetch(`/v1/cases/${targetCaseId}/evidence/${evidenceId}`, {
        method: "DELETE",
      });
      addToast("Evidence removed from case", "success");
      await loadWorkspace();
    } catch (runError) {
      addToast(toSafeUserError(runError, { message: "Remove failed" }).message, "error");
      captureException(runError, { feature: "web_evidence_remove_case", evidenceId });
    } finally {
      setActionBusy(false);
    }
  };

  // PRO-E2-08 — the `?tab=` deep link is honoured AFTER mount too: a link that
  // arrives while the record is open (a notification to the same record, a
  // query-only push) switches the tab. A tab this record or role does not show
  // falls back to Overview once the record is known. (Declared before the
  // loading/error returns: hooks run on every render.)
  const isTabVisible = (id: EvidenceDetailTab): boolean =>
    id === "discussion"
      ? workspaceCaps?.discussionEnabled === true || workspaceCaps?.discussionReadOnly === true
      : id === "derived"
        ? workspace?.sourceContext?.acquisition?.category === "DIRECT_SCREEN_CAPTURE"
        : true;
  const tabParam = searchParams?.get("tab") ?? null;
  const lastAppliedTab = useRef<string | null>(tabParam);
  useEffect(() => {
    if (tabParam === lastAppliedTab.current) return;
    lastAppliedTab.current = tabParam;
    const wanted = DETAIL_TABS.find((t) => t.id === tabParam);
    if (wanted && isTabVisible(wanted.id)) setActiveTab(wanted.id);
    // The param change is the trigger; visibility is read as of now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabParam]);
  const activeTabVisible = isTabVisible(activeTab);
  useEffect(() => {
    if (workspace && workspaceCaps && !activeTabVisible) setActiveTab("overview");
  }, [workspace, workspaceCaps, activeTabVisible]);
  /**
   * PHASE 13 (NEW-078) — THE FULL-PAGE LOADING STATE IS FOR THE FIRST LOAD ONLY.
   *
   * `loadWorkspace()` sets `loading` unconditionally, and this branch replaced the
   * WHOLE page while it ran. `loadWorkspace` is also the `onChanged` callback
   * every mutating panel on this page calls after a SUCCESSFUL write — so each
   * success unmounted the panel that had just been given something to say.
   *
   * The (since retired) publication panel is the case that exposed it: it
   * announced its result from its own `role="status"` / `aria-live="polite"`
   * region and then called `onChanged()`. The region came back mounted and
   * EMPTY, so a screen-reader user changed a PUBLIC surface and was told
   * nothing. The Manage verification page panel announces the same way. It also
   * discarded the panel's transient state (the reason field, step-up progress)
   * and flashed a full-page spinner over a page the user was reading.
   *
   * Gating on "no workspace yet" keeps the first load exactly as it was and makes
   * a revalidation of already-rendered data non-destructive. Same defect and same
   * remedy as NEW-064 (the organization pages' `fetchAll`) and NEW-070
   * (`SurfaceGate` holding through a same-workspace refresh).
   */
  if (loading && !workspace) {
    return (
      <div className="evidence-detail-page">
        <div className="evidence-detail-shell">
          <div className="evidence-detail-loading">{expansionCopy.text("Loading evidence review workspace…")}</div>
        </div>
      </div>
    );
  }

  if (error || !workspace || !evidence || !workspaceCaps) {
    return <EvidenceLoadErrorCard failure={error} onRetry={() => void loadWorkspace()} />;
  }

  const preservation = workspace.preservationMatrix;
  const trustDecision = workspace.artifactVersions.trustDecision;
  // THE canonical verification link — every surface on this page reads it.
  const canonicalLink = resolveCanonicalVerificationLink(workspace);
  const shareUrl = canonicalLink.url;
  const isIntegrityFailed = evidence.status === "FAILED_HASH_MISMATCH";
  /*
   * OTS INTEGRITY DECOUPLING (2026-09-09) — the anchoring refresh is an
   * INTEGRITY affordance, so it may not be gated on commercial artifacts.
   *
   * This required `report.available && verificationPackage.available`, which
   * made sense only while OpenTimestamps was stamped inside the report job: a
   * record with no report had no anchor to refresh either. Now every finalized
   * record enters the lifecycle, so on a plan without reports the condition was
   * permanently false and exactly the customers whose anchor was still pending
   * had no way to ask whether it had landed.
   *
   * The remaining condition is the one that was always doing the real work:
   * offer the check while the anchor can still move.
   */
  const showManualLatestStatusCheck = !isOtsTerminal(workspace.preservationMatrix.ots);

  const canSeeDiscussion =
    workspaceCaps?.discussionEnabled === true ||
    workspaceCaps?.discussionReadOnly === true;
  const deleted = evidence?.deletedAt != null;
  // Header trash availability, read from the canonical projection.
  const headerTrashEligibility = getEvidenceDeletionEligibility(evidence);

  const iconActionTitle = {
    share: isIntegrityFailed
      ? "Verification link is unavailable while integrity is failed."
      : !shareUrl
        ? (canonicalLink.reason ?? "No verification link is available for this record.")
        : "Open the record's verification page (no login needed)",
    lock: deleted
      ? "A deleted record cannot be locked."
      : isIntegrityFailed
        ? "Locking is unavailable while integrity is failed."
        : "Lock record",
    unlock: deleted ? "A deleted record cannot be unlocked." : "Unlock record",
    archive: deleted ? "A deleted record cannot be archived." : "Archive evidence",
    restore: deleted
      ? "A deleted record cannot be restored from archive."
      : "Restore archived evidence",
  };

  /**
   * Why a download is refused, from the authorities that already know.
   *
   * Integrity first — a failed record may not export at all, whatever the
   * governance slice says. Then the governance reason the eligibility badge
   * returns, then the artifact projection's own reason (a plan that does not
   * include the artifact). `null` means the control is enabled.
   */
  /*
   * ===========================================================================
   * RELIABILITY CLOSURE (2026-09-09) — A DOWNLOAD CONTROL REQUIRES AN ARTIFACT.
   * ===========================================================================
   * These two reasons were derived from the LEGACY `available` / `pending`
   * booleans, and — worse — the buttons they annotate were disabled only by
   * `exportDisabled || isIntegrityFailed`. Artifact existence was not an input
   * to the control at all.
   *
   * So on a FREE record, or any record whose report had not been generated, the
   * page header rendered an ENABLED "Download report PDF". Clicking it produced
   * a 404 and a toast. The most prominent control on the record was one that
   * could not work, on the most common plan in production.
   *
   * The reason text was wrong in the same place for the same cause: a
   * NOT_INCLUDED record was told "No report has been generated for this record
   * yet", the sentence for a different state, three lines above an Artifacts
   * tab that said the right thing.
   *
   * Both now read the canonical state, through the copy table that tab uses.
   *
   * NOTE WHAT IS NOT AN INPUT: the current PLAN. Availability is a fact about
   * the artifact, and a customer who downgraded still owns every version they
   * generated. A READY artifact stays downloadable, which is why `READY`'s copy
   * is the empty string and this evaluates to `null` for it.
   */
  const reportArtifactAvailable =
    workspace.artifactStatus.report.available === true;
  const packageArtifactAvailable =
    workspace.artifactStatus.verificationPackage.available === true;

  const downloadBlock = recordDownloadBlock({ isIntegrityFailed, exportDisabled, exportBlockedReason, packageDisabled, packageBlockedReason });
  const reportDownloadBlockedReason = downloadBlock.report
    ? downloadBlock.report
    : !reportArtifactAvailable
        ? OUTPUT_STATE_COPY[
            workspace.artifactStatus.outputs.report.state
          ].reason("report")
        : null;

  const packageDownloadBlockedReason = downloadBlock.package
    ? downloadBlock.package
    : !packageArtifactAvailable
        ? // The governance-denial blob carries a specific, operator-written
          // reason; the canonical state is the fallback for everything else.
          (workspace.artifactStatus.verificationPackage.blockedReason ??
          OUTPUT_STATE_COPY[
            workspace.artifactStatus.outputs.verificationPackage.state
          ].reason("verification package"))
        : null;

  const visibleTabs = DETAIL_TABS.filter(
    (t) =>
      !(t.id === "discussion" && !canSeeDiscussion) &&
      // UC-4 — Derived Review is a RECORD property (screen-capture originals
      // only), never a workspace-kind gate: the tab set stays kind-invariant.
      !(
        t.id === "derived" &&
        workspace?.sourceContext?.acquisition?.category !== "DIRECT_SCREEN_CAPTURE"
      ),
  );

  // Single context bag passed into every tab. Adding a new field
  // here costs one assignment + one type entry in `_lib.tsx`.
  const ctx: EvidenceDetailCtx = {
    workspace,
    evidence,
    workspaceCaps,
    preservation,
    trustDecision,
    evidenceId,
    verificationPageState,
    otsStatusPresentation,
    technicalReadinessSummary,
    reviewReadinessItems,
    overviewMetadataItems,
    shareUrl,
    isIntegrityFailed,
    showManualLatestStatusCheck,
    initialThreadId,
    canSeeReviewerOps,
    canSeeBasicReview,
    canSeeGovernance,
    canSeeIntelligence,
    canSeeIntakeLinks,
    canSeeInvestigation,
    intelligence,
    intelligenceLoaded,
    intelligenceUnavailable,
    workflowEvents,
    workflowEventsLoading,
    actionBusy,
    stalePending,
    setStalePending,
    setPollStartedAt,
    loadWorkspace,
    loadWorkflowEvents,
    openOriginal,
    downloadOriginal,
    downloadReport,
    downloadVerificationPackage,
    downloadReportVersion,
    downloadVerificationPackageVersion,
    downloadExternalDisclosurePackageVersion,
    versionDownloadBlock: downloadBlock,
    generateOutputs,
    createNewVersion,
    generateOutputsBusy,
    missingStoredArtifacts,
    runRecordAction,
    restoreTrash,
    removeCase,
    handleRemoveRelationship,
    setSelectedCaseId,
    setAssignCaseOpen,
    setArchiveOpen,
    setTrashOpen,
    setWorkflowOpen,
    setRelationshipOpen,
    routerPush: (href: string) => router.push(href),
    outputAttention,
    openArtifacts,
    openUpdatedReport: () => setUpdatedReportOpen(true),
  };

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-detail-page">
      <div className="evidence-detail-shell">
        {/* No platform status panel: service impact is said beside the
            affected action (Artifacts) and in the header indicator. */}
        {(evidence.teamId ?? workspace.reviewWorkflow?.teamId) ? (
          <div className="evidence-detail-presence-row">
            <PresenceIndicator
              teamId={(evidence.teamId ?? workspace.reviewWorkflow?.teamId)!}
              resourceKind="evidence"
              resourceId={evidenceId}
            />
          </div>
        ) : null}
        {expansionCopy.text(refreshError ? (
          <EvidenceRefreshBanner message={refreshError} onRetry={() => void loadWorkspace()} onDismiss={() => setRefreshError(null)} />
        ) : null)}
        <CollisionWarning
          entityLabel="Evidence record"
          initialUpdatedAtUtc={initialUpdatedAtUtc}
          currentUpdatedAtUtc={workspace.reviewWorkflow.updatedAt ?? null}
          // Phase EVIDENCE-STALE-BANNER-FIX — clicking Reload is an
          // explicit operator consent to advance the baseline to
          // the latest server state. Without the bump, the warning
          // would stick after the user reloaded.
          onReload={() => void loadWorkspace({ bumpBaseline: true })}
        />
        {expansionCopy.text(isIntegrityFailed ? (
          <aside
            className="evidence-detail-record-banner"
            data-banner-tone="danger"
            role="alert"
            aria-live="polite"
          >
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-record-banner__title">{expansionCopy.text("Integrity check failed")}</strong>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-record-banner__body">{expansionCopy.text("The uploaded file’s SHA-256 does not match the recomputed server-side fingerprint. This evidence record cannot be used. Re-upload or recapture the source material as a new evidence record. The original record is preserved for forensic inspection.")}</span>
            {expansionCopy.text((() => {
              // B4-F-001 — it no longer holds one of the plan’s included records.
              const slotNote = integrityRejectedSlotNote({
                status: evidence.status,
                recordFunding: workspace.artifactStatus.recordFunding,
                reportAvailable: reportArtifactAvailable,
              });
              return slotNote ? (
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  className="evidence-detail-record-banner__body"
                  data-evidence-integrity-slot-note
                >
                  {expansionCopy.text(slotNote)}
                </span>
              ) : null;
            })())}
          </aside>
        ) : null)}

        {/* Trash banner (data-evidence-trash-banner) — from the canonical
            projection; see EvidenceTrashBanner in _tabs/_lib. */}
        <EvidenceTrashBanner
          record={evidence}
          busy={actionBusy}
          onRestore={() => void restoreTrash()}
        />

        {/* MATRIX-M626 (decision I) — the owner's approval of permanent
            deletion for a record in no workspace. The API decides whether it
            applies (GET); for any other record the panel renders nothing. */}
        {evidence?.deletedAt && evidenceId ? (
          <OwnerDestructionApprovalPanel
            key={`${evidenceId}:${evidence.deletedAt}`}
            evidenceId={evidenceId}
            lifecycle={evidence.lifecycle ?? null}
          />
        ) : null}

        {/* LAYER 1 — Hero. Title, status, the record's actions, and the
            legal boundary rendered verbatim from the backend. */}
        <section className="evidence-detail-hero">
          <div className="evidence-detail-hero-main">
            {/* Breadcrumb — a real labelled landmark. The Library crumb
                navigates; the record itself is the current page. */}
            <nav className="evidence-detail-breadcrumb" aria-label={expansionCopy.text("Breadcrumb")}>
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="evidence-detail-breadcrumb-link"
                onClick={() => router.push("/evidence")}
              >
                <ArrowLeft size={13} strokeWidth={2.2} aria-hidden="true" />{expansionCopy.text("Evidence Library")}</button>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden className="evidence-detail-breadcrumb-sep">{expansionCopy.text("/")}</span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-current="page" className="evidence-detail-breadcrumb-current">{expansionCopy.text("Evidence Record")}</span>
            </nav>

            {editingLabel ? (
              <div className="evidence-detail-label-edit">
                <input
                  className="app-form-input"
                  value={labelDraft}
                  onChange={(event) => setLabelDraft(event.target.value)}
                  aria-label={expansionCopy.text("Evidence label")}
                />
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  className="app-primary-action"
                  onClick={() => void handleSaveLabel()}
                  disabled={actionBusy || !labelDraft.trim()}
                >{expansionCopy.text("Save label")}</button>
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  className="app-secondary-action"
                  onClick={() => setEditingLabel(false)}
                >{expansionCopy.text("Cancel")}</button>
              </div>
            ) : (
              // The heading clamps to two lines, so the COMPLETE filename has
              // to remain reachable — on the element itself and to assistive
              // technology, not only in a tooltip.
              <h1
                className="evidence-detail-title"
                title={evidence.displayTitle || evidence.title}
              >
                {evidence.displayTitle || evidence.title}
              </h1>
            )}

            {/* Identity line: status, package type, truncated record id and
                item count, exactly as the record header reads in the
                reference. The record id stays LTR so it is readable in RTL. */}
            <div className="evidence-detail-hero-meta">
              {/* The record's STATE, as text. Every other item on this
                  identity line — package type, record id, item count — is
                  plain text beside the title; the state was the one capsule,
                  and it read as a control rather than as the fact it is. */}
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                className="app-status-text"
                data-tone={getRecordStatusBadgeTone(evidence.status)}
                data-size="md"
              >
                {/* F-13 (independent forward audit) — THE record-status label, never the raw enum. */}
                {expansionCopy.text(evidenceRecordStatusLabel(evidence.status))}
              </span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-meta-item">
                <Package size={14} strokeWidth={1.9} aria-hidden="true" />
                {expansionCopy.text(workspace.classification.evidenceTypeLabel)}
              </span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden className="evidence-detail-meta-dot">{expansionCopy.text("•")}</span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-meta-item evidence-detail-technical" dir="ltr">{expansionCopy.text("Record ")}{shortId(evidence.id)}
              </span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden className="evidence-detail-meta-dot">{expansionCopy.text("•")}</span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-meta-item">
                {expansionCopy.text(workspace.relationships.itemCount > 1
                  ? multipartRecordKindLabel(workspace.relationships.itemCount)
                  : "Single item")}
              </span>
            </div>

            <div className="evidence-detail-boundary">{expansionCopy.text(workspace.legalBoundary)}</div>
          </div>

          {/* The record's operations, beside the title. They act on the
              record named above them; the two downloads — its primary
              outputs — stay below. */}
          <EvidenceHeroIconActions
            lockedAt={evidence.lockedAt}
            archivedAt={evidence.archivedAt}
            deleted={deleted}
            shareUrl={shareUrl}
            isIntegrityFailed={isIntegrityFailed}
            titles={iconActionTitle}
            onUnlock={() => {
              setUnlockReasonDraft("");
              setUnlockOpen(true);
            }}
            onLock={() => setLockOpen(true)}
            onRestoreArchived={() => setRestoreArchivedOpen(true)}
            onArchive={() => setArchiveOpen(true)}
            onMoveToTrash={() => setTrashOpen(true)}
            // The same projection the Review tab reads, so the two places
            // that offer this action cannot disagree.
            trashDisabled={!headerTrashEligibility.canMoveToTrash}
            trashReason={
              headerTrashEligibility.canMoveToTrash
                ? null
                : headerTrashEligibility.message
            }
            onEditLabel={() => setEditingLabel(true)}
            record={evidence}
          />

          {/* PRO-E1C-02 — bound to the RECORD's workspace, not the review row's. */}
          {(evidence.teamId ?? workspace.reviewWorkflow?.teamId) ? (
            <div className="evidence-detail-eligibility-row">
              <ExportPackageEligibilityBadge
                evidenceId={evidenceId}
                teamId={(evidence.teamId ?? workspace.reviewWorkflow?.teamId) as string}
                kind="export"
                onEligibilityChange={onExportEligibility}
              />
              <ExportPackageEligibilityBadge
                evidenceId={evidenceId}
                teamId={(evidence.teamId ?? workspace.reviewWorkflow?.teamId) as string}
                kind="package"
                onEligibilityChange={onPackageEligibility}
              />
            </div>
          ) : null}

          <div className="evidence-detail-hero-actions">
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-primary-action"
              onClick={() => void downloadReport()}
              // An existing artifact is the precondition. Governance and
              // integrity may still refuse one that exists; nothing may offer
              // one that does not.
              disabled={
                !reportArtifactAvailable || exportDisabled || isIntegrityFailed
              }
              title={expansionCopy.text(reportDownloadBlockedReason ?? "Download the generated report PDF")}
              aria-describedby={
                reportDownloadBlockedReason ? "evidence-download-report-reason" : undefined
              }
              data-evidence-action="download-report"
              data-evidence-disabled-reason={reportDownloadBlockedReason ?? undefined}
            >
              <FileText size={16} strokeWidth={1.9} aria-hidden="true" />{expansionCopy.text("Download Report PDF")}</button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => void downloadVerificationPackage()}
              disabled={
                !packageArtifactAvailable || packageDisabled || isIntegrityFailed
              }
              title={expansionCopy.text(packageDownloadBlockedReason ?? "Download Verification Package ZIP")}
              aria-describedby={
                packageDownloadBlockedReason ? "evidence-download-report-reason" : undefined
              }
              data-evidence-action="download-package"
              data-evidence-disabled-reason={packageDownloadBlockedReason ?? undefined}
            >
              <ShieldCheck size={16} strokeWidth={1.9} aria-hidden="true" />
              {/* The "ZIP" suffix is a vocabulary CONTRACT (phase A2 / G5.2): it
                  disambiguates the package download from the PDF report. The
                  redesign dropped it; restored. */}{expansionCopy.text("Download Verification Package ZIP")}</button>

            {/* The reason a download is refused, stated rather than implied by
                a faded control. Rendered once for whichever action is blocked;
                both controls point at it with `aria-describedby`. */}
            {expansionCopy.text(reportDownloadBlockedReason || packageDownloadBlockedReason ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                className="evidence-detail-action-reason"
                id="evidence-download-report-reason"
                data-evidence-download-blocked-reason
              >
                {expansionCopy.text(reportDownloadBlockedReason ?? packageDownloadBlockedReason)}
              </p>
            ) : null)}

          </div>
        </section>

        {/* "Is there a problem?" answered above any tab body. Top risk
            signals; hidden when there is nothing to act on. */}
        <EvidenceOutputAttentionBanner
          attention={outputAttention}
          onReview={openArtifacts}
          onRecover={(action, output) => void generateOutputs(action, output)}
          onGenerateUpdatedReport={() => setUpdatedReportOpen(true)}
          busy={generateOutputsBusy}
        />

        {/* B7A-F-006: above the tabs, where the key-compromise email lands. */}
        <KeyCompromiseNotice evidenceId={evidenceId} keyCompromise={workspace.artifactStatus.keyCompromise} onRequested={loadWorkspace} />

        <WhatNeedsAttentionStrip
          ctx={ctx}
          onAssignCase={() => {
            setSelectedCaseId(workspace.relationships.caseId || "");
            setAssignCaseOpen(true);
          }}
          // "Start review" CLAIMS the review for this viewer — the action the
          // strip names. It used to open the workflow editor, whose reviewer
          // picker offers only the current assignee.
          onAssignReviewer={() => void startReview()}
          onGoToArtifacts={() => openArtifacts("recovery")}
          onGoToReview={() => setActiveTab("review")}
        />

        {/* CANONICAL TABS. One authority (.app-tabs) shared with every other
            internal surface, with real tablist semantics: the previous markup
            used aria-pressed on plain buttons, which announces a toggle group
            rather than a tab set. */}
        <nav
          className="app-tabs evidence-detail-tabs"
          role="tablist"
          aria-label={expansionCopy.text("Evidence detail sections")}
          data-evidence-tabs-visible-count={visibleTabs.length}
        >
          {expansionCopy.text(visibleTabs.map((tab) => (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              key={tab.id}
              type="button"
              role="tab"
              id={`evidence-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              aria-label={expansionCopy.text(tab.id === "artifacts" ? outputAttentionTabName(tab.label, outputAttention) : undefined)}
              aria-controls={`evidence-tabpanel-${tab.id}`}
              tabIndex={activeTab === tab.id ? 0 : -1}
              className={`app-tab ${activeTab === tab.id ? "is-active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => {
                const idx = visibleTabs.findIndex((t) => t.id === activeTab);
                if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                  event.preventDefault();
                  const dir = event.key === "ArrowRight" ? 1 : -1;
                  const next =
                    visibleTabs[(idx + dir + visibleTabs.length) % visibleTabs.length];
                  if (next) {
                    setActiveTab(next.id);
                    document.getElementById(`evidence-tab-${next.id}`)?.focus();
                  }
                } else if (event.key === "Home" || event.key === "End") {
                  event.preventDefault();
                  const next =
                    event.key === "Home"
                      ? visibleTabs[0]
                      : visibleTabs[visibleTabs.length - 1];
                  if (next) {
                    setActiveTab(next.id);
                    document.getElementById(`evidence-tab-${next.id}`)?.focus();
                  }
                }
              }}
              data-evidence-tab={tab.id}
            >
              <tab.icon size={15} strokeWidth={2.1} aria-hidden="true" />
              {expansionCopy.text(tab.label)}
              {expansionCopy.text(tab.id === "artifacts" ? <OutputAttentionTabIndicator attention={outputAttention} /> : null)}
            </button>
          )))}
        </nav>

        <div className="evidence-detail-layout">
          <div
            className="evidence-detail-main"
            role="tabpanel"
            id={`evidence-tabpanel-${activeTab}`}
            aria-labelledby={`evidence-tab-${activeTab}`}
            tabIndex={0}
          >
            {expansionCopy.text(activeTab === "overview" ? <EvidenceOverviewTab ctx={ctx} /> : null)}
            {expansionCopy.text(activeTab === "integrity" ? <EvidenceIntegrityTab ctx={ctx} /> : null)}
            {expansionCopy.text(activeTab === "custody" ? <EvidenceCustodyTab ctx={ctx} /> : null)}
            {expansionCopy.text(activeTab === "review" ? <EvidenceReviewTab ctx={ctx} /> : null)}
            {expansionCopy.text(activeTab === "artifacts" ? <EvidenceArtifactsTab ctx={ctx} /> : null)}
            {expansionCopy.text(activeTab === "discussion" ? <EvidenceDiscussionTab ctx={ctx} /> : null)}
            {expansionCopy.text(activeTab === "derived" ? (
              <EvidenceDerivedReviewTab ctx={ctx} onGoToArtifacts={() => setActiveTab("artifacts")} />
            ) : null)}
            {expansionCopy.text(activeTab === "technical" ? (
              <EvidenceTechnicalAppendixTab
                ctx={ctx}
                onGoToCustody={() => setActiveTab("custody")}
              />
            ) : null)}
          </div>

          {/* ONE shared rail for every tab — see _tabs/EvidenceRecordRail. */}
          <EvidenceRecordRail
            workspace={workspace}
            verificationPage={verificationPageState}
            shareUrl={shareUrl}
          />
        </div>
      </div>

      <PortalModal
        open={assignCaseOpen}
        testid="evidence-assign-case"
        dismissDisabled={actionBusy}
        onClose={() => setAssignCaseOpen(false)}
        title={expansionCopy.text("Assign evidence to case")}
        footer={
          <>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => setAssignCaseOpen(false)}
              disabled={actionBusy}
            >{expansionCopy.text("Cancel")}</button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-primary-action"
              onClick={() => void assignCase()}
              disabled={actionBusy || !selectedCaseId || cases.length === 0 || casesFailed}
              data-evidence-modal-action="confirm-assign-case"
            >{expansionCopy.text("Save assignment")}</button>
          </>
        }
      >
        <AssignCaseDialogBody cases={cases} casesFailed={casesFailed} selectedCaseId={selectedCaseId} onSelect={setSelectedCaseId} onRetry={() => void loadWorkspace()} />
      </PortalModal>

      {/* Phase EVIDENCE-REVIEW-VISIBILITY — the reviewer-workflow
          modal is enterprise/team machinery (assignment, priority,
          due date, structured note). It only renders for users who
          can access the /reviewer-ops surface; on Personal Space the
          modal is unmounted entirely so a stale `workflowOpen=true`
          state can never surface enterprise controls. Self-serve
          users keep the per-record review status + notes/comments
          panels in the Review tab body. */}
      <PortalModal
        open={canSeeReviewerOps && workflowOpen}
        testid="evidence-reviewer-workflow"
        dismissDisabled={actionBusy}
        onClose={() => setWorkflowOpen(false)}
        title={expansionCopy.text("Update reviewer workflow")}
        footer={
          <>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => setWorkflowOpen(false)}>{expansionCopy.text("Cancel")}</button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-primary-action" onClick={() => void saveWorkflow()} disabled={actionBusy}>{expansionCopy.text("Save workflow")}</button>
          </>
        }
      >
        <div className="evidence-detail-modal-stack">
          <label className="evidence-detail-field">
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Status")}</span>
            <AppListbox
              value={workflowStatusDraft}
              ariaLabel={expansionCopy.text("Status")}
              onChange={(next) => setWorkflowStatusDraft(next)}
              // PHASE 12 POINT 4 PASS C1 — ROUTING states only. A verdict
              // (accept / reject / request more context) is recorded as a
              // DECISION on the review surface; the server derives the
              // resulting status from the immutable decision log, so this
              // administrative control can no longer assign one.
              options={
                // READY_FOR_EXTERNAL_REVIEW is the legacy spelling of an
                // APPROVAL (2026-10-23) — a verdict, refused by the PATCH.
                // Escalate and Reopen are review DECISIONS with a reason (Review
                // tab), not a status edit.
                ["NOT_STARTED", "IN_REVIEW", "CLOSED"].map((value) => ({
                  value,
                  label: filterOptionLabel(reviewStatusLabel(value), expansionCopy.locale),
                }))
              }
            />
          </label>

          <label className="evidence-detail-field">
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Priority")}</span>
            <AppListbox
              value={workflowPriorityDraft}
              ariaLabel={expansionCopy.text("Priority")}
              onChange={(next) => setWorkflowPriorityDraft(next)}
              options={["LOW", "NORMAL", "HIGH", "URGENT"].map((value) => ({
                value,
                label: filterOptionLabel(value, expansionCopy.locale),
              }))}
            />
          </label>

          <div className="evidence-detail-field">
            {/* PRO-E2-12 — any reviewer-capable member of the workspace can be
                chosen (the server re-checks the one assignee rule). */}
            <WorkspaceMemberSelect
              teamId={(evidence.teamId ?? workspace.reviewWorkflow?.teamId) ?? null}
              id="evidence-workflow-assignee"
              label={expansionCopy.text("Assigned reviewer")}
              value={workflowAssigneeDraft || null}
              onChange={(member) => setWorkflowAssigneeDraft(member.userId)}
              requiredPermission="evidence_request.review"
            />
            {expansionCopy.text(workflowAssigneeDraft ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-secondary-action"
                onClick={() => setWorkflowAssigneeDraft("")}
              >{expansionCopy.text("Clear assignee")}</button>
            ) : null)}
          </div>

          <label className="evidence-detail-field">
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Due date")}</span>
            <input
              className="evidence-detail-input"
              type="datetime-local"
              value={workflowDueAtDraft}
              onChange={(event) => setWorkflowDueAtDraft(event.target.value)}
            />
          </label>

          <label className="evidence-detail-field">
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Workflow note")}</span>
            <textarea
              className="evidence-detail-textarea"
              value={workflowNoteDraft}
              onChange={(event) => setWorkflowNoteDraft(event.target.value)}
            />
          </label>
        </div>
      </PortalModal>

      {/* The relationship dialog owns its own draft and its save (extracted). */}
      <EvidenceRelationshipDialog
        open={relationshipOpen}
        evidenceId={evidenceId}
        actionBusy={actionBusy}
        setActionBusy={setActionBusy}
        addToast={addToast}
        onClose={() => setRelationshipOpen(false)}
        onSaved={loadWorkspace}
      />

      {/* Phase EVIDENCE-LIFECYCLE-MODALS — close-on-success + refresh.
          Each lifecycle modal now closes automatically once the
          mutation completes AND the workspace has reloaded. The
          modal stays open with the error toast on failure. */}
      <PortalModal
        open={lockOpen}
        testid="evidence-lock"
        dismissDisabled={actionBusy}
        onClose={() => setLockOpen(false)}
        title={expansionCopy.text("Lock evidence record")}
        footer={
          <>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => setLockOpen(false)}
              disabled={actionBusy}
            >{expansionCopy.text("Cancel")}</button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action app-secondary-action--filled"
              onClick={() =>
                void runRecordAction(
                  `/v1/evidence/${evidenceId}/lock`,
                  "Evidence record locked.",
                  // B5A-F-11 — a trashed record answers 409 EVIDENCE_NOT_LOCKABLE (flat body).
                  { onSuccess: () => setLockOpen(false), refusalMessage: lockRefusalMessage },
                )
              }
              disabled={actionBusy}
              data-evidence-modal-action="confirm-lock"
            >{expansionCopy.text("Confirm lock")}</button>
          </>
        }
      >
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Locking preserves the current record state and prevents further mutable updates to this evidence record.")}</p>
      </PortalModal>

      {/* Phase EVIDENCE-LIFECYCLE-UNLOCK — controlled unlock with audit
          trail. Optional reason is stored verbatim on the audit log
          entry; the backend rejects with 409 EVIDENCE_NOT_LOCKED when
          the record is not actually locked. Object Lock retention,
          legal hold, report immutability, and the custody chain are
          unaffected — unlock only restores mutable workspace updates. */}
      <PortalModal
        open={unlockOpen}
        testid="evidence-unlock"
        dismissDisabled={actionBusy}
        onClose={() => setUnlockOpen(false)}
        title={expansionCopy.text("Unlock evidence record")}
        footer={
          <>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => setUnlockOpen(false)}
              disabled={actionBusy}
            >{expansionCopy.text("Cancel")}</button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action app-secondary-action--filled"
              onClick={() =>
                void runRecordAction(
                  `/v1/evidence/${evidenceId}/unlock`,
                  "Evidence record unlocked.",
                  {
                    body: unlockReasonDraft.trim().length > 0
                      ? { reason: unlockReasonDraft.trim() }
                      : {},
                    onSuccess: () => {
                      setUnlockOpen(false);
                      setUnlockReasonDraft("");
                    },
                  },
                )
              }
              disabled={actionBusy}
              data-evidence-modal-action="confirm-unlock"
            >{expansionCopy.text("Confirm unlock")}</button>
          </>
        }
      >
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Unlocking allows permitted workspace users to make mutable updates again. The unlock action is recorded in the audit trail.")}</p>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-dialog-note">{expansionCopy.text("Unlocking does not change retention, legal hold, Object Lock, generated reports, verification packages, or the custody chain.")}</p>
        <label className="evidence-detail-dialog-field">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-dialog-field__label">{expansionCopy.text("Reason for unlocking (optional)")}</span>
          <input
            type="text"
            className="app-form-input"
            value={unlockReasonDraft}
            onChange={(event) => setUnlockReasonDraft(event.target.value)}
            maxLength={500}
            placeholder={expansionCopy.text("e.g. correcting label after upload")}
            data-evidence-unlock-reason
          />
        </label>
      </PortalModal>

      <PortalModal
        open={archiveOpen}
        testid="evidence-archive"
        dismissDisabled={actionBusy}
        onClose={() => setArchiveOpen(false)}
        title={expansionCopy.text("Archive evidence record")}
        footer={
          <>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => setArchiveOpen(false)}
              disabled={actionBusy}
            >{expansionCopy.text("Cancel")}</button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-primary-action"
              onClick={() =>
                void runRecordAction(
                  `/v1/evidence/${evidenceId}/archive`,
                  "Evidence record archived.",
                  { onSuccess: () => setArchiveOpen(false) },
                )
              }
              disabled={actionBusy}
              data-evidence-modal-action="confirm-archive"
            >{expansionCopy.text("Archive evidence")}</button>
          </>
        }
      >
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Archive removes this record from Active evidence while preserving it under retention and keeping verification materials available.")}</p>
      </PortalModal>

      {/* Phase EVIDENCE-LIFECYCLE-RESTORE-ARCHIVED — confirmation modal
          for restore so it follows the same close-and-refresh pattern
          as every other lifecycle action. Backend route unchanged. */}
      <PortalModal
        open={restoreArchivedOpen}
        testid="evidence-restore-archived"
        dismissDisabled={actionBusy}
        onClose={() => setRestoreArchivedOpen(false)}
        title={expansionCopy.text("Restore archived evidence")}
        footer={
          <>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => setRestoreArchivedOpen(false)}
              disabled={actionBusy}
            >{expansionCopy.text("Cancel")}</button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action app-secondary-action--filled"
              onClick={() =>
                void runRecordAction(
                  `/v1/evidence/${evidenceId}/unarchive`,
                  "Evidence record restored to Active.",
                  { onSuccess: () => setRestoreArchivedOpen(false) },
                )
              }
              disabled={actionBusy}
              data-evidence-modal-action="confirm-restore-archived"
            >{expansionCopy.text("Restore evidence")}</button>
          </>
        }
      >
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Restoring returns this record to Active evidence. Retention and verification history remain unchanged.")}</p>
      </PortalModal>

      <PortalModal
        open={trashOpen}
        testid="evidence-trash"
        dismissDisabled={actionBusy}
        onClose={() => setTrashOpen(false)}
        title={expansionCopy.text("Move evidence to trash")}
        footer={
          <>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => setTrashOpen(false)}
              disabled={actionBusy}
            >{expansionCopy.text("Cancel")}</button>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action evidence-detail-destructive-action"
              onClick={() =>
                void moveToTrash({ onSuccess: () => setTrashOpen(false) })
              }
              disabled={actionBusy}
              data-evidence-modal-action="confirm-trash"
            >{expansionCopy.text("Move to trash")}</button>
          </>
        }
      >
        <EvidenceTrashConsequence />
      </PortalModal>
      <UpdatedReportDialogHost ctx={ctx} open={updatedReportOpen} onClose={() => setUpdatedReportOpen(false)} />
    </div>
  );
}
