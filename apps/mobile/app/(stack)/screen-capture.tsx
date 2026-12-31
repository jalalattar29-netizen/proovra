import { useMobileCopy } from "../../src/mobile-copy";
/**
 * UC-2 — Android Direct Screen Capture screen.
 *
 * User-initiated only. It explains what Android will ask and what PROOVRA can and
 * cannot establish BEFORE capture, starts the bounded native session (Android's
 * own consent dialog + a foreground-service notification with Capture Frame /
 * Stop actions), lets the user leave PROOVRA to show the target content and
 * trigger frames from the notification (or the in-app button), then — on Stop —
 * reviews and seals the frames into ONE Evidence record through the canonical
 * pipeline. Android-only; respects the Personal-Space capture gate. Reconnects to
 * an in-flight session on return so a new CaptureSession is never created.
 *
 * Phase 10: presentation converged onto the canonical kit. The native module,
 * flow reducer, listeners, reconnect and sealing pipeline are UNCHANGED.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Platform, Switch, View, StyleSheet } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";

import { useToast } from "../../src/toast-context";
import { usePersonalSpaceAllowed } from "../../src/usePersonalSpaceAllowed";
import { PERSONAL_SPACE_UNAVAILABLE_MESSAGE, PERSONAL_SPACE_UNAVAILABLE_TITLE } from "../../src/personal-space";
import {
  WORKSPACE_UNCONFIRMED_MESSAGE,
  confirmedWorkspace,
  refreshPlatformContext,
  resolveWorkspace,
  usePlatformContext,
} from "../../src/product/platform-context";
import { CaptureDestination } from "../../src/ui/capture-destination";import { useAuth } from "../../src/auth-context";
import { discardScreenCaptureFiles, ScreenStagingError, stageScreenCapture } from "../../src/screen-capture";
import {
  clearPendingScreenStaging,
  loadPendingScreenStaging,
  savePendingScreenStaging,
  type PendingScreenStaging,
} from "../../src/capture/screen-staging-store";
import { discardDirectCaptureSession } from "../../src/direct-capture";
import {
  claimResidue,
  clearOwnedScreenCaptureLedger,
  FOREIGN_RESIDUE_COPY,
  frameResidueId,
  ownedRecoveredScreenCapture,
} from "../../src/capture/native-residue-owner";

import { releaseDirectSessionOrKeep } from "../../src/capture/stale-capture-release";
import {
  ensureCaptureNotificationPermission,
  NOTIFICATION_DENIED_COPY,
} from "../../src/capture/notification-permission";
import { captureRecordKey, saveCaptureSession, type PersistedCaptureWorkspace } from "../../src/capture/capture-session-store";
import { toScreenDraftItem } from "../../src/capture/screen-acquisition";
import {
  acquireLocationWithChoice,
  locationOutcomeMessage,
  locationParam,
  reservationLocationFields,
  type CarriedLocation,
} from "../../src/capture/device-location";
import { registerLinkedRecord } from "../../src/capture/capture-links";
import { openCaptureDraft } from "../../src/capture/capture-draft";
import { setCaptureActive } from "../../src/capture/active-capture";
import { INITIAL_SCREEN_FLOW, screenFlowReducer } from "../../src/screen-capture-flow";
import {
  addScreenFrameListener,
  addScreenStoppedListener,
  captureScreenFrame,
  getScreenCaptureState,
  isScreenCaptureSupported,
  startScreenCapture,
  stopScreenCapture,
  type ScreenCaptureResult,
} from "../../modules/proovra-screen-capture";
import { theme } from "../../src/theme/theme";
import { toSafeUserError } from "../../src/errors/safe-error";
import {
  ProovraScreen,
  ProovraCard,
  ProovraSection,
  ProovraText,
  ProovraButton,
  ProovraBadge,
  ProovraEmptyState,
  ProovraLoadingState,
} from "../../src/ui";

export default function ScreenCaptureScreen() {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const toast = useToast();
  const personalSpace = usePersonalSpaceAllowed();
  // ET-DC-08 — the capture belongs to the ACTIVE workspace, as on /capture, fixed
  // when it starts. Nothing starts while that workspace is unknown (MOBILE-003).
  const workspace = resolveWorkspace(usePlatformContext());
  const destinationRef = useRef<PersistedCaptureWorkspace | null>(null);
  // The kept staging is per user (screen-staging-store): offered once the user is known.
  const userId = useAuth().user?.id ?? null;
  const [state, dispatch] = useReducer(screenFlowReducer, INITIAL_SCREEN_FLOW);
  const [busy, setBusy] = useState(false);
  const [notificationDenied, setNotificationDenied] = useState(false);
  // PRO-NBC-03 — another account's unfinished capture is on this device (kept for its owner).
  const [foreignCapture, setForeignCapture] = useState(false);
  // The last native result, so Discard can delete its frame files (UC-AND-010).
  const lastResultRef = useRef<ScreenCaptureResult | null>(null);
  // AUD-005 — a staging stopped by a retryable failure (or found after an app
  // restart): Retry resumes it, Discard releases it.
  const pendingRef = useRef<PendingScreenStaging | null>(null);
  const supported = Platform.OS === "android" && isScreenCaptureSupported();

  // Decision 2 — the Location choice from Capture, shown here and read BEFORE
  // Android's screen-capture consent; carried into the reservation at staging.
  const params = useLocalSearchParams<{ useLocation?: string; locationRequired?: string; linkGroup?: string }>();
  const [useLocation, setUseLocation] = useState(() => locationParam(params.useLocation));
  const locationRequired = locationParam(params.locationRequired);
  const linkGroup = typeof params.linkGroup === "string" && params.linkGroup ? params.linkGroup : null;
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const locationRef = useRef<ReturnType<typeof reservationLocationFields> | null>(null);
  const carriedLocationRef = useRef<CarriedLocation | null>(null);

  /**
   * frameIndex -1 = no frame was added; the native `status` says why. An
   * unchanged screen or a failed read is SAID — it used to change nothing on
   * screen, so a tap looked ignored.
   */
  const noteFrame = useCallback(
    (frameIndex: number, status: unknown) => {
      if (frameIndex !== -1) return;
      if (status === "FAILED") {
        toast.addToast("That frame could not be captured. Try Capture Frame again.", "warning");
      } else if (status !== "STOPPED") {
        toast.addToast("The screen has not changed since the last frame, so no new frame was added.", "info");
      }
    },
    [toast],
  );

  useEffect(() => {
    const frameSub = addScreenFrameListener((e) => {
      noteFrame(e.frameIndex, (e as { status?: unknown }).status);
      dispatch({ type: "FRAME", frameCount: e.frameCount });
    });
    const stopSub = addScreenStoppedListener((e: ScreenCaptureResult) => {
      lastResultRef.current = e;
      dispatch({ type: "STOPPED", frameCount: e.frames.length, stopReason: e.stopReason });
    });
    return () => {
      frameSub.remove();
      stopSub.remove();
    };
  }, [noteFrame]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const s = getScreenCaptureState();
      if (s.active) {
        dispatch({ type: "STARTED" });
        if (s.frameCount > 0) dispatch({ type: "FRAME", frameCount: s.frameCount });
        return undefined;
      }
      // AUD-005 — a staging the app was closed during is offered again.
      if (!userId) return undefined;
      void loadPendingScreenStaging().then((pending) => {
        if (cancelled) return;
        if (pending) {
          pendingRef.current = pending;
          dispatch({ type: "RESUME_PENDING", frameCount: pending.result.frames.length, message: PENDING_COPY.resumed });
          return;
        }
        // AUD-37 — frames a process death interrupted are offered for review
        // (stopReason INTERRUPTED, CAPTURE_INTERRUPTED), never lost.
        // PRO-NBC-03 — to their OWNER only: frames another account left on
        // this device are not offered, not shown and not cleared here.
        void ownedRecoveredScreenCapture(userId).then((owned) => {
          if (cancelled) return;
          setForeignCapture(owned.kind === "foreign");
          if (owned.kind !== "own") return;
          const recovered = owned.result;
          lastResultRef.current = recovered;
          dispatch({ type: "RECOVERED", frameCount: recovered.frames.length, stopReason: recovered.stopReason });
        });
      });
      return () => {
        cancelled = true;
      };
    }, [userId]),
  );

  useEffect(() => {
    const inFlight =
      state.phase === "active" || state.phase === "review" || state.phase === "uploading" || state.phase === "pending";
    setCaptureActive(inFlight);
    return () => setCaptureActive(false);
  }, [state.phase]);

  const start = useCallback(async (opts: { notificationAcknowledged?: boolean } = {}) => {
    const target = confirmedWorkspace(workspace);
    if (!target) {
      toast.addToast(WORKSPACE_UNCONFIRMED_MESSAGE, "error");
      refreshPlatformContext();
      return;
    }
    destinationRef.current = target;
    setBusy(true);
    try {
      // Decision 2 — LOCATION FIRST, before Android's consent: the location
      // recorded is where the device was when the capture started.
      if (!locationRef.current) {
        if (!useLocation) {
          locationRef.current = reservationLocationFields({ useLocation: false, result: null });
          carriedLocationRef.current = { useLocation: false, outcome: null, recordedAtStart: true };
        } else {
          setLocationNote("Checking location…");
          const decision = await acquireLocationWithChoice({ required: locationRequired, proceedLabel: "Capture without location" });
          if (decision.kind === "cancel") {
            setLocationNote(decision.result ? locationOutcomeMessage(decision.result.outcome) : null);
            return;
          }
          setLocationNote(
            decision.kind === "acquired"
              ? "Location recorded for the start of this capture."
              : `${locationOutcomeMessage(decision.result.outcome)} Capturing without location.`,
          );
          locationRef.current = reservationLocationFields({ useLocation: true, result: decision.result });
          carriedLocationRef.current = { useLocation: true, outcome: decision.result.outcome, recordedAtStart: true };
        }
      }
      // UC-AND-003 — Android 13+: the notification is the ONLY cross-app control
      // (Capture Frame, Stop); ask for it before the service starts.
      if (!opts.notificationAcknowledged) {
        const permission = await ensureCaptureNotificationPermission();
        if (permission === "denied") {
          setNotificationDenied(true);
          return;
        }
      }
      // PRO-NBC-03 — the capture is this account's from its first moment: the
      // native frame ledger records it, and so does the device's claim record.
      const started = await startScreenCapture({ maxFrames: 20, ownerUserId: userId });
      void claimResidue(frameResidueId(started?.captureStartedAtUtc), userId);
      dispatch({ type: "STARTED" });
    } catch (err) {
      if ((err as { code?: string } | null)?.code === "RECOVERY_PENDING") {
        // The native ledger still holds an unfinished capture. Another
        // account's is said as such and kept; this account's own is offered.
        const owned = await ownedRecoveredScreenCapture(userId);
        if (owned.kind === "foreign") {
          setForeignCapture(true);
          return;
        }
        if (owned.kind === "own") {
          lastResultRef.current = owned.result;
          dispatch({ type: "RECOVERED", frameCount: owned.result.frames.length, stopReason: owned.result.stopReason });

          return;
        }
      }
      dispatch({ type: "FAIL", message: toSafeUserError(err, { message: "Screen capture consent was not granted." }).message, recoverable: true });
    } finally {
      setBusy(false);
    }
  }, [useLocation, locationRequired, workspace, toast, userId]);

  const captureFrame = useCallback(async () => {
    setBusy(true);
    try {
      // The result is also emitted as onScreenFrame, which states an
      // unchanged screen (-1) for the button and the notification alike.
      await captureScreenFrame();
    } catch (err) {
      toast.addToast(toSafeUserError(err, { message: "Could not capture a frame." }).message, "error");
    } finally {
      setBusy(false);
    }
  }, [toast]);

  const stop = useCallback(async () => {
    setBusy(true);
    try {
      const result = await stopScreenCapture();
      lastResultRef.current = result;
      dispatch({ type: "STOPPED", frameCount: result.frames.length, stopReason: result.stopReason });
    } catch (err) {
      dispatch({ type: "FAIL", message: toSafeUserError(err, { message: "Could not stop capture." }).message });
    } finally {
      setBusy(false);
    }
  }, []);

  /**
   * Hand the recording to the canonical Capture lifecycle.
   *
   * This screen used to seal here and produce Evidence, which is what made the
   * product have two endings. It now STAGES: the frames and manifest upload,
   * a canonical draft records what is in the session, and the operator
   * reviews and finishes it in Capture like everything else they capture.
   *
   * Nothing is signed by this button. A discard in Capture releases the
   * reservation and commits nothing.
   */
  const stageForReview = useCallback(async () => {
    const resume = pendingRef.current;
    // A kept staging holds its own workspace. A recording this screen did not
    // start (the app restarted under it) waits for one to be confirmed.
    const target: PersistedCaptureWorkspace | null = resume
      ? { teamId: resume.teamId, name: null }
      : (destinationRef.current ?? confirmedWorkspace(workspace));
    if (!target) {
      toast.addToast(WORKSPACE_UNCONFIRMED_MESSAGE, "error");
      refreshPlatformContext();
      return;
    }
    dispatch({ type: "FINALIZE" });
    try {
      const result = resume ? (resume.result as unknown as ScreenCaptureResult) : await stopScreenCapture();
      lastResultRef.current = result;
      // AUD-005 — durable and retryable: progress is persisted as it happens,
      // a resumed staging reuses its session, and no frame is deleted here.
      // The location fixed BEFORE the capture started (or, for a kept staging,
      // the one it persisted). A capture recovered after a process death whose
      // start read was lost is stated UNAVAILABLE when location was chosen —
      // never acquired now and presented as the start location.
      const location =
        resume?.location ??
        locationRef.current ??
        reservationLocationFields({ useLocation, result: null });
      const staged = await stageScreenCapture(result, {
        teamId: target.teamId,
        location,
        pending: resume,
        persist: savePendingScreenStaging,
      });

      // The canonical draft — the product's record of what this session holds.
      const item = toScreenDraftItem({
        mode: "DIRECT_SCREEN_CAPTURE_ANDROID",
        clientItemId: staged.session.captureSessionId,
        partCount: staged.frameCount,
        sizeBytes: staged.sizeBytes,
      });
      // Its id travels with the durable record, so Capture closes THIS draft at
      // finalize instead of leaving it listed as unfinished.
      const carried: CarriedLocation = carriedLocationRef.current ?? {
        useLocation: !!location.gps || (!!location.locationRequestOutcome && location.locationRequestOutcome !== "NOT_REQUESTED"),
        outcome: location.gps ? "GRANTED" : location.locationRequestOutcome && location.locationRequestOutcome !== "NOT_REQUESTED" ? location.locationRequestOutcome : null,
        recordedAtStart: true,
      };
      const draft = await openCaptureDraft({ items: [item], teamId: target.teamId, useLocation: carried.useLocation }).catch(() => null);

      // The durable record the canonical surface resumes. Its parts are
      // already uploaded, so finalize seals without re-uploading them.
      await saveCaptureSession({
        draftId: draft?.id ?? null,
        captureSessionId: staged.session.captureSessionId,
        expiresAtUtc: staged.session.expiresAtUtc,
        evidenceId: staged.evidenceId,
        type: "PHOTO",
        items: [
          {
            id: staged.session.captureSessionId,
            uri: "",
            mimeType: item.mimeType,
            partIndex: 0,
            originalFilename: item.fileName,
            source: "SCREEN_FRAME",
            sizeBytes: staged.sizeBytes,
            uploaded: true,
            // The ORIGIN the mixed-origin guard reads in Capture.
            itemSourceLabel: "DIRECT_SCREEN_CAPTURE_ANDROID",
          },
        ],
        acquisition: {
          mode: "DIRECT_SCREEN_CAPTURE_ANDROID",
          manifestJson: staged.manifestJson,
        },
        location: carried,
        linkGroupId: linkGroup,
        workspace: target,
      });
      if (linkGroup) {
        await registerLinkedRecord(
          linkGroup,
          captureRecordKey({ captureSessionId: staged.session.captureSessionId, draftId: draft?.id ?? null }),
        ).catch(() => undefined);
      }

      // Committed to the canonical record: only NOW may the on-device
      // screenshots go (UC-AND-010), and the staging record with them.
      await discardScreenCaptureFiles(result);
      await clearPendingScreenStaging();
      await clearOwnedScreenCaptureLedger(userId).catch(() => undefined);
      pendingRef.current = null;
      lastResultRef.current = null;

      dispatch({ type: "FINALIZED", evidenceId: staged.evidenceId });
      // Decision 3 — the success state stays, with "Capture another" and
      // "Review in Capture"; this record waits, pending, in Capture.
      toast.addToast("Screen capture staged — review and finish it in Capture", "success");
    } catch (err) {
      const terminal = err instanceof ScreenStagingError && !err.retryable;
      const pending = err instanceof ScreenStagingError ? err.pending : await loadPendingScreenStaging();
      if (!terminal && pending) {
        // AUD-005 — kept: the frames, the session and every confirmed upload.
        pendingRef.current = pending;
        // C-03 — an ended sign-in or a plan/storage refusal keeps the frames
        // too, and says what to do instead of "when you are back online".
        const held = err instanceof ScreenStagingError ? err.held : null;
        const refusal = toSafeUserError(err, { message: "" }).message;
        dispatch({
          type: "STAGE_PENDING",
          frameCount: pending.result.frames.length,
          message:
            held === "SIGNED_OUT"
              ? PENDING_COPY.signedOut
              : held === "LEGAL"
                ? PENDING_COPY.legal
                : held === "ACCESS"
                  ? PENDING_COPY.access
                  : held === "REFUSED"
                    ? `${refusal || PENDING_COPY.refusedFallback} ${PENDING_COPY.refused}`
                    : `${PENDING_COPY.failed} (${refusal || "network"})`,
        });
        return;
      }
      // A terminal refusal released the session and deleted the frames.
      pendingRef.current = null;
      lastResultRef.current = null;
      await clearPendingScreenStaging();
      await clearOwnedScreenCaptureLedger(userId).catch(() => undefined);
      dispatch({ type: "FAIL", message: toSafeUserError(err, { message: "Could not stage the capture." }).message });
    }
  }, [toast, workspace, useLocation, linkGroup, userId]);

  /** Discard / Try Again / Capture Another: the local screenshots go too (UC-AND-010). */
  const reset = useCallback(() => {
    const last = lastResultRef.current;
    const pending = pendingRef.current;
    lastResultRef.current = null;
    pendingRef.current = null;
    destinationRef.current = null;
    void discardScreenCaptureFiles(last);
    if (pending) {
      // AUD-005 — the user's explicit discard of a kept staging: release its
      // session (no empty reserved record left behind) and delete its frames.
      void discardScreenCaptureFiles(pending.result);
      // PRO-NB-03 — a release that got no answer is kept for Capture to retry.
      if (pending.session) {
        void releaseDirectSessionOrKeep(pending.session, null, {
          // PRO-NB-01 — the person's own discard of the kept staging.
          discard: (s) => discardDirectCaptureSession(s, { confirmedByPerson: true }),

          keep: (r) => saveCaptureSession({ ...r, type: "PHOTO", items: [], draftId: null, acquisition: null }),
        });
      }
    }
    void clearPendingScreenStaging();
    void clearOwnedScreenCaptureLedger(userId).catch(() => undefined);
    // Each capture reads its own start location.
    locationRef.current = null;
    carriedLocationRef.current = null;
    setLocationNote(null);
    setNotificationDenied(false);
    dispatch({ type: "RESET" });
  }, [userId]);

  /** Back to Capture, where the staged record is listed as pending. */
  const reviewInCapture = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/capture");
  }, [router]);

  if (personalSpace.loading) return <ProovraScreen scroll={false}><ProovraLoadingState /></ProovraScreen>;
  if (!personalSpace.allowed) {
    return (
      <ProovraScreen scroll={false}>
        <ProovraEmptyState title={PERSONAL_SPACE_UNAVAILABLE_TITLE} message={PERSONAL_SPACE_UNAVAILABLE_MESSAGE} action={<ProovraButton label={mobileCopy("Back")} fullWidth={false} onPress={() => router.back()} />} />
      </ProovraScreen>
    );
  }
  if (!supported) {
    return (
      <ProovraScreen scroll={false}>
        <ProovraEmptyState title={mobileCopy("Android only")} message={mobileCopy("Direct Screen Capture uses Android's screen-capture system and is not available on this device.")} action={<ProovraButton label={mobileCopy("Back")} fullWidth={false} onPress={() => router.back()} />} />
      </ProovraScreen>
    );
  }

  return (
    <ProovraScreen>
      <ProovraSection title={mobileCopy("Direct Screen Capture")}>
        {state.phase === "intro" && foreignCapture && (
          <ProovraCard style={styles.card}>
            <ProovraText variant="body" weight="semibold">{FOREIGN_RESIDUE_COPY.frames.title}</ProovraText>
            <ProovraText variant="bodySm" color={theme.color.ink.secondary}>{FOREIGN_RESIDUE_COPY.frames.body}</ProovraText>
          </ProovraCard>
        )}

        {state.phase === "intro" && !foreignCapture && notificationDenied && (
          <ProovraCard style={styles.card}>
            <ProovraText variant="body" weight="semibold">{mobileCopy("Notifications are off")}</ProovraText>
            <ProovraText variant="bodySm" color={theme.color.ink.secondary}>{NOTIFICATION_DENIED_COPY.frames}</ProovraText>
            <ProovraButton label={mobileCopy("Continue with PROOVRA's own screen only")} loading={busy} onPress={() => void start({ notificationAcknowledged: true })} />
            <ProovraButton label={mobileCopy("Cancel")} variant="ghost" onPress={() => setNotificationDenied(false)} />
          </ProovraCard>
        )}

        {state.phase === "intro" && !foreignCapture && !notificationDenied && (
          <ProovraCard style={styles.card}>
            <ProovraText variant="body" color={theme.color.ink.secondary}>
              {mobileCopy("PROOVRA will capture what is shown on your screen, using Android's own screen-capture permission. Before it starts:")}
            </ProovraText>
            <Bullet text="Android will ask you to allow screen capture." />
            <Bullet text="Anything visible on screen can become evidence — including sensitive information." />
            <Bullet text="Protected content may be unavailable because of Android restrictions." />
            <Bullet text="You control it: capture each frame and stop from the capture notification." />
            {/* Decision 2 — the Location choice, read BEFORE Android's consent. */}
            <View style={styles.toggleRow}>
              <View style={styles.toggleText}>
                <ProovraText variant="bodySm" weight="semibold">{mobileCopy("Location")}</ProovraText>
                <ProovraText variant="label" color={theme.color.ink.secondary}>
                  {useLocation
                    ? mobileCopy("Included — read once, before the capture starts.")
                    : locationRequired
                      ? mobileCopy("Required by the selected plan.")
                      : mobileCopy("Not included.")}
                </ProovraText>
              </View>
              <Switch
                value={useLocation}
                onValueChange={(v) => {
                  setUseLocation(v);
                  setLocationNote(null);
                  locationRef.current = null;
                }}
                accessibilityLabel={mobileCopy("Include location metadata")}
              />
            </View>
            {locationNote ? (
              <ProovraText variant="label" color={theme.color.ink.secondary} testID="screen-location-status">{locationNote}</ProovraText>
            ) : null}
            <ProovraText variant="label" color={theme.color.ink.muted} style={styles.caveat}>
              {mobileCopy("A screen capture records what your device displayed. It does not establish that the content is true, who authored it, or that an app or account shown is genuine.")}
            </ProovraText>
            {/* UC-LCH-001 — the canonical screen-capture disclosure. */}
            <ProovraText variant="label" color={theme.color.accent.a600} accessibilityRole="link" accessibilityLabel={mobileCopy("How screen capture works")} onPress={() => router.push("/legal/screen-capture")}>
              {mobileCopy("How screen capture works")}
            </ProovraText>
            <CaptureDestination workspace={workspace} />
            <ProovraButton
              label={mobileCopy("Start Screen Capture")}
              loading={busy}
              disabled={(locationRequired && !useLocation) || workspace.state !== "resolved"}
              onPress={() => void start()}
            />
            <ProovraButton label={mobileCopy("Cancel")} variant="ghost" onPress={() => router.back()} />
          </ProovraCard>
        )}

        {state.phase === "active" && (
          <ProovraCard style={styles.card}>
            <ProovraBadge tone="pending" label={mobileCopy("Screen capture active")} />
            <ProovraText variant="body" weight="semibold">{mobileCopy("Captured")} {state.frameCount} {mobileCopy("frame(s).")}</ProovraText>
            <ProovraText variant="label" color={theme.color.ink.muted} style={styles.caveat}>
              {notificationDenied
                ? mobileCopy("Notifications are off, so there is no Capture Frame notification: only PROOVRA's own screen can be captured, with the button below.")
                : mobileCopy("Leave PROOVRA and open the app you want to capture, then tap Capture Frame from the notification. You can also capture PROOVRA's own screen here.")}
            </ProovraText>
            <ProovraButton label={mobileCopy("Capture Frame")} loading={busy} onPress={captureFrame} />
            <ProovraButton label={mobileCopy("Stop & Review")} variant="secondary" onPress={stop} />
          </ProovraCard>
        )}

        {state.phase === "review" && (
          <ProovraCard style={styles.card}>
            <ProovraText variant="body" weight="semibold">{state.frameCount} {mobileCopy("frame(s) captured.")}</ProovraText>
            <ProovraText variant="label" color={theme.color.ink.muted} style={styles.caveat}>
              {mobileCopy("The frames are on this device. Adding them to your capture session uploads them and verifies each frame's integrity on the server. You review and finish the session in Capture, and nothing is signed until you do.")}
            </ProovraText>
            <ProovraButton label={mobileCopy("Add to capture session")} onPress={stageForReview} />
            <ProovraButton label={mobileCopy("Discard")} variant="ghost" onPress={reset} />
          </ProovraCard>
        )}

        {state.phase === "pending" && (
          <ProovraCard style={styles.card}>
            <ProovraBadge tone="pending" label={`Upload paused (${state.frameCount} frame(s) kept)`} />
            <ProovraText variant="bodySm" color={theme.color.ink.secondary}>{state.message}</ProovraText>
            <ProovraButton label={mobileCopy("Retry upload")} onPress={() => void stageForReview()} />
            <ProovraButton label={mobileCopy("Discard")} variant="ghost" onPress={reset} />
          </ProovraCard>
        )}

        {state.phase === "uploading" && (
          <ProovraLoadingState label={`Uploading ${state.frameCount} frame(s) and verifying integrity`} />
        )}

        {state.phase === "success" && (
          <ProovraCard style={styles.card} testID="screen-staged">
            <ProovraBadge tone="pending" label={`Staged (${state.frameCount} frame(s))`} />
            <ProovraText variant="label" color={theme.color.ink.muted} style={styles.caveat}>
              {mobileCopy("This capture is its own evidence record, pending in Capture. It is not evidence until you finish it there. Capturing another starts a new, separate record — this one stays pending.")}
            </ProovraText>
            <ProovraButton label={mobileCopy("Review in Capture")} onPress={reviewInCapture} />
            <ProovraButton label={mobileCopy("Capture another")} variant="secondary" onPress={reset} />
          </ProovraCard>
        )}

        {state.phase === "error" && (
          <ProovraCard style={styles.card}>
            <ProovraText variant="body" color={theme.color.status.risk.fg}>{state.message}</ProovraText>
            {state.recoverable && <ProovraButton label={mobileCopy("Try Again")} onPress={reset} />}
            <ProovraButton label={mobileCopy("Back to Capture")} variant="ghost" onPress={() => router.back()} />
          </ProovraCard>
        )}
      </ProovraSection>
    </ProovraScreen>
  );
}

/** AUD-005 — what a kept (retryable) staging tells the user. */
const PENDING_COPY = {
  failed:
    "The upload could not finish. Your frames are kept on this device and nothing was discarded — tap Retry upload when you are back online.",
  resumed:
    "A screen capture from earlier has not finished uploading. Its frames are kept on this device — tap Retry upload to continue, or Discard.",
  // C-03 — kept on an ended sign-in and on a plan or storage refusal.
  signedOut:
    "Your sign-in ended before the upload finished. Your frames are kept on this device and nothing was discarded — sign in again, then tap Retry upload.",
  refused: "Your frames are kept on this device and nothing was discarded — tap Retry upload once this is resolved, or Discard.",
  refusedFallback: "This capture could not be accepted on your current plan or storage.",
  // B4-F-202 — the terms gate (428) and an access refusal (403) keep the frames too.
  legal:
    "Updated terms need your acceptance before this capture can be uploaded. Your frames are kept on this device and nothing was discarded — accept the terms, then tap Retry upload.",
  access:
    "Your access to this workspace changed, so the capture could not be uploaded there. Your frames are kept on this device and nothing was discarded — ask a workspace admin to restore your access, then tap Retry upload, or Discard.",
} as const;

function Bullet({ text }: { text: string }) {
  return (
    <View style={styles.bulletRow}>
      <ProovraText variant="body" color={theme.color.accent.a500}>•</ProovraText>
      <ProovraText variant="bodySm" style={styles.bulletText}>{text}</ProovraText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: theme.space.s3 },
  caveat: { marginTop: theme.space.s1 },
  bulletRow: { flexDirection: "row", gap: theme.space.s2 },
  bulletText: { flex: 1 },
  toggleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.s2 },
  toggleText: { flex: 1, gap: 2 },
});
