import { useMobileCopy } from "../../src/mobile-copy";
import {
  AppState,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { theme } from "../../src/theme/theme";
import { nativeErrorAction, toSafeUserError } from "../../src/errors/safe-error";
import {
  mixedOriginPrompt,
  resolveDraftAcquisition,
  wouldMixOrigins,
  type MixedOriginPrompt,
} from "../../src/capture/screen-acquisition";
import {
  ProovraScreen,
  ProovraCard,
  ProovraText,
  ProovraButton,
  ProovraBadge,
  ProovraEmptyState,
  ProovraSheet,
  ProovraConfirmSheet,
} from "../../src/ui";
import { useToast } from "../../src/toast-context";
import { formatUserDateTime } from "../../src/lib/date";
import {
  CaptureReadinessPanel,
  CaptureSuggestionsPanel,
  useIntakeTemplates,
} from "../../src/ui/capture-plan-sections";
import {
  CaptureIntakeStructure,
  CaptureRequirements,
  CaptureTemplatePicker,
} from "../../src/ui/capture-requirements";
import { CaptureDraftReattachNotice, CaptureDraftsBanner } from "../../src/ui/capture-drafts";
import { CaptureTrustStatements } from "../../src/ui/capture-intro";
import {
  CaptureFinalReadiness,
  CaptureMaterialsBoard,
  type DraftSaveState,
} from "../../src/ui/capture-materials";
import { CaptureAiReview } from "../../src/ui/capture-ai-review";
import { CaptureSessionStatus } from "../../src/ui/capture-session-status";
import { CaptureActivityDisclosure } from "../../src/ui/capture-activity";
import {
  appendCaptureActivity,
  FINALIZATION_STARTED,
  LOCATION_RECORDED,
  LOCATION_UNAVAILABLE,
  removedActivity,
  stagedActivity,
  type CaptureActivityEvent,
  type CaptureActivityInput,
} from "../../src/product/capture-activity";
import {
  DEFAULT_TEMPLATE_ID,
  formatCaptureFileSize,
  assignRequiredStep,
  buildSessionReadiness,
  computeCaptureReadiness,
  formatCaptureSessionId,
  type CapturePlanMode,
  type CollectionPlanTemplate,
  type PlannedItem,
} from "../../src/product/capture-plan";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { apiFetch, getAuthToken } from "../../src/api";
import { DEFAULT_CAPTURE_RETRY, isRecordSealed, isSessionGone } from "../../src/capture/capture-retry";

import { deleteCaptureFiles, sweepUploadCopies } from "../../src/capture/capture-files";
import { releaseDirectSessionOrKeep, releaseStaleCaptureRecord } from "../../src/capture/stale-capture-release";
import { clearSessionConsequence } from "../../src/capture/clear-session-copy";
import {
  VIDEO_WITHOUT_AUDIO_NOTICE,
  VIDEO_WITHOUT_AUDIO_TOAST,
  videoAudioClientSignals,
  videoAudioModeFor,
  type VideoAudioMode,
} from "../../src/capture/video-audio";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { useFocusEffect, useRouter } from "expo-router";
import {
  CameraView,
  useCameraPermissions,
  useMicrophonePermissions
} from "expo-camera";
import {
  completeAcquisition,
  openDirectCaptureSession,
  reserveDirectCaptureEvidenceForDraft,
  discardDirectCaptureSession,
  uploadDirectCaptureItemAllocated,
  type DirectCaptureItemSource,
  type DirectCaptureSession,
} from "../../src/direct-capture";
import {
  acquireDeviceLocation,
  acquireLocationWithChoice,
  carriedLocationStatus,
  locationOutcomeMessage,
  parseCarriedLocation,
  reservationLocationFields,
  LOCATION_CANNOT_BE_ADDED_LATER,
  type CarriedLocation,
} from "../../src/capture/device-location";
import {
  forgetLinkedRecord,
  newLinkGroupId,
  recordSealedAndLink,
  registerLinkedRecord,
} from "../../src/capture/capture-links";
import { sealedTimestampNotice } from "../../src/capture/completion-notice";
import { isScreenAcquisitionMode, screenAcquisitionLabel } from "../../src/capture/screen-acquisition";
import {
  openCaptureDraft,
  updateCaptureDraft,
  discardCaptureDraft,
  deriveBatchEvidenceType,
  listCaptureDrafts,
  primaryItem,
  reservedOriginalFileName,
  readCaptureDraft,
  type CaptureDraftDetail,
} from "../../src/capture/capture-draft";
import {
  WORKSPACE_UNCONFIRMED_MESSAGE,
  confirmedWorkspace,
  refreshPlatformContext,
  resolveWorkspace,
  usePlatformContext,
} from "../../src/product/platform-context";
import { projectSpaces, spaceNameFor } from "../../src/product/spaces";
import { CaptureDestination } from "../../src/ui/capture-destination";
import { useAuth } from "../../src/auth-context";
// UC-0 — every item goes through ONE server-issued direct-capture session
// (src/direct-capture.ts): the record is reserved by the session, each file's
// digest is declared to it, the bytes go to storage, and the server re-hashes
// and seals. The former second, base64 "trust ingest" upload is gone.
// PHASE 10 CLOSURE FIX 3 (2026-07-23) — no-Personal client gate. The
// citizen-capture app has no workspace switcher/alternative target, so a
// disallowed Personal Space blocks capture outright (never a silent
// Personal fallback) with a bounded explanation.
import { usePersonalSpaceAllowed } from "../../src/usePersonalSpaceAllowed";
import { setCaptureActive } from "../../src/capture/active-capture";
import { elapsedSinceMs, monotonicNowMs } from "../../src/capture/monotonic-clock";
import type { ScreenAcquisitionMode } from "../../src/capture/screen-acquisition";
import { captureReportWaitStep, REPORT_STATUS_UNREADABLE_MESSAGE } from "../../src/product/evidence-record";
import {
  saveCaptureSession,
  loadCaptureSessions,
  clearCaptureSession,
  captureRecordKey,
  isSessionResumable,
  isLocalOnlyRecord,
  LOCAL_RECORD_PREFIX,
  type PersistedCaptureSession,
  type PersistedCaptureWorkspace,
} from "../../src/capture/capture-session-store";
import {
  PERSONAL_SPACE_UNAVAILABLE_MESSAGE,
  PERSONAL_SPACE_UNAVAILABLE_TITLE,
  shouldBlockMobileCapture,
} from "../../src/personal-space";

// UC-0 — the former chips ("Signed at source", "Device trust verified") are
// gone: device attestation is never verified by the server, and an item is
// only preserved once the session completes.

type CaptureKind = "PHOTO" | "VIDEO" | "AUDIO" | "DOCUMENT";

const CAPTURE_TYPES: CaptureKind[] = ["PHOTO", "VIDEO", "AUDIO", "DOCUMENT"];

type CapturedItem = {
  id: string;
  uri: string;
  mimeType: string;
  durationMs?: number;
  sizeBytes?: number;
  originalFilename?: string;
  partIndex: number;
  /** Where the app took the item from — client-reported, recorded as such. */
  source: DirectCaptureItemSource;
  uploadProgress: number;
  uploading: boolean;
  uploaded: boolean;
  error?: string | null;
  /*
   * THE PLAN FIELDS.
   *
   * Readiness reads checklistStepId, role, privateNote, sourceLabel and the
   * location signal, and every one of them is something the operator sets. A
   * template without these on the staged items is a list of headings.
   */
  checklistStepId?: string | null;
  role?: string | null;
  privateNote?: string | null;
  itemSourceLabel?: string | null;
  /**
   * The operator's "Source (optional)" words (web capture/page.tsx:1332),
   * sent as EvidencePart.sourceLabel at finalize. Distinct from
   * `itemSourceLabel`, which carries the acquisition ORIGIN the mixed-origin
   * guard reads — free text there would defeat that guard.
   */
  sourceNote?: string | null;
  locationIncluded?: boolean;
  /** F-P1-09 — false for a camera clip recorded muted after a microphone denial. */
  audioRecorded?: boolean;
};

/** One item about to be staged (camera, picker, recorder). */
type StagedItemInput = {
  uri: string;
  mimeType: string;
  durationMs?: number;
  sizeBytes?: number;
  originalFilename?: string;
  source: DirectCaptureItemSource;
  audioRecorded?: boolean;
};

/**
 * Free audit F-06 — said when an item was staged but its capture session (the
 * server draft) could not be opened. The item is NOT lost; Finish & Sign does
 * not need the draft.
 */
const DRAFT_OPEN_FAILED_MESSAGE =
  "Your item is kept on this device, but the capture session could not be started yet. Tap Retry, or keep capturing and finish as usual.";

/** The acquisition origin an item carries for the mixed-origin guard. */
function originOf(acquisitionMode: string | null | undefined): string | null {
  // A screen acquisition's items carry its MODE; an ordinary item carries none
  // (the guard reads "no screen mode" as the mobile app's own capture).
  return acquisitionMode && isScreenAcquisitionMode(acquisitionMode) ? acquisitionMode : null;
}

export default function CaptureScreen() {
  const mobileCopy = useMobileCopy();
  const { addToast } = useToast();
  const router = useRouter();

  const [activeIndex, setActiveIndex] = useState(0);
  const activeType = CAPTURE_TYPES[activeIndex];

  // PHASE 10 CLOSURE FIX 3 — client-hiding hint only; the server
  // independently rejects any personal-scope mutation regardless. The
  // blocked decision also depends on whether a local capture session is
  // active (see isSessionActive + shouldBlockMobileCapture below), so the
  // final `personalSpaceBlocked` is computed after that flag is known.
  const personalSpace = usePersonalSpaceAllowed();
  const platform = usePlatformContext();
  // UC-AND-006 — the durable capture record is per user: read it once the
  // signed-in user is known (a mount during boot re-runs when they are).
  const captureOwnerId = useAuth().user?.id ?? null;
  // The active workspace, or that it is not known. Null is never read as Personal.
  const workspace = resolveWorkspace(platform);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  // The workspace this session files into, fixed when it opens: a switch made
  // afterwards does not move staged work, and the screen says which one it is.
  const destinationRef = useRef<PersistedCaptureWorkspace | null>(null);
  const [destination, setDestination] = useState<PersistedCaptureWorkspace | null>(null);
  const bindDestination = useCallback((next: PersistedCaptureWorkspace | null) => {
    destinationRef.current = next;
    setDestination(next);
  }, []);
  const envelopeRef = useRef(platform.envelope);
  envelopeRef.current = platform.envelope;
  /** A resumed draft keeps its own workspace, whichever one is active now. */
  const draftDestination = useCallback((detail: CaptureDraftDetail): PersistedCaptureWorkspace | null => {
    if (detail.teamId === undefined) return null;
    return { teamId: detail.teamId, name: spaceNameFor(projectSpaces(envelopeRef.current), detail.teamId) };
  }, []);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [useLocation, setUseLocation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showSettingsLink, setShowSettingsLink] = useState(false);

  const [error, setError] = useState<string | null>(null);
  /**
   * The next step offered beside an error — a plan refusal's "View plans", or
   * "Retry" for a capture session that could not be started. Keyed to the
   * sentence it belongs to, so a later, different error never shows it.
   */
  const [errorAction, setErrorAction] = useState<{ forMessage: string; label: string; onPress: () => void } | null>(null);
  const [info, setInfo] = useState<string | null>(null);


  const [sessionEvidenceId, setSessionEvidenceId] = useState<string | null>(null);
  const [sessionItems, setSessionItems] = useState<CapturedItem[]>([]);
  const [sessionCreatingEvidence, setSessionCreatingEvidence] = useState(false);
  const [sessionCompletingEvidence, setSessionCompletingEvidence] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [discarding, setDiscarding] = useState(false);

  // The collection plan. The catalogue is the SERVER's; nothing is seeded here.
  const templates = useIntakeTemplates();
  const [template, setTemplate] = useState<CollectionPlanTemplate | null>(null);
  const templateRef = useRef<CollectionPlanTemplate | null>(null);
  /** The operator chose (or un-chose) a plan, or a resume named one: no default applies. */
  const planChosenRef = useRef(false);
  /** A plan id a resumed draft named, applied once the catalogue has loaded. */
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(null);
  // Web "Intake structure": Guided (CHECKLIST_REQUIRED) or Flexible.
  const [planMode, setPlanMode] = useState<CapturePlanMode>("FLEXIBLE");
  const planModeRef = useRef<CapturePlanMode>("FLEXIBLE");
  planModeRef.current = planMode;
  const useLocationRef = useRef(false);
  useLocationRef.current = useLocation;
  const [locationDenied, setLocationDenied] = useState(false);
  /** What the device said when the toggle was turned on (stated at once, never silent). */
  const [locationCheck, setLocationCheck] = useState<string | null>(null);
  /**
   * The location a SCREEN record carries from the start of its recording.
   * Read-only here: it was acquired before the recording began, and nothing
   * acquired now may stand in for it.
   */
  const carriedLocationRef = useRef<CarriedLocation | null>(null);
  const [carriedLocation, setCarriedLocation] = useState<CarriedLocation | null>(null);
  /** Records captured together as separate evidence share a link group. */
  const linkGroupRef = useRef<string | null>(null);
  /** An item that would mix origins, awaiting "add as a separate linked record". */
  const [linkOffer, setLinkOffer] = useState<
    | { kind: "item"; input: StagedItemInput }
    | { kind: "screen"; route: ScreenSourceRoute }
    | null
  >(null);
  const [draftSaveState, setDraftSaveState] = useState<DraftSaveState>("idle");
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  // Setup (template, mode, location) opens in place from the summary card.
  const [setupOpen, setSetupOpen] = useState(false);
  // Finish & Sign opens the review sheet; its confirm calls completeSession.
  const [reviewOpen, setReviewOpen] = useState(false);
  const [guidanceOpen, setGuidanceOpen] = useState(false);
  // A requirement's "Assign a file" opens that item's assignment sheet.
  const [assignRequestId, setAssignRequestId] = useState<string | null>(null);
  const clearAssignRequest = useCallback(() => setAssignRequestId(null), []);
  // Web "Unfinished capture sessions" (useCaptureDraftList): the server DRAFTs.
  const [serverDrafts, setServerDrafts] = useState<CaptureDraftDetail[]>([]);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [draftBusyId, setDraftBusyId] = useState<string | null>(null);
  const [resumedDraft, setResumedDraft] = useState<CaptureDraftDetail | null>(null);
  const [reattachDismissed, setReattachDismissed] = useState(false);

  const selectTemplate = useCallback((t: CollectionPlanTemplate | null) => {
    planChosenRef.current = true;
    setTemplate(t);
  }, []);

  // The web opens on its canonical default plan (general-evidence-record) and
  // always has one; the default applies only until the operator chooses.
  useEffect(() => {
    if (!templates) return;
    if (pendingTemplateId) {
      setTemplate(templates.find((t) => t.id === pendingTemplateId) ?? null);
      setPendingTemplateId(null);
      return;
    }
    if (planChosenRef.current) return;
    const fallback = templates.find((t) => t.id === DEFAULT_TEMPLATE_ID);
    if (fallback) setTemplate(fallback);
  }, [templates, pendingTemplateId]);

  /**
   * The staged session, in the shape the plan reads.
   *
   * `useLocation` is the session-wide switch this screen already owns, so it
   * IS the location signal for every item — not a per-item guess.
   */
  useEffect(() => {
    templateRef.current = template;
  }, [template]);

  const plannedItems: PlannedItem[] = sessionItems.map((i) => ({
    checklistStepId: i.checklistStepId ?? null,
    role: i.role ?? null,
    privateNote: i.privateNote ?? null,
    sourceLabel: i.itemSourceLabel ?? null,
    locationIncluded: useLocation,
    // The device has no duplicate check at capture time, and a null here says
    // "not checked" rather than "no duplicates" — the criterion is satisfied
    // because nothing is FLAGGED, which is the same reading the web uses.
    duplicateStatus: null,
  }));

  // T-14 — the web session readiness; its blockers gate Finish exactly as the web's finishDisabled.
  const sessionReadiness = buildSessionReadiness({
    items: sessionItems.map((i) => ({ id: i.id, mimeType: i.mimeType, checklistStepId: i.checklistStepId ?? null })),
    plan: template,
    useLocation,
    planMode,
  });
  const captureReadiness = computeCaptureReadiness(plannedItems);
  const stepItemCounts: Record<string, number> = {};
  for (const i of sessionItems) {
    if (i.checklistStepId) stepItemCounts[i.checklistStepId] = (stepItemCounts[i.checklistStepId] ?? 0) + 1;
  }
  // A plan change drops mappings to steps the new plan does not have (web capture/page.tsx:296).
  useEffect(() => {
    const valid = new Set(template?.steps.map((s) => s.id) ?? []);
    const cur = sessionItemsRef.current;
    if (cur.some((i) => i.checklistStepId && !valid.has(i.checklistStepId))) {
      const next = cur.map((i) => (i.checklistStepId && !valid.has(i.checklistStepId) ? { ...i, checklistStepId: null } : i));
      sessionItemsRef.current = next;
      setSessionItems(next);
    }
  }, [template]);
  // The web labels a session by the local date it started; it starts with the first staged item.
  const [sessionStartedAt, setSessionStartedAt] = useState<Date | null>(null);
  useEffect(() => {
    if (sessionItems.length === 0) setSessionStartedAt(null);
    else setSessionStartedAt((prev) => prev ?? new Date());
  }, [sessionItems.length]);
  // T-14 — the session's local activity log (web CaptureActivityDisclosure). A new session starts a new log.
  const [activity, setActivity] = useState<CaptureActivityEvent[]>([]);
  const recordActivity = useCallback((input: CaptureActivityInput) => setActivity((prev) => appendCaptureActivity(prev, input)), []);
  useEffect(() => {
    if (sessionItems.length === 0) setActivity([]);
  }, [sessionItems.length]);

  /*
   * Through the REF as well as state. `persistSession` and Finish both read
   * `sessionItemsRef`; updating only state meant a role, note or mapping set
   * here never reached the draft PATCH or the part created at finalize.
   */
  const applyPlan = useCallback(
    (itemId: string, patch: Partial<CapturedItem>) => {
      const next = sessionItemsRef.current.map((i) => (i.id === itemId ? { ...i, ...patch } : i));
      sessionItemsRef.current = next;
      setSessionItems(next);
    },
    [],
  );
  /** The canonical /v1/capture/sessions DRAFT id — the session, before commit. */
  /*
   * WRITE-ONLY STATE, retired.
   *
   * `draftId` was set in four places and read in none: every reader goes
   * through `draftIdRef`, which is what the callbacks need. A state variable
   * nothing reads is a re-render on every draft transition for no effect, and
   * the next person to touch this file has to prove it is dead before moving
   * anything. Both the state and its four writes are gone.
   */

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const audioStartedAtRef = useRef<number | null>(null);
  /**
   * True only between `record()` and `stop()`. Read by the blur handler so it
   * can stop the recorder WITHOUT touching the native object to ask — see the
   * lifecycle note on the blur effect below.
   */
  const recorderLiveRef = useRef(false);

  const cameraRef = useRef<CameraView | null>(null);
  const sessionEvidenceIdRef = useRef<string | null>(null);
  const captureSessionRef = useRef<DirectCaptureSession | null>(null);
  /**
   * C-09 — the clientAttemptId of the open that produced captureSessionRef's
   * session (and the workspace it was for). Reused only to re-open a session
   * whose reservation answer never arrived, so the server replays it.
   */
  const captureAttemptRef = useRef<{ id: string; teamId: string | null } | null>(null);
  const draftIdRef = useRef<string | null>(null);
  /**
   * PRO-NB-02 — the device-only identity of a session staged before any draft
   * or direct session existed (offline, refused, workspace unresolved), so its
   * items are persisted and offered after a restart. Dropped once a draft or
   * session exists (the record moves to that identity).
   */
  const localRecordIdRef = useRef<string | null>(null);
  /** PRO-NB-09 — the reservation bound this Finish's draft (the seal finalizes it). */
  const draftBoundRef = useRef(false);
  /**
   * What acquired the live session, when a screen engine did.
   *
   * Null for an ordinary phone capture. It decides which completion route
   * Finish & Sign calls, and it arrives either from the screen surface that
   * staged the session or from the durable record on resume — never from a
   * guess about the items.
   */
  const acquisitionRef = useRef<{ mode: ScreenAcquisitionMode; manifestJson: string } | null>(null);
  /**
   * The explanation shown when two acquisition origins meet in one draft.
   *
   * Held in state rather than thrown, because the answer is a product
   * statement with an action, not a failure: nothing has gone wrong, and
   * nothing staged is lost.
   */
  const [mixedOrigin, setMixedOrigin] = useState<MixedOriginPrompt | null>(null);
  const sessionItemsRef = useRef<CapturedItem[]>([]);
  const activeTypeRef = useRef<CaptureKind>(activeType);
  activeTypeRef.current = activeType;

  // M5 — an interrupted session recovered from durable storage awaiting the
  // operator's Resume/Discard choice (null once decided).
  // EVERY pending record of this user (one per session), each with its own
  // Resume / Discard. A second recording never replaces the first.
  const [pendingRecords, setPendingRecords] = useState<PersistedCaptureSession[]>([]);
  const [staleRecovered, setStaleRecovered] = useState(false);
  const [resumingKey, setResumingKey] = useState<string | null>(null);
  const resuming = resumingKey !== null;

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission, getMicPermission] = useMicrophonePermissions();
  // F-P1-09 — the microphone answer decides whether the next clip has sound.
  const [videoAudioMode, setVideoAudioMode] = useState<VideoAudioMode>("WITH_AUDIO");
  const videoAudioModeRef = useRef<VideoAudioMode>("WITH_AUDIO");
  videoAudioModeRef.current = videoAudioMode;
  // The mode the clip being recorded STARTED in (null when not recording): the
  // camera's mute is locked to it, so nothing can unmute a clip mid-recording.
  const [clipMuted, setClipMuted] = useState<boolean | null>(null);

  const isSessionActive = Boolean(sessionEvidenceId) || sessionItems.length > 0;

  // PHASE 10 CLOSURE FIX 3 — behavior E. Only block a FRESH capture surface;
  // never yank an in-progress local draft off the screen when the policy
  // flips to disallowed mid-session (the operator keeps their staged items
  // to finish or discard; the server independently blocks a disallowed
  // finalize). No workspace switch exists on mobile, so there is nothing to
  // silently switch to.
  const personalSpaceBlocked = shouldBlockMobileCapture({
    loading: personalSpace.loading,
    allowed: personalSpace.allowed,
hasActiveDraft: isSessionActive || isRecording,
  });

  const setSessionState = useCallback((items: CapturedItem[]) => {
    sessionItemsRef.current = items;
    setSessionItems(items);
  }, []);

  /**
   * Persist the staged session in the TWO places it has to live.
   *
   * The canonical DRAFT is the durable record of the session — it survives a
   * reinstall and is what Discard deletes. But it cannot hold the local file
   * URIs, because the bytes are still only on this device; that is a genuine
   * platform concern, so the AsyncStorage record stays as the local half.
   *
   * This is not two sources of truth: the draft owns the SESSION, the local
   * record owns the on-device FILE LOCATIONS, and neither can answer the
   * other's question.
   *
   * Both writes are best-effort — a failed persist must never break live
   * capture.
   */
  const persistSession = useCallback((): Promise<void> => {
    const items = sessionItemsRef.current;
    const draft = draftIdRef.current;
    if (items.length === 0) return Promise.resolve();

    if (draft) {
      setDraftSaveState("saving");
      void updateCaptureDraft(draft, {
        items: items.map((it) => ({
          clientItemId: it.id,
          fileName: it.originalFilename ?? `${it.id}`,
          mimeType: it.mimeType,
          sizeBytes: it.sizeBytes ?? 0,
          durationMs: it.durationMs ?? null,
          sourceLabel: it.itemSourceLabel ?? it.source,
          uploadState: it.uploaded ? "uploaded" : "pending",
          // The operator's words about what this item IS and why it was
          // taken. The canonical item schema has always accepted them; the
          // native draft was not sending them, so they were lost at unmount
          // and the readiness had nothing to read.
          role: it.role ?? null,
          privateNote: it.privateNote ?? null,
          checklistStepId: it.checklistStepId ?? null,
        })),
        // null clears a plan the operator un-chose; undefined would leave a
        // stale one recorded on the session.
        templateId: templateRef.current?.id ?? null,
        planMode: planModeRef.current,
        useLocation: useLocationRef.current,
      })
        .then(() => setDraftSaveState("saved"))
        .catch(() => setDraftSaveState("error"));
    }

    const session = captureSessionRef.current;
    // PRO-NB-02 — "kept on this device" is true now: with neither a draft nor a
    // session yet, the record is persisted under a device-only id.
    let localId: string | null = null;
    if (!session && !draft) {
      localRecordIdRef.current ??= `${LOCAL_RECORD_PREFIX}${Crypto.randomUUID()}`;
      localId = localRecordIdRef.current;
    } else if (localRecordIdRef.current) {
      const superseded = localRecordIdRef.current;
      localRecordIdRef.current = null;
      void clearCaptureSession({ captureSessionId: superseded });
    }
    return saveCaptureSession({
      captureSessionId: session?.captureSessionId ?? draft ?? localId ?? "",
      expiresAtUtc: session?.expiresAtUtc ?? "",
      evidenceId: sessionEvidenceIdRef.current ?? draft ?? localId ?? "",
      draftId: draft,
      type: deriveBatchEvidenceType(items.map((i) => i.mimeType)),
      items: items.map((it) => ({
        id: it.id,
        uri: it.uri,
        mimeType: it.mimeType,
        partIndex: it.partIndex,
        originalFilename: it.originalFilename,
        source: it.source,
        sizeBytes: it.sizeBytes,
        durationMs: it.durationMs,
        uploaded: it.uploaded,
        itemSourceLabel: it.itemSourceLabel ?? null,
        ...(it.audioRecorded === false ? { audioRecorded: false } : {}),
        // PRO-NB-06 — the operator's Source note survives a restart.
        ...(it.sourceNote ? { sourceNote: it.sourceNote } : {}),
      })),
      // The acquisition is part of the record. Persisting without it wiped a
      // staged recording's manifest on the resume re-save, and after a restart
      // Finish sealed through /complete — refused MANIFEST_SEAL_ROUTE_REQUIRED.
      acquisition: acquisitionRef.current,
      location: carriedLocationRef.current ?? { useLocation: useLocationRef.current, outcome: null, recordedAtStart: false },
      linkGroupId: linkGroupRef.current,
      workspace: destinationRef.current,
    });
  }, []);


  // Report a live capture session so the deep-link gate can block unsafe
  // context switches during capture (canonical durability signal).
  useEffect(() => {
    setCaptureActive(isSessionActive || isRecording);
    return () => setCaptureActive(false);
  }, [isSessionActive, isRecording]);

  useEffect(() => {
    sessionEvidenceIdRef.current = sessionEvidenceId;
  }, [sessionEvidenceId]);

  // M5 — persist on every meaningful session change (items added/removed, upload
  // state advanced). Captures the latest per-item `uploaded` flags so a resumed
  // completion never re-uploads an item already sealed at storage.
  // The plan, mode and location choice are draft metadata too (web scheduleSave).
  useEffect(() => {
    if (isSessionActive) persistSession();
  }, [sessionItems, sessionEvidenceId, isSessionActive, persistSession, template, planMode, useLocation]);

  /** Is this persisted record the session live on this screen right now? */
  const isLiveRecord = useCallback((r: PersistedCaptureSession) => {
    const draft = draftIdRef.current;
    const live = captureSessionRef.current?.captureSessionId ?? null;
    const local = localRecordIdRef.current;
    return (!!draft && r.draftId === draft) || (!!live && r.captureSessionId === live) || (!!local && r.captureSessionId === local);
  }, []);

  // M5 — recover interrupted sessions, on mount AND whenever Capture regains
  // focus (a screen surface may have staged a new record meanwhile).
  // Resumable → offered with Resume / Discard; stale/expired → cleared and
  // stated (it can't be completed).
  const refreshPendingRecords = useCallback(async () => {
    if (!captureOwnerId) return;
    const all = await loadCaptureSessions();
    const offered: PersistedCaptureSession[] = [];
    let stale = 0;
    for (const r of all) {
      if (isLiveRecord(r)) continue;
      if (isSessionResumable(r)) offered.push(r);
      else {
        // B4-F-101 — release the server session (and its reserved record, one
        // of the Free slots) BEFORE the device forgets it; a release that
        // could not be answered keeps the record for the next visit.
        // PRO-NB-01 — only a record whose content is still on the DEVICE gets
        // here (a staged one is never stale by the device clock): once its
        // server session is released, its files stay offered as a device-only
        // record instead of being forgotten.
        const localItems = r.items.filter((it) => !it.uploaded);
        const outcome = await releaseStaleCaptureRecord(r, {
          discard: discardDirectCaptureSession,
          clear: async (key) => {
            await clearCaptureSession(key);
            if (localItems.length > 0) {
              const localId = `${LOCAL_RECORD_PREFIX}${Crypto.randomUUID()}`;
              const draftOnly = r.captureSessionId === r.evidenceId;
              await saveCaptureSession({
                captureSessionId: localId,
                expiresAtUtc: "",
                evidenceId: localId,
                type: r.type,
                items: localItems.map((it, i) => ({ ...it, partIndex: i, uploaded: false })),
                acquisition: null,
                draftId: r.draftId ?? (draftOnly && !isLocalOnlyRecord(r) ? r.captureSessionId : null),
                location: r.location ?? null,
                linkGroupId: r.linkGroupId ?? null,
                workspace: r.workspace ?? null,
              });
            }
          },
        });
        if (outcome !== "kept" && localItems.length === 0) stale += 1;
      }
    }
    if (stale > 0) setStaleRecovered(true);
    setPendingRecords(offered);
  }, [captureOwnerId, isLiveRecord]);
  useFocusEffect(
    useCallback(() => {
      void refreshPendingRecords();
      return undefined;
    }, [refreshPendingRecords]),
  );

  const resumeSession = useCallback(
    async (persisted: PersistedCaptureSession) => {
      setResumingKey(captureRecordKey(persisted));
      try {
        // A not-yet-uploaded item whose local file is gone (cache cleared) cannot
        // be resumed — drop it honestly. Already-uploaded parts live server-side,
        // so they keep their partIndex and are preserved regardless of the file.
        const kept: CapturedItem[] = [];
        for (const it of persisted.items) {
          if (!it.uploaded) {
            const info = await FileSystem.getInfoAsync(it.uri);
            if (!info.exists) continue;
          }
          kept.push({
            id: it.id,
            uri: it.uri,
            mimeType: it.mimeType,
            durationMs: it.durationMs,
            sizeBytes: it.sizeBytes,
            originalFilename: it.originalFilename,
            source: it.source as CapturedItem["source"],
            partIndex: it.partIndex, // preserve — server already knows uploaded parts
            uploadProgress: it.uploaded ? 100 : 0,
            uploading: false,
            uploaded: it.uploaded,
            error: null,
            // The ORIGIN the mixed-origin guard reads. A record persisted by
            // an older build carries none on its items, so a screen record's
            // origin is restored from its acquisition — never lost on resume.
            itemSourceLabel: it.itemSourceLabel ?? originOf(persisted.acquisition?.mode),
            ...(it.audioRecorded === false ? { audioRecorded: false } : {}),
            // PRO-NB-06 — restored, so it reaches the sealed part's sourceLabel.
            ...(it.sourceNote ? { sourceNote: it.sourceNote } : {}),
          });
        }
        const dropped = persisted.items.length - kept.length;
        /*
         * A session that never reached finalize has NO direct session and NO
         * reservation: the local record stores the DRAFT id in both slots
         * (persistSession: `session?.captureSessionId ?? draft`). Restoring
         * that id as a direct session made Finish skip open + reserve and
         * declare parts against an id the acquisition routes do not know.
         */
        const draftOnly = persisted.captureSessionId === persisted.evidenceId;
        // PRO-NB-02 — a device-only record names no draft; it keeps its own id.
        const localOnly = isLocalOnlyRecord(persisted);
        localRecordIdRef.current = localOnly ? persisted.captureSessionId : null;
        const draftId = persisted.draftId ?? (draftOnly && !localOnly ? persisted.captureSessionId : null);
        draftIdRef.current = draftId;
        let resumedInto = persisted.workspace ?? null;
        if (draftId) {
          // The draft holds what the local record does not: the plan, the
          // mode, the location choice and each item's role, note and mapping.
          const detail = await readCaptureDraft(draftId);
          if (detail && detail.status === "DRAFT") {
            resumedInto ??= draftDestination(detail);
            planChosenRef.current = true;
            setPendingTemplateId(detail.templateId);
            if (detail.planMode) setPlanMode(detail.planMode);
            // The record's own location choice wins over the draft's (a draft
            // opened by an older handoff said false for every recording).
            setUseLocation(persisted.location ? persisted.location.useLocation : detail.useLocation);
            const byId = new Map(detail.items.map((i) => [i.clientItemId, i]));
            for (let k = 0; k < kept.length; k += 1) {
              const snap = byId.get(kept[k].id);
              if (snap) kept[k] = { ...kept[k], checklistStepId: snap.checklistStepId, role: snap.role, privateNote: snap.privateNote };
            }
          }
        }
        captureSessionRef.current = draftOnly
          ? null
          : { captureSessionId: persisted.captureSessionId, expiresAtUtc: persisted.expiresAtUtc };
        sessionEvidenceIdRef.current = draftOnly ? null : persisted.evidenceId;
        // A resumed screen acquisition must seal through ITS route. Without
        // this a continuous recording resumed after a restart would complete
        // as a frame capture and lose the completeness that says whether it
        // was interrupted.
        acquisitionRef.current = persisted.acquisition ?? null;
        // A screen record's location was decided at the START of its
        // recording and is shown read-only; any other record keeps the choice.
        const carried = parseCarriedLocation(persisted.location);
        carriedLocationRef.current = carried?.recordedAtStart ? carried : null;
        setCarriedLocation(carriedLocationRef.current);
        if (persisted.location) setUseLocation(persisted.location.useLocation);
        linkGroupRef.current = persisted.linkGroupId ?? null;
        bindDestination(resumedInto);
        setSessionEvidenceId(sessionEvidenceIdRef.current);
        const idx = CAPTURE_TYPES.indexOf(persisted.type);
        if (idx >= 0) setActiveIndex(idx);
        setSessionState(kept);
        setPendingRecords((prev) => prev.filter((r) => captureRecordKey(r) !== captureRecordKey(persisted)));
        if (kept.length === 0) {
          // Nothing recoverable — clear and start fresh.
          sessionEvidenceIdRef.current = null;
          captureSessionRef.current = null;
          acquisitionRef.current = null;
          draftIdRef.current = null;
          carriedLocationRef.current = null;
          setCarriedLocation(null);
          linkGroupRef.current = null;
          bindDestination(null);
          setSessionEvidenceId(null);
          await clearCaptureSession({ captureSessionId: persisted.captureSessionId, draftId: persisted.draftId });
          addToast("The interrupted capture could not be recovered", "warning");
        } else if (dropped > 0) {
          addToast(`Resumed — ${dropped} item${dropped === 1 ? "" : "s"} were no longer available`, "warning");
        } else {
          addToast("Capture session resumed", "success");
        }
      } finally {
        setResumingKey(null);
      }
    },
    [setSessionState, addToast, bindDestination, draftDestination],
  );

  // The operator's unfinished DRAFTs on the server (web useCaptureDraftList). A read.
  const refreshDrafts = useCallback(async () => {
    try {
      setServerDrafts(await listCaptureDrafts());
    } catch {
      setServerDrafts([]);
    }
  }, []);
  useEffect(() => {
    void refreshDrafts();
  }, [refreshDrafts]);

  /**
   * RESUME A SERVER DRAFT — apply everything it persists, then say what is left.
   *
   * The web resume (capture/page.tsx:338-375): template, plan mode, location.
   * The bytes never left the device that staged them, so the files themselves
   * have to be added again; the re-attach notice lists them by name and
   * mapping. This session ADOPTS the draft, so staging updates it and Finish
   * closes it, instead of opening a second draft beside it.
   */
  const resumeServerDraft = useCallback(
    async (draft: CaptureDraftDetail) => {
      setDraftBusyId(draft.id);
      try {
        const detail = await readCaptureDraft(draft.id);
        if (!detail || detail.status !== "DRAFT") {
          addToast("Draft could not be restored.", "error");
          return;
        }
        planChosenRef.current = true;
        setPendingTemplateId(detail.templateId);
        if (detail.planMode) setPlanMode(detail.planMode);
        setUseLocation(detail.useLocation);
        draftIdRef.current = detail.id;
        bindDestination(draftDestination(detail));
        setResumedDraft(detail);
        setReattachDismissed(false);
        setDraftsOpen(false);
        const pending = detail.items.length;
        addToast(
          pending > 0 ? `Draft restored. Re-attach ${pending} file${pending === 1 ? "" : "s"} before Review & Sign.` : "Draft restored.",
          "success",
        );
      } finally {
        setDraftBusyId(null);
      }
    },
    [addToast, bindDestination, draftDestination],
  );

  const deleteServerDraft = useCallback(
    async (draft: CaptureDraftDetail) => {
      setDraftBusyId(draft.id);
      try {
        await discardCaptureDraft(draft.id);
        if (draftIdRef.current === draft.id) {
          draftIdRef.current = null;
          bindDestination(null);
          setResumedDraft(null);
        }
        setServerDrafts((prev) => prev.filter((d) => d.id !== draft.id));
      } catch (err) {
        addToast(toSafeUserError(err, { message: "The draft could not be deleted." }).message, "error");
      } finally {
        setDraftBusyId(null);
      }
    },
    [addToast],
  );

  /**
   * Discarding a RECOVERED session has the same server obligation as discarding
   * a live one: the reservation it restored was made before the interruption
   * and is still open. Dropping only the durable local record would leave the
   * record stranded with nothing left that could ever reach it.
   */
  const discardRecovered = useCallback(async (recovered: PersistedCaptureSession) => {
    setResumingKey(captureRecordKey(recovered));
    // A session that never reached finalize holds only a DRAFT (both slots
    // carry its id); discarding it is a draft transition, not a direct one.
    const draftOnly = !!recovered && recovered.captureSessionId === recovered.evidenceId;
    const draftId =
      recovered?.draftId ?? (draftOnly && !isLocalOnlyRecord(recovered) ? recovered?.captureSessionId ?? null : null);
    if (draftId) {
      await discardCaptureDraft(draftId).catch(() => undefined);
      setServerDrafts((prev) => prev.filter((d) => d.id !== draftId));
    }
    if (recovered?.captureSessionId && !draftOnly) {
      try {
        // PRO-NB-01 — the person's own Discard: the only release that may take staged content.
        await discardDirectCaptureSession(
          { captureSessionId: recovered.captureSessionId },
          { confirmedByPerson: true },
        );
      } catch (err) {
        // The reservation is still open on the server: the record is KEPT so
        // it can still be released (or finished) — never orphaned.
        setResumingKey(null);
        addToast(toSafeUserError(err, { message: "The capture could not be released. Try again." }).message, "error");
        return;
      }
    }
    if (recovered.linkGroupId) await forgetLinkedRecord(recovered.linkGroupId, captureRecordKey(recovered)).catch(() => undefined);
    await clearCaptureSession({ captureSessionId: recovered.captureSessionId, draftId: recovered.draftId });
    // PRO-NB-05 — an explicit discard: its device copies go too.
    await deleteCaptureFiles(recovered.items.map((it) => it.uri));
    setPendingRecords((prev) => prev.filter((r) => captureRecordKey(r) !== captureRecordKey(recovered)));
    setResumingKey(null);
    addToast("Interrupted capture discarded", "info");
  }, [addToast]);

  useEffect(() => {
    if (!isRecording) {
      setRecordSeconds(0);
      return;
    }

    const timer = setInterval(() => {
      setRecordSeconds((prev) => prev + 1);
    }, 1000);

    return () => clearInterval(timer);
  }, [isRecording]);

  /**
   * RECORDER LIFECYCLE — stop on BLUR, never on unmount.
   *
   * `useAudioRecorder` wraps `useReleasingSharedObject`, whose unmount cleanup
   * RELEASES the native shared object. React runs cleanups in declaration
   * order, so that release happens BEFORE any cleanup declared later in this
   * component. The previous version read `audioRecorder.isRecording` — a getter
   * on the native object — and called `.stop()` from an unmount cleanup, i.e.
   * after the release. That threw
   *
   *   FunctionCallException: Calling the 'get' function has failed
   *   NativeSharedObjectNotFoundException
   *
   * on EVERY exit from Capture, in every mode, not just after recording. (The
   * message names the 'get' function because `isRecording` is a getter.) A
   * synchronous native throw also means `.catch()` was never attached.
   *
   * The fix is to own the ordering rather than suppress the error: stop while
   * the screen is merely BLURRED, when the object is still alive, and let
   * unmount do nothing but release the audio mode — a module-level call that
   * touches no shared object. `recorderLiveRef` is a plain JS ref, so the blur
   * handler never has to ask the native object whether it is recording.
   */
  useFocusEffect(
    useCallback(() => {
      return () => {
        if (recorderLiveRef.current) {
          recorderLiveRef.current = false;
          try {
            void Promise.resolve(audioRecorder.stop()).catch(() => undefined);
          } catch {
            // The object may already be gone if blur and unmount coincide;
            // the recording is abandoned either way and must not crash exit.
          }
        }
        setIsRecording(false);
        void setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => undefined);
      };
    }, [audioRecorder]),
  );

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /**
   * Wait for the report, WITHOUT minting its URL.
   *
   * ===========================================================================
   * THIS POLLED A CUSTODY-RECORDING ENDPOINT
   * ===========================================================================
   * It called `GET /v1/evidence/:id/report/latest` in a retry loop to find out
   * whether the report was ready. That route's success path does this:
   *
   *     await appendCustodyEvent({
   *       eventType: prismaPkg.CustodyEventType.REPORT_DOWNLOADED, ...
   *     })
   *
   * So the first poll that succeeded wrote REPORT_DOWNLOADED into the custody
   * chain of the record — during a background wait, with nobody having
   * downloaded anything. Every record captured on a phone carried a download
   * event that never happened, in the one log whose whole purpose is to be an
   * accurate account of what was done to the evidence.
   *
   * `GET /v1/evidence/:id/artifacts/status` answers the same question and
   * appends nothing. It is the endpoint the Evidence Detail screen already
   * uses, under a comment stating the rule this loop was breaking: "STATUS
   * BEFORE URL — side-effect-free status first; only mint the report URL
   * (which records a custody/audit download) once the server says READY."
   *
   * The URL is minted where a person asks for the file, and nowhere else.
   */
  // F-26 (independent forward audit) — THE canonical output state decides what
  // is said: "still generating" only while a report can still arrive (queued,
  // generating, about to be requested, or retrying). A plan that does not
  // include reports, a refusal, a block or a stopped generation is stated as
  // such at once; a failed status read is not "generating" either.
  const pollReport = useCallback(async (evidenceId: string) => {
    const delays = [2000, 3000, 5000, 8000, 12000, 15000, 15000];
    for (let i = 0; i < delays.length; i += 1) {
      try {
        const st = await apiFetch(`/v1/evidence/${evidenceId}/artifacts/status`);
        const step = captureReportWaitStep(st?.outputs?.report?.state);
        setInfo(step.message);
        if (!step.keepWaiting) return;
      } catch {
        setInfo(REPORT_STATUS_UNREADABLE_MESSAGE);
      }
      await sleep(delays[i]);
    }
    setInfo("Report is still generating. Try again shortly.");
  }, []);

  const getFilename = useCallback((uri: string, fallback: string) => {
    const name = uri.split("/").pop();
    return name && name.length > 0 ? name : fallback;
  }, []);

  /**
   * The reservation's location, decided at Finish (decision 2).
   *
   * Off ⇒ NOT_REQUESTED ("not included"). On ⇒ a fresh fix through the shared
   * helper; a failure is never silent: the person chooses Retry, Finish
   * without location (not offered when the plan requires it) or Cancel, and
   * Cancel stops the finish before anything is reserved.
   */
  const resolveFinishLocation = useCallback(async (): Promise<
    { ok: true; fields: ReturnType<typeof reservationLocationFields> } | { ok: false }
  > => {
    if (!useLocationRef.current) return { ok: true, fields: reservationLocationFields({ useLocation: false, result: null }) };
    // A plan that REQUIRES location cannot finish without it (web orchestration :611-625).
    const required = templateRef.current?.locationRequirement === "required";
    const decision = await acquireLocationWithChoice({ required });
    if (decision.kind === "acquired") {
      recordActivity(LOCATION_RECORDED);
      setLocationDenied(false);
      setLocationCheck(locationOutcomeMessage("GRANTED"));
      return { ok: true, fields: reservationLocationFields({ useLocation: true, result: decision.result }) };
    }
    recordActivity(LOCATION_UNAVAILABLE);
    setLocationDenied(true);
    if (decision.result) setLocationCheck(locationOutcomeMessage(decision.result.outcome));
    if (decision.kind === "proceed") {
      return { ok: true, fields: reservationLocationFields({ useLocation: true, result: decision.result }) };
    }
    return { ok: false };
  }, [recordActivity]);

  /**
   * The toggle is a CHOICE with an immediate answer: turning it on asks the
   * device at once and says what it answered, rather than discovering a
   * denied permission at Finish. A recording's location was decided when it
   * started, so it cannot be turned on afterwards.
   */
  const onUseLocation = useCallback(
    (next: boolean) => {
      if (carriedLocationRef.current?.recordedAtStart) {
        addToast(LOCATION_CANNOT_BE_ADDED_LATER, "warning");
        return;
      }
      setUseLocation(next);
      if (!next) {
        setLocationCheck(null);
        setLocationDenied(false);
        return;
      }
      setLocationCheck("Checking location…");
      void acquireDeviceLocation().then((r) => {
        if (!useLocationRef.current) return;
        setLocationDenied(r.outcome !== "GRANTED");
        setLocationCheck(locationOutcomeMessage(r.outcome));
      });
    },
    [addToast],
  );

  /**
   * Open the CANONICAL capture draft on the first staged item.
   *
   * This replaces `ensureSessionEvidence`, which opened a UC-0 direct-session
   * and RESERVED an Evidence record here — before any bytes existed. That is
   * why Discard left an orphan and why the session was locked to one media
   * type: the record's `type` was fixed by the first item.
   *
   * A `/v1/capture/sessions` DRAFT holds items and no Evidence. Nothing is
   * committed until Finalize, which is what the canonical lifecycle already
   * specified ("Finalization is initiated by the existing Evidence routes").
   */
  const ensureDraft = useCallback(async (): Promise<string | null> => {
    if (draftIdRef.current) return draftIdRef.current;
    // No draft while the workspace is unknown: one opened now would be Personal
    // by default. The item stays staged here, and the effect below opens the
    // draft as soon as the workspace is confirmed.
    const target = destinationRef.current ?? confirmedWorkspace(workspaceRef.current);
    if (!target) return null;
    setSessionCreatingEvidence(true);
    setInfo("Starting capture session...");
    try {
      const draft = await openCaptureDraft({
        teamId: target.teamId,
        useLocation,
        templateId: templateRef.current?.id ?? null,
        planMode: planModeRef.current,
      });
      draftIdRef.current = draft.id;
      bindDestination(target);
      return draft.id;
    } finally {
      setSessionCreatingEvidence(false);
      setInfo(null);
    }
  }, [useLocation, bindDestination]);

  useEffect(() => {
    if (workspace.state !== "resolved" || draftIdRef.current || captureSessionRef.current) return;
    if (sessionItemsRef.current.length === 0) return;
    void ensureDraft()
      .then(() => persistSession())
      .catch(() => undefined);
  }, [workspace.state, ensureDraft, persistSession]);

  /** The link group's member key this screen already registered for the live record. */
  const linkRegisteredRef = useRef<string | null>(null);

  /**
   * SET THE LIVE RECORD ASIDE, LINKED (decision 3).
   *
   * The live record (a staged screen recording, or any session a new screen
   * recording is added beside) is persisted as a pending record of its own —
   * nothing is discarded, its reservation stays — and joins a link group. The
   * screen then starts empty for the NEW record, which joins the same group;
   * once both seal they are linked through the relationships API.
   */
  const setAsideLiveRecordLinked = useCallback(async (): Promise<string> => {
    const group = linkGroupRef.current ?? newLinkGroupId();
    linkGroupRef.current = group;
    await persistSession();
    const key = draftIdRef.current ?? captureSessionRef.current?.captureSessionId ?? null;
    if (key) await registerLinkedRecord(group, key);
    sessionEvidenceIdRef.current = null;
    captureSessionRef.current = null;
    acquisitionRef.current = null;
    draftIdRef.current = null;
    carriedLocationRef.current = null;
    linkRegisteredRef.current = null;
    bindDestination(null);
    setCarriedLocation(null);
    setSessionEvidenceId(null);
    setSessionState([]);
    await refreshPendingRecords();
    return group;
  }, [persistSession, setSessionState, refreshPendingRecords]);

  const addCapturedItemToSession = useCallback(
    async (input: StagedItemInput) => {
      setError(null);
      setInfo(null);

      /*
       * ONE RECORD, ONE ORIGIN — checked before the item is staged.
       *
       * A staged screen recording and a camera photo cannot become one
       * Evidence record: the server stamps the origin from the session it
       * issued, and a record that claimed "captured from an Android screen"
       * for a photograph would be a false statement about how it was made.
       *
       * Asked HERE rather than at finalize so the answer arrives while the
       * person is still holding the camera.
       */
      const staged = sessionItemsRef.current.map((i) => ({
        sourceLabel: i.itemSourceLabel ?? i.source,
      }));
      // An item staged HERE is the mobile app's own capture: no screen origin.
      const incomingOrigin = originOf(null);
      if (wouldMixOrigins(staged, incomingOrigin)) {
        // Never staged into the screen session: offered as a SEPARATE record
        // linked to the recording, or not at all.
        setLinkOffer({ kind: "item", input });
        return;
      }

      try {
        /*
         * Free audit F-06 — the draft is opened BESIDE the item, never instead
         * of it. A failed draft call (offline, a slow network, a refusal) used
         * to land in the catch below before the item was staged, so the photo,
         * video, file or recording just produced was dropped. The item is now
         * staged either way — exactly as when the workspace is not yet known —
         * and the draft is retried (Retry, the next item, or Finish & Sign,
         * which does not need it).
         */
        let draftId: string | null = null;
        let draftFailure: unknown = null;
        try {
          draftId = await ensureDraft();
        } catch (draftErr) {
          draftFailure = draftErr;
        }
        const group = linkGroupRef.current;
        if (group && draftId && linkRegisteredRef.current !== draftId) {
          linkRegisteredRef.current = draftId;
          await registerLinkedRecord(group, draftId).catch(() => undefined);
        }

        const nextItem: CapturedItem = {
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          uri: input.uri,
          mimeType: input.mimeType,
          durationMs: input.durationMs,
          sizeBytes: input.sizeBytes,
          originalFilename: input.originalFilename,
          source: input.source,
          // PROVISIONAL: the index a part is declared at is allocated by the
          // server at Finish (contract C); this only orders the staged items.
          partIndex: sessionItemsRef.current.reduce((m, i) => Math.max(m, i.partIndex), -1) + 1,
          uploadProgress: 0,
          uploading: false,
          uploaded: false,
          error: null,
          itemSourceLabel: incomingOrigin,
          ...(input.audioRecorded === false ? { audioRecorded: false } : {}),
          // Guided mode maps an incoming item onto the open required step it fits.
          checklistStepId: assignRequiredStep({
            planMode: planModeRef.current,
            plan: templateRef.current,
            stagedStepIds: sessionItemsRef.current.map((i) => i.checklistStepId),
            mimeType: input.mimeType,
          }),
        };

        const nextItems = [...sessionItemsRef.current, nextItem];
        setSessionState(nextItems);
        recordActivity(stagedActivity(input));

        if (draftFailure) {
          const reason = toSafeUserError(draftFailure, { message: "The capture session could not be started." });
          const msg = `${DRAFT_OPEN_FAILED_MESSAGE} ${reason.message}`;
          setError(msg);
          setErrorAction({
            forMessage: msg,
            label: "Retry",
            onPress: () => {
              setError(null);
              setErrorAction(null);
              void ensureDraft()
                .then(() => persistSession())
                .catch((retryErr) => {
                  const again = `${DRAFT_OPEN_FAILED_MESSAGE} ${toSafeUserError(retryErr, { message: "The capture session could not be started." }).message}`;
                  setError(again);
                });
            },
          });
          addToast("Item kept on this device", "warning");
          return;
        }

        addToast(
          `${nextItems.length} item${nextItems.length === 1 ? "" : "s"} added`,
          "success"
        );
      } catch (err) {
        const msg = toSafeUserError(err, { message: "Failed to add item" }).message;
        setError(msg);
        addToast(msg, "error");
        setSessionCreatingEvidence(false);
        setInfo(null);
      }
    },
    [ensureDraft, setSessionState, addToast, recordActivity, persistSession]
  );

  const removeFromSession = useCallback(
    (itemId: string) => {
      if (sessionCompletingEvidence || isRecording) return;

      const removedItem = sessionItemsRef.current.find((item) => item.id === itemId);
      recordActivity(removedActivity(removedItem?.originalFilename));
      // PRO-NB-05 — the person removed it: its device copy goes (never one the
      // server already holds as a part — that is released with the session).
      if (removedItem && !removedItem.uploaded) void deleteCaptureFiles([removedItem.uri]);
      // Renumber ONLY the items not yet declared: an uploaded item's part is
      // fixed on the server, and moving it would declare a second part.
      const remaining = sessionItemsRef.current.filter((item) => item.id !== itemId);
      let next = remaining.filter((i) => i.uploaded).reduce((m, i) => Math.max(m, i.partIndex), -1) + 1;
      const filtered = remaining.map((item) => (item.uploaded ? item : { ...item, partIndex: next++ }));

      setSessionState(filtered);

      if (filtered.length === 0) {
        // Removing the LAST staged item abandons the session just as surely as
        // pressing Discard, and the reservation is already on the server. Route
        // it through the same server transition rather than only clearing local
        // state, or this becomes a second way to strand an empty record.
        const session = captureSessionRef.current;
        const draft = draftIdRef.current;
        const group = linkGroupRef.current;
        const reservedEvidenceId = sessionEvidenceIdRef.current;
        const local = localRecordIdRef.current;
        localRecordIdRef.current = null;
        sessionEvidenceIdRef.current = null;
        captureSessionRef.current = null;
        acquisitionRef.current = null;
        draftIdRef.current = null;
        carriedLocationRef.current = null;
        setCarriedLocation(null);
        linkGroupRef.current = null;
        linkRegisteredRef.current = null;
        bindDestination(null);
        setSessionEvidenceId(null);
        if (draft) void discardCaptureDraft(draft).catch(() => undefined);
        if (group && (draft ?? session?.captureSessionId)) {
          void forgetLinkedRecord(group, (draft ?? session?.captureSessionId) as string).catch(() => undefined);
        }
        if (local) void clearCaptureSession({ captureSessionId: local });
        // PRO-NB-03 — the local record is dropped, but a reservation whose
        // release got no answer is KEPT as a record the next Capture visit
        // releases, instead of being forgotten until the reaper.
        void clearCaptureSession({ captureSessionId: session?.captureSessionId ?? null, draftId: draft }).then(() =>
          session
            ? releaseDirectSessionOrKeep(session, reservedEvidenceId, {
                // The person removed the last item themselves.
                discard: (s) => discardDirectCaptureSession(s, { confirmedByPerson: true }),
                keep: (r) =>
                  saveCaptureSession({ ...r, type: "PHOTO", items: [], draftId: null, acquisition: null }),
              })
            : undefined,
        );
      } else {
        persistSession();
      }

      addToast("Item removed", "info");
    },
    [sessionCompletingEvidence, isRecording, setSessionState, addToast, recordActivity]
  );

  /**
   * DISCARD IS A SERVER LIFECYCLE TRANSITION, NOT A LOCAL STATE RESET.
   *
   * `ensureSessionEvidence` reserves a real Evidence record on the FIRST staged
   * item — the server runs the canonical `createEvidence()` and writes an
   * EVIDENCE_CREATED custody event before any bytes exist. This used to clear
   * refs, local state and AsyncStorage and make NO network call, so every
   * discarded capture left a permanent, custody-logged, empty record in the
   * owner's Active library. That is the "record audio → Discard → the evidence
   * is still there" defect.
   *
   * The local state is only cleared once the server has released the
   * reservation, so a failed discard leaves the session recoverable rather than
   * stranding a record nothing can reach any more.
   */
  const discardSession = useCallback(async () => {
    if (sessionCompletingEvidence || isRecording || discarding) return;
    const session = captureSessionRef.current;
    const recordKey = { captureSessionId: session?.captureSessionId ?? null, draftId: draftIdRef.current };

    setDiscarding(true);
    setError(null);
    try {
      /*
       * Discard the canonical DRAFT. This is correct BY CONSTRUCTION: a draft
       * holds items and no Evidence, so there is nothing to release and no
       * custody chain to terminate. Staging on the canonical session is what
       * fixes the orphan-evidence defect at its root.
       *
       * The direct-session discard is still called when one exists, which
       * happens only if a FINALIZE failed part-way and left a reservation.
       */
      if (draftIdRef.current) {
        await discardCaptureDraft(draftIdRef.current);
        draftIdRef.current = null;
      }
      if (session) {
        // PRO-NB-01 — the person's own Discard.
        await discardDirectCaptureSession(session, { confirmedByPerson: true });
      }

    } catch (err) {
      // Keep the session: the operator can retry the discard or finish it.
      const msg = toSafeUserError(err, { message: "Could not discard the session" }).message;
      setError(msg);
      addToast(msg, "error");
      setDiscarding(false);
      return;
    }

    sessionEvidenceIdRef.current = null;
    captureSessionRef.current = null;
    acquisitionRef.current = null;
    carriedLocationRef.current = null;
    setCarriedLocation(null);
    bindDestination(null);
    const group = linkGroupRef.current;
    linkGroupRef.current = null;
    linkRegisteredRef.current = null;
    if (group && (recordKey.draftId ?? recordKey.captureSessionId)) {
      await forgetLinkedRecord(group, (recordKey.draftId ?? recordKey.captureSessionId) as string).catch(() => undefined);
    }
    setSessionEvidenceId(null);
    // PRO-NB-05 — an explicit discard: the device copies go with it.
    const discardedUris = sessionItemsRef.current.map((it) => it.uri);
    setSessionState([]);
    setInfo(null);
    setUploadProgress(0);
    // M5 — drop THIS durable record on explicit discard; every other pending record stays.
    await clearCaptureSession(recordKey);
    if (localRecordIdRef.current) {
      await clearCaptureSession({ captureSessionId: localRecordIdRef.current });
      localRecordIdRef.current = null;
    }
    await deleteCaptureFiles(discardedUris);
    void sweepUploadCopies();
    setDiscarding(false);
    addToast("Session discarded", "info");
  }, [sessionCompletingEvidence, isRecording, discarding, setSessionState, addToast]);

  const ensureCameraReady = useCallback(async (kind: CaptureKind) => {
    setShowSettingsLink(false);

    const camGranted = cameraPermission?.granted ?? false;
    if (!camGranted) {
      const res = await requestCameraPermission();
      if (!res.granted) {
        setError("Camera permission denied");
        setShowSettingsLink(true);
        addToast("Camera permission denied", "error");
        return false;
      }
    }

    if (kind === "VIDEO") {
      /*
       * F-P1-09 (product decision 2026-11-15) — a microphone denial no longer
       * refuses the camera. The OS is still asked every time the video camera
       * opens; a "no" opens it MUTED (expo-camera `mute`: no audio input on
       * either platform), with the notice on the camera before Record and the
       * clip's metadata stating that no audio was recorded.
       */
      let micGranted = micPermission?.granted ?? false;
      if (!micGranted) {
        const res = await requestMicPermission();
        micGranted = Boolean(res.granted);
      }
      setVideoAudioMode(videoAudioModeFor(micGranted));
      if (!micGranted) {
        setShowSettingsLink(true);
        addToast(VIDEO_WITHOUT_AUDIO_TOAST, "warning");
      }
    }

    return true;
  }, [
    cameraPermission?.granted,
    micPermission?.granted,
    requestCameraPermission,
    requestMicPermission,
    addToast
  ]);

  const openPickerOrCamera = useCallback(async (kind: CaptureKind = activeTypeRef.current) => {
    setError(null);
    setInfo(null);

    try {
      if (kind === "DOCUMENT") {
        // Web "Files — Photos, video, audio, PDFs": several at once, one item each.
        const result = await DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          multiple: true,
          type: "*/*"
        });

        if (result.canceled || !result.assets?.length) {
          return;
        }

        for (const file of result.assets) {
          const fileInfo = await FileSystem.getInfoAsync(file.uri);
          await addCapturedItemToSession({
            uri: file.uri,
            mimeType: file.mimeType ?? "application/octet-stream",
            sizeBytes: file.size ?? (fileInfo.exists ? fileInfo.size : undefined),
            originalFilename: file.name ?? getFilename(file.uri, `document-${Date.now()}`),
            source: "FILE_PICKER"
          });
        }

        return;
      }

      const ready = await ensureCameraReady(kind);
      if (!ready) return;

      setCameraOpen(true);
      addToast(`${kind.toLowerCase()} camera ready`, "info");
    } catch (err) {
      const msg = toSafeUserError(err, { message: "Failed to open picker/camera" }).message;
      setError(msg);
      addToast(msg, "error");
    }
  }, [addCapturedItemToSession, ensureCameraReady, getFilename, addToast]);

  const handleTakePhoto = useCallback(async () => {
    if (!cameraRef.current || busy || sessionCompletingEvidence) return;

    try {
      setBusy(true);
      setError(null);
      setInfo("Capturing photo...");

      const result = await cameraRef.current.takePictureAsync({
        quality: 0.9
      });

      if (!result?.uri) {
        setBusy(false);
        setInfo(null);
        return;
      }

      const fileInfo = await FileSystem.getInfoAsync(result.uri);

      await addCapturedItemToSession({
        uri: result.uri,
        mimeType: "image/jpeg",
        sizeBytes: fileInfo.exists ? fileInfo.size : undefined,
        originalFilename: getFilename(result.uri, `photo-${Date.now()}.jpg`),
        source: "CAMERA"
      });

      setInfo(null);
    } catch (err) {
      const msg = toSafeUserError(err, { message: "Failed to capture photo" }).message;
      setError(msg);
      addToast(msg, "error");
    } finally {
      setBusy(false);
    }
  }, [
    busy,
    sessionCompletingEvidence,
    addCapturedItemToSession,
    getFilename,
    addToast
  ]);

  const handleStartRecording = useCallback(async () => {
    if (!cameraRef.current || busy || sessionCompletingEvidence || isRecording) return;

    try {
      setError(null);
      setInfo(null);
      // F-P1-09 — fixed at Record: the camera is muted for this whole clip.
      const withoutAudio = videoAudioModeRef.current === "WITHOUT_AUDIO";
      setClipMuted(withoutAudio);
      setIsRecording(true);
      addToast(withoutAudio ? "Recording started without sound" : "Recording started", "info");

      // AUD-018 — a monotonic mark: a clock change mid-recording moves no duration.
      const startedAt = monotonicNowMs();
      const result = await cameraRef.current.recordAsync();
      const recordResult = result as { uri?: string; duration?: number };

      if (recordResult?.uri) {
        const fileInfo = await FileSystem.getInfoAsync(recordResult.uri);
        const durationMs =
          typeof recordResult.duration === "number"
            ? Math.max(0, Math.round(recordResult.duration * 1000))
            : elapsedSinceMs(startedAt);

        await addCapturedItemToSession({
          uri: recordResult.uri,
          mimeType: "video/mp4",
          durationMs,
          sizeBytes: fileInfo.exists ? fileInfo.size : undefined,
          originalFilename: getFilename(recordResult.uri, `video-${Date.now()}.mp4`),
          source: "CAMERA",
          ...(withoutAudio ? { audioRecorded: false } : {}),
        });
      }
    } catch (err) {
      const msg = toSafeUserError(err, { message: "Failed to record video" }).message;
      setError(msg);
      addToast(msg, "error");
    } finally {
      setIsRecording(false);
      setClipMuted(null);
    }
  }, [
    busy,
    sessionCompletingEvidence,
    isRecording,
    addCapturedItemToSession,
    getFilename,
    addToast
  ]);

  const handleStopRecording = useCallback(() => {
    cameraRef.current?.stopRecording();
  }, []);

  /*
   * F-P1-09 — RESTORATION. A person who turns the microphone on in Settings
   * and comes back finds the open video camera recording with sound again,
   * without reopening it. Never mid-clip: a clip keeps the mode it started in,
   * so its metadata stays true.
   */
  useEffect(() => {
    if (!cameraOpen || activeType !== "VIDEO" || videoAudioMode !== "WITHOUT_AUDIO" || isRecording) return;
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      void (async () => {
        try {
          const res = await getMicPermission();
          if (res?.granted) {
            setVideoAudioMode("WITH_AUDIO");
            setShowSettingsLink(false);
          }
        } catch {
          // The camera stays muted; the notice stays true.
        }
      })();
    });
    return () => sub.remove();
  }, [cameraOpen, activeType, videoAudioMode, isRecording, getMicPermission]);


  const handleStartAudioRecording = useCallback(async () => {
    if (busy || sessionCompletingEvidence || sessionCreatingEvidence || isRecording) return;

    try {
      setError(null);
      setInfo(null);
      setShowSettingsLink(false);

      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setError("Microphone permission denied");
        setShowSettingsLink(true);
        addToast("Microphone permission denied", "error");
        return;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      await audioRecorder.prepareToRecordAsync();
      audioStartedAtRef.current = monotonicNowMs();
      audioRecorder.record();
      recorderLiveRef.current = true;
      setIsRecording(true);
      addToast("Audio recording started", "info");
    } catch (err) {
      recorderLiveRef.current = false;
      audioStartedAtRef.current = null;
      setIsRecording(false);
      void setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => undefined);
      const msg = toSafeUserError(err, { message: "Failed to start audio recording" }).message;
      setError(msg);
      addToast(msg, "error");
    }
  }, [
    audioRecorder,
    busy,
    sessionCompletingEvidence,
    sessionCreatingEvidence,
    isRecording,
    addToast,
  ]);

  // The stopped recording awaiting Add to Session / Discard (web audioRecorderState "preview_ready").
  const [audioPending, setAudioPending] = useState<{
    uri: string;
    durationMs?: number;
    sizeBytes?: number;
    originalFilename: string;
  } | null>(null);

  const addAudioToSession = useCallback(async () => {
    const rec = audioPending;
    if (!rec) return;
    setAudioPending(null);
    await addCapturedItemToSession({ ...rec, mimeType: "audio/mp4", source: "UNKNOWN" });
  }, [audioPending, addCapturedItemToSession]);

  const handleStopAudioRecording = useCallback(async () => {
if (!isRecording || busy) return;

    try {
      setBusy(true);
      setError(null);
      setInfo("Preparing audio recording...");

      const startedAt = audioStartedAtRef.current;
      // Read the duration from the LIVE object at stop time. This used to come
      // from `useAudioRecorderState(audioRecorder, 250)`, which polled
      // `getStatus()` four times a second for the whole life of the screen in
      // EVERY capture mode, and whose interval was cleared only AFTER the
      // shared object had been released — so a queued tick could call into a
      // freed object. One read, while it is certainly alive, is all the screen
      // ever needed.
      const statusDurationMs = audioRecorder.getStatus().durationMillis;

      recorderLiveRef.current = false;

      await audioRecorder.stop();

      const uri = audioRecorder.uri;
      const durationMs =
        typeof statusDurationMs === "number" && statusDurationMs > 0
          ? Math.max(0, Math.round(statusDurationMs))
          : startedAt !== null
            ? elapsedSinceMs(startedAt)
            : undefined;

      if (!uri) {
        throw new Error("Audio recording did not produce a local file");
      }

      const fileInfo = await FileSystem.getInfoAsync(uri);

      // Web recorder: Stop leaves a recording READY; the operator adds or discards it.
      setAudioPending({
        uri,
        durationMs,
        sizeBytes: fileInfo.exists ? fileInfo.size : undefined,
        originalFilename: getFilename(uri, `audio-${Date.now()}.m4a`),
      });

      setInfo(null);
    } catch (err) {
      const msg = toSafeUserError(err, { message: "Failed to record audio" }).message;
      setError(msg);
      addToast(msg, "error");
    } finally {
      audioStartedAtRef.current = null;
      setIsRecording(false);
      setBusy(false);
      void setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => undefined);
    }
  }, [
    audioRecorder,

    isRecording,
    busy,
    addCapturedItemToSession,
    getFilename,
    addToast,
  ]);

  /**
   * FINALIZE — the one point at which Evidence comes into existence.
   *
   * Staging produced a DRAFT and nothing else. Here the canonical acquisition
   * ingress runs once for the whole session:
   *
   *   open direct-session   → server nonce, acquisition = PROOVRA_MOBILE_APP
   *   reserve(rootType)     → ONE Evidence for the session
   *   declare + PUT each item as a PART of that record
   *   complete              → server re-hashes, compares, seals, binds
   *   close the draft       → the session records that it finalized
   *
   * One Evidence with many parts is the canonical shape — the web does exactly
   * this (`deriveBatchEvidenceType` + `POST /v1/evidence` once, remaining items
   * uploaded as parts), and `CaptureSession.finalizedEvidenceId` is unique, so
   * the model permits nothing else.
   *
   * The type is DERIVED from what was actually staged rather than fixed by the
   * first item, which is what makes a mixed-media session expressible: a
   * uniform session keeps its kind, a mixed one is DOCUMENT.
   *
   * UC-0 is used HERE and only here. It is the native ingress and sealing
   * primitive — POST /v1/evidence hardcodes PROOVRA_WEB_UPLOAD, so submitting
   * a phone capture through it would record a false provenance claim.
   */
  const completeSession = useCallback(async () => {
    if (isRecording) {
      addToast("Stop the current recording before finishing the session", "warning");
      return;
    }

    const items = sessionItemsRef.current;
    if (items.length === 0) {
      setError("No items in session");
      addToast("No items in session", "error");
      return;
    }

    // Refused before anything is reserved: a record filed in the wrong tenant
    // cannot be moved by the person who filed it. The items stay staged.
    const target = destinationRef.current ?? confirmedWorkspace(workspaceRef.current);
    if (!target && !(captureSessionRef.current && sessionEvidenceIdRef.current)) {
      setError(WORKSPACE_UNCONFIRMED_MESSAGE);
      addToast(WORKSPACE_UNCONFIRMED_MESSAGE, "error");
      refreshPlatformContext();
      return;
    }

    setSessionCompletingEvidence(true);
    setBusy(true);
    setError(null);
    setInfo("Preserving evidence...");
    setUploadProgress(0);
    recordActivity(FINALIZATION_STARTED);

    let captureSession = captureSessionRef.current;
    let evidenceId = sessionEvidenceIdRef.current;
    const recordKey = draftIdRef.current ?? captureSession?.captureSessionId ?? null;

    try {
      // ONE RECORD, ONE ORIGIN — checked BEFORE anything is reserved. The
      // add-path refuses a mixing item, but that is a UI affordance; this is
      // the claim itself. A draft that is mixed by any route — a resumed
      // session, a future caller — must not be sealed under one origin.
      const sealing = resolveDraftAcquisition(
        sessionItemsRef.current.map((i) => ({ sourceLabel: i.itemSourceLabel ?? i.source })),
      );
      if (sealing.kind === "MIXED_ORIGIN") {
        setMixedOrigin(mixedOriginPrompt(sealing));
        throw new Error("This session mixes capture origins.");
      }

      const freshSession = !captureSession || !evidenceId;
      if (!captureSession || !evidenceId) {
        // Decision 2 — the location is decided BEFORE the reservation, and a
        // failure is the person's call (Retry / without / Cancel), never silent.
        const location = await resolveFinishLocation();
        if (!location.ok) {
          setInfo("Finish cancelled. Nothing was reserved; your items are still staged.");
          return;
        }
        const rootType = deriveBatchEvidenceType(items.map((i) => i.mimeType));
        const primary = primaryItem(items);
        // The confirmed workspace, not always the personal one (2026-09-29, D13).
        // C-09 — the same attempt id while the previous open's session got no
        // confirmed reservation (its answer may have been lost: the server
        // replays the session and the record it reserved); a fresh one for
        // a new record or another workspace.
        const teamKey = target?.teamId ?? null;
        const attempt =
          captureSession && !evidenceId && captureAttemptRef.current?.teamId === teamKey
            ? captureAttemptRef.current
            : { id: Crypto.randomUUID(), teamId: teamKey };
        captureAttemptRef.current = attempt;
        const opened = await openDirectCaptureSession("PROOVRA_MOBILE_APP", { teamId: target?.teamId ?? null, clientAttemptId: attempt.id });
        captureSession = { captureSessionId: opened.captureSessionId, expiresAtUtc: opened.expiresAtUtc };
        captureSessionRef.current = captureSession;
        bindDestination(target);
        draftBoundRef.current = false;
        if (opened.reservedEvidenceId) {
          evidenceId = opened.reservedEvidenceId;
        } else {
          // PRO-NB-09 — the draft is bound to the record, as the web Finish binds
          // it: its plan rides on the record (the server checklist gate reads
          // it) and the seal FINALIZES the draft.
          const reservation = await reserveDirectCaptureEvidenceForDraft(
            captureSession,
            {
              type: rootType,
              mimeType: primary?.mimeType ?? "application/octet-stream",
              deviceTimeIso: new Date().toISOString(),
              // AUD-0035 — a picked file keeps its own name on the record.
              originalFileName: reservedOriginalFileName(primary),
              ...location.fields,
            },
            draftIdRef.current,
          );
          evidenceId = reservation.evidenceId;
          draftBoundRef.current = reservation.draftBound;
        }
        sessionEvidenceIdRef.current = evidenceId;
        setSessionEvidenceId(evidenceId);
      }
      const activeSession = captureSession;
      const activeEvidenceId = evidenceId;

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];

        // M5 — a resumed item already declared + PUT to storage is skipped, so
        // completion never re-uploads it (no duplicate parts / artifacts).
        if (item.uploaded) {
          setUploadProgress(Math.round(((i + 1) / items.length) * 85));
          continue;
        }

        setSessionState(
          sessionItemsRef.current.map((current) =>
            current.id === item.id
              ? { ...current, uploading: true, error: null, uploadProgress: 10 }
              : current
          )
        );

        // Declare the digest to the session, then upload the bytes through
        // the canonical part presign (never as JSON). The part index is
        // SERVER-AUTHORITATIVE (contract C): after every part the session
        // already holds, re-read and retried on PART_ALREADY_DECLARED.
        const declared = await uploadDirectCaptureItemAllocated(
          activeSession,
          activeEvidenceId,
          {
            uri: item.uri,
            mimeType: item.mimeType,
            durationMs: item.durationMs,
            originalFilename: item.originalFilename,
            source: item.source,
            privateRole: item.role,
            privateNote: item.privateNote,
            checklistStepId: item.checklistStepId,
            sourceLabel: item.sourceNote,
            // F-P1-09 — a clip recorded muted states that no audio was recorded.
            clientSignals: videoAudioClientSignals(item.audioRecorded),
          },
          {
            freshSession,
            taken: sessionItemsRef.current.filter((c) => c.uploaded).map((c) => c.partIndex),
            // Free audit F-11 — the PUT deadline now scales with the file
            // (uploadDirectCaptureItem), and a dropped connection, a timeout,
            // a busy server or an expired upload URL is retried at the SAME
            // part (jittered backoff, Retry-After honoured) instead of failing
            // the whole Finish. A signed-out session stops retrying.
            retry: { ...DEFAULT_CAPTURE_RETRY, shouldStop: () => getAuthToken() === null },
          },
        );

        setSessionState(
          sessionItemsRef.current.map((current) =>
            current.id === item.id
              ? { ...current, partIndex: declared.partIndex, uploading: false, uploaded: true, uploadProgress: 100 }
              : current
          )
        );
        // Durable at once: a restart after this point never re-declares it.
        void persistSession();

        setUploadProgress(Math.round(((i + 1) / items.length) * 85));
      }

      setInfo("Finalizing evidence...");
      setUploadProgress(92);

      // The server re-hashes every stored item, compares each with its
      // declared digest, and only then signs and binds the session.
      //
      // ONE finalization for every acquisition method. A screen session seals
      // through the route its manifest belongs to; an ordinary phone capture
      // through /complete. The screens no longer decide this for themselves —
      // that is what made the product have two endings.
      await completeAcquisition(activeSession, acquisitionRef.current);

      // PRO-NB-04 — sealed: the durable record goes NOW, not after the report
      // wait, so an app killed while waiting never offers a sealed capture again.
      await clearCaptureSession({ captureSessionId: activeSession.captureSessionId, draftId: draftIdRef.current });
      // PRO-NB-05 — the server holds every part: the device copies go.
      const sealedUris = sessionItemsRef.current.map((it) => it.uri);
      void deleteCaptureFiles(sealedUris).then(() => sweepUploadCopies());

      setUploadProgress(96);
      await pollReport(activeEvidenceId);
      setUploadProgress(100);

      // The sealed record's trusted timestamp: a missing one is said NOW, in
      // place of the plain success message — not discovered later on the record.
      let timestampNotice: ReturnType<typeof sealedTimestampNotice> = null;
      try {
        const sealed = await apiFetch(`/v1/evidence/${activeEvidenceId}`);
        timestampNotice = sealedTimestampNotice(sealed?.evidence ?? sealed);
      } catch {
        // The record page states the timestamp state; nothing is claimed here.
      }
      if (timestampNotice) {
        addToast(`${timestampNotice.title}. ${timestampNotice.message}`, "warning");
      } else {
        addToast("Evidence created successfully", "success", 2000);
      }

      // Records captured together as separate evidence are linked once BOTH
      // have sealed; a failure here never undoes the seal (it is retried at
      // the next seal of the group).
      const group = linkGroupRef.current;
      const sealedKey = recordKey ?? activeSession.captureSessionId;
      if (group) {
        const linked = await recordSealedAndLink(group, sealedKey, activeEvidenceId).catch(() => "FAILED" as const);
        if (linked === "LINKED") addToast("Linked to the record captured with it", "info");
        else if (linked === "WAITING") addToast("It will be linked to the record captured with it once that one is finished.", "info");
      }

      // M5 — completion confirmed: drop the durable record so it can never be
      // offered for resume again.
      // The draft has done its job; closing it records the session as
      // finalized rather than leaving an orphan DRAFT behind.
      const finishedKey = { captureSessionId: activeSession.captureSessionId, draftId: draftIdRef.current };
      if (draftIdRef.current) {
        // PRO-NB-09 — a draft bound at reservation was FINALIZED by the seal;
        // only an unbound one (an older API) is still closed the old way.
        if (!draftBoundRef.current) await discardCaptureDraft(draftIdRef.current).catch(() => undefined);
        draftIdRef.current = null;
      }
      draftBoundRef.current = false;
      await clearCaptureSession(finishedKey);
      sessionEvidenceIdRef.current = null;
      captureSessionRef.current = null;
      acquisitionRef.current = null;
      carriedLocationRef.current = null;
      setCarriedLocation(null);
      linkGroupRef.current = null;
      linkRegisteredRef.current = null;
      bindDestination(null);
      setSessionEvidenceId(null);
      setSessionState([]);
      setInfo(null);
      setError(null);
      setBusy(false);
      setSessionCompletingEvidence(false);
      setUploadProgress(0);

      router.push(`/evidence/${activeEvidenceId}`);
    } catch (err) {
      // PRO-NB-01 — an ordinary capture whose server session closed (its window
      // passed, it was reaped): the files are still on this device, so the
      // session is re-opened by the next Finish with a new attempt, as the
      // screen surface does for a gone session. Nothing is deleted.
      // Review gap 2 — NOT when the record was already SEALED: it exists as
      // evidence, so what it holds is never uploaded again into a second
      // record. Only items it does not hold stay here, as a separate capture.
      if (isRecordSealed(err) && !acquisitionRef.current) {
        const remaining = sessionItemsRef.current
          .filter((it) => !it.uploaded)
          .map((it, i) => ({ ...it, partIndex: i, uploading: false, uploadProgress: 0, error: null }));
        captureSessionRef.current = null;
        sessionEvidenceIdRef.current = null;
        captureAttemptRef.current = null;
        draftBoundRef.current = false;
        setSessionEvidenceId(null);
        setSessionState(remaining);
        if (recordKey) await clearCaptureSession({ captureSessionId: recordKey, draftId: draftIdRef.current });
        // The draft was consumed by the seal: what remains starts its own.
        draftIdRef.current = null;
        if (remaining.length > 0) void persistSession();
        const sealedMsg =
          remaining.length > 0
            ? "This capture was already sealed and is in your library. What you added afterwards is not part of it and is still here — tap Finish & Sign to file it as a separate record."
            : "This capture was already sealed and is in your library. Nothing was uploaded again.";
        setError(sealedMsg);
        addToast(sealedMsg, "warning");
        return;
      }
      if (isSessionGone(err) && !acquisitionRef.current) {
        captureSessionRef.current = null;
        sessionEvidenceIdRef.current = null;
        captureAttemptRef.current = null;
        draftBoundRef.current = false;
        setSessionEvidenceId(null);
        const reopened = sessionItemsRef.current.map((it, i) => ({
          ...it,
          partIndex: i,
          uploaded: false,
          uploading: false,
          uploadProgress: 0,
          error: null,
        }));
        setSessionState(reopened);
        if (recordKey) await clearCaptureSession({ captureSessionId: recordKey, draftId: draftIdRef.current });
        void persistSession();
        const reopenMsg =
          "The capture window closed before it was finished. Nothing was lost: your items are still here — tap Finish & Sign again to file them.";
        setError(reopenMsg);
        addToast(reopenMsg, "warning");
        return;
      }
      const safe = toSafeUserError(err, { message: "Failed to finish session" });
      const msg = safe.message;
      setError(msg);
      // Free audit F-04 — a record / storage / plan refusal names its next
      // step: the native Billing screen (which states, on a store build, where
      // a plan can be bought).
      const action = nativeErrorAction(safe);
      setErrorAction(action ? { forMessage: msg, label: action.label, onPress: () => router.push(action.route as "/billing") } : null);
      addToast(msg, "error");
    } finally {
      setBusy(false);
      setSessionCompletingEvidence(false);
    }
  }, [addToast, pollReport, router, setSessionState, isRecording, recordActivity, resolveFinishLocation, persistSession, bindDestination]);

  // The camera's own controls (web CaptureCameraOverlay): which lens, and the light.
  const [facing, setFacing] = useState<"back" | "front">("back");
  const [flashOn, setFlashOn] = useState(false);

  const formatRecordingTime = (seconds: number) =>
    `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  /**
   * WEB INTAKE ACTIONS (CaptureDropzone): Files, Photo, Video, Audio.
   *
   * Switching source mid-session is allowed: staging into the canonical draft
   * derives the record's type from what was actually staged at finalize — a
   * uniform session keeps its kind, a mixed one is DOCUMENT, exactly as the
   * web derives it. The web's "Folder" action has no phone equivalent: the
   * system document picker cannot select a directory.
   */
  const runIntakeAction = (kind: CaptureKind) => {
    if (isRecording) {
      addToast("Stop the current recording before changing type", "warning");
      return;
    }
    setActiveIndex(CAPTURE_TYPES.indexOf(kind));
    setCameraOpen(false);
    setError(null);
    setInfo(null);
    setShowSettingsLink(false);
    if (kind !== "AUDIO") void openPickerOrCamera(kind);
  };

  const totalBytes = sessionItems.reduce((sum, i) => sum + (i.sizeBytes ?? 0), 0);
  const hasItems = sessionItems.length > 0;
  const hasItemsLive = hasItems;
  // A server draft already offered as a pending record is not offered twice.
  const visibleDrafts = serverDrafts.filter(
    (d) =>
      d.id !== draftIdRef.current &&
      !pendingRecords.some(
        (r) => d.id === r.draftId || (r.captureSessionId === r.evidenceId && d.id === r.captureSessionId),
      ),
  );

  /**
   * Open a screen source. Its recording is ALWAYS its own record: with a live
   * session on this screen, the person is asked to keep that session as a
   * separate record linked to the new recording (nothing is discarded).
   * The Location choice travels with it, to be read BEFORE recording starts.
   */
  const openScreenSource = (route: ScreenSourceRoute, linkGroup: string | null) => {
    router.push({
      pathname: route,
      params: {
        useLocation: useLocationRef.current ? "1" : "0",
        ...(templateRef.current?.locationRequirement === "required" ? { locationRequired: "1" } : {}),
        ...(linkGroup ? { linkGroup } : {}),
      },
    });
  };
  const runScreenSource = (route: ScreenSourceRoute) => {
    if (sessionItemsRef.current.length > 0) {
      setLinkOffer({ kind: "screen", route });
      return;
    }
    openScreenSource(route, null);
  };
  const acceptLinkOffer = async () => {
    const offer = linkOffer;
    setLinkOffer(null);
    if (!offer) return;
    const group = await setAsideLiveRecordLinked();
    if (offer.kind === "screen") {
      // The new recording joins the group on its own screen; this screen is
      // empty again and belongs to no group.
      linkGroupRef.current = null;
      openScreenSource(offer.route, group);
      return;
    }
    addToast("Your recording is kept as its own pending record. This item starts a separate record linked to it.", "info");
    await addCapturedItemToSession(offer.input);
  };

  const INTAKE_ACTIONS: ReadonlyArray<{ kind: CaptureKind; label: string; helper: string }> = [
    // Web parity: CaptureDropzone labels this intake "Files" (apps/web/components/capture-v2/CaptureDropzone.tsx).
    { kind: "DOCUMENT", label: "Files", helper: "Photos, video, audio, PDFs" },
    { kind: "PHOTO", label: "Photo", helper: "Camera capture" },
    { kind: "VIDEO", label: "Video", helper: "Record clip" },
    { kind: "AUDIO", label: "Audio", helper: "Record note" },
  ];

  // REQUIREMENT ACTIONS. "Add file" opens the document picker; "Assign a file"
  // opens the first unassigned item's existing assignment sheet.
  const assignForStep = () => {
    const first = sessionItemsRef.current.find((i) => !i.checklistStepId);
    if (first) setAssignRequestId(first.id);
  };
  // What the device answered, or what a recording carries — stated in the
  // always-visible summary, not only inside the collapsed setup.
  const locationStatusLine = carriedLocationStatus(carriedLocation) ?? (useLocation ? locationCheck : null);
  const workspaceForSummary = destination ? { state: "resolved" as const, ...destination } : workspace;
  const modeLabel = planMode === "CHECKLIST_REQUIRED" ? "Guided" : "Flexible";
  const locationSummary = carriedLocation?.recordedAtStart
    ? "Set by recording"
    : useLocation
      ? "Included"
      : template?.locationRequirement === "required"
        ? "Off — required"
        : "Off";

  /**
   * THE NEXT ACTION, ALWAYS IN REACH. A safe-area-aware footer below the
   * scroll area (ProovraScreen `footer`): with nothing staged it offers the
   * first add; once something is staged it states the readiness verdict and
   * carries Finish & Sign, which now opens a review sheet before sealing.
   */
  const footer = personalSpaceBlocked ? null : hasItems ? (
    <View style={styles.footer} testID="capture-finish">
      <CaptureFinalReadiness readiness={sessionReadiness} busy={sessionCompletingEvidence} compact />
      <View style={styles.footerActions} accessibilityLabel={mobileCopy("Session final actions")}>
        <ProovraButton
          label={discarding ? mobileCopy("Clearing…") : mobileCopy("Clear Session")}
          variant="secondary"
          fullWidth={false}
          disabled={sessionCompletingEvidence || isRecording || discarding}
          onPress={() => setClearConfirmOpen(true)}
        />
        <View style={styles.footerPrimary}>
          <ProovraButton
            label={sessionCompletingEvidence ? `Finishing… ${uploadProgress}%` : `Finish & Sign (${sessionItems.length})`}
            loading={sessionCompletingEvidence}
            disabled={sessionCreatingEvidence || isRecording || !sessionReadiness.canFinalize}
            onPress={() => setReviewOpen(true)}
          />
        </View>
      </View>
    </View>
  ) : (
    <View style={styles.footer} testID="capture-finish-empty">
      <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
        {mobileCopy("Add your first file to get started.")}
      </ProovraText>
      <ProovraButton
        label={mobileCopy("Add files")}
        disabled={sessionCompletingEvidence || isRecording}
        onPress={() => runIntakeAction("DOCUMENT")}
      />
    </View>
  );

  return (
    // Capture is a full-screen flow and renders OUTSIDE the app shell, as the
    // web does: shell navigation must not be one tap away mid-recording
    // (RC-10, test/shell-gates.test.mjs). Back is disabled while recording.
    <ProovraScreen footer={footer}>
      <View style={styles.headerRow}>
        <ProovraButton label={mobileCopy("Back")} variant="ghost" fullWidth={false} disabled={isRecording} onPress={() => router.back()} />
      </View>

      {/*
        ONE COMPACT HEADER. The intake rail and the hero used to stand between
        the person and the add actions; the rail's later stages were not a
        real sequence. The header names the screen and the setup that governs
        the session; setup opens in place.
      */}
      <View style={styles.titleBlock} testID="capture-header">
        <ProovraText variant="h2" weight="bold" accessibilityRole="header">{mobileCopy("Capture Evidence")}</ProovraText>
        <ProovraText variant="label" color={theme.color.ink.secondary}>
          {mobileCopy("Drafts save your setup, notes and file details — not file contents. Files are uploaded and sealed when you Finish & Sign.")}
        </ProovraText>
      </View>

      {!personalSpaceBlocked ? (
        <ProovraCard style={styles.summaryCard} testID="capture-setup-summary">
          <CaptureDestination workspace={workspaceForSummary} />
          <View style={styles.summaryFacts}>
            <ProovraBadge label={template ? template.name : mobileCopy("No plan")} tone="neutral" />
            <ProovraBadge label={modeLabel} tone="neutral" />
            <ProovraBadge
              label={`Location: ${locationSummary}`}
              tone={!useLocation && template?.locationRequirement === "required" ? "risk" : "neutral"}
            />
          </View>
          {locationStatusLine ? (
            <ProovraText variant="label" color={theme.color.ink.secondary} testID="capture-location-status">
              {locationStatusLine}
            </ProovraText>
          ) : null}
          <ProovraButton
            label={setupOpen ? mobileCopy("Hide setup") : mobileCopy("Change setup")}
            variant="secondary"
            fullWidth={false}
            onPress={() => setSetupOpen((v) => !v)}
          />
          {setupOpen ? (
            <View style={styles.setupBody} testID="capture-setup">
              <CaptureTemplatePicker
                templates={templates}
                plan={template}
                onSelectPlan={selectTemplate}
                busy={sessionCompletingEvidence}
                hasSessionItems={hasItems}
              />
              <CaptureIntakeStructure
                planMode={planMode}
                onPlanMode={setPlanMode}
                useLocation={useLocation}
                onUseLocation={onUseLocation}
                busy={sessionCompletingEvidence}
                hasSessionItems={hasItems}
                locationStatus={null}
                locationLocked={!!carriedLocation?.recordedAtStart}
                locationRequirement={template?.locationRequirement}
              />
            </View>
          ) : null}
        </ProovraCard>
      ) : null}

      {pendingRecords.length > 0 ? (
        <ProovraCard style={styles.resumeCard} testID="capture-resume-banner">
          <ProovraText variant="h3" weight="semibold">
            {pendingRecords.length === 1 ? mobileCopy("Resume your capture?") : `${pendingRecords.length} unfinished captures`}
          </ProovraText>
          <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
            {pendingRecords.length === 1
              ? `An unfinished capture with ${pendingRecords[0].items.length} item${pendingRecords[0].items.length === 1 ? "" : "s"} was recovered. Resume to finish it, or discard it.`
              : mobileCopy("Each is its own evidence record. Resume one to finish it, or discard it — the others stay pending.")}
          </ProovraText>
          {pendingRecords.map((rec) => {
            const key = captureRecordKey(rec);
            const label = rec.acquisition ? screenAcquisitionLabel(rec.acquisition.mode) : `${rec.items.length} staged item${rec.items.length === 1 ? "" : "s"}`;
            return (
              <View key={key} style={styles.pendingRow} testID="capture-pending-record">
                <ProovraText variant="bodySm" weight="semibold">{label}</ProovraText>
                <ProovraText variant="label" color={theme.color.ink.muted}>
                  {`Last saved ${formatUserDateTime(rec.updatedAtIso)}${rec.linkGroupId ? " · linked to another capture" : ""}`}
                </ProovraText>
                <View style={styles.resumeActions}>
                  <ProovraButton
                    label={mobileCopy("Resume")}
                    accessibilityLabel={pendingRecords.length === 1 ? mobileCopy("Resume") : `Resume ${label}`}
                    fullWidth={false}
                    loading={resumingKey === key}
                    disabled={resuming || hasItemsLive}
                    onPress={() => void resumeSession(rec)}
                  />
                  <ProovraButton
                    label={mobileCopy("Discard")}
                    accessibilityLabel={pendingRecords.length === 1 ? mobileCopy("Discard") : `Discard ${label}`}
                    variant="danger"
                    fullWidth={false}
                    disabled={resuming}
                    onPress={() => void discardRecovered(rec)}
                  />
                </View>
              </View>
            );
          })}
          {hasItemsLive ? (
            <ProovraText variant="label" color={theme.color.ink.muted}>
              {mobileCopy("Finish or clear the session below before resuming another capture.")}
            </ProovraText>
          ) : null}
        </ProovraCard>
      ) : null}
      {staleRecovered ? (
        <ProovraText variant="bodySm" color={theme.color.ink.muted} style={styles.staleNote}>
          {mobileCopy("An earlier unfinished capture expired and was cleared. Start a new capture below.")}
        </ProovraText>
      ) : null}
      {!hasItems && !personalSpaceBlocked ? (
        <CaptureDraftsBanner
          drafts={visibleDrafts}
          open={draftsOpen}
          onOpen={() => setDraftsOpen(true)}
          onClose={() => setDraftsOpen(false)}
          onResume={(d) => void resumeServerDraft(d)}
          onDelete={(d) => void deleteServerDraft(d)}
          busyId={draftBusyId}
        />
      ) : null}

      {personalSpaceBlocked ? (
        <View testID="personal-space-blocked">
          <ProovraEmptyState title={PERSONAL_SPACE_UNAVAILABLE_TITLE} message={PERSONAL_SPACE_UNAVAILABLE_MESSAGE} />
        </View>
      ) : (
        <>
          {resumedDraft && !reattachDismissed && !hasItems ? (
            <CaptureDraftReattachNotice detail={resumedDraft} plan={template} onDismiss={() => setReattachDismissed(true)} />
          ) : null}

          {/* ADD EVIDENCE — first, and the one place material enters. */}
          <ProovraCard style={styles.block} testID="capture-intake-actions">
            <View style={styles.dropHead}>
              <View style={{ flex: 1, gap: 2 }}>
                <ProovraText variant="h3" weight="semibold">{hasItems ? mobileCopy("Add more evidence") : mobileCopy("Add evidence")}</ProovraText>
                <ProovraText variant="label" color={theme.color.ink.secondary}>
                  {hasItems
                    ? `${sessionItems.length} item${sessionItems.length === 1 ? "" : "s"} staged. Add more at any time before Finish & Sign.`
                    : mobileCopy("Add your first file to get started.")}
                </ProovraText>
              </View>
            </View>
            <View style={styles.actionGrid} accessibilityLabel={mobileCopy("Evidence intake actions")}>
              {INTAKE_ACTIONS.map((a, idx) => {
                const active = activeType === a.kind && (a.kind === "AUDIO" || cameraOpen);
                return (
                  <Pressable
                    key={a.kind}
                    accessibilityRole="button"
                    accessibilityLabel={a.label}
                    accessibilityHint={a.helper}
                    accessibilityState={{ selected: active, disabled: sessionCompletingEvidence }}
                    disabled={sessionCompletingEvidence}
                    onPress={() => runIntakeAction(a.kind)}
                    style={[
                      styles.actionTile,
                      idx === 0 ? styles.actionTilePrimary : null,
                      active ? styles.actionTileActive : null,
                    ]}
                  >
                    <ProovraText variant="bodySm" weight="semibold" color={idx === 0 ? theme.color.accent.a600 : theme.color.ink.primary}>{a.label}</ProovraText>
                    <ProovraText variant="label" color={theme.color.ink.secondary}>{a.helper}</ProovraText>
                  </Pressable>
                );
              })}
            </View>

            {/*
             * NATIVE ACQUISITION SOURCES (UC-2 / UC-3 / UC-5). They open their
             * own screens because each drives a protected native engine
             * (ReplayKit on iOS, MediaProjection on Android) with its own
             * permission ceremony; what they acquire comes back here to be
             * reviewed and finished by the one Finish & Sign.
             */}
            <View style={styles.sourcesBlock}>
              <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>
                {mobileCopy("Screen recording")}
              </ProovraText>
              {Platform.OS === "android" ? (
                <>
                  <ProovraButton
                    label={mobileCopy("Screen capture")}
                    variant="secondary"
                    disabled={isRecording || sessionCompletingEvidence}
                    onPress={() => runScreenSource("/screen-capture")}
                  />
                  <ProovraButton
                    label={mobileCopy("Continuous screen capture")}
                    variant="secondary"
                    disabled={isRecording || sessionCompletingEvidence}
                    onPress={() => runScreenSource("/continuous-capture")}
                  />
                </>
              ) : (
                /*
                 * T-19 / RC-19 — iOS has no single-shot screen capture: ReplayKit
                 * records through Apple's system broadcast, which is the
                 * CONTINUOUS flow, and the control is named for the flow it opens.
                 */
                <>
                  <ProovraButton
                    label={mobileCopy("Continuous screen capture")}
                    variant="secondary"
                    disabled={isRecording || sessionCompletingEvidence}
                    onPress={() => runScreenSource("/continuous-capture")}
                  />
                  <ProovraText variant="label" color={theme.color.ink.muted}>
                    {mobileCopy("On iPhone and iPad, screen capture records continuously through Apple's screen broadcast until you stop it.")}
                  </ProovraText>
                </>
              )}
              {isSessionActive ? (
                <ProovraText variant="label" color={theme.color.ink.muted}>
                  {mobileCopy("A screen recording is always its own evidence record. Your current session is kept as a separate pending record.")}
                </ProovraText>
              ) : null}
            </View>
          </ProovraCard>

          {activeType === "AUDIO" ? (
            /* Web "Audio Recorder" card: Start Recording / Stop / Discard / Add to Session. */
            <ProovraCard style={styles.audioCard} testID="capture-audio-recorder">
              <View style={styles.dropHead}>
                <ProovraText variant="h3" weight="semibold">{mobileCopy("Audio Recorder")}</ProovraText>
                {!isRecording ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={mobileCopy("Close audio recorder")}
                    hitSlop={8}
                    onPress={() => {
                      setAudioPending(null);
                      setActiveIndex(CAPTURE_TYPES.indexOf("DOCUMENT"));
                    }}
                  >
                    <ProovraText variant="h3" color={theme.color.ink.muted}>×</ProovraText>
                  </Pressable>
                ) : null}
              </View>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {isRecording
                  ? `Recording ${formatRecordingTime(recordSeconds)}`
                  : audioPending
                    ? `Recording ready${audioPending.durationMs ? ` · ${formatRecordingTime(Math.round(audioPending.durationMs / 1000))}` : ""}. Add it to the session or discard it.`
                    : mobileCopy("Record audio evidence with this device microphone. Stop, then add the recording to the current evidence session.")}
              </ProovraText>
              <View style={styles.audioActions}>
                <ProovraButton
                  label={mobileCopy("Start Recording")}
                  fullWidth={false}
                  loading={busy && !isRecording}
                  disabled={sessionCompletingEvidence || sessionCreatingEvidence || busy || isRecording || !!audioPending}
                  onPress={handleStartAudioRecording}
                />
                <ProovraButton label={mobileCopy("Stop")} variant="secondary" fullWidth={false} disabled={!isRecording} onPress={handleStopAudioRecording} />
                <ProovraButton label={mobileCopy("Discard")} variant="secondary" fullWidth={false} disabled={isRecording || !audioPending} onPress={() => setAudioPending(null)} />
                <ProovraButton label={mobileCopy("Add to Session")} fullWidth={false} disabled={!audioPending || sessionCompletingEvidence} onPress={() => void addAudioToSession()} />
              </View>
            </ProovraCard>
          ) : cameraOpen && activeType !== "DOCUMENT" ? (
            /* Web CaptureCameraOverlay. */
            <ProovraCard style={styles.cameraCard} testID="capture-camera">
              <View>
                <CameraView
                  ref={cameraRef}
                  style={styles.cameraPreview}
                  facing={facing}
                  mode={activeType === "VIDEO" ? "video" : "picture"}
                  mute={activeType === "VIDEO" && (clipMuted ?? videoAudioMode === "WITHOUT_AUDIO")}
                  flash={flashOn ? "on" : "off"}
                />
                <View style={styles.overlayTopLeft}>
                  <Text style={styles.overlayBadge}>
                    {activeType === "PHOTO" ? mobileCopy("Capture Photo") : isRecording ? `REC ${formatRecordingTime(recordSeconds)}` : mobileCopy("Record Video")}
                  </Text>
                </View>
                <View style={styles.overlayTopRight}>
                  <Text style={styles.counterBadge}>{`${sessionItems.length} added`}</Text>
                </View>
              </View>
              <View style={styles.cameraControls}>
                <ProovraText variant="label" color={theme.color.ink.muted} center>
                  {activeType === "PHOTO"
                    ? mobileCopy("Capture repeatedly to add multiple photos into one evidence record.")
                    : isRecording
                      ? `Recording… ${formatRecordingTime(recordSeconds)}`
                      : mobileCopy("Record a clip, it will be auto-added to the same evidence session.")}
                </ProovraText>
                <ProovraText variant="label" color={theme.color.ink.secondary} center>
                  {facing === "back" ? mobileCopy("Rear camera") : mobileCopy("Front camera")}
                </ProovraText>
                {activeType === "VIDEO" && (clipMuted ?? videoAudioMode === "WITHOUT_AUDIO") ? (
                  <ProovraText
                    variant="bodySm"
                    color={theme.color.status.pending.fg}
                    center
                    testID="capture-video-no-audio-notice"
                  >
                    {VIDEO_WITHOUT_AUDIO_NOTICE}
                  </ProovraText>
                ) : null}
                {activeType === "PHOTO" ? (
                  <ProovraButton label={mobileCopy("Add to Evidence Session")} loading={busy || sessionCreatingEvidence} disabled={sessionCompletingEvidence} onPress={handleTakePhoto} />
                ) : (
                  <ProovraButton
                    label={isRecording ? mobileCopy("Stop & Add") : mobileCopy("Record")}
                    variant={isRecording ? "danger" : "primary"}
                    disabled={busy || sessionCompletingEvidence || sessionCreatingEvidence}
                    onPress={isRecording ? handleStopRecording : handleStartRecording}
                  />
                )}
                <View style={styles.audioActions}>
                  {activeType === "PHOTO" ? (
                    <ProovraButton label={flashOn ? mobileCopy("Flash on") : mobileCopy("Flash")} accessibilityLabel={mobileCopy("Flash")} variant="secondary" fullWidth={false} disabled={busy} onPress={() => setFlashOn((v) => !v)} />
                  ) : null}
                  <ProovraButton label={mobileCopy("Flip")} variant="secondary" fullWidth={false} disabled={busy || isRecording} onPress={() => setFacing((f) => (f === "back" ? "front" : "back"))} />
                  <ProovraButton label={mobileCopy("Close")} accessibilityLabel={mobileCopy("Close camera")} variant="ghost" fullWidth={false} disabled={isRecording || busy} onPress={() => setCameraOpen(false)} />
                </View>
              </View>
            </ProovraCard>
          ) : null}

          {hasItems ? (
            <CaptureMaterialsBoard
              items={sessionItems}
              plan={template}
              planMode={planMode}
              readiness={sessionReadiness}
              busy={sessionCompletingEvidence}
              locked={isRecording}
              draftSaveState={draftSaveState}
              hasDraft={!!draftIdRef.current}
              onClearMappings={() => setSessionState(sessionItemsRef.current.map((i) => ({ ...i, checklistStepId: null })))}
              onRemovePending={() =>
                sessionItemsRef.current.filter((i) => !i.uploaded && !i.uploading).forEach((i) => removeFromSession(i.id))
              }
              onRemove={removeFromSession}
              onMap={(id, patch) => applyPlan(id, patch)}
              onUpdate={(id, patch) => applyPlan(id, patch)}
              assignRequestId={assignRequestId}
              onAssignRequestHandled={clearAssignRequest}
            />
          ) : null}

          <CaptureRequirements
            plan={template}
            planMode={planMode}
            readiness={sessionReadiness}
            stepItemCounts={stepItemCounts}
            busy={sessionCompletingEvidence || isRecording}
            onAddForStep={() => runIntakeAction("DOCUMENT")}
            onAssignForStep={assignForStep}
          />

          {hasItems ? (
            <CaptureSessionStatus
              readiness={sessionReadiness}
              busy={sessionCompletingEvidence}
              itemCount={sessionItems.length}
              sessionId={formatCaptureSessionId(sessionStartedAt ?? new Date())}
              plan={template}
              totalBytes={totalBytes}
              useLocation={useLocation}
              planMode={planMode}
              locationPermissionDenied={locationDenied}
            />
          ) : null}

          {/* T-15 — metadata-only AI QA of the staged session (CaptureSessionPanel.tsx:283). */}
          {hasItems ? (
            <CaptureAiReview
              plan={template}
              useLocation={useLocation}
              planMode={planMode}
              recommended={sessionReadiness.aiRecommendedReview}
              items={sessionItems.map((i) => ({
                id: i.id,
                fileName: i.originalFilename ?? i.id,
                mimeType: i.mimeType,
                sizeBytes: i.sizeBytes ?? 0,
                checklistStepId: i.checklistStepId ?? null,
                role: i.role ?? null,
                sourceLabel: i.sourceNote ?? null,
                // The session-wide switch IS each item's location signal, as the plan reads it.
                locationIncluded: useLocation,
              }))}
            />
          ) : null}

          {hasItems ? <CaptureActivityDisclosure events={activity} /> : null}

          {/* Guidance on demand: the trust statements and the workflow-quality
              criteria inform, but they are not the next action. */}
          <ProovraCard style={styles.block} testID="capture-guidance">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={mobileCopy("Help and guidance")}
                accessibilityState={{ expanded: guidanceOpen }}
                onPress={() => setGuidanceOpen((v) => !v)}
                style={styles.disclosureRow}
              >
                <ProovraText variant="bodySm" weight="semibold">{mobileCopy("Help and guidance")}</ProovraText>
                <ProovraText variant="label" color={theme.color.ink.muted}>{guidanceOpen ? mobileCopy("Hide") : mobileCopy("Show")}</ProovraText>
              </Pressable>
              {guidanceOpen ? (
                <View style={{ gap: theme.space.s2 }}>
                  <CaptureTrustStatements />
                  <CaptureReadinessPanel readiness={captureReadiness} itemCount={sessionItems.length} />
                  {hasItems ? <CaptureSuggestionsPanel readiness={captureReadiness} /> : null}
                </View>
              ) : null}
          </ProovraCard>

          {/*
            REVIEW BEFORE SIGNING. Finish & Sign used to seal on the first tap.
            This sheet shows what will be sealed and what sealing does; its
            confirm calls the existing completeSession, whose guards all apply.
          */}
          <ProovraSheet visible={reviewOpen} title={mobileCopy("Review before signing")} onClose={() => setReviewOpen(false)}>
            <View testID="capture-review-sheet" style={{ gap: theme.space.s2 }}>
              <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>
                {`${sessionItems.length} item${sessionItems.length === 1 ? "" : "s"} · ${formatCaptureFileSize(totalBytes)}`}
              </ProovraText>
              {sessionItems.slice(0, 8).map((i) => {
                const step = template?.steps.find((s) => s.id === i.checklistStepId) ?? null;
                return (
                  <ProovraText key={i.id} variant="label" numberOfLines={1}>
                    {`${i.originalFilename ?? i.id} — ${step ? step.title : "Not assigned"}`}
                  </ProovraText>
                );
              })}
              {sessionItems.length > 8 ? (
                <ProovraText variant="label" color={theme.color.ink.muted}>{`+${sessionItems.length - 8} more`}</ProovraText>
              ) : null}
              <ProovraText variant="label" color={theme.color.ink.secondary}>
                {`${template ? template.name : "No plan"} · ${modeLabel} · Location ${useLocation ? "included" : "not included"}`}
              </ProovraText>
              {sessionReadiness.warnings.length > 0 ? (
                <ProovraText variant="label" color={theme.color.status.pending.fg}>
                  {`${sessionReadiness.warnings.length} warning${sessionReadiness.warnings.length === 1 ? "" : "s"} to consider: ${sessionReadiness.warnings
                    .slice(0, 3)
                    .map((w) => w.label)
                    .join("; ")}. Warnings do not stop signing.`}
                </ProovraText>
              ) : null}
              <ProovraText variant="label" color={theme.color.ink.secondary}>
                {mobileCopy("Signing creates the evidence record in your workspace, uploads each file, has the server recompute its SHA-256 fingerprint, and seals the record. The report and package follow. It does not establish that the content is true, who authored it, or where it was captured.")}
              </ProovraText>
            </View>
            <ProovraButton
              label={mobileCopy("Sign and finalize")}
              disabled={sessionCompletingEvidence || !sessionReadiness.canFinalize}
              onPress={() => {
                setReviewOpen(false);
                void completeSession();
              }}
            />
            <ProovraButton label={mobileCopy("Back to capture")} variant="ghost" onPress={() => setReviewOpen(false)} />
          </ProovraSheet>

          {/*
            DECISION 3 — a screen recording is sealed as its own record. What
            would mix with it is offered as a SEPARATE record linked to it;
            it is never staged into the recording's session.
          */}
          <ProovraSheet
            visible={linkOffer !== null}
            title={mobileCopy("Add as a separate linked record?")}
            onClose={() => setLinkOffer(null)}
          >
            <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
              {linkOffer?.kind === "screen"
                ? mobileCopy("Screen recordings are sealed as their own evidence record. Keep your current session as a separate record linked to this new recording? Nothing you have staged is lost.")
                : mobileCopy("Screen recordings are sealed as their own evidence record. Add this as a separate record linked to this recording?")}
            </ProovraText>
            <ProovraButton label={mobileCopy("Add as a separate linked record")} onPress={() => void acceptLinkOffer()} />
            <ProovraButton label={mobileCopy("Not now")} variant="ghost" onPress={() => setLinkOffer(null)} />
          </ProovraSheet>

          {/*
            TWO ORIGINS MET IN ONE DRAFT.
            A statement with a next step, not a silent refusal. Nothing staged
            is discarded by either action here.
          */}
          <ProovraSheet
            visible={mixedOrigin !== null}
            title={mixedOrigin?.title ?? ""}
            onClose={() => setMixedOrigin(null)}
          >
            <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
              {mixedOrigin?.message ?? ""}
            </ProovraText>
            <ProovraButton
              label={mixedOrigin?.finishLabel ?? "Finish this capture first"}
              onPress={() => {
                setMixedOrigin(null);
                void completeSession();
              }}
            />
            <ProovraButton
              label={mixedOrigin?.cancelLabel ?? "Not now"}
              variant="ghost"
              onPress={() => setMixedOrigin(null)}
            />
          </ProovraSheet>

          {/* Web "Clear this evidence session?" — Clear is a server transition (discardSession). */}
          <ProovraConfirmSheet
            visible={clearConfirmOpen}
            title={mobileCopy("Clear this evidence session?")}
            consequence={clearSessionConsequence(sessionEvidenceId)}
            cancelLabel="Keep Session"
            confirmLabel="Clear Session"
            tone="danger"
            busy={discarding}
            onCancel={() => setClearConfirmOpen(false)}
            onConfirm={() => {
              setClearConfirmOpen(false);
              void discardSession();
            }}
          />

          {error ? <ProovraText variant="bodySm" color={theme.color.status.risk.fg}>{error}</ProovraText> : null}
          {error && errorAction && errorAction.forMessage === error ? (
            <ProovraButton label={errorAction.label} variant="secondary" fullWidth={false} onPress={errorAction.onPress} />
          ) : null}
          {info ? <ProovraText variant="bodySm" color={theme.color.ink.secondary}>{info}</ProovraText> : null}
          {showSettingsLink ? <ProovraButton label={mobileCopy("Open Settings")} variant="secondary" onPress={() => Linking.openSettings()} /> : null}
        </>
      )}

    </ProovraScreen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: "row", marginTop: theme.space.s2, marginBottom: theme.space.s1 },
  titleBlock: { gap: 4, marginBottom: theme.space.s3 },
  summaryCard: { gap: theme.space.s2, marginBottom: theme.space.s3 },
  summaryFacts: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2 },
  setupBody: { gap: theme.space.s3, marginTop: theme.space.s2, paddingTop: theme.space.s3, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.color.border.subtle },
  resumeCard: { gap: theme.space.s2, marginBottom: theme.space.s3, borderColor: theme.color.accent.a500 },
  resumeActions: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2, marginTop: theme.space.s2 },
  pendingRow: { gap: 2, paddingTop: theme.space.s2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.color.border.subtle },
  staleNote: { marginBottom: theme.space.s3 },
  block: { marginBottom: theme.space.s3 },
  dropHead: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: theme.space.s2 },
  actionGrid: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2, marginVertical: theme.space.s3 },
  actionTile: {
    flexBasis: "47%",
    flexGrow: 1,
    minHeight: 56,
    borderWidth: 1,
    borderColor: theme.color.border.default,
    borderRadius: theme.radius.md,
    backgroundColor: theme.color.surface.card,
    padding: theme.space.s3,
    gap: 2,
  },
  actionTilePrimary: { flexBasis: "100%", borderColor: theme.color.accent.a500, backgroundColor: theme.color.accent.a050 },
  actionTileActive: { borderColor: theme.color.accent.a600, borderWidth: 2 },
  sourcesBlock: { gap: theme.space.s2, paddingTop: theme.space.s3, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.color.border.subtle },
  cameraCard: { padding: 0, overflow: "hidden", marginBottom: theme.space.s3 },
  audioCard: { gap: theme.space.s2, marginBottom: theme.space.s3 },
  audioActions: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2 },
  cameraPreview: { height: 380, width: "100%" },
  overlayTopLeft: { position: "absolute", top: 12, left: 12 },
  overlayTopRight: { position: "absolute", top: 12, right: 12 },
  overlayBadge: { backgroundColor: "rgba(15,23,42,0.78)", color: "#FFFFFF", paddingHorizontal: 10, paddingVertical: 6, borderRadius: theme.radius.pill, fontSize: 12, fontWeight: "700", overflow: "hidden" },
  counterBadge: { backgroundColor: theme.color.semantic.success, color: "#FFFFFF", paddingHorizontal: 10, paddingVertical: 6, borderRadius: theme.radius.pill, fontSize: 12, fontWeight: "800", overflow: "hidden" },
  cameraControls: { padding: theme.space.s3, gap: theme.space.s2 },
  footer: { gap: theme.space.s2 },
  footerActions: { flexDirection: "row", alignItems: "center", gap: theme.space.s2 },
  footerPrimary: { flex: 1 },
  disclosureRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 },
});

/** The two screen sources Capture opens (declared last: the routes themselves sit under the platform gate above). */
type ScreenSourceRoute = "/screen-capture" | "/continuous-capture";
