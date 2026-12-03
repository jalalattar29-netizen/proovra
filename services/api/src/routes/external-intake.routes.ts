/**
 * Phase 4 — Public-facing external intake routes.
 *
 *   GET   /v1/external-intake/:token                      — validate + open
 *   POST  /v1/external-intake/:token/sessions/:sid/consent — record consent
 *   POST  /v1/external-intake/:token/sessions/:sid/transition — RETIRED (410; ET-INT-01)
 *
 * Phase 4 intentionally does NOT expose any upload endpoint here. The
 * existing presigned-upload pipeline in evidence.routes.ts remains the
 * sole entry point for storing bytes; wiring an external session into it
 * is Phase 5. This file establishes the contributor-side contract: token
 * redemption, consent, lifecycle.
 *
 * Security:
 *   - Every route is rate-limited (per-IP and per-token).
 *   - Tokens are NEVER echoed back in responses.
 *   - Workspace internals (teamId, internal notes, reviewer-only data) are
 *     NEVER serialized into responses; only the contributor-visible
 *     projection from workflow-intake-session.service.ts is returned.
 *   - Failure modes return a deliberately limited set of error codes so
 *     timing/oracle attacks gain nothing.
 */

import { bumpCaptureFailure } from "@proovra/shared-runtime";
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from "fastify";
import { z, ZodError } from "zod";
import { WorkflowIntakeConsentSnapshotSchema } from "@proovra/shared";

import { enforceRateLimit } from "../services/rate-limit.js";
import { isLimiterUnavailable, replyLimiterUnavailable } from "../http/limiter-unavailable.js";
import { validateUploadedFile } from "../services/security/file-validation.service.js";
import {
  workflowIntakeFeatureDisabledReason,
} from "../services/workflow-intake-token.service.js";
import {
  getIntakeSession,
  openIntakeSession,
  resumeIntakeSession,
  projectIntakeLinkForExternalView,
  projectIntakeSessionForExternalView,
  recordIntakeConsent,
  assertIntakeClientAllowed,
  validateIntakeToken,
  WorkflowIntakeSessionError,
  recordIntakeSubmitterIdentity,
  INTAKE_PSEUDONYM_MAX_LENGTH,
  INTAKE_DISPLAY_NAME_MAX_LENGTH,
  INTAKE_EMAIL_MAX_LENGTH,
} from "../services/workflow-intake-session.service.js";
import {
  addExternalEvidencePart,
  ExternalIntakeOrchestrationError,
  submitExternalIntake,
  updateExternalEvidencePartMapping,
  removeExternalEvidencePart,
} from "../services/external-intake-orchestration.service.js";
import { emitTenantAudit } from "../services/audit/tenant-audit.service.js";
import { classifyReportability, isDomainError } from "../errors.js";
import { prisma } from "../db.js";
import { MAX_EVIDENCE_PARTS } from "@proovra/shared";
import { checkUploadSize } from "../services/reliability/upload-limits.service.js";
// PHASE1-003 — the one trusted-client-IP binding; see `clientIp` below.
import { trustedClientIp, trustedClientIpKey } from "../middleware/client-ip.js";

// -----------------------------------------------------------------------------
// Schemas
// -----------------------------------------------------------------------------

// Token format is validated at the service layer; here we only bound length.
const ParamsToken = z.object({
  token: z.string().min(8).max(256),
});

const ParamsTokenSession = z.object({
  token: z.string().min(8).max(256),
  sid: z.string().uuid(),
});

const ConsentBody = z.object({
  consent: WorkflowIntakeConsentSnapshotSchema,
});

/**
 * Contributor-declared identity for an OPEN session. Bounded here and
 * normalized again in the service (which is the authority on WHICH of these
 * the link's intake mode permits — the client cannot widen it).
 */
const SubmitterIdentityBody = z.object({
  pseudonym: z
    .string()
    .max(INTAKE_PSEUDONYM_MAX_LENGTH)
    .nullable()
    .optional(),
  submitterDisplayName: z
    .string()
    .max(INTAKE_DISPLAY_NAME_MAX_LENGTH)
    .nullable()
    .optional(),
  submitterEmail: z
    .string()
    .max(INTAKE_EMAIL_MAX_LENGTH)
    .nullable()
    .optional(),
});

// Public submit body — every field is optional so a NONE-policy link
// continues to accept a bare `{}` request unchanged. The orchestration
// layer is what gates REQUIRED links + decides whether to persist.
// Coordinates are bounded here so junk numbers never even reach the
// orchestration layer.
const SubmitLocationBody = z
  .object({
    // F-36 — TIMEOUT is its own outcome (no fix in time), not "unavailable";
    // a strict enum without it refused the whole submit as malformed.
    consentState: z
      .enum(["GRANTED", "DENIED", "UNAVAILABLE", "TIMEOUT", "NOT_REQUESTED"])
      .optional(),
    latitude: z.number().gte(-90).lte(90).optional(),
    longitude: z.number().gte(-180).lte(180).optional(),
    accuracyMeters: z.number().gte(0).lte(100_000).optional(),
    capturedAtUtc: z.string().max(64).optional(),
    // F-04 — an app submits its own fix (DEVICE_GEOLOCATION) and the
    // provider mock flag; a browser cannot report one.
    source: z.enum(["BROWSER_GEOLOCATION", "DEVICE_GEOLOCATION"]).optional(),
    providerReportedMock: z.boolean().optional(),
  })
  .strict()
  .optional();

// Contributor device-clock context. Every field is optional and
// sanitised server-side (see @proovra/shared client-signals helpers)
// before persistence — clock skew, malformed strings, and absurd
// offsets are dropped silently. The only field that ends up on the
// Evidence row is `deviceTimeIso`, which matches the same column
// Capture writes; intake-link and Capture display identically.
const SubmitDeviceTimeBody = z
  .object({
    deviceTimeIso: z.string().max(64).optional(),
    timezone: z.string().max(64).optional(),
    timezoneOffsetMinutes: z.number().int().gte(-1440).lte(1440).optional(),
  })
  .strict()
  .optional();

const SubmitBody = z
  .object({
    location: SubmitLocationBody,
    deviceTime: SubmitDeviceTimeBody,
  })
  .strict()
  .optional();

// -----------------------------------------------------------------------------
// Rate limiter helpers
// -----------------------------------------------------------------------------

const PUBLIC_INTAKE_RATE_LIMIT_PER_IP_PER_MIN = 30;
const PUBLIC_INTAKE_RATE_LIMIT_PER_TOKEN_PER_MIN = 20;

/**
 * PHASE1-003 (2026-08-16) — the sibling of PHASE1-002, on the surface whose
 * design the (since retired, 410) citizen-intake limiter was copied FROM.
 *
 * This read `x-forwarded-for` unconditionally and keyed the per-IP limiter on
 * it. `API_TRUST_PROXY` is unset by default, so on that deployment the header
 * is attacker-supplied: a different value per request produced a different
 * bucket per request, and the per-IP bound on this unauthenticated public
 * intake surface did nothing. The per-token bound below still held, which is
 * why the surface was not wide open — but the layer meant to stop a single
 * client hammering every intake link was absent in effect while present in
 * source.
 *
 * Both intake surfaces now derive the address from the one canonical authority.
 */
function clientIp(req: FastifyRequest): string {
  return trustedClientIpKey(req);
}

/**
 * THE BUDGET, SAID OUT LOUD.
 *
 * A contributor's page registers one file per request, and both buckets below
 * (per IP, shared by everyone behind one address; per link) are fixed one-minute
 * windows. A client that cannot see them can only find the edge by hitting it,
 * and a page that hit it used to drop the file it was registering. So every
 * admitted request states the TIGHTER of the two buckets — RateLimit-Limit,
 * -Remaining and -Reset (seconds) — and every refusal states when to come back:
 * Retry-After, plus the same number in the body for a client that cannot read
 * headers. The limits themselves are unchanged.
 */
function bindingBucket(
  results: ReadonlyArray<{ max: number; result: { remaining: number; resetAtMs: number } }>,
): { max: number; remaining: number; resetSec: number } {
  const now = Date.now();
  let best = results[0]!;
  for (const r of results) if (r.result.remaining < best.result.remaining) best = r;
  return {
    max: best.max,
    remaining: Math.max(0, best.result.remaining),
    resetSec: Math.max(0, Math.ceil((best.result.resetAtMs - now) / 1000)),
  };
}

function sendRateLimitHeaders(
  reply: FastifyReply,
  bucket: { max: number; remaining: number; resetSec: number },
): void {
  reply.header("ratelimit-limit", String(bucket.max));
  reply.header("ratelimit-remaining", String(bucket.remaining));
  reply.header("ratelimit-reset", String(bucket.resetSec));
}

function refuseRateLimited(
  reply: FastifyReply,
  scope: "ip" | "token",
  max: number,
  result: { resetAtMs: number },
): void {
  const retryAfterSec = Math.max(1, Math.ceil((result.resetAtMs - Date.now()) / 1000));
  sendRateLimitHeaders(reply, { max, remaining: 0, resetSec: retryAfterSec });
  reply.header("retry-after", String(retryAfterSec));
  reply.code(429).send({
    error: { code: "RATE_LIMITED", scope, retryAfterSec },
  });
}

async function applyRateLimits(
  req: FastifyRequest,
  reply: FastifyReply,
  tokenKeyMaterial: string,
): Promise<boolean> {
  const ip = clientIp(req);
  const ipResult = await enforceRateLimit({
    key: `external-intake:ip:${ip}`,
    bound: "global",
    max: PUBLIC_INTAKE_RATE_LIMIT_PER_IP_PER_MIN,
    windowSec: 60,
  });
  if (!ipResult.allowed) {
    if (isLimiterUnavailable(ipResult)) { replyLimiterUnavailable(reply, ipResult); return false; }
    refuseRateLimited(reply, "ip", PUBLIC_INTAKE_RATE_LIMIT_PER_IP_PER_MIN, ipResult);
    return false;
  }

  // Use the URL-form token's truncated prefix as keying material to avoid
  // logging the full token in the rate-limiter key store. The prefix is
  // still randomized enough to scope per-token.
  const tokenKey = tokenKeyMaterial.slice(0, 32);
  const tokenResult = await enforceRateLimit({
    key: `external-intake:token:${tokenKey}`,
    bound: "global",
    max: PUBLIC_INTAKE_RATE_LIMIT_PER_TOKEN_PER_MIN,
    windowSec: 60,
  });
  if (!tokenResult.allowed) {
    if (isLimiterUnavailable(tokenResult)) { replyLimiterUnavailable(reply, tokenResult); return false; }
    refuseRateLimited(reply, "token", PUBLIC_INTAKE_RATE_LIMIT_PER_TOKEN_PER_MIN, tokenResult);
    return false;
  }
  sendRateLimitHeaders(
    reply,
    bindingBucket([
      { max: PUBLIC_INTAKE_RATE_LIMIT_PER_IP_PER_MIN, result: ipResult },
      { max: PUBLIC_INTAKE_RATE_LIMIT_PER_TOKEN_PER_MIN, result: tokenResult },
    ]),
  );
  return true;
}

// Map a contributor-supplied MIME to the canonical Workflow accepted kind.
function evidenceKindFromMime(mime: string): "PHOTO" | "VIDEO" | "AUDIO" | "DOCUMENT" {
  const m = mime.toLowerCase();
  if (m.startsWith("image/")) return "PHOTO";
  if (m.startsWith("video/")) return "VIDEO";
  if (m.startsWith("audio/")) return "AUDIO";
  return "DOCUMENT";
}

// Contributor-visible projection of an EvidencePart. NEVER exposes:
//   - storage bucket/key (those are upload internals the contributor's URL
//     already covers).
//   - uploadedByUserId (workspace internals).
//   - clientSignals (forensic metadata reserved for reviewers).
function projectExternalPart(part: {
  id: string;
  partIndex: number;
  mimeType: string | null;
  originalFileName: string | null;
  checklistStepId: string | null;
  privateRole: string | null;
  privateNote: string | null;
  sizeBytes: bigint | null;
  uploadedAtUtc: Date | null;
}): {
  id: string;
  partIndex: number;
  mimeType: string | null;
  originalFileName: string | null;
  checklistStepId: string | null;
  privateRole: string | null;
  privateNote: string | null;
  sizeBytes: string | null;
  uploadedAtUtc: string | null;
} {
  return {
    id: part.id,
    partIndex: part.partIndex,
    mimeType: part.mimeType,
    originalFileName: part.originalFileName,
    checklistStepId: part.checklistStepId,
    privateRole: part.privateRole,
    privateNote: part.privateNote,
    sizeBytes:
      part.sizeBytes !== null && part.sizeBytes !== undefined
        ? part.sizeBytes.toString()
        : null,
    uploadedAtUtc: part.uploadedAtUtc?.toISOString() ?? null,
  };
}

function orchestrationErrorToReply(
  err: ExternalIntakeOrchestrationError,
  reply: FastifyReply,
): void {
  // Intake-links P0 bugfix — every public response MUST carry a
  // user-safe `message` alongside the `code`. The web client's
  // `apiFetch` requires both fields to enter its "standard shape"
  // handler; missing `message` causes it to fall back to rendering
  // the raw response body as the error string, which surfaces JSON
  // like `{"error":{"code":"X"}}` to recipients.
  const friendly = friendlyPublicIntakeMessage;
  switch (err.code) {
    case "session_bytes_exceeded":
      // ET-INT-06 — the link's per-submission byte cap. T-127 — also asked at
      // presign; the cap itself (already public in the link projection) is
      // echoed so the page can state the allowance.
      reply.code(413).send({
        error: {
          code: "SUBMISSION_TOO_LARGE",
          message: friendly("SUBMISSION_TOO_LARGE"),
          ...(typeof err.details?.maxBytes === "string" && err.details.maxBytes
            ? { maxBytes: Number(err.details.maxBytes) }
            : {}),
        },
      });
      return;
    case "max_files_reached": {
      const max = typeof err.details?.max === "number" ? err.details.max : null;
      reply.code(409).send({
        error: {
          code: "MAX_FILES_REACHED",
          message: max
            ? `You can upload up to ${max} files per submission. Contact the sender for a new link if you need to add more.`
            : "This submission has reached its file limit. Contact the sender for a new link if you need to add more.",
        },
      });
      return;
    }
    case "consent_not_accepted":
      reply.code(412).send({
        error: { code: "CONSENT_REQUIRED", message: friendly("CONSENT_REQUIRED") },
      });
      return;
    case "session_terminal":
    case "submission_already_submitted":
      reply.code(409).send({
        error: { code: "SESSION_TERMINAL", message: friendly("SESSION_TERMINAL") },
      });
      return;
    case "session_expired":
    case "link_expired":
    case "link_revoked":
      reply.code(410).send({
        error: {
          code: "LINK_NO_LONGER_AVAILABLE",
          message: friendly("LINK_NO_LONGER_AVAILABLE"),
        },
      });
      return;
    case "submission_not_ready":
      reply.code(412).send({
        error: {
          code: "SUBMISSION_NOT_READY",
          message: friendly("SUBMISSION_NOT_READY"),
          details: err.details ?? null,
        },
      });
      return;
    case "evidence_not_found":
    case "part_not_found":
    case "part_not_in_session":
      reply
        .code(404)
        .send({ error: { code: "NOT_FOUND", message: friendly("NOT_FOUND") } });
      return;
    case "part_index_taken":
      reply.code(409).send({
        error: { code: "PART_INDEX_TAKEN", message: friendly("PART_INDEX_TAKEN") },
      });
      return;
    case "part_not_uploaded":
      reply.code(409).send({
        error: { code: "PART_NOT_UPLOADED", message: friendly("PART_NOT_UPLOADED") },
      });
      return;
    case "reservation_expired":
      // PRO-I1-02 — the files were staged and then left for more than the
      // 24 h reservation window. Recoverable by the contributor on this link.
      reply.code(409).send({
        error: { code: "SUBMISSION_EXPIRED", message: friendly("SUBMISSION_EXPIRED") },
      });
      return;
    case "session_not_open_for_upload":
      reply.code(409).send({
        error: {
          code: "SESSION_NOT_OPEN_FOR_UPLOAD",
          message: friendly("SESSION_NOT_OPEN_FOR_UPLOAD"),
        },
      });
      return;
    case "finalization_blocked_by_policy":
    case "intake_not_included_at_redemption":
      // AUD-36 (2026-10-20): intake_not_included_at_redemption — the
      // workspace's plan no longer includes secure intake.
      // The receiving workspace's policy — the sender's to resolve, never
      // disclosed to the contributor (2026-09-29, D3).
      reply.code(409).send({
        error: {
          code: "INTAKE_NOT_ACCEPTING_EVIDENCE",
          message: friendly("INTAKE_NOT_ACCEPTING_EVIDENCE"),
        },
      });
      return;
    case "location_required":
      reply.code(412).send({
        error: {
          code: "LOCATION_REQUIRED",
          message: friendly("LOCATION_REQUIRED"),
          details: err.details ?? null,
        },
      });
      return;
    default:
      reply.code(500).send({
        error: { code: "INTERNAL_ERROR", message: friendly("INTERNAL_ERROR") },
      });
      return;
  }
}

/**
 * Intake-links P0 bugfix — user-safe copy for every error code the
 * public intake route emits. Recipients are not operators; they need
 * actionable copy, never a raw enum. Backend ships the friendly
 * message; the frontend has a parallel catalog as a final fallback
 * if a future code is added without its `message`. The detailed
 * reason stays in the server log via the route's existing structured
 * logger.
 */
function friendlyPublicIntakeMessage(code: string): string {
  switch (code) {
    case "LINK_IN_USE":
      // AUD-36 (2026-10-20): every remaining use is held by a submission in
      // progress. Nothing about those submissions is disclosed.
      return "This upload link is being used for a submission in progress. Please try again later or contact the sender.";
    case "INTAKE_NOT_ACCEPTING_EVIDENCE":
      /*
       * The workspace RECEIVING this submission refused to record another
       * evidence item — its plan's record allowance is exhausted, its storage
       * is full, its subscription no longer permits paid operations, or the
       * admin who issued the link is no longer an active member.
       *
       * Every one of those is the sender's to resolve and none of them is the
       * contributor's business. Naming the plan, the allowance, the usage or
       * the remedy would disclose the receiving organization's commercial
       * position to an unauthenticated outsider holding nothing but a link,
       * so this says what is true and what to do, and stops there.
       */
      return "This intake can't accept evidence right now. Nothing is wrong with your file — please contact the sender.";
    case "CONSENT_REQUIRED":
      return "Please accept the consent disclosure before uploading.";
    // ET-INT-06
    case "LINK_NOT_AVAILABLE_FROM_THIS_NETWORK":
      return "This link can't be used from your current network. Please contact the sender.";
    case "SUBMISSION_TOO_LARGE":
      return "These files are larger than this link accepts. Remove a file or contact the sender.";
    case "EVIDENCE_TOO_LARGE":
      return "This file is larger than this link accepts. Choose a smaller file or contact the sender.";
    case "SESSION_TERMINAL":
      return "This submission has already been completed. Please contact the sender if you need to add more files.";
    case "LINK_NO_LONGER_AVAILABLE":
      return "This upload link is no longer available. It may have expired or been revoked. Please contact the sender for a new link.";
    case "SUBMISSION_NOT_READY":
      return "Your submission isn't quite ready yet. Make sure every required file is uploaded, then try again.";
    case "NOT_FOUND":
      return "We couldn't find what you were trying to access. Try refreshing the page.";
    case "PART_NOT_UPLOADED":
      return "One of your files did not finish uploading. Upload it again, then submit.";
    case "SUBMISSION_EXPIRED":
      return "These files were added more than 24 hours ago and were not submitted in time, so they are no longer held and nothing was submitted. Please add your files again, then submit.";
    case "PART_INDEX_TAKEN":
      return "A file with that position already exists. Please try the upload again.";
    case "SESSION_NOT_OPEN_FOR_UPLOAD":
      return "This upload session is closed. Please contact the sender for a new link.";
    case "INVALID_OR_EXPIRED_LINK":
      return "This upload link is invalid or has expired. Please contact the sender for a new link.";
    case "MAX_FILES_REACHED":
      return "You've reached the file limit for this submission. Please contact the sender if you need to add more.";
    case "MIME_TYPE_NOT_ALLOWED":
      return "This file type isn't accepted by this upload link. Check the accepted file types and try a different file.";
    case "FILE_VALIDATION_BLOCKED":
      return "We couldn't accept this file for security reasons. Try a different file or contact the sender.";
    case "RATE_LIMITED":
      return "Too many requests in a short time. Please wait a moment and try again.";
    case "INTERNAL_ERROR":
      return "Something went wrong on our side. Please try again in a moment. If the problem persists, contact the sender.";
    case "WORKSPACE_NOT_OPERATING":
      return "This link is not accepting submissions right now. Please contact the sender.";
    case "FEATURE_DISABLED":
      return "External uploads are not enabled. Please contact the sender for an alternative.";
    case "SUBMIT_FAILED":
      return "We couldn't submit these files. Your uploads are still here — try Submit again, or contact the sender with the support ID below.";
    case "TRANSITION_NOT_ALLOWED":
      // Most common cause now (after the UPLOAD_STARTED→SUBMITTED
      // state-machine fix) is the recipient hitting Submit twice or
      // a stale tab. The session is in a state that doesn't permit
      // the requested move. Tell them their work is safe + how to
      // recover.
      return "This step can't be completed right now. Refresh the page and try again, or contact the sender if it keeps happening.";
    case "SESSION_NOT_FOUND":
      return "We couldn't find this upload session. Refresh the page or open the link again to start a new session.";
    case "CONSENT_INVALID":
      return "We couldn't accept your consent details. Please review and submit again.";
    case "INTAKE_MODE_MISMATCH":
      return "This upload link uses a different submission mode. Contact the sender for a fresh link.";
    case "SUBMITTER_IDENTITY_INVALID":
      // Deliberately describes the REQUIREMENT, never the submitted value —
      // echoing it back would put contributor identity in an error surface.
      return "Please enter a display name to continue.";
    case "LOCATION_REQUIRED":
      return "Sharing your location is required for this request. Allow location in your browser and try again, or contact the sender if location isn't available on your device.";
    case "INVALID_LOCATION_BODY":
      return "Location details look malformed. Skip sharing location or try again.";
    case "LINK_ALREADY_SUBMITTED":
      return "This upload link has already been used. Your earlier submission was received — there is nothing more for you to do here. Contact the sender if you need to send additional files.";
    default:
      return "Something went wrong. Please try again or contact the sender.";
  }
}

function sendFeatureDisabled(reply: FastifyReply): void {
  const reason = workflowIntakeFeatureDisabledReason() ?? "unknown";
  reply.code(503).send({
    error: {
      code: "FEATURE_DISABLED",
      reason,
      message: "External intake is not enabled on this deployment",
    },
  });
}

/**
 * ET-INT-06 — every public call validates the token AND that the client is on
 * the link's IP allowlist (when it has one).
 */
async function validateIntakeTokenFromClient(req: FastifyRequest, rawToken: string) {
  const validated = await validateIntakeToken(rawToken);
  assertIntakeClientAllowed(validated.link, trustedClientIp(req));
  return validated;
}

function intakeErrorToReply(
  err: WorkflowIntakeSessionError,
  reply: FastifyReply,
): void {
  // Intake-links P0 bugfix — same audit requirement as
  // orchestrationErrorToReply: every code MUST ship a user-safe
  // `message` or the public web client's apiFetch falls back to
  // showing the raw JSON to recipients.
  const friendly = friendlyPublicIntakeMessage;
  switch (err.code) {
    case "token_invalid":
    case "link_not_found":
      reply.code(404).send({
        error: {
          code: "INVALID_OR_EXPIRED_LINK",
          message: friendly("INVALID_OR_EXPIRED_LINK"),
        },
      });
      return;
    case "link_revoked":
    case "link_expired":
    case "link_exhausted":
      reply.code(410).send({
        error: {
          code: "LINK_NO_LONGER_AVAILABLE",
          message: friendly("LINK_NO_LONGER_AVAILABLE"),
        },
      });
      return;
    case "workspace_not_operating":
      reply.code(410).send({
        error: {
          code: "WORKSPACE_NOT_OPERATING",
          message: friendly("WORKSPACE_NOT_OPERATING"),
        },
      });
      return;
    case "link_in_use":
      // AUD-36 (2026-10-20): the link's remaining uses are all held by
      // submissions in progress. Nothing about them is disclosed.
      reply.code(409).send({
        error: {
          code: "LINK_IN_USE",
          message: friendly("LINK_IN_USE"),
        },
      });
      return;
    case "link_client_not_allowed":
      // ET-INT-06 — the link's IP allowlist does not include this client.
      reply.code(403).send({
        error: {
          code: "LINK_NOT_AVAILABLE_FROM_THIS_NETWORK",
          message: friendly("LINK_NOT_AVAILABLE_FROM_THIS_NETWORK"),
        },
      });
      return;
    case "link_already_submitted":
      // 410 (Gone) is the correct status: the resource (this token
      // as a submission slot) has been intentionally retired. A
      // distinct error code lets the public page render a friendly
      // "Submission completed" read-only state instead of a hostile
      // "link no longer available" message.
      reply.code(410).send({
        error: {
          code: "LINK_ALREADY_SUBMITTED",
          message: friendly("LINK_ALREADY_SUBMITTED"),
        },
      });
      return;
    case "session_not_found":
    case "session_link_mismatch":
      reply.code(404).send({
        error: {
          code: "SESSION_NOT_FOUND",
          message: friendly("SESSION_NOT_FOUND"),
        },
      });
      return;
    case "session_terminal":
      reply.code(409).send({
        error: { code: "SESSION_TERMINAL", message: friendly("SESSION_TERMINAL") },
      });
      return;
    case "transition_not_allowed":
      reply.code(409).send({
        error: {
          code: "TRANSITION_NOT_ALLOWED",
          message: friendly("TRANSITION_NOT_ALLOWED"),
        },
      });
      return;
    case "consent_not_accepted":
      reply.code(412).send({
        error: { code: "CONSENT_REQUIRED", message: friendly("CONSENT_REQUIRED") },
      });
      return;
    case "consent_invalid_payload":
      reply.code(400).send({
        error: { code: "CONSENT_INVALID", message: friendly("CONSENT_INVALID") },
      });
      return;
    case "intake_mode_mismatch":
      reply.code(400).send({
        error: {
          code: "INTAKE_MODE_MISMATCH",
          message: friendly("INTAKE_MODE_MISMATCH"),
        },
      });
      return;
    case "submitter_identity_invalid":
      reply.code(400).send({
        error: {
          code: "SUBMITTER_IDENTITY_INVALID",
          message: friendly("SUBMITTER_IDENTITY_INVALID"),
        },
      });
      return;
    case "feature_disabled":
    case "session_expired":
    case "session_revoked":
    default:
      reply.code(410).send({
        error: {
          code: "LINK_NO_LONGER_AVAILABLE",
          message: friendly("LINK_NO_LONGER_AVAILABLE"),
        },
      });
      return;
  }
}

// -----------------------------------------------------------------------------
// Routes
// -----------------------------------------------------------------------------

/**
 * WHAT A CATCH-ALL IS ALLOWED TO CALL A SERVER FAULT.
 *
 * Every public intake route ends in `catch (err)`, and each answered anything
 * it did not recognise with a bare 500 `INTERNAL_ERROR` — which the
 * contributor reads as "We hit a problem on our side. Please try again in a
 * moment."
 *
 * That sentence is true for a database that is down. It is false, and a dead
 * end, for a body the server simply did not accept: retrying sends the same
 * body and fails the same way, and the contributor is told the fault is ours
 * while the one thing that would fix it — which field was rejected — has been
 * thrown away. Reproduced against the local fixture: a consent POST whose body
 * did not match the schema answered 500 INTERNAL_ERROR rather than 400.
 *
 * The API already owns that answer. Its global error handler turns a
 * `ZodError` into a bounded 400 `INVALID_INPUT` carrying `fields[]`, which
 * the public page maps to a sentence a person can act on. These handlers were
 * catching the error before it could reach that authority, so the fix is to
 * stop catching it: re-throw, and let the one authority answer. Writing a
 * second validation reply here would be a second contract to keep in step.
 *
 * Anything else genuinely is unexpected. It keeps the 500 and the generic
 * sentence — there is nothing honest to add — and it is logged against the
 * route that actually raised it.
 *
 * THE LABEL MATTERS. Five labels covered seven routes and one was wrong: a
 * consent failure logged itself as `external-intake.identity`, so the only
 * production signal pointed at the wrong endpoint. Each call site now names
 * itself.
 */
type IntakeDenialContext = {
  /** Workspace the submission was being recorded into, when resolved. */
  workspaceId?: string | null;
  /** The admin who issued the link — the owner-of-record for the audit row. */
  actorUserId?: string | null;
};

/**
 * A DENIAL THE PLATFORM MEANT IS NOT A SERVER FAULT.
 *
 * PROVEN IN PRODUCTION (support id cd2f011d-…, 2026-09-05). A contributor
 * accepted consent, chose a file, and was told "We hit a problem on our side."
 * Nothing was wrong on our side. `createEvidence` had refused — correctly —
 * because the receiving workspace had reached the evidence-record allowance
 * included in its plan, and it said so in the canonical way: a `DomainError`
 * carrying httpStatus 409, publicCode EVIDENCE_RECORD_LIMIT_REACHED and
 * `reportability: "EXPECTED_DENIAL"`.
 *
 * The identical refusal on POST /v1/evidence reaches that contributor's
 * authenticated counterpart as a 409 with that code, because nothing catches
 * it and the central error handler answers it from its own declaration. Here
 * the route's catch-all got there first and flattened it to 500
 * INTERNAL_ERROR. The cost was not only the wrong sentence:
 *
 *   - the operator's log said `intakeErrorUnhandled`, so a deliberate
 *     commercial outcome was recorded as an unexplained fault;
 *   - the bounded reason — the ONE fact that says what to do — was discarded
 *     at the boundary and existed nowhere afterwards;
 *   - and it counted as a 5xx, so a workspace filling up looked like an
 *     availability incident.
 *
 * So the classification is asked, not guessed. `classifyReportability` is the
 * platform's existing answer to "is this a fault?": a `DomainError` states its
 * own reportability, an `AppError` or any thrower carrying a 4xx is a
 * client-visible outcome someone already decided on, and silence still means
 * UNEXPECTED. There is no allowlist of codes here to drift out of step with
 * the commercial authority — this boundary never learns what
 * EVIDENCE_RECORD_LIMIT_REACHED is.
 *
 * WHAT CROSSES THE WIRE IS NOT WHAT THE ERROR SAYS. The canonical
 * `publicMessage` — "buy evidence credits or upgrade to add more" — is
 * addressed to the account holder, and this endpoint is unauthenticated. The
 * STATUS and the reason are preserved; the SENTENCE is the public intake one.
 */
function intakeBoundedDenial(
  err: unknown,
  req: FastifyRequest,
  reply: FastifyReply,
  route: string,
  context?: IntakeDenialContext,
): void {
  const domain = isDomainError(err) ? err : null;
  const rawStatus =
    domain?.httpStatus ??
    (typeof (err as { statusCode?: unknown })?.statusCode === "number"
      ? (err as { statusCode: number }).statusCode
      : null);
  /*
   * 409 is the fallback, not 400: a thrower that classified itself as an
   * expected denial without naming a status has refused because of the state
   * of the workspace, never because the contributor's request was malformed.
   * A 5xx can never be reached from here — that would reintroduce the bug.
   */
  const status = rawStatus && rawStatus >= 400 && rawStatus < 500 ? rawStatus : 409;
  const internalCode =
    domain?.publicCode ??
    (typeof (err as { code?: unknown })?.code === "string"
      ? (err as { code: string }).code
      : "REQUEST_REFUSED");

  /*
   * WARN, not ERROR, and named for what it is. The canonical code is the
   * whole point of the line: an operator looking at a contributor's report
   * needs "the workspace is at its record limit", not "something threw".
   */
  req.log.warn(
    {
      route,
      statusCode: status,
      intakeDenialCode: internalCode,
      reportability: classifyReportability(err),
      ...(domain ? domain.metadata : {}),
      intakeBoundedDenial: true,
    },
    "external intake: bounded denial",
  );

  /*
   * THE SENDER HAS TO BE ABLE TO FIND OUT.
   *
   * A contributor who is told to contact the sender is only helped if the
   * sender can then learn what happened, and until now nothing internal
   * recorded an intake refusal at all — the workspace's own audit trail went
   * quiet at exactly the moment its capacity ran out. This reuses the audit
   * chain the intake orchestration already writes to, with the link's creator
   * as the actor for the same reason evidence creation uses them: the
   * contributor has no User row. Best-effort by construction — an audit
   * failure must not change the answer the contributor already earned.
   */
  if (context?.workspaceId && context.actorUserId) {
    void emitTenantAudit({
      actorUserId: context.actorUserId,
      action: "evidence.create",
      outcome: "denied",
      denialReason: internalCode,
      sourceApp: "API",
      workspaceId: context.workspaceId,
      resourceType: "evidence",
      metadata: {
        source: "external_intake",
        route,
        reason: internalCode,
        statusCode: status,
      },
    }).catch(() => {
      /* audit emission must never break the public intake contract */
    });
  }

  /*
   * No requestId. A support id is what you give someone whose failure needs
   * diagnosing; this one is understood, and printing "Support ID: …" under a
   * capacity message would invite a contributor to report an incident that
   * does not exist. The id is on every log line for this request regardless.
   */
  reply.code(status).send({
    error: {
      code: "INTAKE_NOT_ACCEPTING_EVIDENCE",
      message: friendlyPublicIntakeMessage("INTAKE_NOT_ACCEPTING_EVIDENCE"),
    },
  });
}

function intakeUnhandled(
  err: unknown,
  req: FastifyRequest,
  reply: FastifyReply,
  route: string,
  context?: IntakeDenialContext,
): void {
  if (err instanceof ZodError) throw err;

  // See intakeBoundedDenial: an expected denial keeps its status and its
  // reason, and never becomes a server fault.
  if (classifyReportability(err) !== "UNEXPECTED") {
    intakeBoundedDenial(err, req, reply, route, context);
    return;
  }

  /*
   * THE REQUEST ID GOES BACK WITH THE ERROR.
   *
   * A genuine unexpected fault still answers 500 INTERNAL_ERROR, which is
   * right — there is nothing honest to tell a contributor about it. What was
   * missing is the one thing that makes it actionable for anyone else: this
   * response carried no correlation id, so the contributor saw a red banner
   * with nothing to quote and the operator had no key to grep for.
   *
   * That is not hypothetical. A production report of exactly this banner could
   * not be traced to a server log at all, because nothing tied the two
   * together; the same failure on the local fixture was diagnosable in
   * seconds only because the log was the whole log.
   *
   * The submit route already did this and the public page already knows how to
   * render a Support ID from it. This makes every other public intake route
   * behave the same way, which is what it should have been from the start.
   *
   * `req.id` is Fastify's own request id — the value already on every log line
   * for this request. It identifies a request, not a person, and it carries
   * nothing about the contributor, the link or the token.
   */
  const requestId = req.id ?? null;
  req.log.error(
    { err, route, requestId, intakeErrorUnhandled: true },
    "external intake: unhandled error",
  );
  reply.code(500).send({ error: { code: "INTERNAL_ERROR", requestId } });
}

/**
 * UC-WEB-003 — the contributor's already-staged files on a resumed session:
 * index, name, type, checklist step, and whether the object is actually in
 * storage (a HEAD, not the contributor's word). No storage key, URL or digest.
 */
async function listResumableIntakeParts(evidenceId: string | null) {
  if (!evidenceId) return [];
  const rows = await prisma.evidencePart.findMany({
    where: { evidenceId },
    orderBy: { partIndex: "asc" },
    take: 200,
    select: {
      id: true,
      partIndex: true,
      originalFileName: true,
      mimeType: true,
      checklistStepId: true,
      storageBucket: true,
      storageKey: true,
    },
  });
  const { headObject } = await import("../storage.js");
  return Promise.all(
    rows.map(async (r) => {
      let stored = false;
      let sizeBytes: number | null = null;
      if (r.storageBucket && r.storageKey) {
        try {
          const head = await headObject({ bucket: r.storageBucket, key: r.storageKey });
          sizeBytes = head.sizeBytes ?? null;
          stored = typeof head.sizeBytes === "number" && head.sizeBytes > 0;
        } catch {
          stored = false;
        }
      }
      return {
        id: r.id,
        partIndex: r.partIndex,
        originalFileName: r.originalFileName ?? null,
        mimeType: r.mimeType ?? null,
        checklistStepId: r.checklistStepId ?? null,
        sizeBytes,
        stored,
      };
    }),
  );
}

export async function externalIntakeRoutes(app: FastifyInstance) {
  // GET /v1/external-intake/:token
  //
  // Validates the token. If valid, ensures an OPEN session exists and
  // returns the contributor-facing public projection of the link plus
  // the session.
  app.get(
    "/v1/external-intake/:token",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (workflowIntakeFeatureDisabledReason()) {
        return sendFeatureDisabled(reply);
      }

      const { token } = ParamsToken.parse(req.params);
      const okRate = await applyRateLimits(req, reply, token);
      if (!okRate) return;

      try {
        const { link } = await validateIntakeTokenFromClient(req, token);

        // For multi-use links, create a fresh session per HTTP redemption
        // (the contributor is starting a new session). For single-use,
        // also create a fresh session — usedCount is incremented only at
        // SUBMITTED time so multiple page reloads remain idempotent.
        // UC-WEB-003 — a reload resumes the contributor's own open session
        // (presented back in a header, never in the URL) instead of opening a
        // fresh one and discarding consent and staged files.
        const userAgent =
          typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null;
        const resumeHandle = req.headers["x-proovra-intake-session"];
        const resumed =
          typeof resumeHandle === "string" && resumeHandle.length > 0
            ? await resumeIntakeSession({ link, sessionId: resumeHandle, submitterUserAgent: userAgent })
            : null;
        const session =
          resumed ??
          (await openIntakeSession({
            link,
            submitterIp: clientIp(req),
            submitterUserAgent: userAgent,
          }));
        const stagedParts = resumed ? await listResumableIntakeParts(resumed.evidenceId ?? null) : [];

        // Phase 7 — if this link was created by an EvidenceRequest, attach
        // the contributor-safe projection of the request so the intake
        // page can render the request title + deliverables as the primary
        // call to action. Reviewer notes and workspace internals are NEVER
        // included; see projectRequestForExternalView for the allowlist.
        const { projectRequestForExternalView, markEvidenceRequestViewedFromIntakeOpen } = await import(
          "../services/evidence-request.service.js"
        );
        // PRO-I1-11 — the open is what VIEWED / firstOpenedAtUtc record.
        await markEvidenceRequestViewedFromIntakeOpen(link.id);
        const requestView = await projectRequestForExternalView(link.id);

        return reply.code(200).send({
          link: projectIntakeLinkForExternalView(link),
          session: projectIntakeSessionForExternalView(session),
          request: requestView,
          resumed: resumed !== null,
          parts: stagedParts,
        });
      } catch (err) {
        if (err instanceof WorkflowIntakeSessionError) {
          intakeErrorToReply(err, reply);
          return;
        }
        intakeUnhandled(err, req, reply, "external-intake.validate");
        return;
      }
    },
  );

  // POST /v1/external-intake/:token/sessions/:sid/identity
  //
  // Records the contributor's self-declared identity for an OPEN session.
  // This is a POST, not a query parameter on the validation GET: contributor
  // identity is personal data and must never travel in a URL (proxy logs,
  // Referer headers, browser history).
  //
  // Authority: the WORKSPACE comes from the persisted link resolved by the
  // validated token — never from the request. WHICH fields are accepted is
  // decided by the link's intake mode inside the service, so a modified
  // client cannot attach a real name to a pseudonymous link.
  app.post(
    "/v1/external-intake/:token/sessions/:sid/identity",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (workflowIntakeFeatureDisabledReason()) {
        return sendFeatureDisabled(reply);
      }

      const params = ParamsTokenSession.parse(req.params);
      const okRate = await applyRateLimits(req, reply, params.token);
      if (!okRate) return;

      try {
        const { link } = await validateIntakeTokenFromClient(req, params.token);
        const body = SubmitterIdentityBody.parse(req.body ?? {});

        const updated = await recordIntakeSubmitterIdentity({
          sessionId: params.sid,
          link,
          pseudonym: body.pseudonym ?? null,
          submitterDisplayName: body.submitterDisplayName ?? null,
          submitterEmail: body.submitterEmail ?? null,
        });

        // The public session projection carries no identity field, so the
        // response cannot echo what was just submitted.
        return reply.code(200).send({
          session: projectIntakeSessionForExternalView(updated),
        });
      } catch (err) {
        if (err instanceof WorkflowIntakeSessionError) {
          intakeErrorToReply(err, reply);
          return;
        }
        // Never surface the parse/driver detail: it can quote the submitted
        // value back into a log or an error body.
        return reply.code(400).send({
          error: { code: "SUBMITTER_IDENTITY_INVALID" },
        });
      }
    },
  );

  // POST /v1/external-intake/:token/sessions/:sid/consent
  app.post(
    "/v1/external-intake/:token/sessions/:sid/consent",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (workflowIntakeFeatureDisabledReason()) {
        return sendFeatureDisabled(reply);
      }

      const params = ParamsTokenSession.parse(req.params);
      const okRate = await applyRateLimits(req, reply, params.token);
      if (!okRate) return;

      try {
        const { link } = await validateIntakeTokenFromClient(req, params.token);
        const body = ConsentBody.parse(req.body ?? {});

        const updated = await recordIntakeConsent({
          sessionId: params.sid,
          expectedLinkId: link.id,
          consent: body.consent,
          link: { consentDisclosureText: link.consentDisclosureText, consentPolicyVersion: link.consentPolicyVersion },
        });

        return reply
          .code(200)
          .send({
            session: projectIntakeSessionForExternalView(updated),
          });
      } catch (err) {
        if (err instanceof WorkflowIntakeSessionError) {
          intakeErrorToReply(err, reply);
          return;
        }
        intakeUnhandled(err, req, reply, "external-intake.consent");
        return;
      }
    },
  );

  // -- Parts / uploads (Phase 5) ---------------------------------------

  // POST /v1/external-intake/:token/sessions/:sid/parts
  //
  // Body: { partIndex, mimeType, originalFileName?, checksumSha256Base64?,
  //         contentMd5Base64?, checklistStepId?, privateRole?, privateNote? }
  //
  // Idempotently creates (or returns existing for retry) an Evidence row
  // bound to the session, creates an EvidencePart, and returns a presigned
  // PUT URL for the contributor to upload bytes directly to S3.
  app.post(
    "/v1/external-intake/:token/sessions/:sid/parts",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (workflowIntakeFeatureDisabledReason()) {
        return sendFeatureDisabled(reply);
      }
      const params = ParamsTokenSession.parse(req.params);
      const okRate = await applyRateLimits(req, reply, params.token);
      if (!okRate) return;

      const body = z
        .object({
          // INGEST-004 — the one record bound, as on every other door.
          partIndex: z.number().int().min(0).max(MAX_EVIDENCE_PARTS - 1),
          /*
           * These two bounds used to be wider than the columns behind them
           * (160 vs VARCHAR(128), 512 vs VARCHAR(255)), so a value could pass
           * validation and then fail the insert as a 500. The file NAME is
           * still accepted long and truncated server-side — a long name must
           * not cost a contributor their upload — but the declared type is a
           * real MIME type, and one that cannot be stored is malformed input,
           * answered as such instead of as a server fault.
           */
          mimeType: z.string().min(1).max(128),
          originalFileName: z.string().max(512).nullable().optional(),
          // INGEST-001 — required here: this door is anonymous, so the signed URL
          // must accept exactly the file that was declared and nothing else.
          checksumSha256Base64: z.string().min(1).max(128),
          sizeBytes: z.number().int().min(0),
          contentMd5Base64: z.string().max(128).nullable().optional(),
          checklistStepId: z.string().max(120).nullable().optional(),
          privateRole: z.string().max(120).nullable().optional(),
          privateNote: z.string().max(1000).nullable().optional(),
          durationMs: z.number().int().min(0).max(8 * 60 * 60 * 1000).nullable().optional(),
          // Optional browser-provided folder context (only present
          // when the contributor used a directory picker). The raw
          // value passes through; sanitisation runs server-side via
          // extractSafeTopLevelFolderName, which rejects anything
          // that looks like an absolute OS path and strips
          // everything but the top-level folder name. We never
          // trust this string — display is gated through the
          // sanitiser. Cap at 1024 chars so an exotic deep path
          // doesn't get past the request-body limit.
          webkitRelativePath: z.string().max(1024).nullable().optional(),
          // Enterprise Capture Environment — optional, silent client
          // context for the intake-link contributor's browser. Both are
          // privacy-safe (timezone / language tag); never required.
          captureTimezone: z.string().trim().min(1).max(64).nullable().optional(),
          captureLocale: z.string().trim().min(1).max(35).nullable().optional(),
        })
        .parse(req.body ?? {});

      /*
       * Carried out of the try so the catch can name the workspace whose
       * commercial refusal it is recording. It is only ever set AFTER the
       * token validated, so an audit row can never be attributed to a
       * workspace on the strength of an unverified token.
       */
      let denialContext: IntakeDenialContext | undefined;

      try {
        const { link } = await validateIntakeTokenFromClient(req, params.token);
        denialContext = {
          workspaceId: link.teamId,
          actorUserId: link.createdByUserId,
        };
        const session = await getIntakeSession(params.sid);
        if (!session || session.intakeLinkId !== link.id) {
          return reply
            .code(404)
            .send({ error: { code: "SESSION_NOT_FOUND" } });
        }

        // Enforce workflow-level constraints from the link snapshot.
        if (
          link.allowedAcceptedKinds.length > 0 &&
          !link.allowedAcceptedKinds.includes(
            evidenceKindFromMime(body.mimeType),
          )
        ) {
          return reply.code(400).send({
            error: {
              code: "MIME_TYPE_NOT_ALLOWED",
              message: friendlyPublicIntakeMessage("MIME_TYPE_NOT_ALLOWED"),
            },
          });
        }

        // Phase 11 — pre-presign file validation. We only have the
        // CLIENT-supplied MIME and filename at this point. (ET-INT-15 — no
        // magic-byte sniffing of the bytes runs later: completion hashes the
        // stored object, and the post-finalize malware scan, when configured,
        // is the only byte-level check.) This pass
        // catches the cheap disguises (executable extensions, double
        // extensions, dangerous claimed MIME) before we ever sign a
        // PUT URL. SecurityEvent is emitted from inside the helper.
        const validation = validateUploadedFile({
          teamId: link.teamId,
          evidenceId: session.evidenceId ?? null,
          fileName: body.originalFileName ?? null,
          claimedMime: body.mimeType,
          head: new Uint8Array(0),
          source: "external_intake",
        });
        if (validation.outcome === "block") {
          return reply.code(415).send({
            error: {
              code: "FILE_VALIDATION_BLOCKED",
              reason: validation.findings.reason,
            },
          });
        }
        // INGEST-002 — the contributor is told before the transfer.
        {
          const size = checkUploadSize(body.sizeBytes);
          if (!size.ok) {
            return reply.code(413).send({
              error: {
                code: "EVIDENCE_TOO_LARGE",
                message: friendlyPublicIntakeMessage("EVIDENCE_TOO_LARGE"),
                maxBytes: size.details.maxBytes,
              },
            });
          }
        }
        // Intake-links P0 bugfix — max-files-per-session check.
        // Previously this passed `evidenceId: session.evidenceId ?? undefined`
        // to prisma. When the session has not yet produced an Evidence
        // row (every first upload of every new session), `evidenceId`
        // is null, `?? undefined` becomes `undefined`, and Prisma's
        // semantic for `where: { field: undefined }` is "omit the
        // filter entirely". The count then returned the TOTAL number
        // of evidence_parts rows across the whole database — which on
        // any production deployment exceeds `maxFileCountPerSession`
        // (e.g. 10) immediately, so EVERY first upload failed with
        // MAX_FILES_REACHED.
        //
        // Correct semantics: a session without an Evidence row has
        // zero parts. Skip the cap check entirely until the Evidence
        // exists; once it does, filter strictly on its id (no nullish
        // fallback).
        // ET-INT-09 — the per-submission file cap is enforced by the part writer
        // under the record lock (a count here, before the insert, let two
        // concurrent uploads both pass); its refusal is max_files_reached.
        const result = await addExternalEvidencePart({
          link,
          session,
          partIndex: body.partIndex,
          mimeType: body.mimeType,
          originalFileName: body.originalFileName ?? null,
          checksumSha256Base64: body.checksumSha256Base64,
          contentMd5Base64: body.contentMd5Base64 ?? null,
          sizeBytes: body.sizeBytes,
          checklistStepId: body.checklistStepId ?? null,
          privateRole: body.privateRole ?? null,
          privateNote: body.privateNote ?? null,
          durationMs: body.durationMs ?? null,
          webkitRelativePath: body.webkitRelativePath ?? null,
        });

        // Enterprise Capture Environment layer — record the privacy-safe
        // PROOVRA capture environment for the intake-link ingest path,
        // once per session (on the first part). Reuses the shared writer
        // (UA hash + masked IP only; never raw). Best-effort +
        // non-blocking — never fails the upload.
        // ET-INT-15 — the record the part was written to. The session object
        // is a snapshot taken before the first part created the record, so
        // `session.evidenceId` was always null here and the write never ran.
        if (body.partIndex === 0 && result.part.evidenceId) {
          const { recordCaptureEnvironment, resolveCaptureClientIp } = await import(
            "../services/technical-metadata/capture-environment-writer.js"
          );
          await recordCaptureEnvironment({
            evidenceId: result.part.evidenceId,
            rawUserAgent: req.headers["user-agent"] ?? null,
            rawIp: resolveCaptureClientIp(req),
            timezone: body.captureTimezone ?? null,
            locale: body.captureLocale ?? null,
            acceptLanguage:
              typeof req.headers["accept-language"] === "string"
                ? req.headers["accept-language"]
                : null,
            captureMethod: "INTAKE_LINK",
            uploadSource: "INTAKE_LINK",
          });
        }

        return reply.code(201).send({
          part: projectExternalPart(result.part),
          upload: result.upload,
        });
      } catch (err) {
        if (err instanceof WorkflowIntakeSessionError) {
          intakeErrorToReply(err, reply);
          return;
        }
        if (err instanceof ExternalIntakeOrchestrationError) {
          return orchestrationErrorToReply(err, reply);
        }
        intakeUnhandled(
          err,
          req,
          reply,
          "external-intake.part.create",
          denialContext,
        );
        return;
      }
    },
  );

  // PATCH /v1/external-intake/:token/sessions/:sid/parts/:partId
  //
  // Body: { checklistStepId?, privateRole?, privateNote? }
  // Update the contributor-visible metadata mapping for a staged part.
  app.patch(
    "/v1/external-intake/:token/sessions/:sid/parts/:partId",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (workflowIntakeFeatureDisabledReason()) {
        return sendFeatureDisabled(reply);
      }
      const params = z
        .object({
          token: z.string().min(8).max(256),
          sid: z.string().uuid(),
          partId: z.string().uuid(),
        })
        .parse(req.params);
      const okRate = await applyRateLimits(req, reply, params.token);
      if (!okRate) return;

      const body = z
        .object({
          checklistStepId: z.string().max(120).nullable().optional(),
          privateRole: z.string().max(120).nullable().optional(),
          privateNote: z.string().max(1000).nullable().optional(),
        })
        .parse(req.body ?? {});

      try {
        const { link } = await validateIntakeTokenFromClient(req, params.token);
        const session = await getIntakeSession(params.sid);
        if (!session || session.intakeLinkId !== link.id) {
          return reply
            .code(404)
            .send({ error: { code: "SESSION_NOT_FOUND" } });
        }
        const part = await updateExternalEvidencePartMapping({
          link,
          session,
          partId: params.partId,
          checklistStepId: body.checklistStepId,
          privateRole: body.privateRole,
          privateNote: body.privateNote,
        });
        return reply.code(200).send({ part: projectExternalPart(part) });
      } catch (err) {
        if (err instanceof WorkflowIntakeSessionError) {
          intakeErrorToReply(err, reply);
          return;
        }
        if (err instanceof ExternalIntakeOrchestrationError) {
          return orchestrationErrorToReply(err, reply);
        }
        intakeUnhandled(err, req, reply, "external-intake.part.update");
        return;
      }
    },
  );

  // DELETE /v1/external-intake/:token/sessions/:sid/parts/:partId
  //
  // PRO-I1-10 — remove a staged file from an unsealed submission (the
  // SUBMISSION_TOO_LARGE answer tells the contributor to remove a file; there
  // was no way to). Same token, rate limit and session binding as the PATCH.
  app.delete(
    "/v1/external-intake/:token/sessions/:sid/parts/:partId",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (workflowIntakeFeatureDisabledReason()) {
        return sendFeatureDisabled(reply);
      }
      const params = z
        .object({
          token: z.string().min(8).max(256),
          sid: z.string().uuid(),
          partId: z.string().uuid(),
        })
        .parse(req.params);
      const okRate = await applyRateLimits(req, reply, params.token);
      if (!okRate) return;
      try {
        const { link } = await validateIntakeTokenFromClient(req, params.token);
        const session = await getIntakeSession(params.sid);
        if (!session || session.intakeLinkId !== link.id) {
          return reply.code(404).send({ error: { code: "SESSION_NOT_FOUND", message: friendlyPublicIntakeMessage("SESSION_NOT_FOUND") } });
        }
        const removed = await removeExternalEvidencePart({ link, session, partId: params.partId });
        return reply.code(200).send({ removed: { partId: removed.removedPartId, partIndex: removed.partIndex } });
      } catch (err) {
        if (err instanceof WorkflowIntakeSessionError) {
          intakeErrorToReply(err, reply);
          return;
        }
        if (err instanceof ExternalIntakeOrchestrationError) {
          return orchestrationErrorToReply(err, reply);
        }
        intakeUnhandled(err, req, reply, "external-intake.part.remove");
        return;
      }
    },
  );

  // POST /v1/external-intake/:token/sessions/:sid/submit
  //
  // Triggers the existing completeEvidence pipeline (signing / integrity /
  // OTS / TSA / anchor / report-v2 enqueue) and transitions the session
  // to SUBMITTED.
  app.post(
    "/v1/external-intake/:token/sessions/:sid/submit",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (workflowIntakeFeatureDisabledReason()) {
        return sendFeatureDisabled(reply);
      }
      const params = ParamsTokenSession.parse(req.params);
      const okRate = await applyRateLimits(req, reply, params.token);
      if (!okRate) return;

      // Same reason as part.create: only ever set after the token validated.
      let denialContext: IntakeDenialContext | undefined;

      try {
        const { link } = await validateIntakeTokenFromClient(req, params.token);
        denialContext = {
          workspaceId: link.teamId,
          actorUserId: link.createdByUserId,
        };
        const session = await getIntakeSession(params.sid);
        if (!session || session.intakeLinkId !== link.id) {
          return reply.code(404).send({
            error: {
              code: "SESSION_NOT_FOUND",
              message: friendlyPublicIntakeMessage("SESSION_NOT_FOUND"),
            },
          });
        }
        // Parse the optional submit body. Schema is strict() so unknown
        // top-level keys are rejected; coordinates are bounded here so
        // junk numbers never reach the orchestration gate.
        let parsedBody: z.infer<typeof SubmitBody> = undefined;
        try {
          parsedBody = SubmitBody.parse(req.body ?? {});
        } catch {
          return reply.code(400).send({
            error: {
              code: "INVALID_LOCATION_BODY",
              message:
                "Location details look malformed. Skip sharing location or try again.",
            },
          });
        }
        const location = parsedBody?.location
          ? {
              consentState:
                parsedBody.location.consentState ?? "NOT_REQUESTED",
              latitude: parsedBody.location.latitude ?? null,
              longitude: parsedBody.location.longitude ?? null,
              accuracyMeters: parsedBody.location.accuracyMeters ?? null,
              capturedAtUtc: parsedBody.location.capturedAtUtc ?? null,
              source: parsedBody.location.source ?? null,
              providerReportedMock: parsedBody.location.providerReportedMock === true,
            }
          : null;
        // Device-time context — the contributor's browser clock at
        // submit time. The orchestration layer sanitises again
        // before persistence; this just carries the raw values
        // through. We forward only when at least one field is
        // present so the wire shape stays compact.
        const deviceTime = parsedBody?.deviceTime
          ? {
              deviceTimeIso: parsedBody.deviceTime.deviceTimeIso ?? null,
              timezone: parsedBody.deviceTime.timezone ?? null,
              timezoneOffsetMinutes:
                parsedBody.deviceTime.timezoneOffsetMinutes ?? null,
            }
          : null;
        // Capture-environment reliability fallback. The privacy-safe capture
        // environment is normally recorded on the FIRST part upload
        // (partIndex === 0). That best-effort write can be missed (a resumed
        // session whose first part landed earlier, or a transient failure of
        // the first-part write), which left technical-metadata/
        // capture-environment.json absent from the package even though the
        // contributor did submit through a browser. Record it here from the
        // submit request context IF it is still missing — BEFORE
        // submitExternalIntake runs completeEvidence (which enqueues the
        // report/package jobs that read evidence.capture_environment). UA hash
        // + masked IP only; never raw UA/IP; never overwrites an existing
        // value; never blocks the submit.
        if (session.evidenceId) {
          try {
            const ev = await prisma.evidence.findUnique({
              where: { id: session.evidenceId },
              select: { captureEnvironment: true },
            });
            if (ev && ev.captureEnvironment == null) {
              const { recordCaptureEnvironment, resolveCaptureClientIp } =
                await import(
                  "../services/technical-metadata/capture-environment-writer.js"
                );
              await recordCaptureEnvironment({
                evidenceId: session.evidenceId,
                rawUserAgent: req.headers["user-agent"] ?? null,
                rawIp: resolveCaptureClientIp(req),
                timezone: deviceTime?.timezone ?? null,
                locale: null,
                acceptLanguage:
                  typeof req.headers["accept-language"] === "string"
                    ? req.headers["accept-language"]
                    : null,
                captureMethod: "INTAKE_LINK",
                uploadSource: "INTAKE_LINK",
              });
            }
          } catch {
            // Advisory only — never block the submit on capture-environment.
          }
        }

        const result = await submitExternalIntake({
          link,
          session,
          location,
          deviceTime,
        });
        return reply.code(200).send({
          session: projectIntakeSessionForExternalView(result.session),
          submissionId: result.evidenceId,
          // Deliberately do not return the workspace-internal evidence
          // detail; the contributor sees a confirmation only.
        });
      } catch (err) {
        if (err instanceof WorkflowIntakeSessionError) {
          intakeErrorToReply(err, reply);
          return;
        }
        if (err instanceof ExternalIntakeOrchestrationError) {
          return orchestrationErrorToReply(err, reply);
        }
        /*
         * A schema rejection is the CALLERs to fix, and this route was
         * calling it a submission failure. Re-thrown so the global handler
         * answers it as the bounded 400 it is - see intakeUnhandled above for
         * why that authority is not re-implemented here. Everything below is
         * unchanged and still applies to a genuine unexpected fault.
         */
        if (err instanceof ZodError) throw err;
        /*
         * And a bounded denial is not a submission failure either. Submit runs
         * `completeEvidence`, which spends an evidence credit and re-checks
         * storage — so the same commercial authorities that refuse at part
         * creation can refuse here, and answering SUBMIT_FAILED would tell a
         * contributor to press Submit again against a workspace that will
         * refuse every time. Same one classification, same public sentence.
         */
        if (classifyReportability(err) !== "UNEXPECTED") {
          intakeBoundedDenial(
            err,
            req,
            reply,
            "external-intake.submit",
            denialContext,
          );
          return;
        }
        // P0 audit-fix: the public submit endpoint previously returned a
        // bare `{error: {code: INTERNAL_ERROR}}` for any unhandled error
        // from completeEvidence (signing / S3 headObject / custody /
        // signing key). The contributor saw the generic friendly error
        // with no requestId, and the operator couldn't correlate a
        // support ticket to a log line. We now:
        //   - log the full error (server-side only) with requestId
        //     and session/link IDs so support can grep
        //   - return a SUBMIT_FAILED code + friendly copy + requestId
        //   - emit a SecurityEvent so prod operators can detect this
        //     pattern via the security dashboard
        // The raw error message NEVER reaches the contributor — only
        // the requestId, which is meaningless without the server logs.
        // UC-LCH-002 — a genuine intake submission failure (bounded denials returned above).
        bumpCaptureFailure("SECURE_INTAKE_LINK");
        const requestId = req.id ?? null;
        const errorMessage =
          err instanceof Error ? err.message : String(err);
        req.log?.error(
          {
            err,
            requestId,
            route: "external-intake.submit",
            linkId: undefined, // safe — link may have already been resolved
            sessionId: params.sid,
            // No raw token, never. params.token is the wire-side
            // identifier; we keep it OUT of the structured log.
          },
          `intake submit failed: ${errorMessage}`,
        );
        return reply.code(500).send({
          error: {
            code: "SUBMIT_FAILED",
            message: friendlyPublicIntakeMessage("SUBMIT_FAILED"),
            requestId,
          },
        });
      }
    },
  );

  // ---------------------------------------------------------------------------
  // (RETIRED) POST /v1/external-intake/:token/sessions/:sid/transition — typed
  // 410 (ET-INT-01, evidence-lifecycle remediation 2026-09-29).
  //
  // It let any token holder move a session to SUBMITTED without finalizing
  // anything: the one-time link was consumed and expired, the Evidence stayed
  // CREATED forever, no EXTERNAL_INTAKE_SUBMITTED custody was written and no
  // request response was linked — while the link and submission lists said
  // SUBMITTED. SUBMITTED is reachable ONLY through /submit, which finalizes.
  // No web, mobile or e2e caller existed. The tombstone reads and writes no
  // session, link or evidence data.
  // ---------------------------------------------------------------------------
  app.post(
    "/v1/external-intake/:token/sessions/:sid/transition",
    async (_req: FastifyRequest, reply: FastifyReply) =>
      reply.code(410).send({
        error: {
          code: "INTAKE_SESSION_TRANSITION_RETIRED",
          message:
            "Changing a submission's state directly is no longer supported. Submit your files to complete the submission.",
        },
        canonical: "/v1/external-intake/:token/sessions/:sid/submit",
      }),
  );
}
