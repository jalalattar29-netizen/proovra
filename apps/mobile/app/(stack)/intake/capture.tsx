import { useMobileCopy } from "../../../src/mobile-copy";
/**
 * EXTERNAL INTAKE CAPTURE — the native port of
 * `apps/web/app/intake/[token]/capture`.
 *
 * The contributor picks files and sends them. Two things make this different
 * from the app's own Capture, and both are deliberate:
 *
 *   - it does NOT run the authenticated capture orchestration. The web page
 *     says so: uploads go straight to storage via presigned PUT URLs from the
 *     public API. Routing a contributor through the signed-in lifecycle would
 *     attribute their upload to whoever is logged in on this device;
 *   - it opens no capture DRAFT. There is no Evidence record to hold, because
 *     the workspace creates one when the session is submitted.
 *
 * The integrity digest is still computed on device, through the same
 * `computeFileIntegrity` the app uses everywhere, so a contributor's file
 * carries a hash from the moment it leaves their phone.
 */
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";

import { publicFetch } from "../../../src/api";
import { heldIntakeParts, releaseIntakeSession } from "../../../src/intake/intake-resume";
import { computeFileIntegrity, uploadWithPut } from "../../../src/upload-utils";
import { DEFAULT_CAPTURE_RETRY, putTimeoutMsForSize, retryCapture } from "../../../src/capture/capture-retry";
import { theme } from "../../../src/theme/theme";
import {
  ProovraScreen,
  ProovraCard,
  ProovraText,
  ProovraButton,
  ProovraBadge,
  ProovraPageHeader,
  ProovraEmpty,
  ProovraFilterChips,
} from "../../../src/ui";
import {
  buildIntakePartBody,
  buildIntakePartsPath,
  buildIntakePartStepPath,
  buildIntakeSubmitBody,
  buildIntakeSubmitPath,
  canAddIntakePart,
  intakeNotAddedMessage,
  intakeSendFailureMessage,
  isIntakeLinkClosed,
  mergePickedIntakeFilesChecked,
  parseIntakeCaptureLimits,
  intakeSubmitFailureMessage,
  intakeSupportId,
  intakeCaptureContext,
  intakeRequiredStepsMissing,
  parseIntakeCaptureSteps,
  parseIntakePartUpload,
  INTAKE_LOCATION_COPY as LOC,
  intakeDeviceTime,
  intakeLocationBody,
  type IntakeLocationState,
  type ResumedIntakePart,
} from "../../../src/product/external-intake";
import * as Location from "expo-location";
import { formatBinaryBytes } from "@proovra/shared";

/**
 * The intake send rule: the capture retry policy with more attempts, because a
 * public link allows a fixed number of requests a minute and a submission of
 * many files meets that limit by design. Each refusal is waited out as long as
 * the server says (Retry-After, at most a minute), never shorter.
 */
const INTAKE_SEND_RETRY = { ...DEFAULT_CAPTURE_RETRY, attempts: 8 };

type Staged = {
  uri: string;
  name: string;
  mimeType: string;
  size: number | null;
  /** null until the part has been sent. */
  sent: boolean;
  /** The server's part id once declared — what a later step change PATCHes. */
  partId: string | null;
  /** The checklist step this file is assigned to (web StagedPart.checklistStepId). */
  stepId: string | null;
  /** The part index declared for this file; held parts keep the server's (PRO-115). */
  partIndex: number;
  /** A resumed part the server declared but whose bytes never reached storage. */
  unfinished: boolean;
  /** Why this file could not be sent (after the retries); Send tries it again. */
  failed?: string | null;
  /** This file is being sent now. */
  sending?: boolean;
};

/** The files a resumed session already holds, as staged rows (web UC-WEB-003). */
function stagedFromHeld(parts: ResumedIntakePart[]): Staged[] {
  return parts.map((p) => ({
    uri: "",
    name: p.originalFileName ?? `File ${p.partIndex + 1}`,
    mimeType: p.mimeType ?? "application/octet-stream",
    size: p.sizeBytes,
    sent: p.stored,
    partId: p.id,
    stepId: p.checklistStepId,
    partIndex: p.partIndex,
    unfinished: !p.stored,
  }));
}

export default function IntakeCaptureScreen() {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const params = useLocalSearchParams<{
    token?: string | string[];
    sid?: string | string[];
    loc?: string | string[];
    plan?: string | string[];
    steps?: string | string[];
    max?: string | string[];
    fb?: string | string[];
    sb?: string | string[];
  }>();
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const token = one(params.token);
  const sessionId = one(params.sid);
  // The LINK's location policy, handed over by the landing screen. The server
  // enforces it at submit either way; this only decides what to ask.
  const policy: "REQUIRED" | "OPTIONAL" | "NONE" = (() => {
    const v = (one(params.loc) ?? "").toUpperCase();
    return v === "REQUIRED" || v === "OPTIONAL" ? v : "NONE";
  })();
  // The link's checklist, handed over by the landing (it cannot be re-read here:
  // validating the token again would open a second session).
  const planMode = one(params.plan) ?? null;
  const stepsParam = one(params.steps);
  const steps = useMemo(() => parseIntakeCaptureSteps(stepsParam), [stepsParam]);
  // What ONE submission on this link may hold, as the landing read it from the link.
  const maxParam = one(params.max);
  const fbParam = one(params.fb);
  const sbParam = one(params.sb);
  const limits = useMemo(
    () => parseIntakeCaptureLimits({ max: maxParam ?? null, fb: fbParam ?? null, sb: sbParam ?? null }),
    [maxParam, fbParam, sbParam],
  );
  /** Files the last pick could not add, by name — never dropped silently. */
  const [notAdded, setNotAdded] = useState<string | null>(null);
  const [location, setLocation] = useState<IntakeLocationState>({ phase: "idle" });
  const locationBlocksSubmit = policy === "REQUIRED" && location.phase !== "granted";

  // The device is asked ONLY from this tap — never on screen load (web page.tsx:527-531).
  const shareLocation = useCallback(async () => {
    setLocation({ phase: "requesting" });
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        setLocation({ phase: "denied" });
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setLocation({
        phase: "granted",
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracyMeters: typeof pos.coords.accuracy === "number" ? pos.coords.accuracy : null,
        capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
        // F-04 — Android reports a mock-provider fix (pos.mocked); it is stated, never hidden.
        providerReportedMock: pos.mocked === true,
      });
    } catch {
      setLocation({ phase: "unavailable", reason: LOC.unavailable });
    }
  }, []);

  const [staged, setStaged] = useState<Staged[]>(() =>
    token && sessionId ? stagedFromHeld(heldIntakeParts(token, sessionId)) : [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Offered only for a genuine server fault, never for a refusal (web SupportReference). */
  const [supportId, setSupportId] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const fail = useCallback((message: string, err: unknown) => {
    setError(message);
    setSupportId(intakeSupportId(err));
  }, []);

  // The web's requiredStepsMissing: a CHECKLIST_REQUIRED link refuses a submit
  // whose required steps have no file, so Send says so before the server does.
  const requiredMissing = intakeRequiredStepsMissing(planMode, steps, staged.map((s) => s.stepId));

  const pick = useCallback(async () => {
    if (!canAddIntakePart(staged.length, limits.maxFiles)) return;
    const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (res.canceled) return;

    // PRO-NC-06 — a re-picked unfinished file reuses ITS declared index (the
    // server then returns the same part with a fresh URL); new files are
    // numbered after every part the session already holds.
    const picked = res.assets.map((a) => ({
      uri: a.uri,
      name: a.name ?? "file",
      mimeType: a.mimeType ?? "application/octet-stream",
      size: typeof a.size === "number" ? a.size : null,
    }));
    const merged = mergePickedIntakeFilesChecked(staged, picked, limits);
    setStaged(merged.staged);
    setNotAdded(intakeNotAddedMessage(merged.notAdded, limits, formatBinaryBytes));
  }, [staged, limits]);

  // PRO-NC-06 / PRO-I1-10 — take a file back out before sending. A part the
  // server already declared is removed there first; an older server without
  // the route answers an error, which is shown and changes nothing.
  const remove = useCallback(
    async (index: number) => {
      const item = staged[index];
      if (!item || !token || !sessionId) return;
      if (item.partId) {
        try {
          await publicFetch(buildIntakePartStepPath(token, sessionId, item.partId), { method: "DELETE" });
        } catch (err) {
          fail(intakeSendFailureMessage(err), err);
          return;
        }
      }
      setError(null);
      setStaged((prev) => prev.filter((_, idx) => idx !== index));
    },
    [staged, token, sessionId, fail],
  );

  // Assigning a file to a step: an unsent file carries it in its parts POST; a
  // sent one is re-mapped with the web's PATCH …/parts/:partId (setPartStep).
  const assignStep = useCallback(
    async (index: number, stepId: string) => {
      const item = staged[index];
      if (!item || !token || !sessionId) return;
      const next = stepId || null;
      if (item.sent && item.partId) {
        try {
          await publicFetch(buildIntakePartStepPath(token, sessionId, item.partId), {
            method: "PATCH",
            body: JSON.stringify({ checklistStepId: next }),
          });
        } catch (err) {
          fail(intakeSendFailureMessage(err), err);
          return;
        }
      }
      setStaged((prev) => prev.map((s, idx) => (idx === index ? { ...s, stepId: next } : s)));
    },
    [staged, token, sessionId, fail],
  );

  const send = useCallback(async () => {
    if (!token || !sessionId || staged.length === 0 || locationBlocksSubmit || requiredMissing.length > 0) return;
    setBusy(true);
    setError(null);
    setSupportId(null);
    let submitting = false;
    try {
      const context = intakeCaptureContext();
      let failures = 0;
      let firstFailure: unknown = null;
      for (let i = 0; i < staged.length; i++) {
        const item = staged[i];
        // A held part is already the server's; an unfinished one has no file here to send.
        if (item.sent || item.unfinished) continue;
        setStaged((prev) => prev.map((s, idx) => (idx === i ? { ...s, sending: true, failed: null } : s)));
        try {

        // The same on-device digest the app computes everywhere else, so a
        // contributor's file carries a hash from the moment it leaves their
        // phone rather than being hashed only after it arrives.
        const integrity = await computeFileIntegrity(item.uri);

        // F-P1-01 — the native upload retry rule the app's own captures use: a
        // deadline that scales with the file (a fixed 120 s could never carry
        // a large video over a phone uplink), and a bounded, jittered retry of
        // a dropped answer, a timeout, 408/429/5xx (honouring Retry-After) or
        // an expired upload URL. Each attempt presigns again: the intake door
        // returns the SAME part for the same index and file, with a fresh URL.
        const upload = await retryCapture(async () => {
          const declared = await publicFetch(buildIntakePartsPath(token, sessionId), {
            method: "POST",
            body: JSON.stringify(
              buildIntakePartBody({
                partIndex: item.partIndex,
                mimeType: item.mimeType,
                originalFileName: item.name,
                checksumSha256Base64: integrity.checksumSha256Base64,
                contentMd5Base64: integrity.contentMd5Base64,
                sizeBytes: integrity.sizeBytes,
                checklistStepId: item.stepId,
                captureTimezone: context.captureTimezone,
                captureLocale: context.captureLocale,
              }),
            ),
          });

          const part = parseIntakePartUpload(declared);
          // No upload URL is a failure, never a silent skip: marking an item
          // "sent" without its bytes, then submitting, filed an empty submission.
          if (!part.uploadUrl) {
            throw Object.assign(new Error("The upload could not be started for this file."), { code: "UPLOAD_URL_MISSING" });
          }
          {
            // Straight to storage, outside the authenticated orchestration —
            // through the SAME canonical PUT helper the app uses for its own
            // uploads, so a contributor's bytes travel the one path that has
            // been proven to stream a large file without loading it into memory.
            await uploadWithPut({
              putUrl: part.uploadUrl,
              uri: item.uri,
              mimeType: item.mimeType,
              checksumSha256Base64: integrity.checksumSha256Base64,
              contentMd5Base64: integrity.contentMd5Base64,
              timeoutMs: putTimeoutMsForSize(integrity.sizeBytes),
            });
          }
          return part;
        }, INTAKE_SEND_RETRY);

        setStaged((prev) =>
          prev.map((s, idx) => (idx === i ? { ...s, sent: true, sending: false, failed: null, partId: upload.partId } : s)),
        );
        } catch (err) {
          // The link itself closed: nothing more can be sent for any file.
          if (isIntakeLinkClosed(err)) {
            setStaged((prev) => prev.map((s, idx) => (idx === i ? { ...s, sending: false } : s)));
            throw err;
          }
          // This file failed after its retries: it stays, marked, and the
          // others still go. Send tries the failed ones again.
          failures += 1;
          if (firstFailure === null) firstFailure = err;
          const message = intakeSendFailureMessage(err);
          setStaged((prev) => prev.map((s, idx) => (idx === i ? { ...s, sending: false, failed: message } : s)));
        }
      }

      // A file the server holds without its bytes (an earlier, unfinished
      // upload) would make the submission incomplete: it is re-added or removed first.
      if (staged.some((s) => s.unfinished)) {
        fail("Some files did not finish uploading earlier. Choose them again or remove them, then tap Send.", null);
        return;
      }
      // Never submit with a file missing: every file must be sent first.
      if (failures > 0) {
        fail(
          `${failures} file${failures === 1 ? "" : "s"} could not be sent. Tap Send to try ${failures === 1 ? "it" : "them"} again, or remove ${failures === 1 ? "it" : "them"}.`,
          firstFailure,
        );
        return;
      }

      submitting = true;
      await publicFetch(buildIntakeSubmitPath(token, sessionId), {
        method: "POST",
        // The link's policy decides: NONE sends no location at all; OPTIONAL and
        // REQUIRED send the consent state (+ coordinates only when granted).
        body: JSON.stringify(buildIntakeSubmitBody({ location: intakeLocationBody(policy, location), deviceTime: intakeDeviceTime() })),
      });
      // A submitted session is finished; a later open of the link starts fresh.
      releaseIntakeSession(token);
      setSubmitted(true);
    } catch (err) {
      // The server's own reason, not a link-level guess (see intakeSendFailureMessage);
      // a refused submit names the missing steps (intakeSubmitFailureMessage).
      fail(submitting ? intakeSubmitFailureMessage(err, steps) : intakeSendFailureMessage(err), err);
    } finally {
      setBusy(false);
    }
  }, [token, sessionId, staged, locationBlocksSubmit, requiredMissing.length, policy, location, steps, fail]);

  if (!token || !sessionId) {
    return (
      <ProovraScreen testID="intake-capture">
        <ProovraPageHeader title={mobileCopy("Add files")} eyebrow="Secure intake" />
        <ProovraEmpty
          presence="page"
          title={mobileCopy("This step is not open")}
          purpose="Open the link you were sent and start again from there."
        />
      </ProovraScreen>
    );
  }

  return (
    <ProovraScreen testID="intake-capture">
      <ProovraPageHeader
        title={mobileCopy("Add files")}
        eyebrow="Secure intake"
        secondaryActions={
          <ProovraButton label={mobileCopy("Back")} variant="ghost" fullWidth={false} onPress={() => router.back()} />
        }
      />

      {submitted ? (
        <ProovraCard>
          <ProovraText variant="body">
            {mobileCopy("Thank you — what you sent has been received and preserved.")}
          </ProovraText>
          <ProovraText variant="label" color={theme.color.ink.muted}>
            {mobileCopy("You can close this now. The organization that asked for it will be in touch if they need anything else.")}
          </ProovraText>
          <ProovraButton label={mobileCopy("Done")} onPress={() => router.replace("/")} />
        </ProovraCard>
      ) : (
        <>
          <ProovraCard>
            {staged.length === 0 ? (
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Nothing added yet.")}
              </ProovraText>
            ) : (
              <View style={{ gap: theme.space.s2 }}>
                {staged.map((s, i) => (
                  <View key={`${s.uri}-${i}`} style={{ gap: theme.space.s1 }}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: theme.space.s2 }}>
                      <ProovraText variant="bodySm" numberOfLines={1}>
                        {s.name}
                      </ProovraText>
                      <ProovraBadge
                        label={
                          s.sent ? mobileCopy("Sent") : s.sending ? mobileCopy("Sending…") : s.failed ? mobileCopy("Failed") : s.unfinished ? mobileCopy("Not uploaded") : mobileCopy("Ready")
                        }
                        tone={s.sent ? "verified" : s.failed ? "risk" : s.unfinished ? "pending" : "neutral"}
                      />
                    </View>
                    {s.failed ? (
                      <ProovraText variant="label" color={theme.color.status.risk.fg}>
                        {s.failed}
                      </ProovraText>
                    ) : null}
                    {s.unfinished ? (
                      <ProovraText variant="label" color={theme.color.status.pending.fg}>
                        {mobileCopy("This file did not finish uploading. Choose the same file again to retry, or remove it.")}
                      </ProovraText>
                    ) : null}
                    <ProovraButton
                      label={mobileCopy("Remove")}
                      variant="ghost"
                      fullWidth={false}
                      disabled={busy}
                      onPress={() => void remove(i)}
                      accessibilityLabel={`Remove ${s.name}`}
                    />
                    {/* The web's per-file "Map to step…" select, as chips. */}
                    {steps.length > 0 ? (
                      <ProovraFilterChips
                        label={`Step for ${s.name}`}
                        value={s.stepId ?? ""}
                        disabled={busy}
                        onChange={(v) => void assignStep(i, v)}
                        options={[
                          { value: "", label: "Map to step…" },
                          ...steps.map((st) => ({ value: st.id, label: `${st.purposeLabel}${st.required ? " *" : ""}` })),
                        ]}
                      />
                    ) : null}
                  </View>
                ))}
              </View>
            )}

            <ProovraText variant="label" color={theme.color.ink.muted} testID="intake-capture-limits">
              {`Up to ${limits.maxFiles} file${limits.maxFiles === 1 ? "" : "s"} per submission, each up to ${formatBinaryBytes(limits.maxFileBytes)}, ${formatBinaryBytes(limits.maxSubmissionBytes)} in total.`}
            </ProovraText>
            <ProovraButton
              label={mobileCopy("Choose files")}
              variant="secondary"
              disabled={busy || !canAddIntakePart(staged.length, limits.maxFiles)}
              onPress={() => void pick()}
            />
            {!canAddIntakePart(staged.length, limits.maxFiles) ? (
              <ProovraText variant="label" color={theme.color.ink.muted}>
                {`This submission holds ${limits.maxFiles} file${limits.maxFiles === 1 ? "" : "s"}, the most this link accepts.`}
              </ProovraText>
            ) : null}
            {notAdded ? (
              <ProovraText variant="label" color={theme.color.status.risk.fg} testID="intake-capture-not-added">
                {notAdded}
              </ProovraText>
            ) : null}
          </ProovraCard>

          {/* The web LocationCard — only when the link asks (NONE shows nothing). */}
          {policy !== "NONE" ? (
            <ProovraCard testID="intake-location-card">
              <ProovraText variant="bodySm" weight="semibold">{policy === "REQUIRED" ? LOC.requiredTitle : LOC.optionalTitle}</ProovraText>
              <ProovraText variant="label" color={theme.color.ink.secondary}>{policy === "REQUIRED" ? LOC.requiredBody : LOC.optionalBody}</ProovraText>
              {location.phase === "idle" ? (
                <View style={{ flexDirection: "row", gap: theme.space.s2, flexWrap: "wrap" }}>
                  <ProovraButton label={LOC.share} variant="secondary" fullWidth={false} onPress={() => void shareLocation()} />
                  {policy !== "REQUIRED" ? <ProovraButton label={LOC.skip} variant="ghost" fullWidth={false} onPress={() => setLocation({ phase: "denied" })} /> : null}
                </View>
              ) : null}
              {location.phase === "requesting" ? <ProovraText variant="label" color={theme.color.ink.muted}>{LOC.requesting}</ProovraText> : null}
              {location.phase === "granted" ? (
                <ProovraText variant="label" color={theme.color.status.verified.fg}>
                  {`${LOC.captured}${location.accuracyMeters != null ? ` (accuracy ${Math.round(location.accuracyMeters)} m).` : "."}`}
                </ProovraText>
              ) : null}
              {location.phase === "denied" ? (
                <View style={{ gap: theme.space.s1 }}>
                  <ProovraText variant="label" color={theme.color.ink.secondary}>{policy === "REQUIRED" ? LOC.deniedRequired : LOC.deniedOptional}</ProovraText>
                  {policy === "REQUIRED" ? <ProovraButton label={LOC.share} variant="secondary" fullWidth={false} onPress={() => void shareLocation()} /> : null}
                </View>
              ) : null}
              {location.phase === "unavailable" ? <ProovraText variant="label" color={theme.color.ink.secondary}>{location.reason}</ProovraText> : null}
            </ProovraCard>
          ) : null}

          {requiredMissing.length > 0 ? (
            <ProovraText variant="label" color={theme.color.ink.secondary}>
              {`Still needed: ${requiredMissing.map((m) => m.purposeLabel).join(", ")}`}
            </ProovraText>
          ) : null}

          {error ? (
            <ProovraText variant="label" color={theme.color.status.risk.fg}>
              {error}
            </ProovraText>
          ) : null}
          {supportId ? (
            <ProovraText variant="label" mono selectable color={theme.color.ink.muted} testID="intake-support-id">
              {`Support ID: ${supportId}`}
            </ProovraText>
          ) : null}
          {requiredMissing.length > 0 && staged.length > 0 ? (
            <ProovraText variant="label" color={theme.color.ink.secondary}>
              {`Assign a file to: ${requiredMissing.map((m) => m.purposeLabel).join(", ")}.`}
            </ProovraText>
          ) : null}
          {locationBlocksSubmit && staged.length > 0 ? (
            <ProovraText variant="label" color={theme.color.ink.secondary}>{LOC.blocksSubmit}</ProovraText>
          ) : null}

          <ProovraButton
            label={mobileCopy("Send")}
            loading={busy}
            disabled={staged.length === 0 || locationBlocksSubmit || requiredMissing.length > 0}
            onPress={() => void send()}
          />
        </>
      )}
    </ProovraScreen>
  );
}
