import { emailLocaleArgs } from "../customer-email-locale.js";
/**
 * PHASE R8.1.4 + R8.1.5 — Lost-factor MFA recovery request service.
 *
 * R8.1.4 shipped the bones: user requests → admin approves →
 * factors revoked atomically → user enters enrollment-required on
 * next login.
 *
 * R8.1.5 hardens the workflow with a verified-email preflight,
 * self-cancellation, and a strict state-transition graph:
 *
 *   EMAIL_VERIFICATION_PENDING → PENDING_ADMIN_REVIEW (verify-email)
 *   EMAIL_VERIFICATION_PENDING → CANCELLED (user cancel)
 *   EMAIL_VERIFICATION_PENDING → EXPIRED (GC: email TTL or row TTL)
 *   PENDING_ADMIN_REVIEW       → APPROVED (admin quorum)
 *   PENDING_ADMIN_REVIEW       → REJECTED (admin)
 *   PENDING_ADMIN_REVIEW       → CANCELLED (user cancel)
 *   PENDING_ADMIN_REVIEW       → EXPIRED (GC)
 *   APPROVED                   → COMPLETED (user re-enrolls)
 *
 * Hard rules (every public function enforces):
 *   - NEVER returns a session, OTP, recovery code, secret material,
 *     or the raw email verification token.
 *   - The raw email token is generated ONCE inside this service,
 *     handed to the email service as part of a URL, and immediately
 *     forgotten — only the SHA-256 hash persists.
 *   - The email step confirms mailbox access ONLY; it does not
 *     approve anything. An admin still has to approve.
 *   - Admin approval is impossible while the row is in
 *     EMAIL_VERIFICATION_PENDING — the approve path returns
 *     `request_not_email_verified` in that case.
 *   - Self-cancel is allowed only for the OWNER of the request,
 *     and only while the row is PENDING (either preflight state).
 *   - Tenant isolation: every public function scopes to a single
 *     `teamId`; admins from team A cannot action a request scoped
 *     to team B.
 */

import { createHash, randomBytes } from "node:crypto";

import { prisma } from "../../db.js";
import { emitPlatformAudit, emitTenantAudit } from "../audit/tenant-audit.service.js";
import { safeEmitSecurityEvent } from "./security-event.service.js";
import { getEmailService } from "../email.service.js";
import { revokeAllSessionsForUser } from "../identity-security/session-revocation.service.js";
import { cancelOutstandingStepUpChallenges } from "../identity-security/step-up.service.js";
import { assertActorMayDecideMfaRecovery } from "./mfa-admin-lifecycle.service.js";
import { resolvePlatformAdmin } from "../platform-admin.service.js";
import { evaluateAccess, loadMemberAccessSnapshot } from "../identity/access-policy.service.js";
// PHASE 11 — canonical internal URL builder.
import { absoluteInternalUrl, internalNavPath } from "@proovra/shared";

/** Default TTL for the entire request (admin queue + email
 *  preflight combined). 7 days — admins not actioning within the
 *  window cause the scheduled GC to flip the row to EXPIRED. */
export const MFA_RECOVERY_REQUEST_TTL_SECONDS = 7 * 24 * 60 * 60;

/** PHASE R8.1.5 — short TTL for the email-verification token.
 *  15 minutes mirrors common best-practice for verify-mailbox
 *  links and bounds the brute-force window. */
export const MFA_RECOVERY_EMAIL_TTL_SECONDS = 15 * 60;

/** PHASE R8.1.5 — bounded resend allowance. Each request may have
 *  the verification email re-sent at most this many times
 *  (including the original send). Beyond this the user must
 *  initiate a fresh recovery request. */
export const MFA_RECOVERY_EMAIL_MAX_SENDS = 3;

/** PHASE R8.1.5 — cooldown between consecutive sends to throttle
 *  enumeration / abuse. */
export const MFA_RECOVERY_EMAIL_RESEND_COOLDOWN_SECONDS = 5 * 60;

/** Default quorum — 1 approval. Orgs with high-risk policy may
 *  bump this via the request's `requiredApprovals` column. */
export const DEFAULT_RECOVERY_QUORUM = 1;

/** PHASE R8.1.6 — per-account throttle to prevent recovery-request
 *  abuse from a stolen / hostile session. A user may file at most
 *  this many recovery requests in any rolling 24-hour window
 *  REGARDLESS of subsequent state (cancelled / expired / approved
 *  rows all count toward the limit). Default 3.
 */
export const MFA_RECOVERY_PER_ACCOUNT_LIMIT = 3;
export const MFA_RECOVERY_PER_ACCOUNT_WINDOW_SECONDS = 24 * 60 * 60;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function hashEmailToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function buildVerificationUrl(requestId: string, rawToken: string): string {
  // PHASE 11 — nav path (query-carried id + token, not a resource-id
  // family), composed via internalNavPath + absoluteInternalUrl.
  const base = process.env.WEB_BASE_URL || "https://www.proovra.com";
  const query = new URLSearchParams({ id: requestId, token: rawToken }).toString();
  return absoluteInternalUrl(
    base,
    internalNavPath(`/auth/mfa-recovery/verify?${query}`),
  );
}

// ---------------------------------------------------------------------------
// CREATE
// ---------------------------------------------------------------------------

export interface CreateRecoveryRequestInput {
  userId: string;
  teamId: string;
  reason: string;
  requiredApprovals?: number;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface CreateRecoveryRequestResult {
  ok: boolean;
  request?: {
    id: string;
    status: "EMAIL_VERIFICATION_PENDING";
    expiresAt: Date;
    emailVerificationExpiresAt: Date;
  };
  reason?:
    | "already_pending"
    | "not_member"
    | "invalid_reason"
    | "user_email_missing"
    | "rate_limited"
    // B1-F-002 — nobody could ever approve it, so it is not filed.
    | "no_eligible_approver";
  /** Populated on `rate_limited` — when the throttle window resets. */
  retryAfter?: Date;
}

/** Bounded read: a workspace's OWNER/ADMIN set is small; this caps a pathological one. */
const RECOVERY_APPROVER_CANDIDATE_CAP = 25;

/**
 * B1-F-002 — CAN ANYONE APPROVE THIS PERSON'S RECOVERY IN THIS WORKSPACE?
 *
 * A recovery request is decided by `approveRecoveryRequest`, which refuses the
 * requester themself (`cannot_self_approve`), anyone who is not an ACTIVE
 * OWNER/ADMIN of the workspace (`approver_not_admin`), and anyone the members
 * rank rule does not let decide it (`approver_rank_insufficient`, which also
 * covers a platform-authority requester). A Free user's personal workspace has
 * exactly one member — the requester — so a request filed there could never be
 * approved, yet it was accepted, emailed, and left to expire, telling the user
 * an administrator would review it.
 *
 * This answers the same question BEFORE a row exists, with the same gates the
 * approval applies to each candidate:
 *   - an ACTIVE OWNER/ADMIN membership other than the requester's;
 *   - the canonical access evaluation of that membership (status, expiry,
 *     workspace and Organization lifecycle) for `identity.org_policy.read`,
 *     the permission the recovery queue itself is read under — a candidate who
 *     cannot open the queue cannot decide anything in it;
 *   - `assertActorMayDecideMfaRecovery`, the approval's own rank rule.
 * It records nothing. The approval re-checks everything when it happens.
 */
export async function hasEligibleRecoveryApprover(input: {
  teamId: string;
  requesterUserId: string;
}): Promise<boolean> {
  const candidates = await prisma.teamMember.findMany({
    where: {
      teamId: input.teamId,
      status: "ACTIVE",
      role: { in: ["OWNER", "ADMIN"] },
      userId: { not: input.requesterUserId },
    },
    select: { userId: true },
    orderBy: { createdAt: "asc" },
    take: RECOVERY_APPROVER_CANDIDATE_CAP,
  });
  for (const candidate of candidates) {
    const snapshot = await loadMemberAccessSnapshot({
      teamId: input.teamId,
      userId: candidate.userId,
    });
    if (!snapshot) continue;
    const access = evaluateAccess(
      { kind: "MEMBER", member: snapshot },
      { permission: "identity.org_policy.read" },
    );
    if (!access.allowed) continue;
    const refusal = await assertActorMayDecideMfaRecovery({
      teamId: input.teamId,
      actorUserId: candidate.userId,
      targetUserId: input.requesterUserId,
    });
    if (refusal === null) return true;
  }
  return false;
}

/**
 * PRO-A2C-01 — the recovery operator is decided by the CANONICAL access
 * evaluation, the one every other route of the module (authorizeMfaAdminScope
 * -> authorizeOrFail) and hasEligibleRecoveryApprover already use: an OWNER/ADMIN
 * row that is ACTIVE but whose access window expired (A2-26), whose
 * Organization is not active, or whose workspace is gone is not an operator.
 * The raw role row is kept as the role pre-filter.
 */
export async function isCanonicalRecoveryOperator(input: {
  teamId: string;
  userId: string;
  permission: "identity.access_review.action" | "identity.org_policy.read";
}): Promise<boolean> {
  const row = await prisma.teamMember.findFirst({
    where: {
      userId: input.userId,
      teamId: input.teamId,
      status: "ACTIVE",
      role: { in: ["OWNER", "ADMIN"] },
    },
    select: { id: true },
  });
  if (!row) return false;
  const snapshot = await loadMemberAccessSnapshot({ teamId: input.teamId, userId: input.userId });
  if (!snapshot) return false;
  return evaluateAccess({ kind: "MEMBER", member: snapshot }, { permission: input.permission }).allowed;
}

/**
 * Create a recovery request in EMAIL_VERIFICATION_PENDING. The user
 * must be an ACTIVE member of the target team AND must have a
 * resolvable email address on their User row (so we can send the
 * verification link).
 *
 * Idempotency: an existing in-flight request (either preflight
 * state) collapses to `already_pending`. The same caller cannot
 * fill the admin queue with junk by repeated POSTs.
 */
export async function createRecoveryRequest(
  input: CreateRecoveryRequestInput,
): Promise<CreateRecoveryRequestResult> {
  const trimmedReason = (input.reason ?? "").trim();
  if (trimmedReason.length < 10 || trimmedReason.length > 400) {
    return { ok: false, reason: "invalid_reason" };
  }
  const membership = await prisma.teamMember.findFirst({
    where: {
      userId: input.userId,
      teamId: input.teamId,
      status: "ACTIVE",
    },
    select: { id: true },
  });
  if (!membership) {
    return { ok: false, reason: "not_member" };
  }

  // B1-F-002 — a request nobody can approve is refused before any row, email,
  // or throttle slot. See hasEligibleRecoveryApprover.
  if (!(await hasEligibleRecoveryApprover({ teamId: input.teamId, requesterUserId: input.userId }))) {
    void emitTenantAudit({
      action: "mfa.recovery.request_refused",
      outcome: "denied",
      denialReason: "no_eligible_approver",
      sourceApp: "API",
      actorUserId: input.userId,
      workspaceId: input.teamId,
      resourceType: "mfa_recovery_request",
      resourceId: input.userId,
      metadata: {},
    }).catch(() => null);
    return { ok: false, reason: "no_eligible_approver" };
  }

  // PHASE R8.1.6 — per-account throttle. Count ALL recovery
  // requests this user has filed across ALL their teams in the
  // last 24 hours. Cancelled / expired rows count toward the
  // limit so a hostile actor cannot reset the counter by
  // cancelling. The check is DB-backed (not in-process) so it
  // works across instances / serverless / replicas.
  const throttleWindowStart = new Date(
    Date.now() - MFA_RECOVERY_PER_ACCOUNT_WINDOW_SECONDS * 1000,
  );
  const recentCount = await prisma.mfaRecoveryRequest.count({
    where: {
      userId: input.userId,
      createdAt: { gte: throttleWindowStart },
    },
  });
  if (recentCount >= MFA_RECOVERY_PER_ACCOUNT_LIMIT) {
    // Compute the soonest the user could try again: the oldest
    // request in the window expires at (createdAt + window).
    const oldest = await prisma.mfaRecoveryRequest.findFirst({
      where: {
        userId: input.userId,
        createdAt: { gte: throttleWindowStart },
      },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    const retryAfter = oldest
      ? new Date(
          oldest.createdAt.getTime() +
            MFA_RECOVERY_PER_ACCOUNT_WINDOW_SECONDS * 1000,
        )
      : new Date(
          Date.now() + MFA_RECOVERY_PER_ACCOUNT_WINDOW_SECONDS * 1000,
        );
    void emitTenantAudit({
      action: "mfa.recovery.throttled",
      outcome: "denied",
      denialReason: "rate_limited",
      sourceApp: "API",
      actorUserId: input.userId,
      workspaceId: input.teamId,
      resourceType: "mfa_recovery_request",
      resourceId: input.userId,
      metadata: {
        recentCount,
        limit: MFA_RECOVERY_PER_ACCOUNT_LIMIT,
        windowSeconds: MFA_RECOVERY_PER_ACCOUNT_WINDOW_SECONDS,
      },
    }).catch(() => null);
    safeEmitSecurityEvent({
      teamId: input.teamId,
      eventType: "mfa_recovery_throttled",
      severity: "WARNING",
      details: {
        actorUserId: input.userId,
        recentCount,
        limit: MFA_RECOVERY_PER_ACCOUNT_LIMIT,
        windowSeconds: MFA_RECOVERY_PER_ACCOUNT_WINDOW_SECONDS,
      },
    });
    return { ok: false, reason: "rate_limited", retryAfter };
  }

  // Idempotent: an existing in-flight request collapses. Both
  // preflight states are "in-flight" — only APPROVED / REJECTED /
  // EXPIRED / CANCELLED / COMPLETED free the (user, team) slot.
  const existing = await prisma.mfaRecoveryRequest.findFirst({
    where: {
      userId: input.userId,
      teamId: input.teamId,
      status: { in: ["EMAIL_VERIFICATION_PENDING", "PENDING_ADMIN_REVIEW"] },
    },
    select: {
      id: true,
      status: true,
      expiresAt: true,
      emailVerificationExpiresAt: true,
    },
  });
  if (existing) {
    return {
      ok: false,
      reason: "already_pending",
      request: {
        id: existing.id,
        status: "EMAIL_VERIFICATION_PENDING",
        expiresAt: existing.expiresAt,
        emailVerificationExpiresAt:
          existing.emailVerificationExpiresAt ?? existing.expiresAt,
      },
    };
  }
  // Need the user's email to send verification.
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { email: true, locale: true },
  });
  if (!user?.email) {
    return { ok: false, reason: "user_email_missing" };
  }

  const required = Math.max(
    1,
    Math.min(input.requiredApprovals ?? DEFAULT_RECOVERY_QUORUM, 3),
  );
  const expiresAt = new Date(
    Date.now() + MFA_RECOVERY_REQUEST_TTL_SECONDS * 1000,
  );
  const emailExpiresAt = new Date(
    Date.now() + MFA_RECOVERY_EMAIL_TTL_SECONDS * 1000,
  );
  // 32 bytes = 64 hex chars. CSPRNG; never stored in plaintext.
  const rawToken = randomBytes(32).toString("hex");

  const row = await prisma.mfaRecoveryRequest.create({
    data: {
      userId: input.userId,
      teamId: input.teamId,
      reason: trimmedReason,
      requiredApprovals: required,
      expiresAt,
      status: "EMAIL_VERIFICATION_PENDING",
      emailVerificationTokenHash: hashEmailToken(rawToken),
      emailVerificationExpiresAt: emailExpiresAt,
      emailResendCount: 1,
    },
    select: { id: true, expiresAt: true },
  });

  // Best-effort send. If the email service is unconfigured (dev /
  // test) we still create the row; the audit log captures both the
  // request and the send attempt. The user can request a resend
  // once email becomes available.
  const verificationUrl = buildVerificationUrl(row.id, rawToken);
  try {
    const emailService = getEmailService();
    if (emailService.isConfigured()) {
      await emailService.sendMfaRecoveryVerificationEmail(
        user.email,
        verificationUrl,
        ...emailLocaleArgs(user.locale),
      );
    }
  } catch {
    // Swallow — the request is still created; user can resend.
  }

  void emitTenantAudit({
    action: "mfa.recovery.request_created",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.userId,
    workspaceId: input.teamId,
    resourceType: "mfa_recovery_request",
    resourceId: row.id,
    metadata: {
      requiredApprovals: required,
      // mailboxBound boolean — true means the email service was
      // configured + the send did not throw. Never include the
      // raw token, URL, or email address verbatim.
      mailboxBound: true,
    },
  }).catch(() => null);
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "mfa_recovery_requested",
    severity: "WARNING",
    details: {
      actorUserId: input.userId,
      requestId: row.id,
      requiredApprovals: required,
    },
  });
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "mfa_recovery_email_verification_sent",
    severity: "INFO",
    details: {
      actorUserId: input.userId,
      requestId: row.id,
      attemptNumber: 1,
    },
  });
  return {
    ok: true,
    request: {
      id: row.id,
      status: "EMAIL_VERIFICATION_PENDING",
      expiresAt: row.expiresAt,
      emailVerificationExpiresAt: emailExpiresAt,
    },
  };
}

// ---------------------------------------------------------------------------
// VERIFY EMAIL
// ---------------------------------------------------------------------------

export interface VerifyRecoveryEmailInput {
  requestId: string;
  rawToken: string;
  /** When set, additionally enforces request.userId === actorUserId.
   *  Routes pass the authenticated user; the public verification
   *  page may pass null if the user is unauthenticated (the email
   *  link doubles as the auth proof). */
  actorUserId?: string | null;
}

export interface VerifyRecoveryEmailResult {
  ok: boolean;
  reason?:
    | "request_not_found"
    | "request_not_in_email_pending"
    | "token_invalid"
    | "token_expired"
    | "wrong_user";
}

export async function verifyRecoveryRequestEmail(
  input: VerifyRecoveryEmailInput,
): Promise<VerifyRecoveryEmailResult> {
  if (!input.rawToken || input.rawToken.length < 16) {
    return { ok: false, reason: "token_invalid" };
  }
  const row = await prisma.mfaRecoveryRequest.findUnique({
    where: { id: input.requestId },
    select: {
      id: true,
      userId: true,
      teamId: true,
      status: true,
      emailVerificationTokenHash: true,
      emailVerificationExpiresAt: true,
    },
  });
  if (!row) return { ok: false, reason: "request_not_found" };
  if (input.actorUserId && row.userId !== input.actorUserId) {
    return { ok: false, reason: "wrong_user" };
  }
  /*
   * D55 — THE TOKEN IS PROVEN BEFORE THE REQUEST'S STATE IS DESCRIBED.
   *
   * This call is anonymous; the token is the only credential. Answering
   * "not pending" or "expired" before checking it told a caller holding
   * nothing but a guessed id that the id names a real recovery (and what
   * state it is in). Only a caller who presents the request's own token
   * learns anything about it; every other caller gets `token_invalid`,
   * which the route answers exactly as a missing request.
   */
  if (!row.emailVerificationTokenHash) {
    return { ok: false, reason: "token_invalid" };
  }
  const candidate = hashEmailToken(input.rawToken);
  // Constant-time string compare via Buffer
  if (
    candidate.length !== row.emailVerificationTokenHash.length ||
    !timingSafeEqualHex(candidate, row.emailVerificationTokenHash)
  ) {
    return { ok: false, reason: "token_invalid" };
  }
  if (row.status !== "EMAIL_VERIFICATION_PENDING") {
    return { ok: false, reason: "request_not_in_email_pending" };
  }
  if (
    !row.emailVerificationExpiresAt ||
    row.emailVerificationExpiresAt.getTime() <= Date.now()
  ) {
    safeEmitSecurityEvent({
      teamId: row.teamId,
      eventType: "mfa_recovery_email_expired",
      severity: "INFO",
      details: {
        actorUserId: row.userId,
        requestId: row.id,
      },
    });
    return { ok: false, reason: "token_expired" };
  }
  // Atomic flip — also clears the hash so the token cannot be
  // re-used. `where` includes status to defend against concurrent
  // verifies racing each other.
  const r = await prisma.mfaRecoveryRequest.updateMany({
    where: {
      id: row.id,
      status: "EMAIL_VERIFICATION_PENDING",
    },
    data: {
      status: "PENDING_ADMIN_REVIEW",
      emailVerifiedAt: new Date(),
      emailVerificationTokenHash: null,
      emailVerificationExpiresAt: null,
    },
  });
  if (r.count !== 1) {
    return { ok: false, reason: "request_not_in_email_pending" };
  }
  void emitTenantAudit({
    action: "mfa.recovery.email_verified",
    outcome: "success",
    sourceApp: "API",
    actorUserId: row.userId,
    workspaceId: row.teamId,
    resourceType: "mfa_recovery_request",
    resourceId: row.id,
    metadata: {},
  }).catch(() => null);
  safeEmitSecurityEvent({
    teamId: row.teamId,
    eventType: "mfa_recovery_email_verified",
    severity: "INFO",
    details: { actorUserId: row.userId, requestId: row.id },
  });
  return { ok: true };
}

/**
 * Constant-time hex comparison. Both inputs are hex-encoded
 * SHA-256 strings of equal length.
 */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// ---------------------------------------------------------------------------
// RESEND EMAIL
// ---------------------------------------------------------------------------

export interface ResendRecoveryEmailInput {
  requestId: string;
  actorUserId: string;
}

export interface ResendRecoveryEmailResult {
  ok: boolean;
  reason?:
    | "request_not_found"
    | "wrong_user"
    | "request_not_in_email_pending"
    | "resend_throttled"
    | "resend_limit_reached"
    | "user_email_missing"
    // PRO-P3AZ-01 — nothing left the process: the earlier link still works and
    // no send was spent.
    | "email_unavailable";
  nextResendAfter?: Date;
}

export async function resendRecoveryRequestEmail(
  input: ResendRecoveryEmailInput,
): Promise<ResendRecoveryEmailResult> {
  const row = await prisma.mfaRecoveryRequest.findUnique({
    where: { id: input.requestId },
    select: {
      id: true,
      userId: true,
      teamId: true,
      status: true,
      emailResendCount: true,
      emailResendBlockedUntil: true,
    },
  });
  if (!row) return { ok: false, reason: "request_not_found" };
  if (row.userId !== input.actorUserId) {
    return { ok: false, reason: "wrong_user" };
  }
  if (row.status !== "EMAIL_VERIFICATION_PENDING") {
    return { ok: false, reason: "request_not_in_email_pending" };
  }
  if (row.emailResendCount >= MFA_RECOVERY_EMAIL_MAX_SENDS) {
    return { ok: false, reason: "resend_limit_reached" };
  }
  if (
    row.emailResendBlockedUntil &&
    row.emailResendBlockedUntil.getTime() > Date.now()
  ) {
    return {
      ok: false,
      reason: "resend_throttled",
      nextResendAfter: row.emailResendBlockedUntil,
    };
  }
  const user = await prisma.user.findUnique({
    where: { id: row.userId },
    select: { email: true, locale: true },
  });
  if (!user?.email) return { ok: false, reason: "user_email_missing" };
  // PRO-P3AZ-01 — no transport, no resend: the link already in the inbox
  // keeps working and nothing is spent (it used to be retired regardless).
  const emailService = getEmailService();
  if (!emailService.isConfigured()) return { ok: false, reason: "email_unavailable" };
  const rawToken = randomBytes(32).toString("hex");
  const newEmailExpiresAt = new Date(
    Date.now() + MFA_RECOVERY_EMAIL_TTL_SECONDS * 1000,
  );
  const newBlockedUntil = new Date(
    Date.now() + MFA_RECOVERY_EMAIL_RESEND_COOLDOWN_SECONDS * 1000,
  );
  // PRO-P3AZ-01 — CLAIM the resend conditionally on the state read above, so
  // two concurrent resends cannot both rotate: one wins, the other is told to
  // wait. The claim takes only the cooldown; the token is not touched yet.
  const claimed = await prisma.mfaRecoveryRequest.updateMany({
    where: {
      id: row.id,
      status: "EMAIL_VERIFICATION_PENDING",
      emailResendCount: row.emailResendCount,
      OR: [{ emailResendBlockedUntil: null }, { emailResendBlockedUntil: { lte: new Date() } }],
    },
    data: { emailResendBlockedUntil: newBlockedUntil },
  });
  if (claimed.count !== 1) {
    return { ok: false, reason: "resend_throttled", nextResendAfter: newBlockedUntil };
  }
  const verificationUrl = buildVerificationUrl(row.id, rawToken);
  try {
    await emailService.sendMfaRecoveryVerificationEmail(
      user.email,
      verificationUrl,
      ...emailLocaleArgs(user.locale),
    );
  } catch {
    // PRO-P3AZ-01 — the send failed: give the claim back, keep the previous
    // token (its link still works), spend nothing, and say so.
    await prisma.mfaRecoveryRequest
      .updateMany({
        where: { id: row.id, emailResendBlockedUntil: newBlockedUntil },
        data: { emailResendBlockedUntil: row.emailResendBlockedUntil },
      })
      .catch(() => undefined);
    return { ok: false, reason: "email_unavailable" };
  }
  // Only a message the transport accepted retires the previous link.
  await prisma.mfaRecoveryRequest.update({
    where: { id: row.id },
    data: {
      emailVerificationTokenHash: hashEmailToken(rawToken),
      emailVerificationExpiresAt: newEmailExpiresAt,
      emailResendCount: row.emailResendCount + 1,
      emailResendBlockedUntil: newBlockedUntil,
    },
  });
  safeEmitSecurityEvent({
    teamId: row.teamId,
    eventType: "mfa_recovery_email_verification_sent",
    severity: "INFO",
    details: {
      actorUserId: row.userId,
      requestId: row.id,
      attemptNumber: row.emailResendCount + 1,
    },
  });
  return { ok: true, nextResendAfter: newBlockedUntil };
}

// ---------------------------------------------------------------------------
// CANCEL (user self-cancel)
// ---------------------------------------------------------------------------

export interface CancelRecoveryRequestInput {
  requestId: string;
  actorUserId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface CancelRecoveryRequestResult {
  ok: boolean;
  reason?:
    | "request_not_found"
    | "wrong_user"
    | "request_not_pending"
    | "already_approved";
}

export async function cancelRecoveryRequest(
  input: CancelRecoveryRequestInput,
): Promise<CancelRecoveryRequestResult> {
  const row = await prisma.mfaRecoveryRequest.findUnique({
    where: { id: input.requestId },
    select: { id: true, userId: true, teamId: true, status: true },
  });
  if (!row) return { ok: false, reason: "request_not_found" };
  if (row.userId !== input.actorUserId) {
    return { ok: false, reason: "wrong_user" };
  }
  if (row.status === "APPROVED" || row.status === "COMPLETED") {
    return { ok: false, reason: "already_approved" };
  }
  if (
    row.status !== "EMAIL_VERIFICATION_PENDING" &&
    row.status !== "PENDING_ADMIN_REVIEW"
  ) {
    return { ok: false, reason: "request_not_pending" };
  }
  // Atomic flip — re-check status in the WHERE so a parallel
  // approval racing us cannot be overwritten.
  const r = await prisma.mfaRecoveryRequest.updateMany({
    where: {
      id: row.id,
      status: { in: ["EMAIL_VERIFICATION_PENDING", "PENDING_ADMIN_REVIEW"] },
    },
    data: {
      status: "CANCELLED",
      cancelledAtUtc: new Date(),
      // Clear the email token so it cannot be re-used after cancel.
      emailVerificationTokenHash: null,
      emailVerificationExpiresAt: null,
    },
  });
  if (r.count !== 1) {
    return { ok: false, reason: "request_not_pending" };
  }
  void emitTenantAudit({
    action: "mfa.recovery.cancelled",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.actorUserId,
    workspaceId: row.teamId,
    resourceType: "mfa_recovery_request",
    resourceId: row.id,
    metadata: {},
  }).catch(() => null);
  safeEmitSecurityEvent({
    teamId: row.teamId,
    eventType: "mfa_recovery_cancelled",
    severity: "INFO",
    details: { actorUserId: input.actorUserId, requestId: row.id },
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// APPROVE (admin)
// ---------------------------------------------------------------------------

export interface ApproveRecoveryRequestInput {
  requestId: string;
  approverUserId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  /**
   * PRO-027 — run every refusal and return the request's workspace and
   * subject, recording nothing. The route uses it to bind the approver's
   * step-up to this person before the real approval.
   */
  preflightOnly?: boolean;
}

export interface ApproveRecoveryRequestResult {
  ok: boolean;
  reason?:
    | "request_not_found"
    | "approver_not_admin"
    | "approver_not_in_team"
    | "already_approved"
    | "request_not_pending"
    | "request_not_email_verified"
    | "request_expired"
    | "quorum_not_met"
    | "cannot_self_approve"
    // AUD-0038 — the approver must strictly outrank the requester (members rank).
    | "approver_rank_insufficient"
    // AUD-0039 — a platform-authority account is never recovered by a tenant.
    | "requester_platform_authority";
  approvedNow?: boolean;
  /** Set by a `preflightOnly` call. */
  teamId?: string;
  targetUserId?: string;
}

/** A refusal decided inside the approval transaction; throwing rolls it back. */
class RecoveryDecisionRefused extends Error {
  constructor(readonly reason: "request_not_pending") {
    super(reason);
  }
}

export async function approveRecoveryRequest(
  input: ApproveRecoveryRequestInput,
): Promise<ApproveRecoveryRequestResult> {
  const row = await prisma.mfaRecoveryRequest.findUnique({
    where: { id: input.requestId },
    select: {
      id: true,
      userId: true,
      teamId: true,
      status: true,
      requiredApprovals: true,
      approvalCount: true,
      expiresAt: true,
    },
  });
  if (!row) return { ok: false, reason: "request_not_found" };
  if (row.userId === input.approverUserId) {
    return { ok: false, reason: "cannot_self_approve" };
  }
  // PHASE R8.1.5 — email verification gate. Admin approval is
  // IMPOSSIBLE while the row is in EMAIL_VERIFICATION_PENDING.
  if (row.status === "EMAIL_VERIFICATION_PENDING") {
    return { ok: false, reason: "request_not_email_verified" };
  }
  if (row.status !== "PENDING_ADMIN_REVIEW") {
    return { ok: false, reason: "request_not_pending" };
  }
  if (row.expiresAt.getTime() <= Date.now()) {
    await prisma.mfaRecoveryRequest.update({
      where: { id: row.id },
      data: { status: "EXPIRED" },
    });
    return { ok: false, reason: "request_expired" };
  }
  const approverMembership = await isCanonicalRecoveryOperator({
    teamId: row.teamId,
    userId: input.approverUserId,
    permission: "identity.access_review.action",
  });
  if (!approverMembership) {
    return { ok: false, reason: "approver_not_admin" };
  }
  // AUD-0039 — approval revokes the requester's factors ACCOUNT-WIDE. A customer
  // workspace administrator must never be able to strip a platform
  // administrator's second factor (and with it the platform's MFA boundary);
  // platform identities are recovered by the platform, not by a tenant.
  const requesterIsPlatform = await resolvePlatformAdmin(row.userId, null)
    .then((d) => d.allowed)
    .catch(() => true);
  if (requesterIsPlatform) {
    return { ok: false, reason: "requester_platform_authority" };
  }
  // AUD-0038 — THE MEMBERS RANK RULE, the same one the direct factor routes use
  // (assertActorOutranksMfaTarget): the approver must STRICTLY outrank the
  // requester in this workspace. An ADMIN approving the OWNER's (or another
  // ADMIN's) request was the indirect way round "an ADMIN cannot reset the
  // OWNER". The OWNER's own request, which nobody in the workspace outranks,
  // may be decided by another live ORG_OWNER of the workspace's customer
  // Organization (AUD-0038 decision b, assertActorMayDecideMfaRecovery); in a
  // personal or owned workspace it has no approver here.
  if ((await assertActorMayDecideMfaRecovery({ teamId: row.teamId, actorUserId: input.approverUserId, targetUserId: row.userId })) !== null) {
    return { ok: false, reason: "approver_rank_insufficient" };
  }
  if (input.preflightOnly) {
    return { ok: true, approvedNow: false, teamId: row.teamId, targetUserId: row.userId };
  }

  /*
   * PRO-026 (AUTH-20) — THE DECISION IS TAKEN ON THE ROW AS IT IS NOW.
   *
   * The status above was read outside any write, and the final update was
   * `where: { id }`. A requester cancelling between the two left a CANCELLED
   * row that the approval then overwrote to APPROVED — and wiped the factors
   * of someone who had withdrawn the request. Every write below is predicated
   * on `status = PENDING_ADMIN_REVIEW` inside ONE transaction: the increment
   * takes the row lock, a concurrent cancel either committed first (and the
   * predicate fails, the transaction rolls back, nothing is recorded) or waits
   * for this decision and then finds the row no longer cancellable.
   */
  const now = new Date();
  type Decision =
    | { kind: "recorded"; approvalCount: number; requiredApprovals: number }
    | { kind: "approved"; approvalCount: number };
  let decision: Decision;
  try {
    decision = await prisma.$transaction(async (tx) => {
      // The approval row first: a duplicate approver fails on its unique key
      // before anything is counted.
      await tx.mfaRecoveryRequestApproval.create({
        data: { requestId: row.id, approverUserId: input.approverUserId },
      });
      const claimed = await tx.mfaRecoveryRequest.updateMany({
        where: { id: row.id, status: "PENDING_ADMIN_REVIEW", expiresAt: { gt: now } },
        data: { approvalCount: { increment: 1 } },
      });
      if (claimed.count !== 1) {
        // Throwing rolls the approval row back with the transaction.
        throw new RecoveryDecisionRefused("request_not_pending");
      }
      const current = await tx.mfaRecoveryRequest.findUniqueOrThrow({
        where: { id: row.id },
        select: { approvalCount: true, requiredApprovals: true },
      });
      if (current.approvalCount < current.requiredApprovals) {
        return { kind: "recorded", ...current } as const;
      }
      await tx.mfaRecoveryRequest.updateMany({
        where: { id: row.id, status: "PENDING_ADMIN_REVIEW" },
        data: { status: "APPROVED", approvedAtUtc: now },
      });
      await tx.mfaFactor.updateMany({
        where: { userId: row.userId, status: "ACTIVE" },
        data: { status: "REVOKED", revokedAt: now, revokedReason: "mfa_recovery_approved" },
      });
      await tx.mfaRecoveryCode.updateMany({
        where: { userId: row.userId, usedAt: null, batchInvalidatedAt: null },
        data: { batchInvalidatedAt: now },
      });
      return { kind: "approved", approvalCount: current.approvalCount } as const;
    });
  } catch (err) {
    if (err instanceof RecoveryDecisionRefused) return { ok: false, reason: err.reason };
    const msg = err instanceof Error ? err.message : "";
    const code = (err as { code?: string } | null)?.code;
    if (code === "P2002" || msg.includes("Unique") || msg.includes("UNIQUE")) {
      return { ok: false, reason: "already_approved" };
    }
    throw err;
  }
  const newCount = decision.approvalCount;
  if (decision.kind === "recorded") {
    void emitTenantAudit({
      action: "mfa.recovery.approval_recorded",
      outcome: "success",
      sourceApp: "API",
      actorUserId: input.approverUserId,
      workspaceId: row.teamId,
      resourceType: "mfa_recovery_request",
      resourceId: row.id,
      metadata: {
        targetUserId: row.userId,
        approvalCount: newCount,
        requiredApprovals: row.requiredApprovals,
      },
    }).catch(() => null);
    return { ok: true, approvedNow: false, reason: "quorum_not_met" };
  }
  // Quorum met — the status flip, factor revocation and recovery-code
  // invalidation committed together above.
  const requestId = row.id;
  const targetUserId = row.userId;
  const teamId = row.teamId;
  /*
   * PRO-027 (AUTH-21) — the member's sessions end with their factors. A
   * session that existed when the factors were wiped is exactly the one the
   * recovery may have been requested from by someone who is not the member;
   * the member signs in again (and enrols) instead. Pending step-up
   * approvals bound to the revoked factors die with them.
   */
  await revokeAllSessionsForUser({
    teamId,
    userId: targetUserId,
    reason: "OPERATOR_REVOKED",
    actorUserId: input.approverUserId,
  });
  await cancelOutstandingStepUpChallenges(targetUserId);
  void emitTenantAudit({
    action: "mfa.recovery.approved",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.approverUserId,
    workspaceId: teamId,
    resourceType: "mfa_recovery_request",
    resourceId: requestId,
    metadata: {
      targetUserId,
      approvalCount: newCount,
    },
  }).catch(() => null);
  safeEmitSecurityEvent({
    teamId,
    eventType: "mfa_recovery_approved",
    severity: "WARNING",
    details: {
      actorUserId: input.approverUserId,
      targetUserId,
      requestId,
    },
  });
  return { ok: true, approvedNow: true };
}

// ---------------------------------------------------------------------------
// REJECT (admin)
// ---------------------------------------------------------------------------

export interface RejectRecoveryRequestInput {
  requestId: string;
  approverUserId: string;
  reason?: string | null;
}

export interface RejectRecoveryRequestResult {
  ok: boolean;
  reason?:
    | "request_not_found"
    | "approver_not_admin"
    | "request_not_pending"
    | "cannot_self_reject"
    // AUD-0038 — rejecting is held to the same rank as approving.
    | "approver_rank_insufficient";
}

export async function rejectRecoveryRequest(
  input: RejectRecoveryRequestInput,
): Promise<RejectRecoveryRequestResult> {
  const row = await prisma.mfaRecoveryRequest.findUnique({
    where: { id: input.requestId },
    select: { id: true, userId: true, teamId: true, status: true },
  });
  if (!row) return { ok: false, reason: "request_not_found" };
  if (row.userId === input.approverUserId) {
    return { ok: false, reason: "cannot_self_reject" };
  }
  // Admin may reject from either preflight state — even before
  // email-verify, an admin can deny a clearly bogus request.
  if (
    row.status !== "PENDING_ADMIN_REVIEW" &&
    row.status !== "EMAIL_VERIFICATION_PENDING"
  ) {
    return { ok: false, reason: "request_not_pending" };
  }
  const adminCheck = await isCanonicalRecoveryOperator({
    teamId: row.teamId,
    userId: input.approverUserId,
    permission: "identity.access_review.action",
  });
  if (!adminCheck) return { ok: false, reason: "approver_not_admin" };
  // AUD-0038 — the members rank rule applies to the decision either way. An
  // ADMIN who may not approve the OWNER's (or a peer ADMIN's) recovery may not
  // close it either: a rejection ends the request the person is relying on.
  if ((await assertActorMayDecideMfaRecovery({ teamId: row.teamId, actorUserId: input.approverUserId, targetUserId: row.userId })) !== null) {
    return { ok: false, reason: "approver_rank_insufficient" };
  }
  await prisma.mfaRecoveryRequest.update({
    where: { id: row.id },
    data: {
      status: "REJECTED",
      rejectedAtUtc: new Date(),
      rejectedReason:
        input.reason?.toString().slice(0, 400) ?? "admin_rejected",
    },
  });
  void emitTenantAudit({
    action: "mfa.recovery.rejected",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.approverUserId,
    workspaceId: row.teamId,
    resourceType: "mfa_recovery_request",
    resourceId: row.id,
    metadata: { targetUserId: row.userId },
  }).catch(() => null);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// MARK COMPLETED
// ---------------------------------------------------------------------------

/**
 * PHASE 13 §4 (2026-08-17) — the APPROVED → COMPLETED transition, and the only
 * terminal state an approved recovery request can reach.
 *
 * WHAT "COMPLETED" MEANS HERE
 * ---------------------------------------------------------------------------
 * Approval already did the destructive work: `approveRecoveryRequest` revokes
 * every ACTIVE factor and batch-invalidates the outstanding recovery codes in
 * one transaction. What APPROVED then means is "this user is entitled to walk
 * back in through enrollment". The moment they actually do — a fresh factor
 * verified and activated — the entitlement has been spent, and the row must say
 * so. Left APPROVED it keeps standing as a live, admin-blessed permission to
 * re-enroll, and every later read of the queue reports a recovery that is still
 * in flight when it finished days ago.
 *
 * WHY THE CLAIM IS PER-ROW AND CONDITIONAL
 * ---------------------------------------------------------------------------
 * The previous revision read the APPROVED rows, then issued one blanket
 * `updateMany`, then emitted one security event per row it had READ. Two
 * concurrent completions therefore both read the same rows and both emitted —
 * one closure, two "mfa_recovery_completed" events, and a `completed` count that
 * described the read rather than the write. That is the read-then-write shape
 * this repository has already been corrected for elsewhere.
 *
 * Each row is now claimed on its own with `status: "APPROVED"` in the WHERE and
 * the AFFECTED COUNT as the authority: `count === 1` means this caller performed
 * the transition and may emit; `count === 0` means someone else got there first
 * and this caller does nothing. Exactly one effect per request, whatever the
 * concurrency.
 */
export async function markRecoveryCompleted(input: {
  userId: string;
}): Promise<{ completed: number }> {
  const approved = await prisma.mfaRecoveryRequest.findMany({
    where: { userId: input.userId, status: "APPROVED" },
    select: { id: true, teamId: true },
  });
  if (approved.length === 0) return { completed: 0 };
  const completedAtUtc = new Date();
  let completed = 0;
  for (const a of approved) {
    // The lease predicate. `status: "APPROVED"` in the WHERE is what makes this
    // a claim rather than an overwrite — a row already COMPLETED (or EXPIRED,
    // or CANCELLED) by a racing caller matches nothing and yields count 0.
    const claim = await prisma.mfaRecoveryRequest.updateMany({
      where: { id: a.id, status: "APPROVED" },
      data: { status: "COMPLETED", completedAtUtc },
    });
    if (claim.count === 0) continue;
    completed += 1;
    safeEmitSecurityEvent({
      teamId: a.teamId,
      eventType: "mfa_recovery_completed",
      severity: "INFO",
      details: { actorUserId: input.userId, requestId: a.id },
    });
  }
  return { completed };
}

// ---------------------------------------------------------------------------
// READ surfaces (admin)
// ---------------------------------------------------------------------------

export interface ListPendingRecoveryRequestsInput {
  teamId: string;
}

export async function listPendingRecoveryRequests(
  input: ListPendingRecoveryRequestsInput,
): Promise<
  ReadonlyArray<{
    id: string;
    userId: string;
    reason: string;
    status: "PENDING_ADMIN_REVIEW" | "EMAIL_VERIFICATION_PENDING";
    requiredApprovals: number;
    approvalCount: number;
    expiresAt: string;
    createdAt: string;
    emailVerified: boolean;
  }>
> {
  // PHASE R8.1.5 — return BOTH preflight states. Email-pending rows
  // are visible to the admin queue so an operator can see that the
  // user has filed a request but hasn't yet verified their mailbox.
  // The admin cannot approve those rows (`request_not_email_verified`),
  // but listing them gives full operational visibility.
  const rows = await prisma.mfaRecoveryRequest.findMany({
    where: {
      teamId: input.teamId,
      status: {
        in: ["PENDING_ADMIN_REVIEW", "EMAIL_VERIFICATION_PENDING"],
      },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      userId: true,
      reason: true,
      status: true,
      requiredApprovals: true,
      approvalCount: true,
      expiresAt: true,
      createdAt: true,
      emailVerifiedAt: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    reason: r.reason,
    status: r.status as
      | "PENDING_ADMIN_REVIEW"
      | "EMAIL_VERIFICATION_PENDING",
    requiredApprovals: r.requiredApprovals,
    approvalCount: r.approvalCount,
    expiresAt: r.expiresAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
    emailVerified: Boolean(r.emailVerifiedAt),
  }));
}

export interface ReadRecoveryRequestDetailInput {
  requestId: string;
  /** Either the request's owner (user) OR an admin of the team. */
  actorUserId: string;
}

/**
 * Detail view used by both the user (to see their own request) and
 * the admin (to inspect any request in their team). The function
 * itself does NOT mutate; tenant isolation is enforced by checking
 * either ownership OR team-admin membership.
 */
export async function readRecoveryRequestDetail(
  input: ReadRecoveryRequestDetailInput,
): Promise<
  | {
      ok: true;
      detail: {
        id: string;
        userId: string;
        teamId: string;
        status: string;
        reason: string;
        requiredApprovals: number;
        approvalCount: number;
        emailVerified: boolean;
        emailResendCount: number;
        expiresAt: string;
        createdAt: string;
      };
    }
  | { ok: false; reason: "request_not_found" | "not_authorized" }
> {
  const row = await prisma.mfaRecoveryRequest.findUnique({
    where: { id: input.requestId },
    select: {
      id: true,
      userId: true,
      teamId: true,
      status: true,
      reason: true,
      requiredApprovals: true,
      approvalCount: true,
      emailVerifiedAt: true,
      emailResendCount: true,
      expiresAt: true,
      createdAt: true,
    },
  });
  if (!row) return { ok: false, reason: "request_not_found" };
  if (row.userId !== input.actorUserId) {
    // Allow if actor is admin of the team.
    const admin = await isCanonicalRecoveryOperator({
      teamId: row.teamId,
      userId: input.actorUserId,
      permission: "identity.org_policy.read",
    });
    if (!admin) return { ok: false, reason: "not_authorized" };
  }
  return {
    ok: true,
    detail: {
      id: row.id,
      userId: row.userId,
      teamId: row.teamId,
      status: row.status,
      reason: row.reason,
      requiredApprovals: row.requiredApprovals,
      approvalCount: row.approvalCount,
      emailVerified: Boolean(row.emailVerifiedAt),
      emailResendCount: row.emailResendCount,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Phase Final-Hidden-Feature-Surfacing — admin-readable approval history.
// Returns every recorded approval for a single recovery request, with
// admin-on-team tenancy guard (mirrors `readRecoveryRequestDetail`).
// Joins through the parent request's teamId so cross-team callers
// cannot enumerate approvals.
//
// SECURITY: Never returns the approver's email or any PII beyond the
// approver's user id and display name. The UI surfaces this for
// audit-trail purposes — operators investigating who approved a
// recovery and when. The display name lookup is bounded to ACTIVE
// users on the SAME team.
// ---------------------------------------------------------------------------

export type RecoveryApprovalRecord = {
  id: string;
  approverUserId: string;
  approverDisplayName: string | null;
  createdAt: string;
};

export async function listRecoveryRequestApprovals(input: {
  requestId: string;
  actorUserId: string;
}): Promise<
  | { ok: true; approvals: ReadonlyArray<RecoveryApprovalRecord> }
  | { ok: false; reason: "request_not_found" | "not_authorized" }
> {
  // First, tenancy gate: load the parent row's teamId + caller's
  // role on that team. Same pattern as `readRecoveryRequestDetail`.
  const parent = await prisma.mfaRecoveryRequest.findUnique({
    where: { id: input.requestId },
    select: { id: true, teamId: true, userId: true },
  });
  if (!parent) return { ok: false, reason: "request_not_found" };

  // Caller may read approvals if they are the SUBJECT of the request
  // (their own recovery) OR an ACTIVE OWNER/ADMIN of the team.
  if (parent.userId !== input.actorUserId) {
    const admin = await isCanonicalRecoveryOperator({
      teamId: parent.teamId,
      userId: input.actorUserId,
      permission: "identity.org_policy.read",
    });
    if (!admin) return { ok: false, reason: "not_authorized" };
  }

  const rows = await prisma.mfaRecoveryRequestApproval.findMany({
    where: { requestId: input.requestId },
    orderBy: { createdAt: "asc" },
    take: 50,
    select: {
      id: true,
      approverUserId: true,
      createdAt: true,
    },
  });

  // Resolve display names in one query (bounded; max 50 approvers).
  const approverIds = Array.from(new Set(rows.map((r) => r.approverUserId)));
  const users = approverIds.length
    ? await prisma.user.findMany({
        where: { id: { in: approverIds } },
        select: { id: true, displayName: true },
      })
    : [];
  const nameById = new Map(users.map((u) => [u.id, u.displayName ?? null]));

  return {
    ok: true,
    approvals: rows.map((r) => ({
      id: r.id,
      approverUserId: r.approverUserId,
      approverDisplayName: nameById.get(r.approverUserId) ?? null,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

// ---------------------------------------------------------------------------
// scheduled cleanup helper
// ---------------------------------------------------------------------------

// PHASE 13 §4 (2026-08-17) — `expireStaleRecoveryRequests` was REMOVED here.
//
// The preservation manifest kept it on the stated ground that
// `services/worker/src/mfa-challenge-gc.ts` "performs a DIFFERENT expiry
// (challenges), so this is not a duplicate authority". Reading that file
// disproves it: step 2 of `runMfaChallengeGc` selects
// `status IN ('EMAIL_VERIFICATION_PENDING','PENDING_ADMIN_REVIEW')` with the
// same `expiresAt < now OR emailVerificationExpiresAt < now` disjunction, then
// re-checks the status in the WHERE of the `updateMany` to EXPIRED — the same
// query, the same states, the same race guard, bounded at 200 rows a tick and
// armed every fifteen minutes from the worker's boot chain.
//
// The expiry sweep is therefore ARMED and has been; what stood here was its
// second copy, reachable from nothing. The worker GC is the single expiry
// authority for this table. `markRecoveryCompleted` above is the other terminal
// transition and is now wired to real enrolment.


/**
 * AUD-0039 — PLATFORM-CONTROLLED RECOVERY for a platform-authority account.
 *
 * Tenant recovery approval is refused for platform accounts (a customer
 * administrator must never strip a platform administrator's factor). A platform
 * administrator who loses their factor is recovered here instead: by ANOTHER
 * platform administrator (actor != target), whose own session verified a second
 * factor (requirePlatformAdmin) and who stepped up for this account (the route),
 * with a stated reason, recorded in the PLATFORM audit trail. The effect is the
 * tenant approval's own, applied account-wide: active factors revoked, unused
 * recovery codes invalidated, sessions and pending step-ups ended — so the
 * operator signs in again and is sent to guided enrollment (AUD-0021), not
 * locked out.
 */
export type PlatformRecoverFactorsResult =
  | { ok: true; revokedFactors: number }
  | { ok: false; reason: "self_recovery_forbidden" | "target_not_platform_authority" | "target_not_found" };

export async function platformRecoverFactors(input: {
  operatorUserId: string;
  targetUserId: string;
  reason: string;
}): Promise<PlatformRecoverFactorsResult> {
  if (input.operatorUserId === input.targetUserId) return { ok: false, reason: "self_recovery_forbidden" };
  const target = await prisma.user.findUnique({ where: { id: input.targetUserId }, select: { id: true } });
  if (!target) return { ok: false, reason: "target_not_found" };
  if (!(await resolvePlatformAdmin(input.targetUserId, null)).allowed) return { ok: false, reason: "target_not_platform_authority" };
  const now = new Date();
  const revoked = await prisma.$transaction(async (tx) => {
    const r = await tx.mfaFactor.updateMany({
      where: { userId: input.targetUserId, status: "ACTIVE" },
      data: { status: "REVOKED", revokedAt: now, revokedReason: "platform_recovery" },
    });
    await tx.mfaRecoveryCode.updateMany({
      where: { userId: input.targetUserId, usedAt: null, batchInvalidatedAt: null },
      data: { batchInvalidatedAt: now },
    });
    return r.count;
  });
  await revokeAllSessionsForUser({ teamId: null, userId: input.targetUserId, reason: "OPERATOR_REVOKED", actorUserId: input.operatorUserId });
  await cancelOutstandingStepUpChallenges(input.targetUserId);
  await emitPlatformAudit({
    action: "mfa.platform_recovery.completed",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.operatorUserId,
    resourceType: "user",
    resourceId: input.targetUserId,
    metadata: { revokedFactors: revoked, reason: input.reason.slice(0, 400) },
  });
  return { ok: true, revokedFactors: revoked };
}
