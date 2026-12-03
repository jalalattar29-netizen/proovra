/**
 * Phase 4 — Workflow intake session lifecycle service.
 *
 * Handles the contributor-facing redemption flow:
 *   1. validateIntakeToken — resolves a raw token to an active link.
 *   2. openIntakeSession — moves a session into OPENED (or creates one if
 *      this is the first redemption of the link).
 *   3. recordConsent — captures the contributor's consent acceptance.
 *   4. transitionSession — applies a guarded status change.
 *   5. abandonSession / expireSession / revokeSession — terminal moves.
 *
 * What this service does NOT do (Phase 5+):
 *   - Initiate S3 presigning. The session becomes attached to a
 *     CaptureSession only when a future upload-orchestration layer wires
 *     it in.
 *   - Generate Evidence rows. Submission writes evidenceId here once the
 *     existing evidence pipeline finalizes the underlying CaptureSession.
 *
 * Forensic guarantees:
 *   - Status transitions go through the canonical state machine in
 *     @proovra/shared/workflow-intake-link.ts. Illegal transitions throw
 *     and are surfaced to the caller as 409 errors.
 *   - Every transition that materializes a contributor-visible action
 *     emits a CustodyEvent when an Evidence row already exists; otherwise
 *     a row-level audit (link.used_count, session.openedAtUtc, etc.) is
 *     written.
 */

import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type {
  PrismaClient,
  WorkflowIntakeLink as DbWorkflowIntakeLink,
  WorkflowIntakeSession as DbWorkflowIntakeSession,
} from "@prisma/client";
import {
  canTransitionWorkflowIntakeSession,
  isTerminalWorkflowIntakeSessionStatus,
  WorkflowIntakeConsentSnapshot,
  WorkflowIntakeConsentSnapshotSchema,
  WorkflowIntakeMode,
  WorkflowIntakeSessionStatus,
  isAnonymousWorkflowIntakeMode,
  intakeConsentDisclosureText,
} from "@proovra/shared";

import { stripControlAndInvisible } from "../lib/text-sanitize.js";
import { prisma as defaultPrisma } from "../db.js";
import { isLiveOperatingWorkspace } from "./workspace/operating-workspace.js";
import {
  evaluateCreatorAuthority,
  intakeLinkCreatorPermission,
  revokeIntakeLinkForLostAuthority,
} from "./sharing/standing-credential-authority.js";
import {
  constantTimeEqualHex,
  hmacForIntake,
  lookupHashForIntakeToken,
} from "./workflow-intake-token.service.js";
import {
  effectiveIntakeFileLimit,
  effectiveIntakeSubmissionBytes,
  isIpAddressAllowed,
  readMaxEvidenceSizeBytes,
} from "@proovra/shared";
import { getUploadSizeLimits } from "./reliability/upload-limits.service.js";

// -----------------------------------------------------------------------------
// Errors
// -----------------------------------------------------------------------------

export type WorkflowIntakeSessionErrorCode =
  | "feature_disabled"
  | "token_invalid"
  | "link_not_found"
  | "link_revoked"
  | "link_expired"
  | "link_exhausted"
  // ONE_TIME link reopened after the contributor already submitted.
  // Distinguished from `link_exhausted` so the public page can render
  // a friendly "you already submitted" completion message instead of
  // a generic "this link no longer works" error. Triggered when
  // usedCount >= 1 AND maxUses === 1 AND link.status === EXPIRED.
  | "link_already_submitted"
  // ET-INT-06 — the link's IP allowlist does not include this client.
  | "link_client_not_allowed"
  // AUD-36 (2026-10-20) — every remaining use is held by a submission still in
  // progress; a new session cannot open another record on this link now.
  | "link_in_use"
  // PROV-007 — the link is fine; its organization is suspended, or closed.
  | "workspace_not_operating"
  | "session_not_found"
  | "session_link_mismatch"
  | "session_expired"
  | "session_revoked"
  | "session_terminal"
  | "transition_not_allowed"
  | "consent_not_accepted"
  | "consent_invalid_payload"
  // Contributor-supplied identity that the link's intake mode requires but
  // that normalized to nothing usable. Deliberately does NOT echo the value.
  | "submitter_identity_invalid"
  | "intake_mode_mismatch";

export class WorkflowIntakeSessionError extends Error {
  constructor(
    public readonly code: WorkflowIntakeSessionErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "WorkflowIntakeSessionError";
  }
}

// -----------------------------------------------------------------------------
// Token validation
// -----------------------------------------------------------------------------

export type ValidatedIntakeToken = {
  link: DbWorkflowIntakeLink;
  reason: "ok";
};

export async function validateIntakeToken(
  rawToken: string,
  client: PrismaClient = defaultPrisma,
): Promise<ValidatedIntakeToken> {
  const lookup = lookupHashForIntakeToken(rawToken);
  if (!lookup) throw new WorkflowIntakeSessionError("token_invalid");

  let link = await client.workflowIntakeLink.findUnique({
    where: { tokenHash: lookup.tokenHash },
  });
  if (!link) throw new WorkflowIntakeSessionError("token_invalid");

  // Defense-in-depth: confirm hash match in constant time. Postgres unique
  // index already guarantees match but the explicit check protects against
  // theoretical row-poisoning scenarios where the column was tampered with.
  if (!constantTimeEqualHex(link.tokenHash, lookup.tokenHash)) {
    throw new WorkflowIntakeSessionError("token_invalid");
  }

  if (link.status === "REVOKED") {
    throw new WorkflowIntakeSessionError("link_revoked");
  }
  // Free acceptance J7 — a SUBMITTED one-time link is flipped to EXPIRED by
  // transitionIntakeSession, so "already submitted" must be asked before the
  // status/expiry checks, or the read-only completed page is unreachable.
  // PRO-I1-03 — and it is answered from a DURABLE ACCEPTED submission, not
  // from the reserved use counter (reserveIntakeLinkUse runs BEFORE sealing).
  if (link.maxUses === 1 && link.usedCount >= 1) {
    const use = await oneTimeLinkUseState(link, client);
    if (use === "submitted") throw new WorkflowIntakeSessionError("link_already_submitted");
    if (use === "in_progress") throw new WorkflowIntakeSessionError("link_in_use");
    // "orphaned": a use reserved long ago with nothing sealed (the process
    // ended inside finalization). Give it back, conditionally, and go on.
    await reconcileOrphanedIntakeLinkUse(link, client);
    const fresh = await client.workflowIntakeLink.findUnique({ where: { id: link.id } });
    if (!fresh) throw new WorkflowIntakeSessionError("token_invalid");
    link = fresh;
    if (link.maxUses === 1 && link.usedCount >= 1) throw new WorkflowIntakeSessionError("link_in_use");
  }
  const now = new Date();
  if (link.expiresAtUtc.getTime() <= now.getTime()) {
    throw new WorkflowIntakeSessionError("link_expired");
  }
  if (link.status === "EXPIRED") {
    throw new WorkflowIntakeSessionError("link_expired");
  }
  if (link.usedCount >= link.maxUses) {
    // Distinguish "already submitted" (the common, friendly case for
    // ONE_TIME links a contributor reopens) from generic exhaustion.
    // ONE_TIME links by convention have maxUses === 1; once submitted
    // their usedCount is 1 and status flips to EXPIRED in the
    // `transitionIntakeSession → SUBMITTED` block. Surfacing this as
    // its own error lets the public page render a "Submission
    // completed" read-only screen instead of a hostile "link expired"
    // message.
    if (link.maxUses === 1 && link.usedCount >= 1) {
      throw new WorkflowIntakeSessionError("link_already_submitted");
    }
    throw new WorkflowIntakeSessionError("link_exhausted");
  }

  /*
   * PROV-007 — SUSPENSION IS A MASTER HALT, AND THIS PATH HAS NO MEMBER TO HALT.
   *
   * An anonymous contributor holds a token, so nothing here consulted the
   * organization: a suspended tenant kept taking evidence, signing it and
   * spending storage, TSA and OTS. Every public intake call passes through this
   * function, so a session issued before the suspension stops on its next call
   * too. Last in the order, so a submitted link keeps its read-only page.
   */
  if (!(await isLiveOperatingWorkspace(link.teamId, client))) {
    throw new WorkflowIntakeSessionError("workspace_not_operating");
  }

  /*
   * B3B-F-106 — THE LINK ANSWERS TO ITS CREATOR'S CURRENT AUTHORITY. Every
   * submission creates a record owned by the creator, so a creator demoted to
   * a role without the permission that minted the link (intake-link create, or
   * evidence-request create for a request-bound link) no longer takes evidence
   * through it, whichever path lowered the role. The canonical decision, with
   * the access window set aside (A2-26: expiry does not end a link). A definite
   * loss revokes the link with the reason; a failure to decide refuses and
   * revokes nothing.
   */
  {
    let permission;
    try {
      permission = await intakeLinkCreatorPermission(link.id, client);
    } catch {
      throw new WorkflowIntakeSessionError("workspace_not_operating");
    }
    const authority = await evaluateCreatorAuthority(
      { teamId: link.teamId, userId: link.createdByUserId, permission },
      client,
    );
    if (authority.verdict === "LOST") {
      await revokeIntakeLinkForLostAuthority(link.id, client).catch(() => false);
      throw new WorkflowIntakeSessionError("link_revoked");
    }
    if (authority.verdict !== "HOLDS") {
      throw new WorkflowIntakeSessionError("workspace_not_operating");
    }
  }

  return { link, reason: "ok" };
}

// -----------------------------------------------------------------------------
// Public projection — exposed to anonymous contributors. NEVER returns the
// workspace internals or any hashed identifier.
// -----------------------------------------------------------------------------

export type ExternalIntakeLinkPublicStep = {
  id: string;
  title: string;
  description: string;
  purposeLabel: string;
  required: boolean;
  acceptedKinds: string[];
};

export type ExternalIntakeLinkPublicView = {
  workflowTemplateSlug: string;
  workflowTemplateName: string;
  workflowTemplateDescription: string;
  workflowTemplateLocationRequirement: string;
  workflowTemplatePlanMode: string;
  steps: ExternalIntakeLinkPublicStep[];
  intakeMode: WorkflowIntakeMode;
  isAnonymous: boolean;
  consentPolicyVersion: string | null;
  consentDisclosureText: string | null;
  allowedAcceptedKinds: string[];
  maxFileCountPerSession: number | null;
  maxBytesPerSession: string | null;
  maxFileBytes: number;
  /**
   * The bytes the whole submission may hold: the record ceiling, or the
   * link's own stricter maxBytesPerSession. Always a number — a submission is
   * never unbounded.
   */
  maxSubmissionBytes: number;
  expiresAtUtc: string;
  // Operator-chosen location-collection policy for THIS link. Drives
  // the contributor page geolocation UX (NONE = no prompt, OPTIONAL =
  // Share/Skip, REQUIRED = blocks submit until granted). Stored as
  // the raw string so future enum values flow through without a code
  // change; the web client narrows via the shared type-guard.
  locationPolicy: string;
};

const ACCEPTED_KIND_SET = new Set(["PHOTO", "VIDEO", "AUDIO", "DOCUMENT"]);

function projectSnapshotSteps(
  snapshot: { steps?: unknown } | null | undefined,
): ExternalIntakeLinkPublicStep[] {
  if (!snapshot || !Array.isArray(snapshot.steps)) return [];
  const out: ExternalIntakeLinkPublicStep[] = [];
  for (const raw of snapshot.steps) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || r.id.length === 0) continue;
    if (typeof r.title !== "string" || r.title.length === 0) continue;
    if (typeof r.purposeLabel !== "string") continue;
    const acceptedKinds = Array.isArray(r.acceptedKinds)
      ? r.acceptedKinds.filter(
          (k): k is string => typeof k === "string" && ACCEPTED_KIND_SET.has(k),
        )
      : [];
    out.push({
      id: r.id.slice(0, 120),
      title: r.title.slice(0, 180),
      description:
        typeof r.description === "string" ? r.description.slice(0, 2000) : "",
      purposeLabel: r.purposeLabel.slice(0, 120),
      required: r.required === true,
      acceptedKinds,
    });
  }
  return out;
}

export function projectIntakeLinkForExternalView(
  link: DbWorkflowIntakeLink,
): ExternalIntakeLinkPublicView {
  // Pull display fields from the snapshot — never from the live template
  // (the contributor must see what was promised at link creation).
  const snapshot = link.workflowTemplateSnapshot as {
    name?: string;
    description?: string;
    locationRequirement?: string;
    planMode?: string;
    steps?: unknown;
  } | null;

  return {
    workflowTemplateSlug: link.workflowTemplateSlug,
    workflowTemplateName: typeof snapshot?.name === "string"
      ? snapshot.name
      : link.workflowTemplateSlug,
    workflowTemplateDescription:
      typeof snapshot?.description === "string" ? snapshot.description : "",
    workflowTemplateLocationRequirement:
      typeof snapshot?.locationRequirement === "string"
        ? snapshot.locationRequirement
        : "optional",
    workflowTemplatePlanMode:
      typeof snapshot?.planMode === "string" ? snapshot.planMode : "FLEXIBLE",
    steps: projectSnapshotSteps(snapshot),
    intakeMode: link.intakeMode as WorkflowIntakeMode,
    isAnonymous: isAnonymousWorkflowIntakeMode(
      link.intakeMode as WorkflowIntakeMode,
    ),
    consentPolicyVersion: link.consentPolicyVersion,
    consentDisclosureText: link.consentDisclosureText,
    allowedAcceptedKinds: link.allowedAcceptedKinds,
    // ING-R05 — what a contributor is told before anything is transferred.
    // The EFFECTIVE limit (an unset link is the record bound, never "none").
    maxFileCountPerSession: effectiveIntakeFileLimit(link.maxFileCountPerSession),
    maxBytesPerSession: link.maxBytesPerSession == null ? null : link.maxBytesPerSession.toString(),
    maxFileBytes: getUploadSizeLimits().maxUploadFileSizeBytes,
    maxSubmissionBytes: effectiveIntakeSubmissionBytes(link.maxBytesPerSession ?? null, readMaxEvidenceSizeBytes()),
    expiresAtUtc: link.expiresAtUtc.toISOString(),
    locationPolicy: link.locationPolicy,
  };
}

// -----------------------------------------------------------------------------
// Open / create session
// -----------------------------------------------------------------------------

export type OpenIntakeSessionInput = {
  link: DbWorkflowIntakeLink;
  submitterIp?: string | null;
  submitterUserAgent?: string | null;
};

/**
 * Open a session for a validated link.
 *
 * Submitter identity is NEVER accepted here. The session opener runs on the
 * token-validation request, which carries no body — accepting a pseudonym or
 * a display name at this point would mean transporting contributor-supplied
 * personal data through a URL. `recordIntakeSubmitterIdentity` below is the
 * ONE writer of those three columns; a session always starts with them null.
 */
export async function openIntakeSession(
  input: OpenIntakeSessionInput,
  client: PrismaClient = defaultPrisma,
): Promise<DbWorkflowIntakeSession> {
  const now = new Date();
  const submitterIpHash = input.submitterIp
    ? hmacForIntake(input.submitterIp)
    : null;
  const userAgent = input.submitterUserAgent?.slice(0, 512) ?? null;

  return client.workflowIntakeSession.create({
    data: {
      intakeLinkId: input.link.id,
      status: "OPENED",
      openedAtUtc: now,
      expiresAtUtc: input.link.expiresAtUtc,
      submitterIpHash,
      submitterUserAgent: userAgent,
      submitterDisplayName: null,
      submitterEmail: null,
      pseudonym: null,
    },
  });
}

/**
 * UC-WEB-003 — RESUME the contributor's own open session after a reload.
 *
 * The token page used to open a fresh session on every GET, so a reload (or a
 * mobile browser evicting the tab) discarded consent and every staged file.
 * The page now presents the session id it was given back to the token route.
 * It is resumed only when it is bound to THIS validated link, still open
 * (OPENED / UPLOAD_STARTED / UPLOAD_COMPLETED), not expired, and opened by the
 * same browser (same User-Agent as recorded at open). Anything else → null,
 * and the caller opens a fresh session exactly as before.
 */
export async function resumeIntakeSession(
  input: { link: DbWorkflowIntakeLink; sessionId: string; submitterUserAgent: string | null },
  client: PrismaClient = defaultPrisma,
): Promise<DbWorkflowIntakeSession | null> {
  if (!/^[0-9a-f-]{36}$/i.test(input.sessionId)) return null;
  const session = await client.workflowIntakeSession.findFirst({
    where: {
      id: input.sessionId,
      intakeLinkId: input.link.id,
      status: { in: ["OPENED", "UPLOAD_STARTED", "UPLOAD_COMPLETED"] },
      expiresAtUtc: { gt: new Date() },
    },
  });
  if (!session) return null;
  const ua = input.submitterUserAgent?.slice(0, 512) ?? null;
  if ((session.submitterUserAgent ?? null) !== ua) return null;
  return session;
}

// -----------------------------------------------------------------------------
// Record submitter identity (the ONE writer of the three identity columns)
// -----------------------------------------------------------------------------

/** Bounded lengths — the DB columns and the reviewer projection both rely on these. */
export const INTAKE_PSEUDONYM_MAX_LENGTH = 80;
export const INTAKE_DISPLAY_NAME_MAX_LENGTH = 120;
export const INTAKE_EMAIL_MAX_LENGTH = 254;

/**
 * Normalize contributor-supplied free text: strip control characters, collapse
 * internal whitespace, trim, and bound the length. An empty result is `null`
 * (an all-whitespace pseudonym is "not provided", never a blank identity).
 */
function normalizeSubmitterText(
  raw: string | null | undefined,
  maxLength: number,
): string | null {
  if (typeof raw !== "string") return null;
  const scrubbed = stripControlAndInvisible(raw).replace(/\s+/g, " ").trim();
  if (!scrubbed) return null;
  return scrubbed.slice(0, maxLength);
}

export type RecordIntakeSubmitterIdentityInput = {
  sessionId: string;
  link: DbWorkflowIntakeLink;
  pseudonym?: string | null;
  submitterDisplayName?: string | null;
  submitterEmail?: string | null;
};

/**
 * Record the contributor's self-declared identity for an OPEN session.
 *
 * Mode policy (enforced server-side; the client cannot widen it):
 *
 *   EXTERNAL_PSEUDONYMOUS  — a pseudonym only. This is the shipping "Display
 *                            name" intake mode: the contributor chooses a name
 *                            shown with the submission, and no real-world
 *                            identity is requested or stored.
 *   EXTERNAL_ANONYMOUS     — nothing. Any supplied field is refused
 *                            (`intake_mode_mismatch`) rather than silently
 *                            dropped, so a mis-wired client is visible.
 *   EXTERNAL_ONE_TIME /    — an optional display name and/or email.
 *   EXTERNAL_REUSABLE
 *   everything else        — refused: identity collection is not part of the
 *                            contract for authenticated / field-team modes.
 *
 * The session must belong to this link and must not be terminal. Errors never
 * echo the submitted values.
 */
export async function recordIntakeSubmitterIdentity(
  input: RecordIntakeSubmitterIdentityInput,
  client: PrismaClient = defaultPrisma,
): Promise<DbWorkflowIntakeSession> {
  const mode = input.link.intakeMode as WorkflowIntakeMode;
  const pseudonym = normalizeSubmitterText(
    input.pseudonym,
    INTAKE_PSEUDONYM_MAX_LENGTH,
  );
  const displayName = normalizeSubmitterText(
    input.submitterDisplayName,
    INTAKE_DISPLAY_NAME_MAX_LENGTH,
  );
  const email = normalizeSubmitterText(
    input.submitterEmail,
    INTAKE_EMAIL_MAX_LENGTH,
  );

  let data: {
    pseudonym?: string | null;
    submitterDisplayName?: string | null;
    submitterEmail?: string | null;
  };
  if (mode === "EXTERNAL_PSEUDONYMOUS") {
    if (displayName || email) {
      throw new WorkflowIntakeSessionError("intake_mode_mismatch");
    }
    if (!pseudonym) {
      throw new WorkflowIntakeSessionError("submitter_identity_invalid");
    }
    data = { pseudonym };
  } else if (mode === "EXTERNAL_ONE_TIME" || mode === "EXTERNAL_REUSABLE") {
    if (pseudonym) {
      throw new WorkflowIntakeSessionError("intake_mode_mismatch");
    }
    if (!displayName && !email) {
      throw new WorkflowIntakeSessionError("submitter_identity_invalid");
    }
    data = { submitterDisplayName: displayName, submitterEmail: email };
  } else {
    // ANONYMOUS and every non-external mode collect nothing.
    throw new WorkflowIntakeSessionError("intake_mode_mismatch");
  }

  const session = await client.workflowIntakeSession.findUnique({
    where: { id: input.sessionId },
  });
  if (!session) throw new WorkflowIntakeSessionError("session_not_found");
  if (session.intakeLinkId !== input.link.id) {
    throw new WorkflowIntakeSessionError("session_link_mismatch");
  }
  if (isTerminalWorkflowIntakeSessionStatus(session.status)) {
    throw new WorkflowIntakeSessionError("session_terminal");
  }

  return client.workflowIntakeSession.update({
    where: { id: session.id },
    data,
  });
}

// -----------------------------------------------------------------------------
// Record consent
// -----------------------------------------------------------------------------

export type RecordConsentInput = {
  sessionId: string;
  expectedLinkId: string;
  consent: unknown;
  /**
   * ET-INT-06/11 — the link the consent is for: the accepted disclosure hash
   * and policy version must be this link's.
   */
  link?: { consentDisclosureText: string | null; consentPolicyVersion: string | null };
};

export async function recordIntakeConsent(
  input: RecordConsentInput,
  client: PrismaClient = defaultPrisma,
): Promise<DbWorkflowIntakeSession> {
  const parsed = WorkflowIntakeConsentSnapshotSchema.safeParse(input.consent);
  if (!parsed.success) {
    throw new WorkflowIntakeSessionError("consent_invalid_payload");
  }

  const session = await client.workflowIntakeSession.findUnique({
    where: { id: input.sessionId },
  });
  if (!session) throw new WorkflowIntakeSessionError("session_not_found");
  if (session.intakeLinkId !== input.expectedLinkId) {
    throw new WorkflowIntakeSessionError("session_link_mismatch");
  }
  if (isTerminalWorkflowIntakeSessionStatus(session.status)) {
    throw new WorkflowIntakeSessionError("session_terminal");
  }

  const consent: WorkflowIntakeConsentSnapshot = parsed.data;

  // ET-INT-11 — consent is a SERVER fact. On a40ca76f the acceptance time was
  // the client's (backdatable), termsAcknowledged:false was recorded as
  // accepted, the disclosure the contributor saw was never compared with the
  // link's, and a re-post overwrote the record.
  if (consent.termsAcknowledged !== true) {
    throw new WorkflowIntakeSessionError("consent_invalid_payload");
  }
  if (input.link) {
    // AUD-0048 — the hash of the text the contributor was SHOWN: the link's own
    // disclosure, else the one canonical default every client displays.
    const expectedHash = createHash("sha256")
      .update(intakeConsentDisclosureText(input.link.consentDisclosureText))
      .digest("hex");
    const policyOk = !input.link.consentPolicyVersion || consent.policyVersion === input.link.consentPolicyVersion;
    if (consent.disclosureTextHash.toLowerCase() !== expectedHash || !policyOk) {
      throw new WorkflowIntakeSessionError("consent_invalid_payload");
    }
  }
  // One-shot: an accepted consent is never rewritten (a re-post returns it).
  if (session.consentAcceptedAtUtc) return session;

  const acceptedAt = new Date();
  const claimed = await client.workflowIntakeSession.updateMany({
    where: { id: session.id, consentAcceptedAtUtc: null },
    data: {
      consentAcceptedAtUtc: acceptedAt,
      consentSnapshotJson: {
        ...consent,
        // PRO-I1Z-02 — "identity disclosed" records a fact, not a checkbox: true
        // only when the session actually carries an identity the contributor gave.
        identityDisclosed:
          consent.identityDisclosed === true &&
          Boolean(session.submitterEmail || session.submitterDisplayName || session.pseudonym),
        acceptedAtUtc: acceptedAt.toISOString(),
        clientReportedAcceptedAtUtc: consent.acceptedAtUtc,
      } as unknown as Prisma.InputJsonValue,
    },
  });
  if (claimed.count !== 1) {
    // A concurrent post recorded it first; that record stands.
    return client.workflowIntakeSession.findUniqueOrThrow({ where: { id: session.id } });
  }
  return client.workflowIntakeSession.findUniqueOrThrow({ where: { id: session.id } });
}

// -----------------------------------------------------------------------------
// Status transition
// -----------------------------------------------------------------------------

export type TransitionIntakeSessionInput = {
  sessionId: string;
  expectedLinkId: string;
  to: WorkflowIntakeSessionStatus;
  requireConsent?: boolean;
};

export async function transitionIntakeSession(
  input: TransitionIntakeSessionInput,
  client: PrismaClient = defaultPrisma,
): Promise<DbWorkflowIntakeSession> {
  const session = await client.workflowIntakeSession.findUnique({
    where: { id: input.sessionId },
  });
  if (!session) throw new WorkflowIntakeSessionError("session_not_found");
  if (session.intakeLinkId !== input.expectedLinkId) {
    throw new WorkflowIntakeSessionError("session_link_mismatch");
  }

  const transition = canTransitionWorkflowIntakeSession(
    session.status as WorkflowIntakeSessionStatus,
    input.to,
  );
  if (!transition.ok) {
    if (
      transition.reason === "terminal_from_status"
    ) {
      throw new WorkflowIntakeSessionError(
        "session_terminal",
        // Include from/to in the diagnostic so a 409 in production
        // logs names the exact state pair that failed. Never reveals
        // tokens or PII — just enum values.
        `Session already in terminal state: from=${session.status} to=${input.to}`,
      );
    }
    throw new WorkflowIntakeSessionError(
      "transition_not_allowed",
      `Disallowed transition: from=${session.status} to=${input.to}`,
    );
  }

  // Consent is required before the contributor can move from OPENED into
  // any upload state. The check is enforced here rather than on every
  // route so callers cannot accidentally skip it.
  if (input.requireConsent !== false) {
    const requiresConsentForTo =
      input.to === "UPLOAD_STARTED" ||
      input.to === "UPLOAD_COMPLETED" ||
      input.to === "SUBMITTED";
    if (requiresConsentForTo && !session.consentAcceptedAtUtc) {
      throw new WorkflowIntakeSessionError("consent_not_accepted");
    }
  }

  const now = new Date();
  const data: Prisma.WorkflowIntakeSessionUpdateInput = {
    status: input.to,
  };
  switch (input.to) {
    case "OPENED":
      data.openedAtUtc = now;
      break;
    case "UPLOAD_STARTED":
      data.uploadStartedAtUtc = now;
      break;
    case "UPLOAD_COMPLETED":
      data.uploadCompletedAtUtc = now;
      break;
    case "SUBMITTED":
      data.submittedAtUtc = now;
      break;
    case "ABANDONED":
      data.abandonedAtUtc = now;
      break;
    case "REVOKED":
      data.revokedAtUtc = now;
      break;
    // EXPIRED is a passive transition: the row's expiresAtUtc has elapsed.
    // No specific column to update.
    case "EXPIRED":
    case "CREATED":
      break;
  }

  // If submission is happening, bump the link's usedCount. For ONE_TIME
  // links (those with maxUses === 1) we additionally flip the link to
  // EXPIRED so any in-flight attempts to open a new session fail fast,
  // independent of the usedCount >= maxUses check in validateIntakeToken.
  if (input.to === "SUBMITTED") {
    // ET-INT-09 — the use was RESERVED (reserveIntakeLinkUse) before
    // finalization; here a ONE_TIME link is only closed.
    await client.workflowIntakeLink.updateMany({
      where: { id: session.intakeLinkId, maxUses: 1, status: "ACTIVE" },
      data: { status: "EXPIRED" },
    });
  }

  return client.workflowIntakeSession.update({
    where: { id: session.id },
    data,
  });
}

// -----------------------------------------------------------------------------
// ET-INT-06 — the link's IP allowlist
// -----------------------------------------------------------------------------

/**
 * Operators could set ipAllowlistCidrs on a link and it was never checked.
 * Every public call that validates the token now checks the client too. An
 * empty list admits every client; an unresolvable client address is refused
 * when a list is set (fail closed).
 */
export function assertIntakeClientAllowed(
  link: Pick<DbWorkflowIntakeLink, "ipAllowlistCidrs">,
  clientIp: string | null,
): void {
  const list = link.ipAllowlistCidrs ?? [];
  if (list.length === 0) return;
  if (!clientIp || !isIpAddressAllowed(clientIp, list)) {
    throw new WorkflowIntakeSessionError("link_client_not_allowed");
  }
}

// -----------------------------------------------------------------------------
// ET-INT-09 — link-use reservation
// -----------------------------------------------------------------------------

/**
 * Reserve one use of the link: a single conditional increment, true when a use
 * was available. Concurrent submits on a ONE_TIME link reserve exactly once.
 */
/**
 * PRO-I1-03 — how long a reserved one-time use with nothing sealed is treated
 * as a submission still in flight (completion: hashing, signing, timestamping)
 * before it is considered orphaned and given back.
 */
export const RESERVED_INTAKE_USE_STALE_MS = 30 * 60 * 1000;

/**
 * PRO-I1-03 — what the reserved use of a ONE-TIME link stands for:
 *   "submitted"   — a session reached SUBMITTED or its record is sealed;
 *   "in_progress" — a use is reserved, nothing is sealed yet, and the
 *                   reservation (the link's last write) is recent;
 *   "orphaned"    — reserved long ago and nothing was ever sealed.
 */
export async function oneTimeLinkUseState(
  link: { id: string; updatedAt: Date },
  client: PrismaClient = defaultPrisma,
): Promise<"submitted" | "in_progress" | "orphaned"> {
  const sealed = await client.workflowIntakeSession.count({
    where: {
      intakeLinkId: link.id,
      OR: [{ status: "SUBMITTED" }, { evidence: { is: { status: { in: ["SIGNED", "REPORTED"] } } } }],
    },
  });
  if (sealed > 0) return "submitted";
  return Date.now() - link.updatedAt.getTime() < RESERVED_INTAKE_USE_STALE_MS ? "in_progress" : "orphaned";
}

/** PRO-I1-03 — give back an orphaned one-time use: conditional on the row read. */
export async function reconcileOrphanedIntakeLinkUse(
  link: { id: string; updatedAt: Date },
  client: PrismaClient = defaultPrisma,
): Promise<boolean> {
  const n = await client.$executeRaw`
    UPDATE workflow_intake_links
       SET used_count = used_count - 1, updated_at = NOW()
     WHERE id = ${link.id}::uuid AND max_uses = 1 AND used_count = 1
       AND date_trunc('milliseconds', updated_at) = ${link.updatedAt}
       AND NOT EXISTS (
         SELECT 1 FROM workflow_intake_sessions s
           LEFT JOIN evidence e ON e.id = s.evidence_id
          WHERE s.intake_link_id = ${link.id}::uuid
            AND (s.status = 'SUBMITTED' OR e.status IN ('SIGNED', 'REPORTED'))
       )
  `;
  return n === 1;
}

export async function reserveIntakeLinkUse(
  linkId: string,
  client: PrismaClient = defaultPrisma,
): Promise<boolean> {
  const n = await client.$executeRaw`
    UPDATE workflow_intake_links
       SET used_count = used_count + 1, updated_at = NOW()
     WHERE id = ${linkId}::uuid AND used_count < max_uses
       -- PRO-050 — a revoked or expired link gives no further use.
       AND status = 'ACTIVE'
       AND (expires_at_utc IS NULL OR expires_at_utc > NOW())
  `;
  return n === 1;
}

/** Give a reserved use back (a finalization that failed). Never below zero. */
export async function releaseIntakeLinkUse(
  linkId: string,
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  await client.$executeRaw`
    UPDATE workflow_intake_links
       SET used_count = used_count - 1, updated_at = NOW()
     WHERE id = ${linkId}::uuid AND used_count > 0
  `;
}

// -----------------------------------------------------------------------------
// Get session
// -----------------------------------------------------------------------------

export async function getIntakeSession(
  id: string,
  client: PrismaClient = defaultPrisma,
): Promise<DbWorkflowIntakeSession | null> {
  return client.workflowIntakeSession.findUnique({ where: { id } });
}

// -----------------------------------------------------------------------------
// Public projection — for the contributor's view of their own session.
// NEVER returns workspace internals.
// -----------------------------------------------------------------------------

export function projectIntakeSessionForExternalView(
  session: DbWorkflowIntakeSession,
): {
  id: string;
  status: WorkflowIntakeSessionStatus;
  openedAtUtc: string | null;
  uploadStartedAtUtc: string | null;
  uploadCompletedAtUtc: string | null;
  submittedAtUtc: string | null;
  abandonedAtUtc: string | null;
  expiresAtUtc: string;
  consentAcceptedAtUtc: string | null;
} {
  return {
    id: session.id,
    status: session.status as WorkflowIntakeSessionStatus,
    openedAtUtc: session.openedAtUtc?.toISOString() ?? null,
    uploadStartedAtUtc: session.uploadStartedAtUtc?.toISOString() ?? null,
    uploadCompletedAtUtc:
      session.uploadCompletedAtUtc?.toISOString() ?? null,
    submittedAtUtc: session.submittedAtUtc?.toISOString() ?? null,
    abandonedAtUtc: session.abandonedAtUtc?.toISOString() ?? null,
    expiresAtUtc: session.expiresAtUtc.toISOString(),
    consentAcceptedAtUtc: session.consentAcceptedAtUtc?.toISOString() ?? null,
  };
}
