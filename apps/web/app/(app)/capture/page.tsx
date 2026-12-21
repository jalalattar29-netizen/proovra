"use client";
import {captureDisplayPlan} from "../../../lib/expansion-copy/capture-display";
import { useExpansionCopy } from "../../../lib/expansion-copy/use-expansion-copy";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, PageShell, useToast } from "../../../components/ui";
import { toSafeUserError } from "../../../lib/feedback/toSafeUserError";
import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
// P3 domain remediation (2026-07-21) — tenant-boundary dirty-work guard.
// PHASE 7 §10.5 — canonical owning-context banner.
import { orderTemplatesByWorkflow } from "./_lib/workflowTemplateOrder";
import { CaptureReadinessPanel } from "./_lib/CaptureReadinessPanel";
import { CaptureSuggestionsPanel } from "./_lib/CaptureSuggestionsPanel";
import { CaptureTrustStrip } from "./_lib/CaptureTrustStrip";
import { CaptureHeader, CaptureSetupPanel } from "./_lib/CaptureHeader";
import { CaptureMaterialsList, materialRowDomId } from "./_lib/CaptureMaterialsList";
import { CaptureReviewDialog } from "./_lib/CaptureReviewDialog";
import { CaptureClearConfirmDialog } from "./_lib/CaptureClearConfirmDialog";
import { EMPTY_SESSION_ISSUE_CODE } from "./_lib/readiness-issue-codes";
import type { ReadinessIssue } from "./_lib/session-readiness";
import { useActiveSpace } from "../../../lib/platform-context/useTenantModel";
import { useOptionalPlatformContext } from "../../../lib/platform-context/PlatformContextProvider";
import { CaptureDirectWebCaptureCard, CaptureDirectWebCaptureNote } from "./_lib/CaptureDirectWebCaptureCard";
import { CaptureDraftReattachNotice } from "./_lib/CaptureDraftReattachNotice";
import { newDraftRestoreState, restoreDraftItemMetadata } from "./_lib/draft-item-restore";
import { CaptureAllowanceNotice } from "./_lib/CaptureAllowanceNotice";
import { captureAllowanceNotices } from "./_lib/capture-allowance";
import { useCaptureAllowance } from "./_hooks/useCaptureAllowance";
import { notifyUsageChanged } from "../../../lib/billing/personal-allowance";
import { CaptureFinalReadiness } from "./_lib/CaptureFinalReadiness";
import { CaptureActivityDisclosure } from "./_lib/CaptureActivityDisclosure";
import { computeCaptureReadiness } from "./_lib/captureReadiness";
import { ContextualHelp } from "../../../components/contextual-help/ContextualHelp";
import { formatUserDateTime, formatUserTime } from "../../../lib/date";
import { CaptureBottomBar } from "../../../components/capture-v2/CaptureBottomBar";
import { CaptureCameraOverlay } from "../../../components/capture-v2/CaptureCameraOverlay";
import { CaptureDropzone } from "../../../components/capture-v2/CaptureDropzone";
import {
  CaptureRequirements,
  requirementRowDomId,
} from "../../../components/capture-v2/CaptureRequirements";
import { CaptureSessionPanel } from "../../../components/capture-v2/CaptureSessionPanel";
import { ChevronDown } from "lucide-react";

import type { SessionItem } from "./_lib/types";

import {
  COLLECTION_PLAN_TEMPLATES,
  GENERIC_EVIDENCE_UPLOAD_ACCEPT,
} from "./_lib/templates";
// Phase 3 Workflow Engine: prefer the workflow-aware loader. When the
// NEXT_PUBLIC_FEATURE_WORKFLOW_ENGINE_CAPTURE flag is unset/false, this hook
// is a transparent pass-through to useIntakeTemplates and behavior is
// bit-for-bit identical to today. When the flag is true, the hook attempts
// /v1/workflow/templates and falls back to useIntakeTemplates on any error.
import { useWorkflowTemplates } from "./_hooks/useWorkflowTemplates";
import { draftWorkspaceKey, useCaptureDraftPersistence } from "./_hooks/useCaptureDraftPersistence";

import { draftBelongsToSpace, useCaptureDraftList } from "./_hooks/useCaptureDraftList";

import {
  deriveBatchEvidenceType,
  formatEvidenceTypeLabel,
  formatFileSize,
} from "./_lib/file-utils";

import { browserSupportsFolderPicker, filesFromDataTransfer } from "./_lib/folder-utils";
import { CaptureStagingLimitError, describeDropFailure, logCaptureClientError } from "./_lib/capture-errors";
import { buildSessionReadiness } from "./_lib/session-readiness";
import { buildSessionWorkflowSnapshot } from "./_lib/session-workflow";
import { useCaptureSessionOrchestration } from "./_hooks/useCaptureSessionOrchestration";
import { useCaptureLeaveGuard } from "./_hooks/useCaptureLeaveGuard";
import { useCaptureScreenRecorder } from "./_hooks/useCaptureScreenRecorder";
import {
  CaptureScreenRecorderCard,
  shouldShowScreenRecorderCard,
} from "./_lib/CaptureScreenRecorderCard";
import { captureLocationCheckLabel } from "./_lib/browser-location";
import { CaptureLocationStatus } from "./_lib/CaptureLocationStatus";
import { useOnlineStatus } from "../../../lib/pwa/useOnlineStatus";
// Phase 30.10 — resumable upload adoption surface. The hook is
// active only when NEXT_PUBLIC_RESUMABLE_UPLOADS_ENABLED=true; with
// the flag off it returns empty arrays and no UI/network activity.
// The panel mount is therefore a true no-op for production today.
import { useResumableUploads } from "./_hooks/useResumableUploads";
import { UploadOperationsPanel } from "../../../components/uploads/UploadOperationsPanel";
import type { CaptureSessionAddFiles } from "./_hooks/useCaptureSessionOrchestration";
import { useCaptureCamera } from "./_hooks/useCaptureCamera";
import { useCaptureAudioRecorder } from "./_hooks/useCaptureAudioRecorder";

// Phase 38.9 — wrap in canonical PageRouteGate.
export default function CapturePage() {
  return (
    <PageRouteGate routeId="workspace.capture">
      <CapturePageInner />
    </PageRouteGate>
  );
}

function CapturePageInner() {
  const expansionCopy = useExpansionCopy();
  const { addToast } = useToast();
  const localizedToast = useCallback<typeof addToast>((message, ...args) => addToast(expansionCopy.text(message), ...args), [addToast, expansionCopy]);
  const addFilesToSessionRef = useRef<CaptureSessionAddFiles | null>(null);
  const stagedBytesRef = useRef(0);
  const setPageErrorRef = useRef<(message: string | null) => void>(() => {});

  const [useLocation, setUseLocation] = useState(false);
  const [internalNotes, setInternalNotes] = useState("");

  const [collectionPlanId, setCollectionPlanId] = useState(
    "general-evidence-record"
  );
  const [planMode, setPlanMode] =
    useState<"FLEXIBLE" | "CHECKLIST_REQUIRED">("FLEXIBLE");
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  // Setup (template, mode, location) opens in place from the header.
  const [setupOpen, setSetupOpen] = useState(false);
  const setupPanelId = useId();
  // Review & Sign opens the review dialog; its confirm calls finalizeSession.
  const [reviewOpen, setReviewOpen] = useState(false);
  // B4-F-304 — the review was opened from "Finish without location": its
  // confirm finishes accepting the failed location request.
  const [reviewAcceptsLocationFailure, setReviewAcceptsLocationFailure] = useState(false);
  const activeSpace = useActiveSpace();
  const platformForGuidance = useOptionalPlatformContext();
  const workspaceName = activeSpace?.displayName ?? null;
  // F-12 — the caller's OWN Personal Space only (a joined personal workspace
  // is funded by its owner's account, not the viewer's).
  // B4-F-302 — re-read after a seal or a discard on this page.
  const [allowanceRefresh, setAllowanceRefresh] = useState(0);
  const allowanceFacts = useCaptureAllowance(
    activeSpace?.type === "PERSONAL" && !activeSpace.shared ? activeSpace.id : null,
    allowanceRefresh,
  );
  const [openMaterialDropdownId, setOpenMaterialDropdownId] = useState<
    string | null
  >(null);
  const [expandedMaterialId, setExpandedMaterialId] = useState<string | null>(
  null
);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const folderInput = folderInputRef.current;
    if (!folderInput) return;

    folderInput.setAttribute("webkitdirectory", "");
    folderInput.setAttribute("directory", "");
  }, []);

  // F-P1-10 — the Folder action is offered only where the browser can pick a
  // folder (decided after mount: the server render cannot know).
  const [folderPickerAvailable, setFolderPickerAvailable] = useState(false);
  useEffect(() => setFolderPickerAvailable(browserSupportsFolderPicker()), []);

  const { templates: serverTemplates } = useWorkflowTemplates();

  // Canonical template ordering. NEVER hides templates; only reorders
  // so the canonical priority templates appear first. The operator can
  // always pick any template.
  // Memoised: a new array each render re-fired the step-seeding effect.
  const collectionPlans = useMemo(
    () => [...orderTemplatesByWorkflow({
      templates: serverTemplates.length ? serverTemplates : COLLECTION_PLAN_TEMPLATES,
    })],
    [serverTemplates],
  );

  const selectedCollectionPlan = useMemo(
    () => collectionPlans.find((plan) => plan.id === collectionPlanId),
    [collectionPlanId, collectionPlans]
  );
  // PRO-C1C-03 — guidance dismissals belong to this account and this workflow.
  const guidanceScopeKey = `${platformForGuidance?.envelope?.account?.userId ?? "anon"}:${selectedCollectionPlan?.id ?? "freeform"}`;

  const draftList = useCaptureDraftList();
  // B4-F-307 — only the drafts of the workspace Capture is in.
  const visibleDrafts = useMemo(
    () => draftList.drafts.filter((draft) => draftBelongsToSpace(draft, activeSpace)),
    [draftList.drafts, activeSpace],
  );
  const [resumeOpen, setResumeOpen] = useState(false);
  const [resumeDraftId, setResumeDraftId] = useState<string | null>(null);
  const [resumeDraftDetail, setResumeDraftDetail] = useState<
    Awaited<ReturnType<typeof draftList.fetchDetail>> | null
  >(null);
  const [resumeMetadataApplied, setResumeMetadataApplied] = useState(false);
  const [reattachDismissed, setReattachDismissed] = useState(false);

  // B4-F-307 — a draft is started in (and listed for) the active workspace.
  // DEC-27 — and it keeps that workspace: `workspaceKey` names the active one by identity.
  const draftPersistence = useCaptureDraftPersistence({
    enabled: true,
    teamId: activeSpace?.id || null,
    workspaceKey: draftWorkspaceKey(activeSpace),
  });

  // Free acceptance J6 — the hook object is a new literal every render; the
  // autosave effect depends on the stable callback only (FAIL-1).
  const { scheduleSave: scheduleDraftSave, savingState: draftSavingState } = draftPersistence;
  // FAIL-2 — a draft refused 403 means this role may no longer add records
  // here: re-read the workspace context so the route gate shows it.
  const platformContext = useOptionalPlatformContext();
  const refreshPlatformContext = platformContext?.refresh;
  useEffect(() => {
    if (draftSavingState === "forbidden") void refreshPlatformContext?.();
  }, [draftSavingState, refreshPlatformContext]);
  const draftIdRef = useRef<string | null>(null);
  draftIdRef.current = draftPersistence.draftId;

  const {
    cameraError,
    cameraMode,
    cameraOpen,
    cameraStarting,
    capturePhotoFromCamera,
    closeCamera,
    facingMode,
    flashEnabled,
    handleFlipCamera,
    handleToggleFlash,
    isRecording,
    openCamera: openCameraDevice,
    recordingSeconds,
    startVideoRecording,
    stopVideoRecording,
    videoPreviewRef,
  } = useCaptureCamera({
    addFilesToSessionRef,
    addToast: localizedToast,
    getStagedBytes: () => stagedBytesRef.current,
  });

  const {
    addAudioRecordingToSession,
    audioPreviewUrl,
    audioRecorderError,
    audioRecorderOpen,
    audioRecorderState,
    discardAudioRecording,
    openAudioRecorder,
    resetAudioRecorderState,
    startAudioRecording,
    stopAudioRecording,
  } = useCaptureAudioRecorder({
    addFilesToSessionRef,
    addToast: localizedToast,
    closeCamera,
    onClearPageError: () => setPageErrorRef.current(null),
    getStagedBytes: () => stagedBytesRef.current,
  });

  // Phase 30.10 / 30.12 — resumable upload adoption. With the env flag OFF
  // (production default), `resumable.enabled` is false and the hook
  // does no work — no IndexedDB open, no recovery scan, no network
  // monitor subscription. The panel below short-circuits to null
  // when there's nothing to show, so this mount is a true no-op
  // for the existing capture flow.
  // Phase 30.12: this declaration must come BEFORE the orchestrator
  // call so the orchestrator can receive `resumable` as a parameter.
  const resumable = useResumableUploads();

  const {
    addFilesToSession,
    busy,
    error,
    finalizeSession,
    finalizeWithoutLocation,
    location,
    locationPermissionDenied,
    progress,
    removeSessionItem,
    reservedEvidenceId,
    resetCaptureState,
    revokeAllPreviews,
    sessionItems,
    sessionStartedAt,
    sessionStatus,
    sessionTimeline,
    setError,
    setSessionItems,
  } = useCaptureSessionOrchestration({
    internalNotes,
    onCloseCaptureDevices: closeCamera,
    onResetAudioRecorder: resetAudioRecorderState,
    planMode,
    selectedCollectionPlan,
    useLocation,
    getCaptureSessionDraftId: () => draftIdRef.current,
    // C-10 — Finish binds its record to a draft (saved now if need be).
    ensureCaptureSessionDraftId: () => draftPersistence.ensureDraft(),
    onSessionFinalized: () => {
      draftPersistence.acknowledgeFinalized();
      setAllowanceRefresh((n) => n + 1);
      // B2A-F-02 — the shell meter re-reads after a seal.
      notifyUsageChanged();
      // B4-F-307 — the finalized draft leaves the list without a reload.
      void draftList.refresh();
    },
    onSessionDiscarded: async () => {
      try {
        await draftPersistence.discardDraft();
      } finally {
        setAllowanceRefresh((n) => n + 1);
        notifyUsageChanged();
      }
    },
    // Phase 30.12 — pass the resumable adoption hook so the
    // orchestrator can fork large files through the multipart path.
    // With NEXT_PUBLIC_RESUMABLE_UPLOADS_ENABLED unset (default),
    // `resumable.enabled` is false and the fork never engages.
    resumable,
  });

  addFilesToSessionRef.current = addFilesToSession;
  // PRO-C1-07 — what is staged decides each recorder's byte budget.
  stagedBytesRef.current = sessionItems.reduce((sum, item) => sum + (item.file?.size ?? 0), 0);
  setPageErrorRef.current = setError;

  // Browser screen recording — stages ONE video item through the same
  // addFilesToSession path; sealed by the same Finish & Sign.
  // Screen is DIRECT: the Screen action calls `screenRecorder.start()` in its
  // own click, which opens the browser's chooser. The card below appears only
  // once there is a live, stopped, cancelled or failed recording to show.
  const online = useOnlineStatus();
  const screenRecorder = useCaptureScreenRecorder({ addFilesToSession, getStagedBytes: () => stagedBytesRef.current });
  const screenCardVisible = shouldShowScreenRecorderCard(screenRecorder.state, screenRecorder.error);

  const updateSessionItem = (
    itemId: string,
    updates: Partial<
      Pick<SessionItem, "role" | "privateNote" | "checklistStepId" | "sourceLabel">
    >
  ) => {
    setSessionItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, ...updates } : item))
    );
  };

  // The draft's save state, said once and shown in the header and the list.
  const draftLabel =
    draftPersistence.savingState === "saving"
      ? "Saving draft…"
      : draftPersistence.savingState === "locked"
        ? "Session finalized — start a new capture"
        : draftPersistence.savingState === "forbidden"
          ? "Your role cannot add records here"
        : draftPersistence.savingState === "error"
          ? "Draft save failed"
          : draftPersistence.draftId
            ? "Draft saved"
            : sessionItems.length > 0
              ? "Not saved yet"
              : "New draft";
  const draftTitle =
    draftPersistence.savingState === "locked"
      ? "This capture session is already finalized or locked. Start a new capture session to continue."
      : draftPersistence.savingState === "forbidden"
        ? "Your role in this workspace changed: you can view records but not add them. Nothing was saved."
      : draftPersistence.savingState === "error"
        ? "Failed to save the latest changes to the server draft."
        : draftPersistence.lastSavedAt
          ? `Last saved ${formatUserTime(draftPersistence.lastSavedAt)}. Drafts save setup, notes and file details, not file contents.`
          : "Drafts save setup, notes and file details, not file contents.";

  const formatRecordingTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60).toString().padStart(2, "0");
    const secs = (seconds % 60).toString().padStart(2, "0");
    return `${mins}:${secs}`;
  };

  const openCamera = async (mode: "PHOTO" | "VIDEO") => {
    setError(null);
    resetAudioRecorderState();
    await openCameraDevice(mode);
  };

  // Release this session's object URLs on unmount. `revokeAllPreviews` is
  // memoised by the orchestration hook, so listing it as the dependency it
  // actually is does not re-register the cleanup on every render.
  useEffect(() => {
    return () => {
      revokeAllPreviews();
    };
  }, [revokeAllPreviews]);

  useEffect(() => {
    const validStepIds = new Set(
      selectedCollectionPlan?.steps.map((step) => step.id) ?? []
    );

    setSessionItems((prev) =>
      prev.map((item) =>
        item.checklistStepId && !validStepIds.has(item.checklistStepId)
          ? { ...item, checklistStepId: null }
          : item
      )
    );
    // `steps` is the value actually read and is stable per plan (the plan
    // list is memoised); `setSessionItems` is a useState setter.
  }, [selectedCollectionPlan?.id, selectedCollectionPlan?.steps, setSessionItems]);

  useEffect(() => {
    scheduleDraftSave({
      templateId: collectionPlanId,
      planMode,
      internalNotes,
      useLocation,
      items: sessionItems,
    });
  }, [
    collectionPlanId,
    planMode,
    internalNotes,
    useLocation,
    sessionItems,
    scheduleDraftSave,
  ]);

  // RESUME — apply everything the draft actually persists.
  //
  // This effect used to apply three of the five restorable fields and drop the
  // rest on the floor. `GET /v1/capture/sessions/:id` returns `useLocation`
  // and the full `itemsSnapshot`, `fetchDetail` maps both into
  // `CaptureDraftDetail`, and neither was ever read. In the common case — a
  // draft on the default template in the default mode with no notes — all
  // three applied fields already held the values being written, so clicking
  // Resume changed nothing observable at all while a toast said it had.
  useEffect(() => {
    if (!resumeDraftDetail || resumeMetadataApplied) return;

    if (resumeDraftDetail.templateId) {
      setCollectionPlanId(resumeDraftDetail.templateId);
    }

    if (typeof resumeDraftDetail.internalNotes === "string") {
      setInternalNotes(resumeDraftDetail.internalNotes);
    }

    if (
      resumeDraftDetail.planMode === "FLEXIBLE" ||
      resumeDraftDetail.planMode === "CHECKLIST_REQUIRED"
    ) {
      setPlanMode(resumeDraftDetail.planMode);
    }

    // Persisted by `useCaptureDraftPersistence`, returned by the read route,
    // and until now discarded. It changes the Location control AND the
    // location-related readiness warning, so dropping it meant a resumed
    // session could warn about metadata the operator had already enabled.
    setUseLocation(Boolean(resumeDraftDetail.useLocation));

    setResumeMetadataApplied(true);

    // ANNOUNCE AFTER THE FACT, NOT BEFORE IT. The toast used to fire in the
    // click handler, before this effect had applied anything — a success
    // message for work that had not happened yet. It now states what was
    // restored and, separately, what the operator still has to do.
    const pending = resumeDraftDetail.items?.length ?? 0;
    addToast(
      pending > 0
        ? `Draft restored. Re-attach ${pending} file${pending === 1 ? "" : "s"} before Review & Sign.`
        : "Draft restored.",
      "success",
    );
  }, [resumeDraftDetail, resumeMetadataApplied, addToast]);

  // C-05 — a re-attached file takes back the role, note, step and label the
  // resumed draft saved for it (draft-item-restore.ts), while that draft is
  // still the one being edited.
  const draftRestoreRef = useRef(newDraftRestoreState());
  useEffect(() => {
    draftRestoreRef.current = newDraftRestoreState();
  }, [resumeDraftDetail]);
  useEffect(() => {
    if (!resumeDraftDetail || !resumeDraftId || draftPersistence.draftId !== resumeDraftId) return;
    const patches = restoreDraftItemMetadata(sessionItems, resumeDraftDetail.items ?? [], draftRestoreRef.current);
    if (patches.size === 0) return;
    setSessionItems((prev) => prev.map((item) => (patches.has(item.id) ? { ...item, ...patches.get(item.id) } : item)));
  }, [sessionItems, resumeDraftDetail, resumeDraftId, draftPersistence.draftId, setSessionItems]);

  const openFilePicker = () => {
    if (busy) return;
    setError(null);

    if (!fileInputRef.current) {
      const pickerError = new Error("Evidence file input is unavailable");
      logCaptureClientError("web_capture_open_file_picker", pickerError, {});
      setError("File picker is unavailable in this browser session.");
      return;
    }

    fileInputRef.current.value = "";
    fileInputRef.current.click();
  };

  const openFolderPicker = () => {
    if (busy) return;
    setError(null);

    if (!folderInputRef.current) {
      const pickerError = new Error("Evidence folder input is unavailable");
      logCaptureClientError("web_capture_open_folder_picker", pickerError, {});
      setError("Folder picker is unavailable in this browser session.");
      return;
    }

    folderInputRef.current.click();
  };

  const handleDroppedFiles = async (fileList: FileList | File[] | null) => {
    const files = Array.from(fileList ?? []);
    if (!files.length) return;

    const batchType = deriveBatchEvidenceType(files);

    try {
      await addFilesToSession(files, { sessionEvidenceType: batchType });
    } catch (err) {
      // F-24 — a staging limit is already on screen in its own words; it is
      // an outcome, not a fault, and must not be re-described by the caller.
      if (err instanceof CaptureStagingLimitError) return;
      logCaptureClientError("web_capture_handle_dropped_files", err, {
        fileCount: files.length,
      });

      throw err;
    }
  };

  const sessionReadiness = useMemo(
    () =>
      buildSessionReadiness({
        items: sessionItems,
        selectedPlan: selectedCollectionPlan,
        planMode,
        useLocation,
        // Phase 30.12 — fold resumable upload blockers into the
        // readiness verdict so Review & Sign is disabled with a
        // precise reason when a large-file upload isn't yet
        // server-verified. Empty array (the default when the env
        // flag is off) makes this a no-op.
        // B4-F-301 — live uploads, and recovery entries of the record this
        // capture reserves only (an earlier page's upload of another record
        // cannot keep Review & Sign disabled until a reload).
        resumableBlockers: resumable.blockingReasonsFor(reservedEvidenceId),
      }),
    [
      sessionItems,
      selectedCollectionPlan,
      planMode,
      useLocation,
      resumable.blockingReasonsFor,
      reservedEvidenceId,
    ]
  );

  const {
    captureAiSummary,
    checklistStepItemMap,
    currentSessionId,
    finishDisabled,
    requiredProgressPercent,
    totalStagedBytes,
  } = useMemo(
    () =>
      buildSessionWorkflowSnapshot({
        busy,
        error,
        locationPermissionDenied,
        planMode,
        progress,
        selectedPlan: selectedCollectionPlan,
        sessionItems,
        sessionReadiness,
        sessionStartedAt,
        sessionStatus,
        sessionTimeline,
        useLocation,
      }),
    [
      busy,
      error,
      locationPermissionDenied,
      planMode,
      progress,
      selectedCollectionPlan,
      sessionItems,
      sessionReadiness,
      sessionStartedAt,
      sessionStatus,
      sessionTimeline,
      useLocation,
    ]
  );

  const allowanceNotices = useMemo(
    () => captureAllowanceNotices(allowanceFacts, totalStagedBytes),
    [allowanceFacts, totalStagedBytes],
  );

  // ROUTES TO THE FIX. A blocker, a warning or an open requirement leads to the
  // row or control that resolves it; nothing here changes readiness.
  const focusById = useCallback((id: string, focusSelector?: string) => {
    window.requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      const target = focusSelector ? el.querySelector<HTMLElement>(focusSelector) : el;
      (target ?? el).focus({ preventScroll: true });
    });
  }, []);

  // B4-F-309 — a suggestion's action pill leads to its control. The template
  // selector lives in the setup panel, which opens first.
  const onSuggestionAction = useCallback(
    (targetId: string) => {
      if (targetId === "template-selector") {
        setSetupOpen(true);
        focusById(setupPanelId, "[data-capture-template-select]");
        return;
      }
      focusById(targetId);
    },
    [focusById, setupPanelId],
  );

  const openAssignmentFor = useCallback(
    (itemId: string) => {
      setExpandedMaterialId(null);
      setOpenMaterialDropdownId(itemId);
      focusById(materialRowDomId(itemId), "[data-capture-assign-trigger]");
    },
    [focusById],
  );

  const openLocationSetup = useCallback(() => {
    setSetupOpen(true);
    window.requestAnimationFrame(() => {
      const toggle = document.querySelector<HTMLInputElement>("[data-capture-location-toggle]");
      toggle?.scrollIntoView({ behavior: "smooth", block: "center" });
      toggle?.focus({ preventScroll: true });
    });
  }, []);

  const selectIssue = (issue: ReadinessIssue) => {
    if (issue.code === EMPTY_SESSION_ISSUE_CODE) return openFilePicker();
    if (issue.itemId) return openAssignmentFor(issue.itemId);
    if (issue.checklistStepId) return focusById(requirementRowDomId(issue.checklistStepId));
    if (issue.code.includes("location")) return openLocationSetup();
    focusById("capture-staged-anchor");
  };

  const assignForStep = (stepId: string) => {
    const first = sessionReadiness.unmappedItems[0];
    if (first) return openAssignmentFor(first.id);
    focusById(requirementRowDomId(stepId));
  };

  // UC-WEB-002 — one guard for leave-page AND workspace-switch, ON while
  // material is staged OR a finalize/upload is in flight (busy). See
  // _hooks/useCaptureLeaveGuard.ts for why `busy` must not switch it off.
  // PRO-C1-07 — a recording that is running, or recorded and awaiting "Add to
  // session", is work at risk too: leaving or switching workspace asks first.
  const recordingAtRisk =
    isRecording ||
    audioRecorderState === "recording" ||
    audioRecorderState === "preview_ready" ||
    screenRecorder.state === "recording" ||
    screenRecorder.state === "paused" ||
    screenRecorder.state === "stopped" ||
    screenRecorder.state === "adding";
  useCaptureLeaveGuard(sessionItems.length + (recordingAtRisk ? 1 : 0), busy);

  useEffect(() => {
    const handleOutsideClick = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const clickedInsideMaterialDropdown = target.closest(
        ".capture-material-dropdown"
      );

      if (!clickedInsideMaterialDropdown) {
        setOpenMaterialDropdownId(null);
      }
    };

    document.addEventListener("pointerdown", handleOutsideClick);

    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
    };
  }, []);

  const locationLabel = captureLocationCheckLabel(useLocation, location.check);

  return (
    <PageShell
      width="full"
      className="capture-page-shell capture-enterprise-page"
      data-capture-page-shell>
      {/* Phase 30.10 — resumable upload operations panel. Renders
       *  only when the env flag is on AND there's something to show
       *  (active uploads, network is offline, or recovery has at
       *  least one entry). The legacy single-shot capture flow
       *  below stays unchanged. */}
      {expansionCopy.text(resumable.enabled &&
        (resumable.uploads.length > 0 ||
          !resumable.network.isOnline ||
          (resumable.recovery && resumable.recovery.entries.length > 0)) ? (
        <UploadOperationsPanel
          uploads={resumable.uploads}
          network={resumable.network}
          recovery={resumable.recovery}
          onPause={resumable.pause}
          onResume={(id) => {
            void resumable.resume(id);
          }}
          onCancel={resumable.cancel}
          onClearRecovery={(id) => {
            void resumable.clearRecovery(id);
          }}
          // B4-F-301 — an earlier page's upload has no file in memory, so its
          // Resume could do nothing: offered only when an uploader exists.
          canResumeRecovery={resumable.hasUploader}
        />
      ) : null)}

      <input
        ref={fileInputRef}
        type="file"
        aria-label={expansionCopy.text("Upload evidence files")}
        multiple
        accept={GENERIC_EVIDENCE_UPLOAD_ACCEPT}
        onChange={async (event) => {
          const input = event.currentTarget;

          try {
            await handleDroppedFiles(input.files);
          } catch (err) {
            logCaptureClientError("web_capture_file_input_change", err, {});
          } finally {
            input.value = "";
          }
        }}
        style={{ display: "none" }}
      />

      <input
        ref={folderInputRef}
        type="file"
        aria-label={expansionCopy.text("Upload evidence folder")}
        multiple
        onChange={async (event) => {
          const input = event.currentTarget;

          try {
            await handleDroppedFiles(input.files);
          } catch (err) {
            logCaptureClientError("web_capture_folder_input_change", err, {});
          } finally {
            input.value = "";
          }
        }}
        style={{ display: "none" }}
      />

      <div
        className="capture-enterprise-shell capture-flow"
        data-capture-template-order={collectionPlans
          .map((p) => p.id)
          .join(",")}
      >
        {/* ONE COMPACT HEADER (2026-11-13). The hero, the five-stage intake
            rail and the always-open setup strip used to stand between the
            operator and the add controls. The rail's "current step" was often
            below the fold and its later stages were not a real sequence, so
            it is gone; the header states the setup that governs the session
            and opens Setup in place. */}
        <CaptureHeader
          workspaceName={workspaceName}
          plan={captureDisplayPlan(selectedCollectionPlan, expansionCopy.locale)}
          planMode={planMode}
          useLocation={useLocation}
          locationLabel={locationLabel}
          draftLabel={draftLabel}
          setupOpen={setupOpen}
          onToggleSetup={() => setSetupOpen((open) => !open)}
          setupPanelId={setupPanelId}
        />

        {expansionCopy.text(setupOpen ? (
          <CaptureSetupPanel
            id={setupPanelId}
            plans={collectionPlans.map(p => captureDisplayPlan(p, expansionCopy.locale))}
            planId={collectionPlanId}
            onPlanChange={setCollectionPlanId}
            plan={captureDisplayPlan(selectedCollectionPlan, expansionCopy.locale)}
            planMode={planMode}
            onPlanModeChange={setPlanMode}
            useLocation={useLocation}
            onUseLocationChange={setUseLocation}
            locationLabel={locationLabel}
            locationCheckStatus={location.check.status}
            locked={sessionItems.length > 0}
            busy={busy}
            locationStatus={
              <CaptureLocationStatus
                useLocation={useLocation}
                location={location}
                busy={busy}
                finishDisabled={finishDisabled}
                onFinishWithoutLocation={() => {
                  // B4-F-304 — through Review & Sign, never straight to the seal.
                  if (finishDisabled) return;
                  setReviewAcceptsLocationFailure(true);
                  setReviewOpen(true);
                }}
              />
            }
          />
        ) : null)}

        {visibleDrafts.length > 0 && !sessionItems.length ? (
          <div
            className="capture-resume-banner"
            role="region"
            aria-label={expansionCopy.text("Unfinished capture sessions")}
          >
            <div className="capture-resume-banner-text">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("You have ")}{visibleDrafts.length}{expansionCopy.text(" unfinished capture session")}{expansionCopy.text(visibleDrafts.length === 1 ? "" : "s")}{expansionCopy.text(".")}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Resume restores the template, assignments, notes and file details. Browsers cannot restore file contents, so you re-attach the files before Review & Sign.")}</p>
            </div>

            <div className="capture-resume-banner-actions">
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="capture-drafts-trigger"
                onClick={() => setResumeOpen(true)}
              >{expansionCopy.text("Drafts (")}{visibleDrafts.length}{expansionCopy.text(")")}</button>
            </div>

            {resumeOpen ? (
              <div
                className="capture-drafts-modal-backdrop"
                onClick={() => setResumeOpen(false)}
              >
                <div
                  className="capture-drafts-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-label={expansionCopy.text("Unfinished capture drafts")}
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="capture-drafts-modal-header">
                    <div>
                      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Unfinished capture drafts")}</strong>
                      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Resume draft metadata, then re-attach files before Review & Sign.")}</p>
                    </div>

                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" onClick={() => setResumeOpen(false)}>{expansionCopy.text("Close")}</button>
                  </div>

                  <div className="capture-drafts-modal-list">
                    {visibleDrafts.map((draft) => (
                      <div key={draft.id} className="capture-drafts-modal-item">
                        <div className="capture-drafts-modal-meta">
                          <strong>{draft.templateName ?? expansionCopy.text("Untitled draft")}</strong>
                          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
                            {draft.itemCount}{expansionCopy.text(" staged ")}{expansionCopy.plural("item", draft.itemCount === 1)}
                            {expansionCopy.text(draft.planMode ? ` • ${draft.planMode}` : "")}
                            {expansionCopy.text(draft.expiresAtUtc
                              ? ` • Expires ${formatUserDateTime(draft.expiresAtUtc)}`
                              : "")}
                          </span>
                        </div>

                        <div className="capture-drafts-modal-actions">
                          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                            type="button"
                            className="capture-bulk-button"
                            onClick={async () => {
                              const detail = await draftList.fetchDetail(draft.id);

                              if (!detail) {
                                addToast("Draft could not be restored.", "error");
                                return;
                              }

                              // F-04 — continue THIS draft (and the record it
                              // reserved), not a new one.
                              draftPersistence.adoptDraft(draft.id);
                              void draftList.refresh();
                              setResumeDraftId(draft.id);
                              setResumeDraftDetail(detail);
                              setResumeMetadataApplied(false);
                              setResumeOpen(false);
                              setReattachDismissed(false);
                              // No success toast here: nothing has been applied yet. The effect that
                              // applies the draft announces it once it actually has.
                            }}
                          >{expansionCopy.text("Resume")}</button>

                          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                            type="button"
                            className="capture-bulk-button capture-draft-delete-button"
                            onClick={async () => {
                              // B4-F-307 — deleting the adopted draft resets this page to a
                              // new draft (the next save creates one) instead of PATCHing a
                              // deleted draft into "Session finalized"; a failure is said.
                              try {
                                if (draft.id === draftPersistence.draftId) {
                                  await draftPersistence.discardDraft();
                                  setResumeDraftId(null);
                                  setResumeDraftDetail(null);
                                  await draftList.refresh();
                                } else {
                                  await draftList.discard(draft.id);
                                }
                              } catch (err) {
                                addToast(toSafeUserError(err, { message: "The draft could not be deleted. Try again." }).message, "error");
                              }
                            }}
                          >{expansionCopy.text("Delete")}</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            <input type="hidden" name="resumed-draft" value={resumeDraftId ?? ""} />
          </div>
        ) : null}

        <section className="capture-enterprise-grid">
          <div className="capture-enterprise-card capture-main-panel">
            {/* What the resumed draft restored, and what it could not.
                It sits directly above the one ingestion surface, because
                re-attaching is the action it asks for. Hidden once material
                is staged. */}
            {expansionCopy.text(resumeDraftDetail &&
            !reattachDismissed &&
            sessionItems.length === 0 ? (
              <CaptureDraftReattachNotice
                detail={resumeDraftDetail}
                plan={captureDisplayPlan(selectedCollectionPlan, expansionCopy.locale)}
                onDismiss={() => setReattachDismissed(true)}
              />
            ) : null)}

            {/* F-12 — what the account projection already says the creation
                and storage gates will decide, before any upload. */}
            <CaptureAllowanceNotice notices={allowanceNotices} />

            {/* ADD EVIDENCE — the first panel in the working column, and the
                one place material enters the session. */}
            <CaptureDropzone
              busy={busy}
              itemCount={sessionItems.length}
              onOpenFilePicker={openFilePicker}
              onOpenFolderPicker={folderPickerAvailable ? openFolderPicker : undefined}
              onOpenCamera={openCamera}
              onOpenAudioRecorder={openAudioRecorder}
              onStartScreenRecording={
                screenRecorder.state === "unsupported"
                  ? undefined
                  : () => {
                      // Directly from the click: the browser's chooser needs
                      // this user gesture. No intermediate card.
                      setError(null);
                      void screenRecorder.start();
                    }
              }
              screenRecordingActive={screenCardVisible && !(screenRecorder.state === "idle")}
              onDropFiles={async (event) => {
                event.preventDefault();

                try {
                  const files = await filesFromDataTransfer(event.dataTransfer);
                  await handleDroppedFiles(files);
                } catch (err) {
                  logCaptureClientError("web_capture_drop_files_or_folder", err, {});
                  setError(describeDropFailure(err));
                }
              }}
            />
            {expansionCopy.text(!online ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-offline-notice" role="alert" data-capture-offline>{expansionCopy.text("You are offline. Staged materials stay on this page; adding a recording and Review & Sign need a connection and will not start until it returns.")}</p>
            ) : null)}
            {expansionCopy.text(screenCardVisible ? (
              <CaptureScreenRecorderCard
                state={screenRecorder.state}
                error={screenRecorder.error}
                facts={screenRecorder.facts}
                hasRecording={screenRecorder.recording !== null}
                elapsedMs={screenRecorder.elapsedMs}
                disabled={busy}
                offline={!online}
                onStart={() => void screenRecorder.start()}
                onPause={screenRecorder.pause}
                onResume={screenRecorder.resume}
                onStop={screenRecorder.stop}
                onDiscard={screenRecorder.discard}
                onAdd={() => void screenRecorder.addToSession()}
                onClose={() => {
                  if (screenRecorder.state === "idle") screenRecorder.dismissError();
                  else screenRecorder.discard();
                }}
              />
            ) : null)}
            {expansionCopy.text(audioRecorderOpen ? (
              <div className="capture-audio-card">
                <div className="capture-panel-heading">
                  <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Audio Recorder")}</strong>

                  {expansionCopy.text(audioRecorderState !== "recording" ? (
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      className="capture-audio-close-button"
                      onClick={resetAudioRecorderState}
                      aria-label={expansionCopy.text("Close audio recorder")}
                    >{expansionCopy.text("×")}</button>
                  ) : null)}
                </div>

                {expansionCopy.text(audioPreviewUrl ? (
                  <audio controls preload="metadata" src={audioPreviewUrl}>{expansionCopy.text("Your browser could not play this audio preview.")}</audio>
                ) : null)}

                {expansionCopy.text(audioRecorderError ? (
                  <div className="capture-quality-danger">
                    {expansionCopy.text(audioRecorderError)}
                  </div>
                ) : null)}

                <div className="capture-audio-actions">
                  <Button
                    onClick={startAudioRecording}
                    disabled={busy || audioRecorderState === "recording"}
                    className="capture-audio-start-button"
                  >{expansionCopy.text("Start Recording")}</Button>

                  <Button
                    variant="secondary"
                    onClick={stopAudioRecording}
                    disabled={audioRecorderState !== "recording"}
                  >{expansionCopy.text("Stop")}</Button>

                  <Button
                    variant="secondary"
                    onClick={discardAudioRecording}
                    disabled={
                      audioRecorderState === "recording" ||
                      audioRecorderState === "uploading"
                    }
                  >{expansionCopy.text("Discard")}</Button>

                  <Button
                    onClick={addAudioRecordingToSession}
                    disabled={audioRecorderState !== "preview_ready"}
                  >{expansionCopy.text("Add to Session")}</Button>
                </div>
              </div>
            ) : null)}

            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="capture-staged-anchor" tabIndex={-1} className="capture-visually-hidden">{expansionCopy.text("Staged evidence")}</span>
            <CaptureMaterialsList
              items={sessionItems}
              plan={captureDisplayPlan(selectedCollectionPlan, expansionCopy.locale)}
              planMode={planMode}
              busy={busy}
              totalBytes={totalStagedBytes}
              draftLabel={draftLabel}
              draftTitle={draftTitle}
              openAssignmentId={openMaterialDropdownId}
              setOpenAssignmentId={setOpenMaterialDropdownId}
              expandedId={expandedMaterialId}
              setExpandedId={setExpandedMaterialId}
              onUpdateItem={updateSessionItem}
              onRemoveItem={removeSessionItem}
              onClearAssignments={() => {
                setSessionItems((prev) =>
                  prev.map((item) => ({ ...item, checklistStepId: null }))
                );
              }}
              onRemovePending={() => {
                sessionItems
                  .filter((item) => !item.uploading && item.uploadProgress < 100)
                  .forEach((item) => removeSessionItem(item.id));
              }}
            />

            <CaptureRequirements
              selectedCollectionPlan={captureDisplayPlan(selectedCollectionPlan, expansionCopy.locale)}
              planMode={planMode}
              busy={busy}
              checklistStepItemMap={checklistStepItemMap}
              sessionReadiness={sessionReadiness}
              formatEvidenceTypeLabel={formatEvidenceTypeLabel}
              onAddForStep={() => openFilePicker()}
              onAssignForStep={assignForStep}
            />

            {/* THE END OF THE FLOW. "Can I proceed?" sits immediately above the
                control that answers it, and on small screens the pair stays
                in reach at the bottom of the viewport. Same `canFinalize` and
                `busy` the button reads. */}
            <div
              className="capture-finish"
              data-capture-finish={sessionItems.length > 0 ? "active" : "empty"}
            >
              <CaptureFinalReadiness
                readiness={sessionReadiness}
                busy={busy}
                onAddFirst={openFilePicker}
                onResolve={() => {
                  const first = sessionReadiness.blockers[0];
                  if (first) selectIssue(first);
                }}
              />

              <CaptureBottomBar
                busy={busy}
                progress={progress}
                sessionStatus={sessionStatus}
                finishDisabled={finishDisabled}
                canClearSession={sessionItems.length > 0}
                onReset={() => setClearConfirmOpen(true)}
                onFinalize={() => {
                  setReviewAcceptsLocationFailure(false);
                  setReviewOpen(true);
                }}
              />
            </div>

            {/* SECONDARY DETAIL, ON DEMAND. Session activity, the capture help,
                the trust statements, the quality guidance and the browser
                extension explanation all inform; none is the next action. */}
            <section className="capture-more" aria-label={expansionCopy.text("More about this session")}>
              {/* Session activity, collapsed. `sessionTimeline` is already in
                  state, so opening this fetches nothing. */}
              <CaptureActivityDisclosure events={sessionTimeline} />

              <details className="capture-more__guide" data-capture-guidance>
                <summary>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Help and guidance")}</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </summary>
                <ContextualHelp
                  surface="capture"
                  stateNotes={
                    sessionItems.length === 0
                      ? [
                          "No materials staged yet — start with Add files, a recording, or a folder.",
                        ]
                      : undefined
                  }
                />
                <CaptureTrustStrip />
                <CaptureReadinessPanel items={sessionItems} scopeKey={guidanceScopeKey} />
                {expansionCopy.text(sessionItems.length > 0 ? (
                  <CaptureSuggestionsPanel
                    readiness={computeCaptureReadiness({
                      items: sessionItems,
                    })}
                    onActionClick={onSuggestionAction}
                    scopeKey={guidanceScopeKey}
                  />
                ) : null)}
                <CaptureDirectWebCaptureCard />
                {/* The extension channel while it is not installable: kept
                    distinct from screen recording, never above the sources. */}
                <CaptureDirectWebCaptureNote />
              </details>
            </section>
          </div>

          <CaptureSessionPanel
            busy={busy}
            error={error}
            locationPermissionDenied={locationPermissionDenied}
            sessionItems={sessionItems}
            sessionStatus={sessionStatus}
            currentSessionId={currentSessionId}
            selectedCollectionPlan={captureDisplayPlan(selectedCollectionPlan, expansionCopy.locale)}
            totalStagedBytes={totalStagedBytes}
            internalNotes={internalNotes}
            setInternalNotes={setInternalNotes}
            aiPanelOpen={aiPanelOpen}
            setAiPanelOpen={setAiPanelOpen}
            captureAiSummary={captureAiSummary}
            sessionReadiness={sessionReadiness}
            useLocation={useLocation}
            planMode={planMode}
            requiredProgressPercent={requiredProgressPercent}
            formatFileSize={formatFileSize}
            onSelectIssue={selectIssue}
          />
        </section>

      </div>

      <CaptureReviewDialog
        open={reviewOpen && !busy}
        busy={busy}
        items={sessionItems}
        plan={captureDisplayPlan(selectedCollectionPlan, expansionCopy.locale)}
        planMode={planMode}
        workspaceName={workspaceName}
        locationLabel={locationLabel}
        hasPrivateNote={internalNotes.trim().length > 0}
        warnings={sessionReadiness.warnings}
        totalBytes={totalStagedBytes}
        onCancel={() => {
          setReviewOpen(false);
          setReviewAcceptsLocationFailure(false);
        }}
        onConfirm={() => {
          setReviewOpen(false);
          const acceptLocationFailure = reviewAcceptsLocationFailure;
          setReviewAcceptsLocationFailure(false);
          if (finishDisabled) return;
          void (acceptLocationFailure ? finalizeWithoutLocation() : finalizeSession());
        }}
      />

      {/* F-P1-07 — the discard confirmation keeps keyboard focus (CaptureClearConfirmDialog). */}
      <CaptureClearConfirmDialog
        open={clearConfirmOpen}
        reservedRecord={reservedEvidenceId ? (draftPersistence.draftId ? "released" : "expires") : null}
        onKeep={() => setClearConfirmOpen(false)}
        onClear={() => {
          setClearConfirmOpen(false);
          resetCaptureState();
        }}
      />

      <CaptureCameraOverlay
        cameraOpen={cameraOpen}
        flashEnabled={flashEnabled}
        cameraMode={cameraMode}
        isRecording={isRecording}
        recordingSeconds={recordingSeconds}
        facingMode={facingMode}
        busy={busy}
        cameraStarting={cameraStarting}
        cameraError={cameraError}
        sessionItemsCount={sessionItems.length}
        videoPreviewRef={videoPreviewRef}
        closeCamera={closeCamera}
        handleToggleFlash={handleToggleFlash}
        handleFlipCamera={handleFlipCamera}
        capturePhotoFromCamera={capturePhotoFromCamera}
        startVideoRecording={startVideoRecording}
        stopVideoRecording={stopVideoRecording}
        formatRecordingTime={formatRecordingTime}
      />
    </PageShell>
  );
}
