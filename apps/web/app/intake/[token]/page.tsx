"use client";
import { filterOptionLabel } from "../../../lib/filter-option-copy"; import { ownedPresentationText } from "../../../lib/owned-presentation-copy";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * Phase 5 — External contributor intake page.
 *
 * Generic intake surface for ANY workspace category — insurance, legal,
 * journalism, investigations, compliance, enterprise operations. The page
 * is driven entirely by the workflow template snapshot returned by the
 * Phase 4 public token-validation endpoint. There is no insurance- or
 * legal-specific branch on this page.
 *
 * What this page does NOT do:
 *   - It does not render any workspace-internal data (the API never sends
 *     it). No internal notes, no reviewer comments, no billing data.
 *   - It does not call any authenticated endpoint. Every fetch passes
 *     INTAKE_PUBLIC_FETCH (anonymous transport): no bearer, no cookies and
 *     no workspace header, so the visitor's session (if any) is not attached.
 *   - It does not run the authenticated capture orchestration. Uploads go
 *     straight to S3 via presigned PUT URLs returned by the public API.
 *
 * Lifecycle inside this component:
 *   1. validate    — call GET /v1/external-intake/:token to validate the
 *                    token and open a session.
 *   2. consent     — show disclosure; user clicks accept.
 *   3. upload      — user picks files; each file is staged via POST
 *                    /v1/external-intake/:token/sessions/:sid/parts which
 *                    returns a presigned PUT URL.
 *   4. map         — user chooses a workflow step for each file.
 *   5. submit      — user clicks submit; calls POST .../submit which
 *                    triggers the existing evidence-complete pipeline.
 *   6. confirmation
 */

import { AppListbox } from "../../../components/app-primitives/AppListbox";
import { use, useEffect, useMemo, useRef, useState } from "react";

import { apiFetch } from "../../../lib/api";
import { isRouteMissing } from "../../../lib/api/legacy-route-fallback";
import { sha256Base64OfBlob } from "../../../lib/uploads/streaming-sha256";
import { formatUserDateTime } from "../../../lib/date";
import { IntakeChecklist } from "../../../components/intake/IntakeChecklist";
import {
  intakeLocationSubmitBody,
  locationFailureMessage,
  locationStateFromGeolocationError,
  locationStateFromPosition,
  locationSubmitBlock,
  normalizeIntakeLocationPolicy,
  skipLocationState,
  type LocationState,
} from "./location-outcome";
import {
  INTAKE_PUBLIC_FETCH,
  acceptAttributeForKinds,
  intakeLoadErrorClass,
  intakeLoadErrorRetryable,
} from "./intake-client-model";
import {
  IntakeRequestGate,
  IntakeUploadQueue,
  describeRefusedSelection,
  realClock,
  retryAfterSecOf,
  statusOf,
  type IntakeEntry,
} from "./intake-upload-queue";
import {
  INTAKE_DEFAULT_MAX_SUBMISSION_BYTES,
  effectiveIntakeFileLimit,
  effectiveIntakeSubmissionBytes,
  formatBinaryBytes,
} from "@proovra/shared/intake-limits";

/**
 * Every public request this page makes: anonymous, and read for the budget the
 * server states (RateLimit-*), so the upload queue paces itself instead of
 * finding the limit by being refused.
 */
function intakeFetchOpts(gate: IntakeRequestGate) {
  return { ...INTAKE_PUBLIC_FETCH, onResponseHeaders: (h: Headers) => gate.observe(h) };
}

/** What a failed file says, by what went wrong (the queue's own codes first). */
function describeQueueError(err: unknown): string {
  const e = (err ?? {}) as { code?: string; message?: string };
  const status = statusOf(err);
  switch (e.code) {
    case "UPLOAD_FAILED":
      return `The upload was refused (${status || "no answer"}). Retry to send this file again.`;
    case "UPLOAD_URL_REFUSED":
      return "The upload link for this file expired. Retry to send it again.";
    case "NETWORK_ERROR":
      return "The connection dropped while sending this file. Retry to send it again.";
    case "RATE_LIMITED":
      return "This link is limiting how fast files are sent, and the wait ran long. Retry to continue.";
    case "SERVER_BUSY":
      return "PROOVRA is busy right now. Retry in a moment.";
    case "HASH_FAILED":
      return "This file could not be read in this browser. Try choosing it again.";
    default:
      return friendlyIntakeError(e);
  }
}

/**
 * Intake-links P0 bugfix — friendly public error mapper. The backend
 * now ships a `message` with every error code (see external-intake
 * routes' `friendlyPublicIntakeMessage`), but this client-side catalog
 * is the final fallback if a future code lands without one. It also
 * means recipients NEVER see raw JSON or raw enum strings even on
 * legacy responses still in flight during deploy.
 */
/**
 * The masthead every public state carries.
 *
 * A person who has just followed a link from a stranger needs to know whose
 * page this is before they read anything else. It is the same three words on
 * the consent screen, the upload screen, the error screen and the receipt, so
 * the flow reads as one place rather than four.
 */
function IntakeBrand() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ipk-brand">
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-brand__mark" aria-hidden="true">{expansionCopy.text("P")}</span>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("PROOVRA · Secure intake")}</span>
    </div>
  );
}

/**
 * A support id, offered quietly.
 *
 * It belongs to an UNEXPECTED failure only — the class of thing nobody can
 * explain without a log line. It is deliberately the smallest text in the
 * notice: it is for the operator on the other end of a support conversation,
 * not for the person reading the page, and making it prominent turns a
 * transient failure into something that looks like it needs escalating.
 */
function SupportReference({ id }: { id: string }) {
  const expansionCopy = useExpansionCopy();
  const [copied, setCopied] = useState(false);
  return (
    <p data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ipk-support" data-intake-support-id={id}>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Support ID")}</span>
      <code>{id}</code>
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        onClick={() => {
          void navigator.clipboard
            ?.writeText(id)
            .then(() => setCopied(true))
            .catch(() => setCopied(false));
        }}
      >
        {expansionCopy.text(copied ? "Copied" : "Copy")}
      </button>
    </p>
  );
}

/**
 * Codes that mean "the receiving workspace refused", not "we broke".
 *
 * Deliberately a SHORT list of public codes the server chose to send here,
 * never a status-code heuristic: the distinction is a product decision the API
 * already made, and re-deriving it in the browser is how the two come to
 * disagree.
 */
const PUBLIC_DENIAL_CODES = new Set([
  "INTAKE_NOT_ACCEPTING_EVIDENCE",
  // AUD-36 — every remaining use is held by a submission in progress.
  "LINK_IN_USE",
  "MAX_FILES_REACHED",
  // ET-INT-06 — the link's network allowlist / per-submission byte cap.
  "LINK_NOT_AVAILABLE_FROM_THIS_NETWORK",
  "SUBMISSION_TOO_LARGE",
  "MIME_TYPE_NOT_ALLOWED",
  "FILE_VALIDATION_BLOCKED",
  "SESSION_NOT_OPEN_FOR_UPLOAD",
  "SESSION_TERMINAL",
  "LINK_ALREADY_SUBMITTED",
  "LINK_NO_LONGER_AVAILABLE",
  "LINK_EXPIRED",
  "LINK_REVOKED",
  "LINK_EXHAUSTED",
  "CONSENT_REQUIRED",
  "CONSENT_INVALID",
  "SUBMISSION_NOT_READY",
  // PRO-I1-02 — staged files left past the reservation window; add them again.
  "SUBMISSION_EXPIRED",
  "LOCATION_REQUIRED",
  "INVALID_LOCATION_BODY",
  "INTAKE_MODE_MISMATCH",
  "INVALID_INPUT",
]);

function isPublicDenial(code: string | undefined): boolean {
  return Boolean(code && PUBLIC_DENIAL_CODES.has(code));
}

function friendlyIntakeError(err: {
  code?: string;
  message?: string;
}): string {
  const code = err?.code ?? "";
  const map: Record<string, string> = {
    RATE_LIMITED:
      "Too many requests. Please wait a moment and try again.",
    // T-152 — no answer reached the page (offline, a dropped connection).
    NETWORK_ERROR:
      "We couldn't reach PROOVRA. Check your connection and try again.",
    SUBMITTER_IDENTITY_INVALID:
      "Please enter a display name to continue.",
    INVALID_OR_EXPIRED_LINK:
      "This upload link is invalid or has expired. Please contact the sender for a new link.",
    LINK_NO_LONGER_AVAILABLE:
      "This upload link is no longer available. It may have expired or been revoked. Please contact the sender for a new link.",
    FEATURE_DISABLED:
      "External uploads are not enabled. Please contact the sender for an alternative.",
    CONSENT_REQUIRED:
      "Please accept the consent disclosure before uploading.",
    SESSION_TERMINAL:
      "This submission has already been completed. Please contact the sender if you need to add more files.",
    SESSION_NOT_OPEN_FOR_UPLOAD:
      "This upload session is closed. Please contact the sender for a new link.",
    MAX_FILES_REACHED:
      "You've reached the file limit for this submission. Please contact the sender if you need to add more.",
    // ET-INT-06
    LINK_NOT_AVAILABLE_FROM_THIS_NETWORK:
      "This link can't be used from your current network. Please contact the sender.",
    SUBMISSION_TOO_LARGE:
      "These files are larger than this link accepts. Remove a file or contact the sender.",
    MIME_TYPE_NOT_ALLOWED:
      "This file type isn't accepted by this upload link. Check the accepted file types and try a different file.",
    FILE_VALIDATION_BLOCKED:
      "We couldn't accept this file for security reasons. Try a different file or contact the sender.",
    PART_INDEX_TAKEN:
      "A file with that position already exists. Please try the upload again.",
    // A file whose upload never finished (the API refuses to finalize it).
    PART_NOT_UPLOADED:
      "One of your files did not finish uploading. Upload it again, then submit.",
    // PRO-I1-02 — the files were staged more than 24 hours before the submit.
    // The server no longer holds them; the same link takes them again.
    SUBMISSION_EXPIRED:
      "These files were added more than 24 hours ago and were not submitted in time, so they are no longer held and nothing was submitted. Please add your files again, then submit.",
    NOT_FOUND:
      "We couldn't find what you were trying to access. Try refreshing the page.",
    SUBMISSION_NOT_READY:
      "Your submission isn't quite ready yet. Make sure every required file is uploaded, then try again.",
    // A REAL server fault. It kept the neutral retry line — but it used to
    // be the answer to conditions that were not faults at all (a file name
    // longer than the column that stores it, for one), and a contributor
    // reading it had no way to tell the difference and no way forward.
    /*
     * The notice above it already says "Something went wrong" — repeating it
     * here spent the reader's attention twice on the same fact and left no
     * room for the only useful part, which is what to do next.
     */
    INTERNAL_ERROR:
      "We couldn't complete this upload. Your files are still here — please try again.",
    INVALID_INPUT:
      "Something about that file wasn't accepted. Try a different file, or rename it and try again.",
    LINK_EXPIRED:
      "This upload link has expired. Contact the sender for a new one.",
    LINK_REVOKED:
      "This upload link was disabled by the sender. Contact them if you still need to submit.",
    LINK_EXHAUSTED:
      "This upload link has already been used the maximum number of times. Contact the sender for a new one.",
    UPLOAD_UNAVAILABLE:
      "Uploads are temporarily unavailable. Your files haven't been sent — wait a moment and try again.",
    WORKFLOW_UNAVAILABLE:
      "This request can't be opened right now. Contact the sender.",
    // Forensic P0 fix — TRANSITION_NOT_ALLOWED was the 409 root cause
    // (state machine missing UPLOAD_STARTED → SUBMITTED). Even after
    // the fix, this code can still appear for legitimate double-Submit
    // clicks or stale tabs. Friendly recovery copy beats a generic
    // catch-all line.
    TRANSITION_NOT_ALLOWED:
      "This step can't be completed right now. Refresh the page and try again, or contact the sender if it keeps happening.",
    SESSION_NOT_FOUND:
      "We couldn't find this upload session. Refresh the page or open the link again to start a new session.",
    /*
     * The receiving workspace refused to record another evidence item. Its
     * plan's allowance, its storage or its subscription — all of them the
     * sender's to resolve, none of them safe to describe to an
     * unauthenticated contributor.
     *
     * This used to arrive as INTERNAL_ERROR ("we hit a problem on our side"),
     * which was false in the way that matters most: it told a contributor to
     * try again, and trying again cannot work. It also read as our fault, so
     * nobody contacted the one person who could fix it.
     */
    INTAKE_NOT_ACCEPTING_EVIDENCE:
      "This intake can't accept evidence right now. Nothing is wrong with your file — please contact the sender.",
    // AUD-36 (2026-10-20) — the link's remaining uses are all held by
    // submissions in progress; trying later can work, so it says so.
    LINK_IN_USE:
      "This upload link is being used for a submission in progress. Please try again later or contact the sender.",
    // The consent payload was rejected — a contributor CAN fix this by
    // re-accepting, so it should not fall to the unmapped line.
    CONSENT_INVALID:
      "We couldn't accept your consent details. Please review them and submit again.",
    // The link was issued for a different submission mode. Nothing the
    // contributor can change; the only way forward is a fresh link.
    INTAKE_MODE_MISMATCH:
      "This upload link uses a different submission mode. Please contact the sender for a new link.",
    SUBMIT_FAILED:
      "We couldn't submit these files. Your uploads are still here — try Submit again, or contact the sender with the support ID below.",
    LOCATION_REQUIRED:
      "Sharing your location is required for this request. Allow location in your browser and try again, or contact the sender if location isn't available on your device.",
    INVALID_LOCATION_BODY:
      "Location details look malformed. Skip sharing location or try again.",
    LINK_ALREADY_SUBMITTED:
      "This upload link has already been used. Your earlier submission was received — there is nothing more for you to do here. Contact the sender if you need to send additional files.",
  };
  if (code && map[code]) return map[code];
  // Never echo the raw backend `message` to an external recipient — an
  // unmapped code always resolves to a safe, generic recovery line.
  return "We couldn't complete that. Please try again, or contact the sender.";
}
import "./intake.css";
import { intakeConsentDisclosureText } from "@proovra/shared/workflow-intake-link";
import {
  IntakeCompletionProgress,
  type IntakeCompletion,
} from "../../../components/intake/IntakeCompletionProgress";
import { IntakeReReviewBanner } from "../../../components/intake/IntakeReReviewBanner";

type AcceptedKind = "PHOTO" | "VIDEO" | "AUDIO" | "DOCUMENT";

type WorkflowStep = {
  id: string;
  title: string;
  description: string;
  purposeLabel: string;
  required: boolean;
  acceptedKinds: AcceptedKind[];
};

type LinkView = {
  workflowTemplateSlug: string;
  workflowTemplateName: string;
  workflowTemplateDescription: string;
  workflowTemplateLocationRequirement: string;
  workflowTemplatePlanMode: string;
  steps: WorkflowStep[];
  intakeMode: string;
  isAnonymous: boolean;
  consentPolicyVersion: string | null;
  consentDisclosureText: string | null;
  allowedAcceptedKinds: AcceptedKind[];
  maxFileCountPerSession: number | null;
  /** The largest single file the server accepts, stated before the transfer. */
  maxFileBytes?: number | null;
  /** T-127 — the link's own per-submission byte cap (a decimal string), null for none. */
  maxBytesPerSession?: string | null;
  /** The bytes the whole submission may hold (the record ceiling or the link's lower cap). */
  maxSubmissionBytes?: number | null;
  expiresAtUtc: string;
  /** Per-link operator setting — NONE | OPTIONAL | REQUIRED. */
  locationPolicy?: string;
};

/*
 * Contributor's local-only location state (`LocationState`, ./location-outcome).
 * Lives entirely in browser memory until Submit; the only network surface is
 * the final submit POST. The page NEVER calls navigator.geolocation outside of
 * an explicit Share click — that is the central privacy invariant of this
 * feature.
 */

type SessionView = {
  id: string;
  status: string;
  consentAcceptedAtUtc: string | null;
  expiresAtUtc: string;
};

type RequestView = {
  id: string;
  title: string;
  instructions: string;
  requestType: string;
  /** Phase C3 — request-level status surfaced for re-request banner. */
  status: string;
  dueAtUtc: string | null;
  /** Phase C3 — deterministic completion summary. */
  completion: IntakeCompletion;
  deliverables: Array<{
    id: string;
    title: string;
    description: string;
    required: boolean;
    acceptedKinds: string[];
    minCount: number;
    maxCount: number | null;
    locationRequirement: string;
    /** Phase C3 — capture-fresh guidance hint. */
    captureAfterRequest: boolean;
    workflowStepId: string | null;
    sortOrder: number;
    status: string;
    /** Phase C3 — count of accepted submissions against this deliverable. */
    fulfilledCount: number;
  }>;
};

function kindFromMime(mime: string): AcceptedKind {
  const m = mime.toLowerCase();
  if (m.startsWith("image/")) return "PHOTO";
  if (m.startsWith("video/")) return "VIDEO";
  if (m.startsWith("audio/")) return "AUDIO";
  return "DOCUMENT";
}

/**
 * P0 audit-fix — human-readable file-kind label for the part row's
 * primary line ("Photo · 3.4 MB"). Operates purely on the MIME we
 * already store; never mutates the filename or any identity field.
 */
function humanFileKindLabel(mime: string): string {
  switch (kindFromMime(mime)) {
    case "PHOTO":
      return "Photo";
    case "VIDEO":
      return "Video";
    case "AUDIO":
      return "Audio";
    case "DOCUMENT":
    default:
      return "Document";
  }
}

/**
 * UC-WEB-003 — where this tab keeps its own open intake session id, so a
 * reload resumes it (the id is sent back in a header, never in the URL). Keyed
 * by a short token prefix; sessionStorage is per tab and per origin. Every
 * access is guarded: storage can be unavailable (private mode, blocked).
 */
function intakeSessionStorageKey(token: string): string {
  return `proovra.intake.session.${token.slice(0, 16)}`;
}
function readStoredIntakeSession(token: string): string | null {
  try {
    return window.sessionStorage.getItem(intakeSessionStorageKey(token));
  } catch {
    return null;
  }
}
function writeStoredIntakeSession(token: string, sessionId: string | null): void {
  try {
    if (sessionId) window.sessionStorage.setItem(intakeSessionStorageKey(token), sessionId);
    else window.sessionStorage.removeItem(intakeSessionStorageKey(token));
  } catch {
    /* resume is a convenience; the page works without it */
  }
}

/** A file the server already holds for a resumed session. */
type ResumedPartView = {
  id: string;
  partIndex: number;
  originalFileName: string | null;
  mimeType: string | null;
  checklistStepId: string | null;
  sizeBytes: number | null;
  stored: boolean;
};

async function disclosureHash(text: string): Promise<string> {
  const buffer = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** A stable empty list (a fresh [] each render would defeat the memos that read it). */
const NO_ENTRIES: ReadonlyArray<IntakeEntry> = [];

/** One line per file: what is happening to it, in words. */
function entryStatusText(e: IntakeEntry, now: number): string {
  switch (e.state) {
    case "queued":
      return "Queued";
    case "registering":
      return "Preparing…";
    case "uploading":
      return "Uploading…";
    case "uploaded":
      return "Uploaded";
    case "waiting": {
      const sec = e.waitUntilMs ? Math.max(1, Math.ceil((e.waitUntilMs - now) / 1000)) : null;
      if (e.waitReason === "retry") return sec ? `Connection problem — trying again in ${sec} s` : "Connection problem — trying again";
      return sec
        ? `Waiting — this link limits how fast files are sent. Continuing in ${sec} s`
        : "Waiting — this link limits how fast files are sent";
    }
    case "failed":
    default:
      return e.error ?? "This file could not be uploaded.";
  }
}

export default function ExternalIntakePage({
  params,
}: {
  // Next.js 15 — `params` is now a Promise even for client components.
  // We unwrap with React 19's `use()` and keep the rest of the page
  // unchanged.
  params: Promise<{ token: string }>;
}) {
  const expansionCopy = useExpansionCopy();
  const { token } = use(params);

  /*
   * WHAT KIND OF FAILURE THIS IS.
   *
   * The page had ONE error slot and rendered everything through it with the
   * same alarming red box, so a workspace that had simply run out of capacity
   * looked identical to a crash — and the support id was offered for both, so
   * a person was invited to report an incident that did not exist.
   *
   * The server already distinguishes them: a bounded commercial refusal comes
   * back with its own public code and NO requestId, while a genuine fault
   * carries one. That is the signal, and it is read rather than guessed.
   */
  const [errorIsDenial, setErrorIsDenial] = useState(false);
  const [errorSupportId, setErrorSupportId] = useState<string | null>(null);
  /** A contributor mistake that belongs beside the control that caused it. */
  const [fileError, setFileError] = useState<string | null>(null);
  const [pseudonymError, setPseudonymError] = useState<string | null>(null);

  const [phase, setPhase] = useState<
    | "loading"
    | "error"
    | "already_submitted"
    | "consent"
    | "upload"
    | "submitting"
    | "submitted"
  >("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // T-151 / T-152 — the CODE a failed first load answered (classification is
  // by code, never by translated copy), and a counter Retry bumps to load again.
  const [loadErrorCode, setLoadErrorCode] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [link, setLink] = useState<LinkView | null>(null);
  const [session, setSession] = useState<SessionView | null>(null);
  const [request, setRequest] = useState<RequestView | null>(null);
  /*
   * THE FILES OF THIS SUBMISSION live in one queue (./intake-upload-queue):
   * every selected file has an entry from the moment it is chosen, and the
   * queue owns registration, upload, pacing and retries. The page renders it.
   */
  const gateRef = useRef<IntakeRequestGate>(
    new IntakeRequestGate(realClock, { reserve: 2, unknownBudgetPerMinute: 16, jitterMs: 400 }),
  );
  const queueRef = useRef<IntakeUploadQueue | null>(null);
  const [, setQueueVersion] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const parts: ReadonlyArray<IntakeEntry> = queueRef.current?.entries() ?? NO_ENTRIES;
  const queueCounts = queueRef.current?.counts() ?? { selected: 0, ready: 0, inProgress: 0, waiting: 0, failed: 0 };
  // WEB-OLD-API-COMPAT — an API without the part-removal route: Remove is
  // withdrawn and the page says how to keep a file out instead.
  const [removeUnavailable, setRemoveUnavailable] = useState(false);
  const [termsAcknowledged, setTermsAcknowledged] = useState(false);
  const [identityDisclosed, setIdentityDisclosed] = useState(false);
  // EXTERNAL_PSEUDONYMOUS ("Display name") intake: the contributor chooses the
  // name shown with the submission. Collected here and sent in the body of a
  // token-bound POST — never as a query parameter, and never for any other
  // intake mode (the server refuses it for those regardless).
  const [pseudonym, setPseudonym] = useState("");
  // PRO-I1Z-02 — one-time / reusable links: the name and/or email the
  // contributor chooses to give, posted through the identity route (as the
  // native client does). Nothing is recorded when both are left empty.
  const [contributorName, setContributorName] = useState("");
  const [contributorEmail, setContributorEmail] = useState("");
  const [contributorIdentityError, setContributorIdentityError] = useState<string | null>(null);
  const [identityBusy, setIdentityBusy] = useState(false);
  const [locationState, setLocationState] = useState<LocationState>({
    phase: "idle",
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 1. Validate token + open session
  useEffect(() => {
    let cancelled = false;
    const resumeId = readStoredIntakeSession(token);
    apiFetch(`/v1/external-intake/${encodeURIComponent(token)}`, {
      method: "GET",
      ...(resumeId ? { headers: { "x-proovra-intake-session": resumeId } } : {}),
    }, intakeFetchOpts(gateRef.current))
      .then((res: {
        link: LinkView;
        session: SessionView;
        request?: RequestView | null;
        resumed?: boolean;
        parts?: ResumedPartView[];
      }) => {
        if (cancelled) return;
        setLink(res.link);
        setSession(res.session);
        setRequest(res.request ?? null);
        writeStoredIntakeSession(token, res.session.id);
        const queue = ensureQueue(res.link, res.session.id);
        // UC-WEB-003 — a resumed session brings back the files it already
        // holds. A file whose upload never reached storage says so honestly;
        // the page no longer holds its bytes, so it is removed and added again.
        if (res.resumed && Array.isArray(res.parts) && res.parts.length > 0 && queue.entries().length === 0) {
          queue.seed(
            res.parts.map((p) => ({
              id: p.id,
              partIndex: p.partIndex,
              fileName: p.originalFileName ?? `File ${p.partIndex + 1}`,
              mimeType: p.mimeType ?? "application/octet-stream",
              sizeBytes: p.sizeBytes ?? 0,
              checklistStepId: p.checklistStepId,
              stored: p.stored,
            })),
            "This file did not finish uploading. Remove it, then add it again.",
          );
        }
        setPhase(res.session.consentAcceptedAtUtc ? "upload" : "consent");
      })
      .catch((err: { code?: string; message?: string }) => {
        if (cancelled) return;
        // Friendly terminal state: this ONE_TIME link has been used.
        // We route around the generic error UI to render a clear
        // "Submission completed" read-only screen so the contributor
        // is not confused by a "link expired" message after they
        // successfully submitted.
        if (err?.code === "LINK_ALREADY_SUBMITTED") {
          setPhase("already_submitted");
          return;
        }
        setLoadErrorCode(err?.code ?? null);
        setErrorMessage(friendlyIntakeError(err));
        setPhase("error");
      });
    return () => {
      cancelled = true;
    };
    // ensureQueue is stable for a token; the queue is created once per session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, loadAttempt]);

  // UC-WEB-003 — warn before leaving while files are staged but not submitted.
  useEffect(() => {
    if (phase !== "upload" || parts.length === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [phase, parts.length]);

  // A waiting file says how long it waits; the countdown ticks only then.
  const anyWaiting = queueCounts.waiting > 0;
  useEffect(() => {
    if (!anyWaiting) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [anyWaiting]);

  const expectedSteps = useMemo<WorkflowStep[]>(() => {
    return link?.steps ?? [];
  }, [link?.steps]);

  const requiredStepsMissing = useMemo(() => {
    if (!link || link.workflowTemplatePlanMode !== "CHECKLIST_REQUIRED") return [];
    const mapped = new Set(
      parts.map((p) => p.checklistStepId).filter(Boolean) as string[],
    );
    return expectedSteps.filter((s) => s.required && !mapped.has(s.id));
  }, [link, expectedSteps, parts]);

  const locationPolicy = normalizeIntakeLocationPolicy(link?.locationPolicy);

  // REQUIRED policy blocks submit until coordinates land; any policy waits
  // for a request already in flight. NONE never gates on location.
  const locationBlockReason = locationSubmitBlock(locationPolicy, locationState);
  const locationBlocksSubmit = locationBlockReason !== null;

  // The limits this submission works within — the link's own, never "none".
  const fileLimit = effectiveIntakeFileLimit(link?.maxFileCountPerSession ?? null);
  const submissionBytes = link
    ? (typeof link.maxSubmissionBytes === "number" && link.maxSubmissionBytes > 0
        ? link.maxSubmissionBytes
        : effectiveIntakeSubmissionBytes(link.maxBytesPerSession ?? null))
    : INTAKE_DEFAULT_MAX_SUBMISSION_BYTES;
  const perFileBytes = Math.min(
    typeof link?.maxFileBytes === "number" && link.maxFileBytes > 0 ? link.maxFileBytes : INTAKE_DEFAULT_MAX_SUBMISSION_BYTES,
    submissionBytes,
  );
  // T-127 — the allowance left under the submission's byte limit.
  const remainingBytes = queueRef.current ? queueRef.current.remainingBytes() : submissionBytes;
  const queueBlocks = queueRef.current?.blocksSubmit() ?? false;

  const canSubmit =
    parts.length > 0 &&
    !queueBlocks &&
    requiredStepsMissing.length === 0 &&
    !locationBlocksSubmit &&
    phase === "upload";

  /*
   * WHY SUBMIT IS DISABLED — said next to the button, in the order the
   * contributor has to fix them.
   *
   * A greyed-out button with no explanation is the single most common way a
   * submission is abandoned: the person has done what they thought was asked,
   * the control refuses, and nothing on the page says what is missing. Each
   * branch names the ONE next thing to do.
   */
  const submitBlockedReason: string | null = (() => {
    if (canSubmit || phase !== "upload") return null;
    if (parts.length === 0) return "Add a file to continue.";
    if (queueCounts.failed > 0) {
      return `${queueCounts.failed} file${queueCounts.failed === 1 ? "" : "s"} could not be uploaded. Retry or remove ${queueCounts.failed === 1 ? "it" : "them"} to continue.`;
    }
    if (queueCounts.inProgress + queueCounts.waiting > 0) {
      const n = queueCounts.inProgress + queueCounts.waiting;
      return `Waiting for ${n} file${n === 1 ? "" : "s"} to finish uploading.`;
    }
    if (parts.some((p) => p.removing)) return "Removing a file…";
    if (requiredStepsMissing.length > 0) {
      const missing = requiredStepsMissing.map((x) => x.purposeLabel).join(", ");
      return `Assign a file to: ${missing}.`;
    }
    if (locationBlockReason) return locationBlockReason;
    return null;
  })();

  // navigator.geolocation is NEVER called outside this handler. The
  // page only invokes it after an explicit Share click — this is the
  // central privacy invariant: no silent geolocation prompts on page
  // load, ever.
  function shareLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationState({
        phase: "unavailable",
        reason: "Your browser does not support location sharing.",
      });
      return;
    }
    setLocationState({ phase: "requesting" });
    navigator.geolocation.getCurrentPosition(
      (pos) => setLocationState(locationStateFromPosition(pos)),
      // Denied / timed out / unavailable are distinct outcomes, shown at
      // once with Try again (and Continue without on an OPTIONAL link).
      (err) => setLocationState(locationStateFromGeolocationError(err.code)),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  }

  // "Not now" / "Continue without location" — the contributor's choice. A
  // failed request keeps its outcome (DENIED / TIMEOUT / UNAVAILABLE); a
  // request never made is NOT_REQUESTED ("not included").
  function skipLocation() {
    setLocationState((s) => skipLocationState(s));
  }

  /** True only for the mode that actually collects a contributor-chosen name. */
  const requiresPseudonym = link?.intakeMode === "EXTERNAL_PSEUDONYMOUS";
  /** PRO-I1Z-02 — the modes whose sender may learn who responded, if the contributor says. */
  const offersContributorIdentity =
    link?.intakeMode === "EXTERNAL_ONE_TIME" || link?.intakeMode === "EXTERNAL_REUSABLE";

  async function acceptConsent() {
    if (!link || !session) return;
    // Record the chosen display name BEFORE consent, so a session that reaches
    // the upload phase always carries the identity the reviewer will see. A
    // failure here stops the flow rather than silently proceeding anonymously.
    if (requiresPseudonym) {
      const chosen = pseudonym.trim();
      if (!chosen) {
        /*
         * Beside the field, not in the page banner.
         *
         * The field already rendered an error state and nothing ever set it,
         * so an empty display name was announced at the top of the page in
         * the same red box a server fault uses — sending the contributor
         * looking for the problem anywhere except the empty box.
         */
        setPseudonymError("Please enter a display name to continue.");
        return;
      }
      setPseudonymError(null);
      setIdentityBusy(true);
      try {
        await apiFetch(
          `/v1/external-intake/${encodeURIComponent(token)}/sessions/${session.id}/identity`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ pseudonym: chosen }),
          },
          intakeFetchOpts(gateRef.current),
        );
      } catch (err) {
        const e = err as { code?: string; message?: string };
        const message = friendlyIntakeError(e);
        // A refusal of the NAME is answered on the name; anything else is a
        // page-level condition and keeps the banner.
        if (e.code === "INVALID_INPUT" || e.code === "PSEUDONYM_REQUIRED") {
          setPseudonymError(message);
        } else {
          setErrorMessage(message);
        }
        return;
      } finally {
        setIdentityBusy(false);
      }
    }
    // PRO-I1Z-02 — post the name/email the contributor gave, when they agreed to
    // associate it; the consent then records identityDisclosed truthfully.
    let disclosedIdentity = false;
    if (offersContributorIdentity && identityDisclosed) {
      const name = contributorName.trim();
      const email = contributorEmail.trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setContributorIdentityError("Enter a valid email address, or leave it empty.");
        return;
      }
      if (name || email) {
        setContributorIdentityError(null);
        setIdentityBusy(true);
        try {
          await apiFetch(
            `/v1/external-intake/${encodeURIComponent(token)}/sessions/${session.id}/identity`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                ...(name ? { submitterDisplayName: name.slice(0, 180) } : {}),
                ...(email ? { submitterEmail: email.slice(0, 320) } : {}),
              }),
            },
            intakeFetchOpts(gateRef.current),
          );
          disclosedIdentity = true;
        } catch (err) {
          const e = err as { code?: string; message?: string };
          // A refusal of the identity is answered beside the fields; the
          // typed values stay so the contributor can correct them.
          if (e.code === "SUBMITTER_IDENTITY_INVALID" || e.code === "INVALID_INPUT") {
            setContributorIdentityError("Check the name and email you entered, then try again.");
          } else {
            setErrorMessage(friendlyIntakeError(e));
          }
          return;
        } finally {
          setIdentityBusy(false);
        }
      }
    }
    const policyVersion = link.consentPolicyVersion ?? "default";
    const text = intakeConsentDisclosureText(link.consentDisclosureText);
    let hash: string;
    try {
      hash = await disclosureHash(text);
    } catch {
      setErrorMessage("Unable to record consent in this browser.");
      return;
    }
    try {
      const res: { session: SessionView } = await apiFetch(
        `/v1/external-intake/${encodeURIComponent(token)}/sessions/${session.id}/consent`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            consent: {
              acceptedAtUtc: new Date().toISOString(),
              policyVersion,
              disclosureTextHash: hash,
              termsAcknowledged,
              identityDisclosed: offersContributorIdentity ? disclosedIdentity : requiresPseudonym ? true : identityDisclosed,
              ipHash: null,
              userAgent:
                typeof navigator !== "undefined"
                  ? navigator.userAgent.slice(0, 512)
                  : null,
            },
          }),
        },
        intakeFetchOpts(gateRef.current),
      );
      setSession(res.session);
      setPhase("upload");
    } catch (err) {
      setErrorMessage(
        friendlyIntakeError(err as { code?: string; message?: string }),
      );
    }
  }

  /**
   * The queue for this session — created once, when the link and the session
   * are known (first load, or a resumed session). Its transport is this page's
   * public requests; its pace is the budget the server states.
   */
  function ensureQueue(linkView: LinkView, sessionId: string): IntakeUploadQueue {
    if (queueRef.current) return queueRef.current;
    const gate = gateRef.current;
    const subBytes =
      typeof linkView.maxSubmissionBytes === "number" && linkView.maxSubmissionBytes > 0
        ? linkView.maxSubmissionBytes
        : effectiveIntakeSubmissionBytes(linkView.maxBytesPerSession ?? null);
    const fileBytes = Math.min(
      typeof linkView.maxFileBytes === "number" && linkView.maxFileBytes > 0
        ? linkView.maxFileBytes
        : INTAKE_DEFAULT_MAX_SUBMISSION_BYTES,
      subBytes,
    );
    const base = `/v1/external-intake/${encodeURIComponent(token)}/sessions/${sessionId}`;
    const queue = new IntakeUploadQueue({
      gate,
      limits: {
        maxFiles: effectiveIntakeFileLimit(linkView.maxFileCountPerSession),
        maxFileBytes: fileBytes,
        maxSubmissionBytes: subBytes,
        allowedKinds: linkView.allowedAcceptedKinds,
      },
      transport: {
        hash: async (file) => {
          try {
            return await sha256Base64OfBlob(file);
          } catch {
            throw { code: "HASH_FAILED" };
          }
        },
        register: async ({ partIndex, file, checksumSha256Base64, checklistStepId }) => {
          // Browser folder-picker context. `webkitRelativePath` is the ONLY
          // safe folder hint the browser exposes — relative, never absolute.
          // The server sanitises further and keeps only the top-level folder.
          const relativePath =
            typeof (file as File & { webkitRelativePath?: string }).webkitRelativePath === "string" &&
            (file as File & { webkitRelativePath?: string }).webkitRelativePath
              ? (file as File & { webkitRelativePath: string }).webkitRelativePath
              : null;
          const res: { part: { id: string; partIndex: number }; upload: { putUrl: string } } = await apiFetch(
            `${base}/parts`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                partIndex,
                mimeType: file.type || "application/octet-stream",
                originalFileName: file.name,
                checksumSha256Base64,
                sizeBytes: file.size,
                checklistStepId,
                // Null is sent explicitly so the wire shape is stable.
                webkitRelativePath: relativePath,
                // Enterprise Capture Environment — privacy-safe client
                // context, guarded so a missing Intl never breaks an upload.
                captureTimezone: (() => {
                  try {
                    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
                  } catch {
                    return null;
                  }
                })(),
                captureLocale: (() => {
                  try {
                    return (navigator.language || "").slice(0, 35) || null;
                  } catch {
                    return null;
                  }
                })(),
              }),
            },
            intakeFetchOpts(gate),
          );
          return { partId: res.part.id, putUrl: res.upload.putUrl };
        },
        put: async ({ putUrl, file, checksumSha256Base64, signal }) => {
          let res: Response;
          try {
            res = await fetch(putUrl, {
              method: "PUT",
              body: file,
              headers: {
                "content-type": file.type || "application/octet-stream",
                "x-amz-checksum-sha256": checksumSha256Base64,
              },
              signal,
            });
          } catch {
            throw { code: "NETWORK_ERROR", status: 0 };
          }
          if (!res.ok) {
            throw { code: res.status === 403 ? "UPLOAD_URL_REFUSED" : "UPLOAD_FAILED", status: res.status };
          }
        },
        remove: async (partId) => {
          try {
            await apiFetch(`${base}/parts/${partId}`, { method: "DELETE" }, intakeFetchOpts(gate));
          } catch (err) {
            // WEB-OLD-API-COMPAT — an API without the removal route: Remove is
            // withdrawn and the page says how to keep a file out instead.
            if (isRouteMissing(err)) {
              setRemoveUnavailable(true);
              throw { code: "REMOVE_UNAVAILABLE" };
            }
            throw err;
          }
        },
      },
      describe: describeQueueError,
      onLinkClosed: (err) => {
        const e = (err ?? {}) as { code?: string; message?: string; requestId?: string };
        setErrorIsDenial(isPublicDenial(e.code));
        setErrorSupportId(null);
        setErrorMessage(friendlyIntakeError(e));
      },
      onChange: () => setQueueVersion((v) => v + 1),
    });
    queueRef.current = queue;
    return queue;
  }

  /**
   * A selection — from the picker or a drop. Every file either gets an entry
   * (and is sent) or is named here with why it was not added.
   */
  function addFiles(files: File[]) {
    const queue = queueRef.current;
    if (!queue || files.length === 0) return;
    const result = queue.add(files);
    if (result.refused.length > 0) {
      setFileError(
        describeRefusedSelection(result.refused, {
          maxFiles: fileLimit,
          maxFileBytesText: formatBinaryBytes(perFileBytes),
          remainingBytesText: formatBinaryBytes(queue.remainingBytes()),
        }).join("\n"),
      );
    } else {
      setFileError(null);
    }
  }

  /**
   * PRO-I1-10 — take a file back out before submitting, wherever it is: a
   * queued file is dropped, one in flight is cancelled, a registered one is
   * removed on the server too. Sealed content is never touched.
   */
  function removePart(localId: string) {
    if (removeUnavailable) return;
    void queueRef.current?.remove(localId).then((gone) => {
      if (gone) setErrorMessage(null);
    });
  }

  function retryPart(localId: string) {
    queueRef.current?.retry(localId);
  }

  async function setPartStep(localId: string, stepId: string) {
    const queue = queueRef.current;
    const entry = queue?.entries().find((e) => e.localId === localId);
    if (!queue || !entry || !session) return;
    // A file not yet registered carries its step in the registration; a
    // registered one is re-mapped on the server.
    if (entry.partId) {
      await gateRef.current.acquire(undefined, { reserve: 0 });
      try {
        await apiFetch(
          `/v1/external-intake/${encodeURIComponent(token)}/sessions/${session.id}/parts/${entry.partId}`,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ checklistStepId: stepId || null }),
          },
          intakeFetchOpts(gateRef.current),
        );
      } catch (err) {
        setErrorMessage(friendlyIntakeError(err as { code?: string; message?: string }));
        return;
      }
    }
    queue.setStep(localId, stepId || null);
  }

  async function onSubmit() {
    if (!session) return;
    if (parts.length === 0) {
      setErrorMessage("Please upload at least one file before submitting.");
      return;
    }
    // Every file must be uploaded; nothing waiting, failed or being removed.
    if (queueRef.current?.blocksSubmit()) return;
    setPhase("submitting");
    setErrorMessage(null);
    try {
      // Build the optional location body. NONE-policy links send no
      // body so the request stays exactly as it was pre-feature. For
      // OPTIONAL/REQUIRED we send the outcome + (when granted) the
      // coordinates (0 preserved) — the API revalidates everything.
      const locationBody = intakeLocationSubmitBody(locationPolicy, locationState);
      // Contributor device clock + timezone at submit time. Captured
      // locally — never silently exfiltrated mid-session. The server
      // re-sanitises everything (clock skew, malformed strings); we
      // send the raw values and let the canonical helpers decide.
      // Resolved IANA timezone is opt-in: Intl.DateTimeFormat is
      // available on every supported browser but we wrap defensively
      // in case a deeply locked-down build throws.
      const deviceTimeBody = (() => {
        try {
          const now = new Date();
          const tzName =
            typeof Intl !== "undefined" &&
            typeof Intl.DateTimeFormat === "function"
              ? Intl.DateTimeFormat().resolvedOptions().timeZone
              : null;
          return {
            deviceTimeIso: now.toISOString(),
            timezone: tzName ?? null,
            timezoneOffsetMinutes: now.getTimezoneOffset(),
          };
        } catch {
          return null;
        }
      })();
      const submitBody: Record<string, unknown> = {};
      if (locationBody) submitBody.location = locationBody;
      if (deviceTimeBody) submitBody.deviceTime = deviceTimeBody;
      // Submit is one request; when the link's pace refuses it, it waits as
      // long as the server says and asks again (bounded), rather than failing
      // a submission whose files are all in place.
      let res: { session: SessionView; submissionId: string } | null = null;
      for (let attempt = 0; res === null; attempt += 1) {
        await gateRef.current.acquire(undefined, { reserve: 0 });
        try {
          res = await apiFetch(
            `/v1/external-intake/${encodeURIComponent(token)}/sessions/${session.id}/submit`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(submitBody),
            },
            intakeFetchOpts(gateRef.current),
          );
        } catch (err) {
          const code = (err as { code?: string }).code;
          if ((code === "RATE_LIMITED" || statusOf(err) === 429) && attempt < 4) {
            gateRef.current.blockFor(retryAfterSecOf(err) ?? 10);
            continue;
          }
          throw err;
        }
      }
      setSession(res.session);
      writeStoredIntakeSession(token, null);
      setPhase("submitted");
    } catch (err) {
      const e = err as {
        code?: string;
        message?: string;
        requestId?: string;
        details?: { missingRequiredSteps?: string[]; requestId?: string };
      };
      // B3B-F-109 — a retry after a submit whose response was lost: the server
      // says the link is already submitted. That is the completed state the
      // page shows on load, not an error over the upload form.
      if (e?.code === "LINK_ALREADY_SUBMITTED") {
        writeStoredIntakeSession(token, null);
        setErrorMessage(null);
        setPhase("already_submitted");
        return;
      }
      // PRO-I1-02 — the staged files' 24 h reservation ran out: the server no
      // longer holds them and has freed this session to stage again. The list
      // is cleared so the page shows what is true (nothing staged) and the
      // contributor adds the files again here, on the same link.
      if (e?.code === "SUBMISSION_EXPIRED") {
        queueRef.current?.reset();
        setErrorIsDenial(true);
        setErrorSupportId(null);
        setErrorMessage(friendlyIntakeError(e));
        setPhase("upload");
        return;
      }
      // SUBMISSION_NOT_READY keeps its bespoke composition since it
      // depends on missing-step labels the catalog can't know about.
      let copy: string;
      if (e?.code === "SUBMISSION_NOT_READY") {
        copy = `Some required materials are missing: ${
          (e.details?.missingRequiredSteps ?? []).join(", ") || "see workflow steps"
        }.`;
      } else {
        copy = friendlyIntakeError(e);
      }
      // P0 audit-fix: surface the requestId on submit failures so the
      // contributor can quote it to the sender for diagnosis. The
      // backend's `SUBMIT_FAILED` envelope now includes this field
      // (see external-intake.routes.ts submit handler).
      const requestId =
        e?.requestId ?? e?.details?.requestId ?? undefined;
      if (requestId && !copy.includes(requestId)) {
        copy = `${copy}\n\nSupport ID: ${requestId}`;
      }
      setErrorMessage(copy);
      // Stay on the upload phase so the contributor's already-uploaded
      // files remain visible and they can re-try Submit without
      // re-uploading.
      setPhase("upload");
    }
  }

  if (phase === "loading") {
    /*
     * A skeleton in the SHAPE of what is arriving, so the page does not jump
     * when it does. "Loading secure intake link…" told a person on a phone
     * nothing except that something was happening, and then the layout
     * changed completely underneath them.
     */
    return (
      <main className="ipk" data-intake-phase="loading" aria-busy="true">
        <IntakeBrand />
        <div className="ipk-skeleton">
          <div className="ipk-skeleton__bar ipk-skeleton__bar--title" />
          <div className="ipk-skeleton__bar ipk-skeleton__bar--wide" />
          <div className="ipk-skeleton__bar ipk-skeleton__bar--half" />
          <div className="ipk-skeleton__block" />
        </div>
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-visually-hidden">{expansionCopy.text("Opening the secure intake link…")}</span>
      </main>
    );
  }

  // Checked BEFORE the error branch: a reopened submitted link has no link or
  // session loaded (the API answers 410 LINK_ALREADY_SUBMITTED), and the error
  // branch below would otherwise win and show a generic failure.
  if (phase === "already_submitted") {
    // Friendly read-only state when a contributor re-opens a
    // ONE_TIME link AFTER they have already submitted. No upload
    // controls, no submit button — just confirmation that the
    // earlier submission was received. Differs from `phase ===
    // "submitted"` only in that we did not just transition (the
    // user reopened the tab fresh), so we cannot show a brand-new
    // submission reference; the submission already exists in the
    // workspace's hands.
    return (
      <main className="ipk" data-intake-phase="already_submitted">
        <IntakeBrand />
        <div className="ipk-outcome">
          <div className="ipk-outcome__mark ipk-outcome__mark--ok" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </div>
          <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__title">{expansionCopy.text("Already submitted")}</h1>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__body">{expansionCopy.text("This link has already been used. Your earlier submission was received and the workspace can review it.")}</p>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__note">{expansionCopy.text("If you need to send more files, contact the sender for a new upload link.")}</p>
        </div>
      </main>
    );
  }

  if (phase === "error" || !link || !session) {
    // Phase C3 — operationally meaningful empty/error states. The
    // contributor sees a clear next step rather than a generic
    // failure message, and the operator can recognise the error
    // class from the data attribute.
    // T-151 — classified by the error CODE, never by the translated copy.
    const errorClass = intakeLoadErrorClass(loadErrorCode);
    // T-152 — a load that failed for a passing reason offers Retry.
    const retryable = phase === "error" && intakeLoadErrorRetryable(errorClass);
    return (
      <main
        className="ipk"
        data-intake-phase="link_unavailable"
        data-intake-error-class={errorClass}
      >
        <IntakeBrand />
        <div className="ipk-outcome">
          <div className="ipk-outcome__mark ipk-outcome__mark--stop" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v5M12 16.5v.01" />
            </svg>
          </div>
          <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__title">{expansionCopy.text("This link can't be opened")}</h1>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__body">
            {expansionCopy.text(errorMessage ?? "This link cannot be opened.")}
          </p>
          {expansionCopy.text(errorClass === "expired-or-revoked" ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__note">{expansionCopy.text("If you still need to submit evidence, contact the workspace that sent you this link — they can issue a new one.")}</p>
          ) : errorClass === "invalid" ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__note">{expansionCopy.text("Check the link you were sent for typos or expired characters. If the problem persists, the workspace that sent the link can issue a new one.")}</p>
          ) : errorClass === "rate-limited" ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__note">{expansionCopy.text("For security, this link briefly limits repeated requests. Wait a minute, then try again.")}</p>
          ) : null)}
          {expansionCopy.text(retryable ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-primary-action"
              data-intake-load-retry="true"
              onClick={() => {
                setErrorMessage(null);
                setLoadErrorCode(null);
                setPhase("loading");
                setLoadAttempt((n) => n + 1);
              }}
            >{expansionCopy.text("Try again")}</button>
          ) : null)}
        </div>
      </main>
    );
  }

  if (phase === "submitted") {
    /*
     * WHAT THIS RECEIPT MAY AND MAY NOT SAY. It confirms the transfer — the
     * files reached the sender and are recorded. It makes no claim about
     * authenticity, admissibility or what anyone will conclude from them:
     * that is the reviewer's judgement, and a submission page promising it
     * would be the most consequential sentence on the whole flow.
     */
    return (
      <main className="ipk" data-intake-phase="submitted">
        <IntakeBrand />
        <div className="ipk-outcome">
          <div className="ipk-outcome__mark ipk-outcome__mark--ok" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </div>
          <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__title">{expansionCopy.text("Submission completed")}</h1>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__body">{expansionCopy.text("Your files have been sent securely and recorded against this request. The workspace that issued the link will review them.")}</p>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-outcome__note">{expansionCopy.text("Nothing further is needed from you. You can close this window.")}</p>
        </div>
      </main>
    );
  }


  return (
    <main data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ipk" data-intake-phase={phase}>
      <IntakeBrand />
      {/*
        THE HEADER ANSWERS "WHO WANTS WHAT" BEFORE ANYTHING ELSE.

        It said "Upload evidence" on the consent screen too — a heading for a
        step the reader had not reached, above a wall of disclosure text. The
        title is now the phase they are actually on, and the request itself is
        the line above it, because "which request is this" is the first thing a
        person who received a link from a stranger needs to know.
      */}
      <header className="ipk-head">
        <p className="ipk-eyebrow">{link.workflowTemplateName}</p>
        <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-title">
          {expansionCopy.text(phase === "consent" ? "Before you upload" : "Upload evidence")}
        </h1>
        {expansionCopy.text(link.workflowTemplateDescription ? (
          <p className="ipk-lede">{link.workflowTemplateDescription}</p>
        ) : null)}
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-meta">{expansionCopy.text("This link expires ")}{formatUserDateTime(link.expiresAtUtc)}{expansionCopy.text(".")}{expansionCopy.text(link.isAnonymous ? " Your identity will not be recorded." : null)}
        </p>
      </header>

      {/*
        TWO KINDS OF BAD NEWS, TOLD DIFFERENTLY.

        A business refusal — the receiving workspace cannot accept another
        record — is not a fault and gets no support id: there is nothing to
        diagnose, and offering a reference invites a ticket about a system that
        is working exactly as intended. A genuine unexpected failure keeps the
        support id, because it is the only thing that makes it traceable, and
        keeps it SECONDARY so it does not read as the headline.
      */}
      {expansionCopy.text(errorMessage ? (
        <div
          className={`ipk-notice ${
            errorIsDenial ? "ipk-notice--denial" : "ipk-notice--fault"
          }`}
          role="alert"
          data-intake-error-kind={errorIsDenial ? "denial" : "fault"}
        >
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-notice__title">
            {expansionCopy.text(errorIsDenial ? "This can't be accepted right now" : "Something went wrong")}
          </p>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-notice__body">{expansionCopy.text(errorMessage)}</p>
          {expansionCopy.text(!errorIsDenial && errorSupportId ? (
            <SupportReference id={errorSupportId} />
          ) : null)}
        </div>
      ) : null)}

      {phase === "consent" ? (
        <section data-intake-consent>
          {/*
            FOUR THINGS, IN THE ORDER A PERSON ASKS THEM.

            What is being requested; what PROOVRA records about the
            submission; what you are agreeing to; and only then the action.
            Previously this was one heading, one undifferentiated block of
            disclosure text and two bare checkboxes, so the acknowledgement
            arrived before the reader had learned what they were acknowledging.

            The disclosure text itself is UNCHANGED and still shown in full —
            it is the legal artefact whose hash is recorded with the consent,
            and paraphrasing it would break that record.
          */}
          <div className="ipk-panel ipk-panel--quiet">
            <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-panel__title">{expansionCopy.text("What happens with your files")}</h2>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-panel__body">{expansionCopy.text("Files you upload are sent directly to the workspace that issued this link and recorded against this request. PROOVRA stores a fingerprint of each file so it can later be shown that nothing changed after you sent it.")}</p>
            <p className="ipk-panel__body ipk-muted">
              {link.isAnonymous
                ? ownedPresentationText("This link is anonymous: your identity is not recorded with the submission.", expansionCopy.locale)
                : offersContributorIdentity
                  ? ownedPresentationText("Your name or email is recorded with the submission only if you enter it below, so the sender knows who responded.", expansionCopy.locale)
                  : ownedPresentationText("The name you choose below is recorded with the submission.", expansionCopy.locale)}
            </p>
          </div>

          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-section-title">{expansionCopy.text("The terms you are accepting")}</h2>
          <div className="ipk-panel">
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-muted">{expansionCopy.text("The following is the original consent text for this request. Your acceptance is recorded against this unchanged text.")}</p>
            <p className="ipk-panel__body">
              {intakeConsentDisclosureText(link.consentDisclosureText)}
            </p>
          </div>
          {expansionCopy.text(requiresPseudonym ? (
            <div className="ipk-field" data-intake-pseudonym-field>
              <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-label" htmlFor="ipk-pseudonym">{expansionCopy.text("Display name")}</label>
              <input
                id="ipk-pseudonym"
                className="app-form-input"
                type="text"
                name="pseudonym"
                maxLength={80}
                autoComplete="off"
                value={pseudonym}
                placeholder={expansionCopy.text("The name shown with your submission")}
                onChange={(e) => {
                  setPseudonym(e.target.value);
                  if (pseudonymError) setPseudonymError(null);
                }}
                aria-invalid={pseudonymError ? true : undefined}
                aria-describedby="ipk-pseudonym-help"
              />
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                className={pseudonymError ? "app-field-error" : "app-field-help"}
                id="ipk-pseudonym-help"
              >
                {expansionCopy.text(pseudonymError ??
                  "This is the only identity recorded with your submission. Choose any name you like — your real name is not requested.")}
              </p>
            </div>
          ) : null)}

          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-section-title">{expansionCopy.text("Your acknowledgement")}</h2>
          <div className="ipk-panel">
            {/*
              THE CANONICAL CONTROL, not the browser's.

              These were bare unstyled checkbox inputs with no class at all,
              so the consent screen — the most formal moment in the whole
              product — rendered the operating system's default blue box.
              The app-checkbox primitive is the same control the app uses:
              PROOVRA accent when checked, a real checkmark, and the shared
              focus ring.
            */}
            <label className="ipk-ack">
              <input
                className="app-checkbox"
                type="checkbox"
                checked={termsAcknowledged}
                onChange={(e) => setTermsAcknowledged(e.target.checked)}
                data-intake-ack="terms"
              />
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-ack__label">{expansionCopy.text("I have read and accept the terms above.")}</span>
            </label>
            {offersContributorIdentity ? (
              <>
                <label className="ipk-ack">
                  <input
                    className="app-checkbox"
                    type="checkbox"
                    checked={identityDisclosed}
                    onChange={(e) => setIdentityDisclosed(e.target.checked)}
                    data-intake-ack="identity"
                  />
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-ack__label">{expansionCopy.text("Associate my submission with the name or email I enter below.")}<span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-ack__note">{expansionCopy.text("Optional. The sender uses it to know who responded.")}</span>
                  </span>
                </label>
                {identityDisclosed ? (
                  <div className="ipk-field" data-intake-contributor-identity>
                    <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-label" htmlFor="ipk-contributor-name">{expansionCopy.text("Your name (optional)")}</label>
                    <input
                      id="ipk-contributor-name"
                      className="app-form-input"
                      type="text"
                      maxLength={180}
                      autoComplete="name"
                      value={contributorName}
                      onChange={(e) => setContributorName(e.target.value)}
                    />
                    <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-label" htmlFor="ipk-contributor-email">{expansionCopy.text("Your email (optional)")}</label>
                    <input
                      id="ipk-contributor-email"
                      className="app-form-input"
                      type="email"
                      maxLength={320}
                      autoComplete="email"
                      value={contributorEmail}
                      onChange={(e) => {
                        setContributorEmail(e.target.value);
                        if (contributorIdentityError) setContributorIdentityError(null);
                      }}
                      aria-invalid={contributorIdentityError ? true : undefined}
                      aria-describedby="ipk-contributor-identity-help"
                    />
                    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      className={contributorIdentityError ? "app-field-error" : "app-field-help"}
                      id="ipk-contributor-identity-help"
                    >
                      {expansionCopy.text(contributorIdentityError ??
                        "Leave both empty to submit without your name or email.")}
                    </p>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>

          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-primary-action app-primary-action--lg ipk-submit"
            disabled={
              !termsAcknowledged ||
              identityBusy ||
              (requiresPseudonym && pseudonym.trim().length === 0)
            }
            onClick={acceptConsent}
            data-intake-consent-continue
          >
            {expansionCopy.text(identityBusy ? "Continuing…" : "Accept and continue")}
          </button>
          {expansionCopy.text(!termsAcknowledged ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-submit-hint" data-intake-consent-hint>{expansionCopy.text("Accept the terms above to continue.")}</p>
          ) : null)}
        </section>
      ) : null}

      {phase === "upload" || phase === "submitting" ? (
        <section>
          {expansionCopy.text(request ? (
            <>
              <div className="ipk-panel ipk-panel--quiet">
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-eyebrow">{expansionCopy.text("You were asked to provide")}</p>
                <h3 className="ipk-panel__title">{request.title}</h3>
                {expansionCopy.text(request.instructions ? (
                  <p className="ipk-panel__body">{request.instructions}</p>
                ) : null)}
                {expansionCopy.text(request.dueAtUtc ? (
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-panel__body ipk-muted">{expansionCopy.text("Please respond by ")}{formatUserDateTime(request.dueAtUtc)}{expansionCopy.text(".")}</p>
                ) : null)}
              </div>

              {/* Phase C3 — operational re-request banner. Surfaces when
                  the workspace has marked the request NEEDS_MORE_INFO. */}
              {expansionCopy.text(request.completion.needsMoreInfo ? (
                <IntakeReReviewBanner deliverables={request.deliverables} />
              ) : null)}

              {/* Phase C3 — deterministic completion bar driven by the
                  backend `completion` summary. Never fakes percentages. */}
              <IntakeCompletionProgress completion={request.completion} />

              {/* Phase C3 — operational checklist (primary intake driver). */}
              <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-section-title">{expansionCopy.text("What this request needs")}</h2>
              <IntakeChecklist deliverables={request.deliverables} />
            </>
          ) : null)}
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-section-title">{expansionCopy.text("Files")}</h2>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-muted">{expansionCopy.text("Accepted file types:")}{expansionCopy.text(" ")}
            {expansionCopy.text(link.allowedAcceptedKinds.length > 0
              ? link.allowedAcceptedKinds.join(", ")
              : "Photo, Video, Audio, Document")}{expansionCopy.text(".")}{expansionCopy.text(" ")}
            {/* The submission's real limits, said before anything is sent —
                a count, each file, and the whole submission. Never "unlimited". */}
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-intake-limits data-intake-file-limit={fileLimit}>
              {expansionCopy.text(`Up to ${fileLimit} file${fileLimit === 1 ? "" : "s"} per submission, each up to ${formatBinaryBytes(perFileBytes)}, ${formatBinaryBytes(submissionBytes)} in total.`)}
            </span>
            {expansionCopy.text(parts.length > 0 ? (
              <>
                {expansionCopy.text(" ")}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-intake-remaining-bytes={remainingBytes}>
                  {expansionCopy.text(`${Math.max(0, fileLimit - parts.length)} more file${fileLimit - parts.length === 1 ? "" : "s"} and ${formatBinaryBytes(remainingBytes)} left.`)}
                </span>
              </>
            ) : null)}
          </p>
          <input
            ref={fileInputRef}
            type="file"
            style={{ display: "none" }}
            multiple
            // T-154 — the picker is filtered to the link's allowed kinds.
            accept={acceptAttributeForKinds(link.allowedAcceptedKinds)}
            data-intake-file-input="true"
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              if (fileInputRef.current) fileInputRef.current.value = "";
            }}
          />
          {/*
            THE ONE THING THIS PAGE IS FOR.

            It was a small grey secondary button sitting between two
            paragraphs, indistinguishable from "Skip". It is now the obvious
            target on the screen — a full-width drop area that is also the
            button, so the desktop drag gesture and the phone tap are the same
            control rather than two.
          */}
          <button
            type="button"
            className="ipk-drop"
            onClick={() => {
              setFileError(null);
              fileInputRef.current?.click();
            }}
            // T-153 — the drop area takes dropped files through the same
            // path as the picker (kind, size and count checks included).
            onDragOver={(e) => {
              if (phase === "submitting") return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (phase === "submitting") return;
              setFileError(null);
              addFiles(Array.from(e.dataTransfer?.files ?? []));
            }}
            disabled={phase === "submitting"}
            data-intake-add-files-btn="true"
            aria-describedby={fileError ? "ipk-file-error" : undefined}
          >
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 16V4M7 9l5-5 5 5" />
              <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-drop__title">{expansionCopy.text("Add files")}</span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-drop__hint">{expansionCopy.text("Tap to choose, or drop files here — you can add more than one")}</span>
          </button>
          {expansionCopy.text(fileError ? (
            <div className="app-field-error" id="ipk-file-error" role="alert" data-intake-not-added>
              {expansionCopy.text(fileError.split("\n").map((line) => (
                <p key={line}>{line}</p>
              )))}
            </div>
          ) : null)}

          {/*
            WHAT THIS NEEDS — a checklist, read at a glance.

            These were bordered cards with a title row, two badges and a full
            description each, so three requirements filled a phone screen and
            pushed the upload control off it. They are rows now: the state
            marker, the name, and the description in a subordinate line that
            is still there for anyone who wants it.
          */}
          {expectedSteps.length > 0 ? (
            <div className="ipk-reqs">
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-eyebrow">{expansionCopy.text("What this request needs")}</p>
              <ul className="ipk-reqs__list">
                {expectedSteps.map((step) => {
                  const mapped = parts.some(
                    (p) => p.checklistStepId === step.id,
                  );
                  return (
                    <li
                      key={step.id}
                      className="ipk-req"
                      data-intake-requirement={step.required ? "required" : "optional"}
                      data-intake-requirement-met={mapped ? "true" : "false"}
                    >
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        aria-hidden="true"
                        className="ipk-req__mark"
                      >
                        {expansionCopy.text(mapped ? "✓" : "")}
                      </span>
                      <span className="ipk-req__text">
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-req__head">
                          <strong className="ipk-req__title">{step.title}</strong>
                          {expansionCopy.text(step.required ? (
                            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-badge ipk-badge--required">{expansionCopy.text("Required")}</span>
                          ) : (
                            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-badge ipk-badge--optional">{expansionCopy.text("Optional")}</span>
                          ))}
                        </span>
                        {step.description ? (
                          <span
                            className="ipk-muted ipk-req__desc"
                          >
                            {step.description}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {expansionCopy.text(parts.length > 0 ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ipk-muted ipk-counts" role="status" data-intake-counts
              data-selected={queueCounts.selected}
              data-ready={queueCounts.ready}
              data-in-progress={queueCounts.inProgress}
              data-waiting={queueCounts.waiting}
              data-failed={queueCounts.failed}
            >
              {expansionCopy.text([
                `${queueCounts.selected} selected`,
                `${queueCounts.ready} ready`,
                queueCounts.inProgress > 0 ? `${queueCounts.inProgress} uploading` : null,
                queueCounts.waiting > 0 ? `${queueCounts.waiting} waiting` : null,
                queueCounts.failed > 0 ? `${queueCounts.failed} failed` : null,
              ]
                .filter(Boolean)
                .join(" · "))}
            </p>
          ) : null)}
          {parts.length > 0 ? (
            <ul className="ipk-files">
              {parts.map((p) => (
                <li
                  key={p.localId}
                  className="ipk-file"
                  data-intake-entry-state={p.state}
                  data-intake-entry-index={p.partIndex}
                >
                  <div className="ipk-file__main">
                    {/* P0 audit-fix — the stored filename is never renamed:
                        a primary "Photo · 3.4 MiB" line for recognition,
                        then the exact name, clamped, with a title tooltip. */}
                    <div className="ipk-file__kind">
                      {expansionCopy.text(humanFileKindLabel(p.mimeType))}{expansionCopy.text(" · ")}{expansionCopy.text(formatBinaryBytes(p.sizeBytes))}
                    </div>
                    <div
                      className="ipk-file__name"
                      title={p.name}
                      data-intake-part-filename={p.name}
                    >
                      {p.name}
                    </div>
                    <div className={p.state === "failed" ? "ipk-file__state ipk-file__state--failed" : "ipk-muted ipk-file__state"}>
                      {expansionCopy.text(entryStatusText(p, nowTick))}
                    </div>
                    {/* A file that is uploaded but could not be removed says why. */}
                    {expansionCopy.text(p.error && p.state !== "failed" ? (
                      <div className="ipk-file__state ipk-file__state--failed" role="status">
                        {expansionCopy.text(p.error)}
                      </div>
                    ) : null)}
                    {expansionCopy.text(p.state === "failed" && p.retryable ? (
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        className="app-secondary-action"
                        data-intake-part-retry={p.partId ?? p.localId}
                        onClick={() => retryPart(p.localId)}
                      >{expansionCopy.text("Retry")}</button>
                    ) : null)}
                    {expansionCopy.text(removeUnavailable ? null : (
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        className="app-secondary-action"
                        data-intake-part-remove={p.partId ?? p.localId}
                        aria-label={expansionCopy.text(`Remove ${p.name}`)}
                        disabled={phase === "submitting" || p.removing}
                        onClick={() => removePart(p.localId)}
                      >
                        {expansionCopy.text(p.removing ? "Removing…" : p.state === "uploaded" || p.state === "failed" ? "Remove" : "Cancel")}
                      </button>
                    ))}
                  </div>
                  {expansionCopy.text(expectedSteps.length > 0 ? (
                    <AppListbox
                      ariaLabel={expansionCopy.text(`Checklist step for ${p.name}`)}
                      value={p.checklistStepId ?? ""}
                      options={[
                        { value: "", label: filterOptionLabel("Map to step…", expansionCopy.locale) },
                        ...expectedSteps.map((s) => ({ value: s.id, label: `${s.purposeLabel}${s.required ? " *" : ""}` })),
                      ]}
                      onChange={(next) => void setPartStep(p.localId, next)}
                    />
                  ) : null)}
                </li>
              ))}
            </ul>
          ) : null}
          {expansionCopy.text(removeUnavailable && parts.length > 0 ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" className="ipk-muted ipk-consent-note" data-intake-remove-unavailable>{expansionCopy.text("Removing a file is not available on this link yet. Every file listed above is still included and will be sent if you submit. If you do not want to send one of them, do not submit; contact the sender instead.")}</p>
          ) : null)}

          {expansionCopy.text(requiredStepsMissing.length > 0 ? (
            <div className="ipk-muted ipk-consent-note">{expansionCopy.text("Still needed:")}{expansionCopy.text(" ")}
              {expansionCopy.text(requiredStepsMissing.map((s) => s.purposeLabel).join(", "))}
            </div>
          ) : null)}

          {/* Location card — rendered only when the operator selected
              OPTIONAL or REQUIRED for this link. NONE skips the card
              entirely and never touches navigator.geolocation. */}
          {expansionCopy.text(locationPolicy !== "NONE" ? (
            <LocationCard
              policy={locationPolicy}
              state={locationState}
              onShare={shareLocation}
              onSkip={skipLocation}
            />
          ) : null)}

          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-primary-action app-primary-action--lg ipk-submit"
            disabled={!canSubmit}
            onClick={onSubmit}
            data-intake-submit-blocked-by-location={
              locationBlocksSubmit ? "true" : "false"
            }
          >
            {expansionCopy.text(phase === "submitting" ? "Submitting…" : "Submit evidence")}
          </button>
          {expansionCopy.text(submitBlockedReason ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              className="ipk-submit-hint"
              data-intake-submit-blocked-reason
              role="status"
            >
              {expansionCopy.text(submitBlockedReason)}
            </p>
          ) : null)}
        </section>
      ) : null}
    </main>
  );
}

/**
 * Contributor-facing location card. Pure presentational + click
 * handlers — all state machinery lives in the parent. The card
 * renders one of four visual states (idle / requesting / granted /
 * denied | unavailable) and adapts its copy to OPTIONAL vs REQUIRED.
 *
 * REQUIRED + unavailable shows a "contact requester" hint so a user
 * whose browser cannot provide location is not deadlocked staring
 * at a disabled Submit button.
 */
function LocationCard({
  policy,
  state,
  onShare,
  onSkip,
}: {
  policy: "OPTIONAL" | "REQUIRED";
  state: LocationState;
  // (Both handlers: onShare also retries; onSkip also "continues without".)
  onShare: () => void;
  onSkip: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const required = policy === "REQUIRED";
  const title = required ? "Location required" : "Add location context";
  const body = required
    ? "This request requires location before submission."
    : "Sharing your location is optional and can help the requester understand where the files were submitted from.";
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="ipk-panel"
      data-intake-location-card="true"
      data-intake-location-policy={policy}
      data-intake-location-phase={state.phase}
    >
      {/*
        OPTIONAL CONTEXT, SIZED LIKE IT.

        "Share location" used to wear the page's primary button style, which
        after that style became a full-width 48px bar meant this optional aside
        outweighed "Submit evidence" — the one thing the contributor came to
        do. It is a secondary action, and "Skip" is a quiet one beside it,
        because skipping is a normal answer and not a failure.
      */}
      <div className="ipk-aside__title">{expansionCopy.text(title)}</div>
      <div className="ipk-muted ipk-aside__body">{expansionCopy.text(body)}</div>
      {expansionCopy.text(state.phase === "idle" ? (
        <div className="ipk-aside__actions">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action"
            onClick={onShare}
            data-intake-location-share="true"
          >{expansionCopy.text("Share location")}</button>
          {expansionCopy.text(!required ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="ipk-quiet"
              onClick={onSkip}
              data-intake-location-skip="true"
            >{expansionCopy.text("Not now")}</button>
          ) : null)}
        </div>
      ) : null)}
      {expansionCopy.text(state.phase === "requesting" ? (
        <div className="ipk-muted">{expansionCopy.text("Waiting for your browser&hellip;")}</div>
      ) : null)}
      {expansionCopy.text(state.phase === "granted" ? (
        <div className="ipk-muted ipk-aside__ok">{expansionCopy.text("Location captured")}{expansionCopy.text(typeof state.accuracyMeters === "number"
            ? ` (accuracy ${Math.round(state.accuracyMeters)} m).`
            : ".")}
        </div>
      ) : null)}
      {/* F-36 — a failed request is stated AT ONCE, with Try again, and on
          an OPTIONAL link Continue without location (the outcome is kept). */}
      {expansionCopy.text(state.phase === "denied" || state.phase === "timeout" || state.phase === "unavailable" ? (
        <>
          <div className="ipk-muted" role="status" data-intake-location-outcome={state.phase}>
            {expansionCopy.text(locationFailureMessage(policy, state))}
          </div>
          <div className="ipk-aside__actions">
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={onShare}
              data-intake-location-retry="true"
            >{expansionCopy.text("Try again")}</button>
            {expansionCopy.text(!required ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="ipk-quiet"
                onClick={onSkip}
                data-intake-location-continue-without="true"
              >{expansionCopy.text("Continue without location")}</button>
            ) : null)}
          </div>
        </>
      ) : null)}
      {expansionCopy.text(state.phase === "skipped" ? (
        <div className="ipk-aside__actions">
          <div className="ipk-muted" data-intake-location-outcome="skipped">
            {expansionCopy.text(locationFailureMessage(policy, state))}
          </div>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="ipk-quiet"
            onClick={onShare}
            data-intake-location-share="true"
          >{expansionCopy.text("Share location")}</button>
        </div>
      ) : null)}
    </div>
  );
}






// Inline styles — Phase 5 deliberately ships a minimal, framework-free UI.
// A later phase can move this to the design system; for now we avoid any
// dependency on the authenticated app's CSS modules.

/*
 * THE RECIPIENT'S PAGE.
 *
 * Someone opens this on a phone, from a link a stranger sent them, and has to
 * decide within a few seconds whether it is safe and what it wants. Every
 * measurement below is in service of that: one column, short vertical
 * distances, and nothing competing with "add your file".
 *
 * It read as a stack of unrelated documents — 48px of top padding, 32px
 * between every section, requirement cards the size of the upload control
 * itself — so the eye had to travel a screen and a half to find out what to
 * do. clamp() lets the phone be tight without making the desktop cramped.
 */








// P0 audit-fix — filename display clamp. Renders the original
// filename in monospace, breaks anywhere inside the box, clamps to
// 2 lines on mobile, NEVER mutates the underlying value (the stored
// `originalFileName` remains exact in the part row + report + package
// + audit). Tooltip shows the full name on hover/long-press.



/** Sits directly under the disabled Submit, quiet enough not to read as an
 *  error — nothing has gone wrong, there is simply one step left. */


/** The upload target: full width, generous, and visibly a drop zone. */




/** A text-weight action. Used where declining is a normal answer and the
 *  control should not compete with the thing the page is actually for. */
