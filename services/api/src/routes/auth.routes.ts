import { emailLocaleArgs, emailLocaleFields } from "../services/customer-email-locale.js";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { isProovraProductionRequest, sessionCookieClearDomains } from "../http/cors-origin-policy.js";
import { z } from "zod";

import {
  exchangeAppleCodeForIdToken,
  exchangeGoogleCodeForIdToken,
  upsertUserWithEmailLinkOutcome,
  verifyAppleIdToken,
  verifyGoogleIdToken,
} from "../services/auth.service.js";
import { bindIdTokenToAttempt } from "../services/auth/social-sign-in-nonce.service.js";
import { parseRegistrationChannel, type RegistrationChannel } from "../services/identity/registration-channel.js";
import { noteAdmittedInteractiveSignIn } from "../services/identity/interactive-sign-in-recording.js";
import { isAccountClosed } from "../services/identity/account-closed.js";
import { EXISTING_ACCOUNT_SIGN_IN_REQUIRED } from "../services/identity/account-address-holder.js";

import {
  registerWithEmailPassword,
  loginWithEmailPassword,
  createPasswordResetTokenForEmail,
  resetPasswordWithToken,
  isEmailAvailableForRegistration,
  EmailAlreadyExistsError,
  WeakPasswordError,
} from "../services/email-password-auth.service.js";
import {
  dispatchVerificationEmail,
  EmailVerifyBody,
  passwordProofRefusal,
  processResendVerification,
  EMAIL_VERIFICATION_RESEND_RETRY_AFTER_SEC,
  verificationReturnPath,
  confirmVerificationToken,
} from "../services/email-verification.service.js";

import { getEmailService } from "../services/email.service.js";
import { getSecret } from "../config/runtime-secrets.js";
import { requireAuth, resolveSessionCredential } from "../middleware/auth.js";
import { toAuthUserProjection } from "../http/auth-user-projection.js";
import { prisma } from "../db.js";
import {
  resolveSupportedProvenance,
  signJwt,
  verifyJwt,
  signMfaPendingToken,
  verifyMfaPendingTokenSignature,
  MFA_PENDING_TTL_SECONDS,
} from "../services/jwt.js";
import type { AuthProvenanceMethod, SupportedAuthProvenance } from "../services/jwt.js";
import { getAuthUserId } from "../auth.js";
import { emitPlatformAudit } from "../services/audit/tenant-audit.service.js";
import { writeAnalyticsEvent } from "../services/analytics-event.service.js";
import {
  verifyActiveTotp,
  consumeRecoveryCode,
  createMfaPendingChallenge,
  consumeMfaPendingChallenge,
  recordPendingChallengeFailure,
  claimLoginChallengeAttempt,
  MfaLoginTemporarilyLockedError,
  readMfaStatus,
  loadOpenLoginChallenge,
  loadOpenLoginChallengeByHandoff,
  armLoginPasskey,
  armLoginContactCode,
  markLoginPasskeyVerifiedByHandoff,
  hashLoginPasskeyHandoffToken,
} from "../services/security/mfa.service.js";
import {
  buildPasskeyAssertionOptions,
  userHasActivePasskey,
  verifyPasskeyAssertion,
} from "../services/identity-security/step-up-passkey.js";
import {
  resolveActiveContactFactor,
  resolveStepUpDestination,
} from "../services/security/verified-contact-factor.service.js";
import {
  VerificationError,
  checkVerification,
  startVerification,
} from "../services/communications/verification.service.js";
import { getMessagingProvider } from "../services/communications/provider-registry.js";
import { createHash, randomBytes } from "node:crypto";
import { safeEmitSecurityEvent } from "../services/security/security-event.service.js";
import { resolveLoginMfaEnforcement } from "../services/security/login-mfa-enforcement.service.js";
// PHASE 13 §1.4 — the canonical trusted-client-IP binding; see `readClientIp`.
import { trustedClientIpKey } from "../middleware/client-ip.js";
import { detectAndScoreSession } from "../services/access-control/suspicious-session.service.js";
import {
  completeSsoSession,
  type SsoSessionCompletion,
} from "../services/identity/sso-session-completion.service.js";
import { enforceRateLimit, clearAllRateLimitBuckets } from "../services/rate-limit.js";
import { assertLimiterAvailable, isLimiterUnavailable, replyLimiterUnavailable } from "../http/limiter-unavailable.js";
// Phase 2.7Z+ — E2E auth rate-limit bypass (env-gated, production-safe).
// See services/api/src/services/auth-test-bypass.ts for the three
// layers of defense and the operational rules.
// Phase 2.5 — record the AuthenticatedSession row for non-SAML/SSO
// login paths so the user-facing `/v1/users/me/sessions` list is not
// empty for email-password users (Phase 2.4 finding).
import {
  endOwnSession,
  recordAuthenticatedSession,
  requestDeviceIdHash,
} from "../services/access-control/session-inventory.service.js";
// PHASE 11 — canonical internal URL builder (destination-URL construction
// only; this file's identity/session/MFA logic is untouched).
import { absoluteInternalUrl, internalNavPath } from "@proovra/shared";
import {
  hashSessionId,
  revokeAllSessionsForUser,
  emitAllSessionsRevokedEvent,
  revokeSession,
} from "../services/identity-security/session-revocation.service.js";
import { cancelOutstandingStepUpChallenges } from "../services/identity-security/step-up.service.js";
import { MFA_ENROLLMENT_SCOPE, isRestrictedScope } from "../services/auth/extension-scope.js";
import {
  clearMfaEnrollmentCookie,
  enrolledFactorIdOf,
  MFA_ENROLLMENT_TTL_SECONDS,
  setMfaEnrollmentCookie,
  signMfaEnrollmentToken,
} from "../services/auth/mfa-enrollment-session.js";
import { bump } from "../services/ops/metrics.service.js";
import { holdResponseForAudit, installAuditResponseHold } from "../services/audit/detached-audit-tracker.js";

// Phase E10.1 — DEF-037 closure. Per-IP rate limits on the public,
// unauthenticated email login and password-reset-request surfaces.
// Bucket sizes are deliberately tight to defeat credential stuffing
// while still tolerating normal user retries (typo → retry within the
// minute).
const AUTH_LOGIN_RATE_LIMIT_PER_IP_PER_MIN = 10;
const AUTH_PASSWORD_RESET_RATE_LIMIT_PER_IP_PER_MIN = 5;
const AUTH_RATE_LIMIT_WINDOW_SEC = 60;
// Email-register + availability are unauthenticated public surfaces.
// Both can be scripted to flood the user table (register) or scrape
// existence (availability). Tight buckets; legitimate humans are
// already nowhere near these counts.
const AUTH_REGISTER_RATE_LIMIT_PER_IP_PER_MIN = 5;
const AUTH_EMAIL_AVAILABILITY_RATE_LIMIT_PER_IP_PER_MIN = 30;
// EV4 — verification + resend per-IP buckets. The per-email
// cooldown (60 s) lives in email-verification.service.ts so the
// route stays thin.
const AUTH_EMAIL_VERIFY_RATE_LIMIT_PER_IP_PER_MIN = 10;
const AUTH_EMAIL_RESEND_RATE_LIMIT_PER_IP_PER_MIN = 3;

/**
 * PHASE 13 §1.4 — the sixth copy of the client-IP decision, on the surface
 * where getting it wrong matters most.
 *
 * This keyed every public auth limiter — registration, LOGIN, password-reset
 * request, email verification and resend — on `req.ip`. That reads as the
 * caller's address and is one on a deployment with no proxy declared. It is
 * NOT one when `API_TRUST_PROXY` is set, which is what every deployment behind
 * a load balancer sets: Fastify then DERIVES `req.ip` from `X-Forwarded-For`,
 * taking the leftmost entry, which the caller supplies.
 *
 * Measured on a trusting instance:
 *
 *     X-Forwarded-For: 10.0.0.1, 192.168.1.5, 127.0.0.1
 *     req.ip → "10.0.0.1"   (the caller's own bytes, not the peer)
 *
 * So on production the per-IP bound on LOGIN and on PASSWORD-RESET REQUEST was
 * defeated by rotating one header — the same defect PHASE1-002 and PHASE1-003
 * recorded on the public intake surfaces, on a surface where the bound is
 * brute-force protection rather than spam control.
 *
 * `trustedClientIpKey` is the canonical binding those two rows converged on.
 * Using it here means this file no longer decides who the caller is; it asks
 * the one authority that does, and inherits its private-hop skipping, its
 * CF-Connecting-IP precedence, and its socket fallback.
 */
function readClientIp(req: FastifyRequest): string {
  return trustedClientIpKey(req).slice(0, 200);
}

/**
 * F-01 — A LIMITER REFUSAL IS LOGGED, NOT APPENDED TO THE AUDIT CHAIN.
 *
 * Every audit row takes the platform-wide hash-chain lock, so a flood of
 * refused requests turned into a queue of serialized transactions holding pool
 * connections — the refusal cost as much as the work it refused. A refusal is
 * an operational signal: it goes to the request log (the Public Verify gate's
 * `refuse()` pattern). Real outcomes — success, wrong credentials, denials
 * after authentication — are still audited.
 */
function logAuthRateLimited(
  req: FastifyRequest,
  action: string,
  resetAtMs: number,
  extra: Record<string, unknown> = {},
): void {
  req.log.warn(
    {
      action,
      remaining: 0,
      resetAtMs,
      retryAfterSec: Math.max(1, Math.ceil((resetAtMs - Date.now()) / 1000)),
      ...extra,
    },
    "auth.rate_limited",
  );
}

/**
 * B-09 — WHEN THE LIMITER ITSELF COULD NOT DECIDE.
 *
 * Every public auth bucket is `bound: "global"`: with Redis configured and
 * unreachable it refuses rather than count in one replica's memory (the stated
 * fail-closed policy, services/rate-limit.ts). That refusal is still a 429
 * RATE_LIMITED with Retry-After — clients back off the same way and the answer
 * is the same for every address — but it no longer tells a person who made one
 * attempt that they made too many: the message says the service is briefly
 * unavailable and `details.reason` is `limiter_unavailable`.
 */
function rateLimitedBody(store: string | undefined, busyMessage: string) {
  return store === "unavailable"
    ? {
        error: {
          code: "RATE_LIMITED",
          message: "This is temporarily unavailable. Try again in a minute.",
          details: { reason: "limiter_unavailable" },
          timestamp: new Date().toISOString(),
        },
      }
    : { error: { code: "RATE_LIMITED", message: busyMessage, timestamp: new Date().toISOString() } };
}

// Shared 429 reply — every public auth route returns this exact
// shape on rate-limit hits. Single helper keeps the file small.
function replyRateLimited(reply: FastifyReply, resetAtMs: number, store?: string) {
  return reply
    .code(429)
    .header("Retry-After", String(Math.max(1, Math.ceil((resetAtMs - Date.now()) / 1000))))
    .send(rateLimitedBody(store, "Too many requests. Try again shortly."));
}

/**
 * B-21 — the per-account sign-in budget: attempts per normalised identifier per
 * window, across every address. Ten in five minutes is far above a person
 * retyping a password and far below a stuffing run; the window is short so a
 * deliberate lock-out of someone else's address lasts minutes, and password
 * reset, Google, Apple and SSO stay open meanwhile.
 */
const AUTH_LOGIN_RATE_LIMIT_PER_ACCOUNT = 10;
const AUTH_LOGIN_ACCOUNT_WINDOW_SEC = 300;

/** The identifier as typed, normalised and hashed — an address never becomes a Redis key. */
function loginAccountKey(email: string): string {
  return createHash("sha256").update(`login:${email.trim().toLowerCase()}`, "utf8").digest("hex").slice(0, 32);
}

/** One 429 for every sign-in refusal (per address or per account, known or unknown account). */
function replyLoginRateLimited(reply: FastifyReply, rl: { resetAtMs: number; store?: string }) {
  const retryAfterSec = Math.max(1, Math.ceil((rl.resetAtMs - Date.now()) / 1000));
  return reply
    .code(429)
    .header("Retry-After", String(retryAfterSec))
    .send(
      rateLimitedBody(
        rl.store,
        retryAfterSec <= 60
          ? "Too many sign-in attempts. Wait a minute and try again."
          : "Too many sign-in attempts. Wait a few minutes and try again.",
      ),
    );
}

// Phase 2.5 — session inventory recording helpers.
//
// These helpers mirror the SAML / SSO route helpers (saml-auth.routes.ts:89-103)
// so the AuthenticatedSession `ipPreview` + `uaPreview` shapes stay
// consistent across login providers. They are display-only previews,
// NEVER raw IP / UA.
function authIpPreview(req: FastifyRequest): string | null {
  const ip = req.ip ?? "";
  if (!ip) return null;
  if (ip.includes(".")) {
    const parts = ip.split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.•••`;
  }
  return ip.slice(0, 10) + "…";
}

function authUaPreview(req: FastifyRequest): string | null {
  const raw = req.headers["user-agent"];
  if (typeof raw !== "string") return null;
  return raw.trim().slice(0, 120);
}

/**
 * Phase 2.5 — record an AuthenticatedSession row after signing a
 * non-SAML/SSO JWT.
 *
 * Pre-Phase-2.5 the email-password login path called `signJwt()`
 * directly and skipped the session-inventory write. This meant
 * `GET /v1/users/me/sessions` returned `[]` for those users
 * (Phase 2.4 finding). B1-F-008 (free-audit 0ea0): the recording is no
 * longer best-effort — a sign-in whose row cannot be written issues no
 * session (`recordSessionOrRefuse`).
 *
 * `signJwt()` already mints a random `sid` internally; we extract it
 * by base64-decoding the resulting token payload. This avoids any
 * change to signJwt's signature and keeps every existing caller's
 * behavior identical for the token value.
 *
 * `teamId` is NULL for fresh email-password tokens — the
 * AuthenticatedSession schema permits null teamId rows (workspace-less
 * sessions). The user-facing sessions endpoint already handles that
 * case (Phase 2.4).
 */
async function recordSessionFromSignedToken(
  req: FastifyRequest,
  user: { id: string; currentWorkspaceId?: string | null },
  token: string,
  /**
   * 2026-10-28 — for a session completing an SSO sign-in through the MFA step:
   * the IdP-asserted context and authentication instant carried (signed) in
   * the pending token. Absent for every other login.
   */
  idp?: { authnContext: string | null; authAt: Date | null },
  /** IDENT-011 — an SSO session belongs to its connection's workspace. */
  teamId?: string,
): Promise<{ sessionId: string; sid: string } | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payloadJson = Buffer.from(parts[1] ?? "", "base64url").toString(
      "utf8",
    );
    const payload = JSON.parse(payloadJson) as {
      sid?: string;
      iat?: number;
      exp?: number;
      authMethod?: string;
      ssoConnId?: string;
    };
    if (
      typeof payload.sid !== "string" ||
      typeof payload.iat !== "number" ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }
    // The token was signed by this process a moment ago, so its provenance
    // claims are the server-verified ceremony — recorded as such.
    const authMethod = typeof payload.authMethod === "string" ? payload.authMethod : null;
    const isSso = authMethod === "SAML" || authMethod === "OIDC";
    const session = await recordAuthenticatedSession({
      userId: user.id,
      teamId: teamId ?? user.currentWorkspaceId ?? null,
      sid: payload.sid,
      iat: payload.iat,
      exp: payload.exp,
      ipPreview: authIpPreview(req),
      uaPreview: authUaPreview(req),
      // The same device fingerprint every sign-in records, so the score below
      // compares a real device rather than reading every password session as
      // an unknown one.
      deviceIdHash: requestDeviceIdHash(req.headers),
      authMethod,
      ...(isSso && typeof payload.ssoConnId === "string"
        ? {
            ssoConnectionId: payload.ssoConnId,
            authnContext: idp?.authnContext ?? null,
            idpAuthAtUtc: idp?.authAt ?? null,
          }
        : {}),
    });
    // IDENT-019 — scored like an SSO session, which scores in its completion, so
    // a password or social session does not read as LOW only because nobody
    // looked. A session with no workspace yet has nothing to compare against.
    const scoreTeamId = teamId ?? user.currentWorkspaceId ?? null;
    if (!isSso && scoreTeamId) {
      await detectAndScoreSession({ teamId: scoreTeamId, sessionId: session.id, lookup: "issuance" }).catch(() => null);
    }
    return { sessionId: session.id, sid: payload.sid };
  } catch {
    // The caller decides: every interactive sign-in refuses (B1-F-008,
    // `recordSessionOrRefuse`); the SSO-through-MFA completion refuses too.
    return null;
  }
}

/**
 * B1-F-008 (free-audit 0ea0) — NO SESSION WITHOUT ITS INVENTORY ROW.
 *
 * The inventory is the revocation index for self-service: "Sign out other
 * devices", a password change and the session list all act on its rows. A
 * token whose row failed to write was accepted by `requireAuth` (a missing
 * row is not refused) yet invisible to every one of those controls — a
 * session the person could neither see nor end, surviving until a password
 * reset or closure. Writing the row is therefore part of signing in: when it
 * fails, nothing is issued (no token, no cookie) and the person is told to
 * try again — the 503 SECURITY_CONTEXT_UNAVAILABLE the MFA gate gives for an
 * unknown security context, and the shape the extension token route already
 * uses for the same failure.
 *
 * Returns null after sending the refusal; otherwise the admitted session row's
 * id, which is what `noteAdmittedInteractiveSignIn` (PRA-A-04) needs — so a
 * success can only be recorded for a session that exists.
 */
async function recordSessionOrRefuse(
  req: FastifyRequest,
  reply: FastifyReply,
  user: { id: string; currentWorkspaceId?: string | null },
  token: string,
): Promise<{ sessionId: string } | null> {
  const session = await recordSessionFromSignedToken(req, user, token);
  if (session) return { sessionId: session.sessionId };
  req.log.error({ requestId: req.id, userId: user.id }, "auth.session_inventory_unavailable");
  await reply.code(503).send({
    error: {
      code: "SECURITY_CONTEXT_UNAVAILABLE",
      message: "We could not finish signing you in. Nothing was signed in. Try again in a moment.",
      requestId: req.id,
    },
  });
  return null;
}

/**
 * IDENT-011 — an SSO sign-in finishing through a second factor gets what one
 * finishing without it gets: its connection's workspace, managed provisioning,
 * and the Organization context under its session limit. Unlike the inventory of
 * an ordinary login, this one cannot be best effort: with no row there is no
 * context, so the sign-in does not finish.
 */
async function recordSsoSessionThroughMfa(
  req: FastifyRequest,
  user: { id: string; currentWorkspaceId?: string | null },
  token: string,
  sso: { authMethod: "SAML" | "OIDC"; ssoConnId: string },
  idp?: { authnContext: string | null; authAt: Date | null },
): Promise<{ allowed: true; sessionId: string } | Extract<SsoSessionCompletion, { allowed: false }>> {
  const conn = await prisma.ssoConnection.findUnique({
    where: { id: sso.ssoConnId },
    select: { id: true, teamId: true },
  });
  if (!conn) return { allowed: false, reason: "sso_connection_unavailable" };
  const session = await recordSessionFromSignedToken(req, user, token, idp, conn.teamId);
  if (!session) return { allowed: false, reason: "session_unavailable" };
  // PRA-A-04 — the admitted row's id travels with the decision; a refusal has
  // already deleted the row inside completeSsoSession.
  const completion = await completeSsoSession(
    {
      userId: user.id,
      teamId: conn.teamId,
      ssoConnectionId: conn.id,
      source: sso.authMethod,
      sessionId: session.sessionId,
      sid: session.sid,
    },
    prisma,
  );
  return completion.allowed ? { allowed: true, sessionId: session.sessionId } : completion;
}

// OA-02 — `clientChannel` (web | native | extension) is optional, client-
// reported attribution of where an account is being CREATED. It is typed
// `unknown` on purpose: a missing or malformed value reads as "unknown" and
// never refuses a sign-in, and nothing below authorizes anything with it.
const TokenBody = z.object({
  idToken: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  code: z.string().min(1).optional(),
  clientChannel: z.unknown().optional(),
});

const AppleBody = z.object({
  idToken: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  code: z.string().min(1).optional(),
  clientChannel: z.unknown().optional(),
});

// The password FLOOR is the account password policy, enforced once in the
// service (isPasswordPolicyCompliant → `weak_new_password`); a second, lower
// floor here only produced a different error shape for the same refusal.
const EmailRegisterBody = z.object({
  locale: z.enum(["en", "de"]).optional(),
  email: z.string().email(),
  password: z.string().min(1).max(1024),
  displayName: z.string().min(1).optional(),
  // F-26f — the in-app path the sign-up was heading to; validated by
  // verificationReturnPath and carried in the emailed link only.
  next: z.string().max(2048).optional(),
  // OA-02 — see TokenBody.
  clientChannel: z.unknown().optional(),
});

const EmailLoginBody = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const PasswordResetRequestBody = z.object({
  email: z.string().email(),
});

const PasswordResetConfirmBody = z.object({
  token: z.string().min(10),
  newPassword: z.string().min(1).max(1024),
});

// PHASE R8.1.2 — login-time MFA verify body. Exactly one of `code`
// (TOTP) or `recoveryCode` must be present. The shared verification
// orchestrator (services/security/mfa.service) owns the actual
// cryptographic check — this route is a thin login-flow adapter so
// step-up and login share the same verification path.
const LoginMfaVerifyBody = z
  .object({
    mfaPendingToken: z.string().min(20),
    code: z.string().trim().min(6).max(10).optional(),
    recoveryCode: z.string().trim().min(10).max(20).optional(),
    // AUTH-LOCKOUT-NONTOTP — the person's own passkey (a WebAuthn assertion
    // over the challenge /v1/auth/mfa/methods armed), a code sent to their
    // enrolled phone by /v1/auth/mfa/send-code, or "the system browser proved
    // my passkey" from the mobile app's handoff.
    passkeyAssertion: z.record(z.string(), z.unknown()).optional(),
    contactCode: z.string().trim().regex(/^[0-9]{4,10}$/).optional(),
    passkeyHandoff: z.literal(true).optional(),
  })
  .refine(
    (v) =>
      [v.code, v.recoveryCode, v.passkeyAssertion, v.contactCode, v.passkeyHandoff].filter(
        (x) => x !== undefined && x !== "",
      ).length === 1,
    "exactly_one_second_factor",
  );

/** Where the mobile app's system browser proves a passkey for a sign-in. */
function loginPasskeyHandoffUrl(token: string): string {
  const base = (process.env.APP_BASE_URL?.trim() || "https://app.proovra.com").replace(/\/+$/, "");
  return `${base}/auth/mfa-passkey#token=${encodeURIComponent(token)}&return=app`;
}

type SignInMethod = "PASSKEY" | "TOTP" | "SMS" | "WHATSAPP" | "RECOVERY_CODE";

// PHASE R8.1.2 — process-local rate limiter for the MFA verify route.
// Identical bounds to `mfa.routes.ts` so the two surfaces behave
// uniformly. Keyed by userId (NOT by IP) because the pending token
// already binds to a specific user; an attacker spraying many user
// ids against the endpoint would still need a valid pending token
// per user.
const LOGIN_MFA_ATTEMPT_WINDOW_MS = 60_000;
const LOGIN_MFA_ATTEMPT_MAX = 5;
// Enterprise launch hardening — the MFA-verify attempt limit is backed by
// the shared rate limiter (Redis when REDIS_URL is configured; in-memory
// fallback in dev/test). This makes the per-userId MFA throttle safe across
// multiple API instances — an in-memory Map per process would let an
// attacker multiply the attempt budget by the instance count. The key is
// scoped by user id only; it carries no secrets. The bound is GLOBAL: with
// Redis configured and unreachable the attempt is refused rather than counted
// in this process, because a per-process count is the multiplied budget this
// limit exists to prevent.
async function loginMfaIsRateLimited(userId: string): Promise<boolean> {
  const result = await enforceRateLimit({
    key: `mfa-verify:${userId}`,
    bound: "global",
    max: LOGIN_MFA_ATTEMPT_MAX,
    windowSec: Math.round(LOGIN_MFA_ATTEMPT_WINDOW_MS / 1000),
  });
  // DEC-20 — a store outage is a retryable 503, not "too many attempts".
  assertLimiterAvailable(result);
  return !result.allowed;
}

/** TEST-ONLY rate-limit reset — exported for the contract tests. */
export async function __resetLoginMfaRateLimiterForTests(): Promise<void> {
  await clearAllRateLimitBuckets();
}

function readUserAgent(req: FastifyRequest): string | null {
  const ua = req.headers["user-agent"];
  return Array.isArray(ua) ? ua[0] ?? null : ua ?? null;
}

/**
 * PHASE 11 §3 Batch B — genuinely GLOBAL platform auth events: login,
 * registration, password reset, MFA gate. None of these carry a proven
 * Workspace/Organization subject at this layer (pre-session, or the user's
 * own account) → routed through `emitPlatformAudit`, never a fabricated
 * tenant scope.
 */
function auditAuthEvent(
  req: FastifyRequest,
  params: {
    userId: string | null;
    action: string;
    outcome?: "success" | "failure" | "blocked";
    severity?: "info" | "warning" | "critical";
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }
): void {
  const outcome =
    params.outcome === "failure" ? "error" : params.outcome === "blocked" ? "denied" : "success";
  const reason = params.metadata?.["reason"];
  const work = emitPlatformAudit({
    action: params.action,
    outcome,
    denialReason: outcome === "denied" ? (typeof reason === "string" ? reason : params.action) : null,
    sourceApp: "API",
    actorUserId: params.userId,
    resourceType: "user_auth",
    resourceId: params.resourceId ?? params.userId ?? null,
    correlationId: req.id,
    metadata: {
      ...(params.metadata ?? {}),
      severity: params.severity ?? "info",
      ipAddress: req.ip,
      userAgent: readUserAgent(req),
    },
  });
  // PRO-S1-02 — an outcome about an identified account is evidence of access:
  // the response waits for its row (written, or counted as failed by the
  // tracker) instead of racing it. Anonymous rows stay detached and tracked.
  if (params.userId) holdResponseForAudit(req, work);
  else work.catch(() => null);
}

/**
 * PRO-S1-01 — an ANONYMOUS refusal on an endpoint with no limiter in front of
 * its audit (a malformed social token, an invalid reset token, a forged MFA
 * pending token, a sign-out with no live session) is logged and counted, not
 * appended to the platform-wide audit chain: each chain row takes the one
 * global lock, so an unauthenticated flood serialised every tenant's audited
 * requests. Same rule as the limiter refusals above (F-01). Outcomes about an
 * identified account are still chained.
 */
function logAnonymousAuthOutcome(req: FastifyRequest, action: string, reason: string): void {
  bump("auth_anonymous_outcome_logged_total");
  req.log.warn({ action, reason: reason.slice(0, 120), requestId: req.id }, "auth.anonymous_outcome");
}

/**
 * OA-02 — the channel to attribute an account this request may CREATE: what
 * the attempt's server-held state recorded, else what the request body says,
 * else "unknown". Attribution only.
 */
function creationChannel(fromAttemptState: RegistrationChannel, fromBody: unknown): RegistrationChannel {
  return fromAttemptState !== "unknown" ? fromAttemptState : parseRegistrationChannel(fromBody);
}

/**
 * PRA-A-14 — the non-SSO primary ceremony a server-signed pending or enrolment
 * token carries. Only the values `gateLoginWithMfa` signs are honoured; SAML
 * and OIDC need their verified connection and are resolved by the caller.
 */
export function nonSsoPrimaryCeremony(
  authMethod: unknown,
): "PASSWORD" | "MAGIC_LINK" | "SOCIAL_OAUTH" {
  return authMethod === "MAGIC_LINK" || authMethod === "SOCIAL_OAUTH" ? authMethod : "PASSWORD";
}

/** Client attribution for a sign-in on these routes: the web client says so. */
function signInClient(req: FastifyRequest): "web" | "native" {
  return req.headers["x-web-client"] === "1" ? "web" : "native";
}

/**
 * PRA-A-04 — what a SUCCESSFUL interactive sign-in writes: one `login_completed`
 * keyed to the admitted session row, and the route's success audit row. It
 * takes the session row id, which only the admission step returns
 * (`recordSessionOrRefuse` / `recordSsoSessionThroughMfa`), so a success can
 * no longer be written before — or without — the session it describes.
 */
function signInSucceeded(
  req: FastifyRequest,
  input: {
    user: { id: string; provider: string };
    sessionRowId: string;
    authMethod: SupportedAuthProvenance;
    method: string;
    audit: { action: string; metadata?: Record<string, unknown> };
  },
): void {
  noteAdmittedInteractiveSignIn(req, {
    userId: input.user.id,
    sessionRowId: input.sessionRowId,
    authMethod: input.authMethod,
    method: input.method,
    provider: input.user.provider,
    client: signInClient(req),
  });
  auditAuthEvent(req, {
    userId: input.user.id,
    action: input.audit.action,
    outcome: "success",
    resourceId: input.user.id,
    metadata: { ...(input.audit.metadata ?? {}), authMethod: input.authMethod, sessionRowId: input.sessionRowId },
  });
}

function fireRegisterCompletedAnalytics(
  userId: string,
  req?: FastifyRequest,
  metadata?: Record<string, unknown>
): void {
  void writeAnalyticsEvent({
    eventType: "register_completed",
    userId,
    path: req?.url ?? null,
    entityType: "user",
    entityId: userId,
    severity: "info",
    metadata,
    req,
    skipSessionUpsert: true,
  }).catch(() => null);
}

export async function authRoutes(app: FastifyInstance) {
  // Phase P2.0 — read once at route-registration time (after
  // `initSecretsManager` has run). AWS first, env fallback.
  const jwtSecret = getSecret("AUTH_JWT_SECRET");
  // PRO-S1-02 — responses wait for their identified sign-in audit rows.
  installAuditResponseHold(app);
  if (!jwtSecret) {
    throw new Error("AUTH_JWT_SECRET is not set");
  }

  function jwtPayloadFromUser(
    user: {
      id: string;
      provider: string;
      email: string | null;
      platformRole?: string | null;
    },
    // PHASE 10 §10.2 — server-verified authentication provenance. REQUIRED at
    // every mint so no session is ambiguous (provider "EMAIL" no longer
    // implies the ceremony).
    authMethod: AuthProvenanceMethod,
  ) {
    return {
      sub: user.id,
      provider: user.provider,
      email: user.email,
      authMethod,
      authAt: Math.floor(Date.now() / 1000),
      ...(user.platformRole === "admin" ? { role: "admin" as const } : {}),
    };
  }

  function maybeSetWebCookie(
    req: FastifyRequest,
    reply: FastifyReply,
    token: string
  ) {
    if (req.headers["x-web-client"] !== "1") {
      return;
    }

    // UC-SEC-005 — exact host/origin parsing (a substring test admitted
    // look-alike origins such as https://proovra.com.attacker.example).
    const isProductionDomain = isProovraProductionRequest(
      req.headers.host,
      typeof req.headers.origin === "string" ? req.headers.origin : undefined,
    );

    const cookieOpts = isProductionDomain
      ? {
          httpOnly: true,
          secure: true,
          sameSite: "lax" as const,
          path: "/",
          domain: ".proovra.com",
          maxAge: 60 * 60 * 24 * 30,
        }
      : {
          httpOnly: true,
          secure: false,
          sameSite: "lax" as const,
          path: "/",
          domain: undefined,
          maxAge: 60 * 60 * 24 * 30,
        };

    // B8-F-007 — only the domains this process owns (never production from staging).
    for (const domain of sessionCookieClearDomains(
      req.headers.host,
      typeof req.headers.origin === "string" ? req.headers.origin : undefined,
    )) {
      reply.clearCookie("proovra_session", { path: "/", domain });
    }
    reply.setCookie("proovra_session", token, cookieOpts);
  }

  // PHASE R8.1.2 — MFA-pending cookie. A separately-named cookie
  // (`proovra_mfa_pending`) carries the pending token through the
  // browser redirect flow used by SSO/OIDC. Properties matter:
  //   - HTTP-only       → invisible to page JS (no XSS exfiltration)
  //   - SameSite=lax    → posts back from /auth/mfa-challenge work
  //   - maxAge = 5 min  → matches MFA_PENDING_TTL_SECONDS exactly
  //   - DIFFERENT name  → never confused with the canonical session
  //                       cookie; cleared the instant verify succeeds.
  function setMfaPendingCookie(
    req: FastifyRequest,
    reply: FastifyReply,
    token: string,
  ) {
    // AUD-021 — exact host/origin parsing, never a substring test.
    const isProductionDomain = isProovraProductionRequest(
      req.headers.host,
      typeof req.headers.origin === "string" ? req.headers.origin : undefined,
    );
    const cookieOpts = isProductionDomain
      ? {
          httpOnly: true,
          secure: true,
          sameSite: "lax" as const,
          path: "/",
          domain: ".proovra.com",
          maxAge: MFA_PENDING_TTL_SECONDS,
        }
      : {
          httpOnly: true,
          secure: false,
          sameSite: "lax" as const,
          path: "/",
          domain: undefined,
          maxAge: MFA_PENDING_TTL_SECONDS,
        };
    reply.setCookie("proovra_mfa_pending", token, cookieOpts);
  }

  function clearMfaPendingCookie(req: FastifyRequest, reply: FastifyReply) {
    // AUD-021 — exact host/origin parsing, never a substring test.
    const isProductionDomain = isProovraProductionRequest(
      req.headers.host,
      typeof req.headers.origin === "string" ? req.headers.origin : undefined,
    );
    reply.clearCookie("proovra_mfa_pending", {
      path: "/",
      domain: isProductionDomain ? ".proovra.com" : undefined,
    });
  }

  // ---------------------------------------------------------------------------
  // PHASE R8.1.2 — login-time MFA gate.
  //
  // Inserts a SECOND-FACTOR checkpoint between primary credential
  // validation and full-session issuance. Reuses the canonical
  // orchestrator (`readMfaStatus`) so step-up and login agree on
  // factor state.
  //
  // Behaviour:
  //   - User has NO active MFA factor      → returns null; caller
  //     proceeds with normal cookie + session issuance.
  //   - User has at least one ACTIVE factor → mints a short-lived
  //     pending token (5-min TTL, single-use) and returns a 200
  //     response body { mfaRequired: true, mfaPendingToken, user }.
  //     The proovra_session cookie is NOT set in this branch.
  //
  // The pending token never leaves the response body (no cookie),
  // and the browser is instructed to keep it in component state
  // ONLY — not localStorage. The frontend exchanges it at
  // `POST /v1/auth/mfa/verify`.
  // ---------------------------------------------------------------------------
  /** The primary ceremony a pending/enrolment token carries for a gated sign-in. */
  function primaryCeremonyOf(loginMethod: string): "PASSWORD" | "MAGIC_LINK" | "SOCIAL_OAUTH" {
    if (loginMethod === "email_password") return "PASSWORD";
    // PRO-A1-10 — an email-verification link proves mailbox possession only.
    if (loginMethod === "email_verification") return "MAGIC_LINK";
    return "SOCIAL_OAUTH";
  }

  async function gateLoginWithMfa(
    req: FastifyRequest,
    reply: FastifyReply,
    user: {
      id: string;
      provider: string;
      email: string | null;
      platformRole?: string | null;
    },
    loginMethod: string,
  ): Promise<{ mfaIssued: boolean }> {
    // R8.1.3 — consult both per-user enrollment state AND org policy.
    // The enforcement resolver returns one of three decisions:
    //   NOT_REQUIRED         → normal login, no MFA gate
    //   MFA_REQUIRED         → issue durable challenge + signed token
    //   ENROLLMENT_REQUIRED  → user has no factor but org policy says
    //                          they must — surface a clear next-step
    //                          response, NOT a silent lockout
    //
    // B1-F-006 — FAIL CLOSED. This branch used to answer `{ mfaIssued:
    // false }`, and every caller then signed a full session: a password (or
    // social) sign-in with no second factor, for an account that may well
    // have one enrolled — exactly when the system could not tell. The
    // resolver contains its own classified circuit breaker and is not meant
    // to throw; if it does, the security context is unknown, so no session
    // is issued. The answer is the one the legal-acceptance gate gives for
    // the same situation (503 SECURITY_CONTEXT_UNAVAILABLE): retryable,
    // carries no token, sets no cookie. `mfaIssued: true` tells the caller
    // the response has been sent, as the ENROLLMENT_REQUIRED branch does.
    let decision: Awaited<ReturnType<typeof resolveLoginMfaEnforcement>>;
    try {
      decision = await resolveLoginMfaEnforcement({
        userId: user.id,
      });
    } catch (err) {
      req.log.warn(
        {
          requestId: req.id,
          userId: user.id,
          errorMessage:
            err instanceof Error ? err.message : "mfa_enforcement_failed",
        },
        "auth.mfa_gate_unreachable",
      );
      auditAuthEvent(req, {
        userId: user.id,
        action: "auth.mfa_gate_unreachable",
        severity: "warning",
        outcome: "failure",
        metadata: { loginMethod },
      });
      reply.code(503).send({
        error: {
          code: "SECURITY_CONTEXT_UNAVAILABLE",
          message: "We could not confirm your account's sign-in security. Nothing was signed in. Try again in a moment.",
          requestId: req.id,
        },
      });
      return { mfaIssued: true };
    }

    if (decision.outcome === "NOT_REQUIRED") {
      return { mfaIssued: false };
    }

    // ENROLLMENT_REQUIRED — user has NO factor but at least one of
    // their teams' policies requires MFA for their role. No session is
    // issued. The answer carries an enrolment token, good only for the
    // enrolment routes, so the person can add a factor and finish
    // signing in through /v1/auth/mfa/enrollment/complete.
    if (decision.outcome === "ENROLLMENT_REQUIRED") {
      auditAuthEvent(req, {
        userId: user.id,
        action: "auth.mfa_enrollment_required",
        outcome: "blocked",
        severity: "warning",
        resourceId: user.id,
        metadata: {
          loginMethod,
          policyTeamId: decision.policyTeamId,
          policyLevel: decision.policyLevel,
        },
      });
      safeEmitSecurityEvent({
        teamId: decision.policyTeamId,
        eventType: "mfa_enrollment_required",
        severity: "WARNING",
        details: {
          actorUserId: user.id,
          loginMethod,
          policyLevel: decision.policyLevel,
        },
      });
      const mfaEnrollmentToken = signMfaEnrollmentToken(
        jwtPayloadFromUser(user, primaryCeremonyOf(loginMethod)),
        jwtSecret as string,
      );
      if (req.headers["x-web-client"] === "1") {
        setMfaEnrollmentCookie(req, reply, mfaEnrollmentToken);
      }
      reply.code(403).send({
        mfaRequired: true,
        mfaEnrollmentRequired: true,
        code: "MFA_ENROLLMENT_REQUIRED",
        mfaEnrollmentToken,
        mfaEnrollmentExpiresInSeconds: MFA_ENROLLMENT_TTL_SECONDS,
        reason: decision.basis === "PLATFORM_AUTHORITY" ? "platform_authority_requires_mfa" : "org_policy_requires_mfa",
        message:
          decision.basis === "PLATFORM_AUTHORITY"
            ? "Platform administrators must use multi-factor authentication. Please enroll an authenticator to continue."
            : "Your organization requires multi-factor authentication. Please enroll an authenticator to continue.",
        user: {
          id: user.id,
          email: user.email,
          provider: user.provider,
        },
      });
      return { mfaIssued: true };
    }

    // MFA_REQUIRED — create durable challenge + sign token whose
    // `sid` is the challenge JTI.
    let challenge: Awaited<ReturnType<typeof createMfaPendingChallenge>>;
    try {
      challenge = await createMfaPendingChallenge({
        userId: user.id,
        purpose: "LOGIN",
        ipAddress: req.ip ?? null,
        userAgent: readUserAgent(req),
        metadata: { loginMethod },
      });
    } catch (err) {
      if (!(err instanceof MfaLoginTemporarilyLockedError)) throw err;
      // PRO-A1-05 — account in a second-factor lockout window.
      auditAuthEvent(req, {
        userId: user.id,
        action: "auth.mfa_challenge_issued",
        outcome: "blocked",
        severity: "warning",
        resourceId: user.id,
        metadata: { loginMethod, reason: "mfa_temporarily_locked" },
      });
      reply
        .code(429)
        .header("Retry-After", String(err.retryAfterSec))
        .send({
          error: {
            code: "MFA_TEMPORARILY_LOCKED",
            message:
              "Too many incorrect second-factor codes. Sign-in is paused for this account for a while; try again later.",
            retryAfterSec: err.retryAfterSec,
            requestId: req.id,
          },
        });
      return { mfaIssued: true };
    }
    // PRO-008 (AUTH-02) — the pending token carries the PRIMARY ceremony this
    // sign-in actually used, exactly as the enrolment token above does; a
    // Google or Apple sign-in is never recorded as a password one.
    const pendingToken = signMfaPendingToken(
      jwtPayloadFromUser(user, primaryCeremonyOf(loginMethod)),
      jwtSecret as string,
      challenge.jti,
    );
    if (req.headers["x-web-client"] === "1") {
      setMfaPendingCookie(req, reply, pendingToken);
    }
    auditAuthEvent(req, {
      userId: user.id,
      action: "auth.mfa_challenge_issued",
      outcome: "success",
      resourceId: user.id,
      metadata: {
        loginMethod,
        factorCount: decision.activeFactorCount,
        policyTeamId: decision.policyTeamId,
        policyLevel: decision.policyLevel,
      },
    });
    if (decision.policyLevel && decision.policyTeamId) {
      // Emit policy-enforcement event ONLY when the enforcement was
      // actually driven by org policy (not just per-user opt-in).
      safeEmitSecurityEvent({
        teamId: decision.policyTeamId,
        eventType: "org_mfa_policy_enforced",
        severity: "INFO",
        details: {
          actorUserId: user.id,
          loginMethod,
          policyLevel: decision.policyLevel,
        },
      });
    }
    reply.code(200).send({
      mfaRequired: true,
      mfaPendingToken: pendingToken,
      mfaPendingExpiresInSeconds: MFA_PENDING_TTL_SECONDS,
      user: {
        id: user.id,
        email: user.email,
        provider: user.provider,
      },
    });
    return { mfaIssued: true };
  }

  app.post("/v1/auth/google", async (req, reply) => {
    try {
      const body = TokenBody.parse(req.body);
      let idToken = body.idToken ?? body.id_token ?? null;

      if (body.code) {
        idToken = await exchangeGoogleCodeForIdToken(body.code);
      }

      if (!idToken) {
        auditAuthEvent(req, {
          userId: null,
          action: "auth.google_login",
          outcome: "failure",
          severity: "warning",
          metadata: { reason: "missing_id_token_or_code" },
        });

        return reply.code(400).send({ message: "invalid_id_token" });
      }

      const profile = await verifyGoogleIdToken(idToken);
      // PRO-034 (AUTH-28) — the token answers one attempt this API started, once.
      const bound = await bindIdTokenToAttempt(req, {
        provider: "GOOGLE",
        idToken,
        claims: profile.binding!,
      });
      if (!bound.ok) {
        auditAuthEvent(req, {
          userId: null,
          action: "auth.google_login",
          outcome: "failure",
          severity: "warning",
          metadata: { reason: bound.reason },
        });
        return reply.code(401).send({ message: "invalid_id_token", code: bound.reason });
      }
      // OA-02 — the attempt's own state (the nonce row) carries the channel
      // through the provider round trip; the body is the fallback for a client
      // whose attempt carried none. Written only if this call creates the row.
      const { user, created } = await upsertUserWithEmailLinkOutcome({
        ...profile,
        registrationChannel: creationChannel(bound.clientChannel, body.clientChannel),
      });
      if (created) {
        fireRegisterCompletedAnalytics(user.id, req, {
          provider: user.provider,
          method: body.code ? "google_oauth_code" : "google_id_token",
          registrationChannel: user.registrationChannel,
        });
      }

      // R8.1.2 — second-factor gate. If the user has an active MFA
      // factor, the helper sends the mfa-required 200 response itself
      // and we return early WITHOUT setting the session cookie.
      const gate = await gateLoginWithMfa(
        req,
        reply,
        user,
        body.code ? "google_oauth_code" : "google_id_token",
      );
      if (gate.mfaIssued) return reply;

      const token = signJwt(jwtPayloadFromUser(user, "SOCIAL_OAUTH"), jwtSecret, 60 * 60 * 24 * 30);

      // Session-inventory parity (2026-07-16). OAuth logins previously
      // set the session cookie WITHOUT writing an AuthenticatedSession
      // row, so `/settings/security` showed "No active sessions found"
      // for Google users while they were signed in. Recording happens
      // AFTER the MFA gate (an mfa-required response returns early
      // above, so an incomplete login never creates a session row) and
      // uses the SAME canonical helper as the email-password path —
      // one session model for every provider.
      const admitted = await recordSessionOrRefuse(req, reply, user, token);
      if (!admitted) return reply;

      // PRA-A-04 — the sign-in is recorded only once its session exists.
      signInSucceeded(req, {
        user,
        sessionRowId: admitted.sessionId,
        authMethod: "SOCIAL_OAUTH",
        method: body.code ? "oauth_code" : "id_token",
        audit: {
          action: "auth.google_login",
          metadata: {
            provider: user.provider,
            email: user.email,
            loginMethod: body.code ? "oauth_code" : "id_token",
          },
        },
      });
      maybeSetWebCookie(req, reply, token);
      return reply.code(200).send({ token, user: toAuthUserProjection(user) });
    } catch (err) {
      const message = err instanceof Error ? err.message : "invalid_id_token";

      // PRO-S1-01 — anonymous, unlimited: logged and counted, not chained.
      logAnonymousAuthOutcome(req, "auth.google_login", message);

      // B1-F-004 (free-audit 0ea0) — the verified address belongs to an existing
      // account and this provider subject is not linked to it: nothing was
      // created. The person signs in there and connects this provider through
      // the step-up linking flow. No account id or sign-in method is named.
      if ((err as { code?: unknown } | null)?.code === EXISTING_ACCOUNT_SIGN_IN_REQUIRED) {
        return reply.code(409).send({
          code: "EXISTING_ACCOUNT_SIGN_IN_REQUIRED",
          message:
            "An account already uses this email address. Sign in to it the way you did before, then connect this sign-in method from Security > Sign-in methods.",
        });
      }

      // B1-F-016 (free-audit 0ea0): the code alone; operator configuration
      // (redirect URI names and values) belongs in the audit row above.
      if (message === "invalid_code") {
        return reply.code(400).send({
          message: "invalid_code",
        });
      }

      if (message === "redirect_uri_mismatch") {
        return reply.code(400).send({
          message: "redirect_uri_mismatch",
        });
      }

      if (message === "token_exchange_failed") {
        return reply.code(502).send({ message: "token_exchange_failed" });
      }

      return reply.code(401).send({ message: "invalid_id_token" });
    }
  });

  app.post("/v1/auth/apple", async (req, reply) => {
    try {
      const body = AppleBody.parse(req.body);
      let idToken = body.idToken ?? body.id_token ?? null;

      if (body.code) {
        idToken = await exchangeAppleCodeForIdToken(body.code);
      }

      if (!idToken) {
        auditAuthEvent(req, {
          userId: null,
          action: "auth.apple_login",
          outcome: "failure",
          severity: "warning",
          metadata: { reason: "missing_id_token_or_code" },
        });

        return reply.code(400).send({ message: "invalid_id_token" });
      }

      const profile = await verifyAppleIdToken(idToken);
      // PRO-034 (AUTH-28) — the token answers one attempt this API started, once.
      const bound = await bindIdTokenToAttempt(req, {
        provider: "APPLE",
        idToken,
        claims: profile.binding!,
      });
      if (!bound.ok) {
        auditAuthEvent(req, {
          userId: null,
          action: "auth.apple_login",
          outcome: "failure",
          severity: "warning",
          metadata: { reason: bound.reason },
        });
        return reply.code(401).send({ message: "invalid_id_token", code: bound.reason });
      }
      // OA-02 — as for Google above.
      const { user, created } = await upsertUserWithEmailLinkOutcome({
        ...profile,
        registrationChannel: creationChannel(bound.clientChannel, body.clientChannel),
      });
      if (created) {
        fireRegisterCompletedAnalytics(user.id, req, {
          provider: user.provider,
          method: body.code ? "apple_oauth_code" : "apple_id_token",
          registrationChannel: user.registrationChannel,
        });
      }

      // R8.1.2 — second-factor gate (Apple flow parallel to Google).
      const gate = await gateLoginWithMfa(
        req,
        reply,
        user,
        body.code ? "apple_oauth_code" : "apple_id_token",
      );
      if (gate.mfaIssued) return reply;

      const token = signJwt(jwtPayloadFromUser(user, "SOCIAL_OAUTH"), jwtSecret, 60 * 60 * 24 * 30);

      // Session-inventory parity (2026-07-16) — same rationale as the
      // Google path above: record via the canonical helper after the MFA
      // gate so Apple sessions appear in the user's session inventory.
      const admitted = await recordSessionOrRefuse(req, reply, user, token);
      if (!admitted) return reply;

      // PRA-A-04 — the sign-in is recorded only once its session exists.
      signInSucceeded(req, {
        user,
        sessionRowId: admitted.sessionId,
        authMethod: "SOCIAL_OAUTH",
        method: body.code ? "oauth_code" : "id_token",
        audit: {
          action: "auth.apple_login",
          metadata: {
            provider: user.provider,
            email: user.email,
            loginMethod: body.code ? "oauth_code" : "id_token",
          },
        },
      });
      maybeSetWebCookie(req, reply, token);
      return reply.code(200).send({ token, user: toAuthUserProjection(user) });
    } catch (err) {
      const message = err instanceof Error ? err.message : "invalid_id_token";

      // PRO-S1-01 — anonymous, unlimited: logged and counted, not chained.
      logAnonymousAuthOutcome(req, "auth.apple_login", message);

      // B1-F-004 (free-audit 0ea0) — the verified address belongs to an existing
      // account and this provider subject is not linked to it: nothing was
      // created. The person signs in there and connects this provider through
      // the step-up linking flow. No account id or sign-in method is named.
      if ((err as { code?: unknown } | null)?.code === EXISTING_ACCOUNT_SIGN_IN_REQUIRED) {
        return reply.code(409).send({
          code: "EXISTING_ACCOUNT_SIGN_IN_REQUIRED",
          message:
            "An account already uses this email address. Sign in to it the way you did before, then connect this sign-in method from Security > Sign-in methods.",
        });
      }

      // B1-F-016 (free-audit 0ea0): the code alone; operator configuration
      // (redirect URI names and values) belongs in the audit row above.
      if (message === "invalid_code") {
        return reply.code(400).send({
          message: "invalid_code",
        });
      }

      if (message === "redirect_uri_mismatch") {
        return reply.code(400).send({
          message: "redirect_uri_mismatch",
        });
      }

      if (message === "token_exchange_failed") {
        return reply.code(502).send({ message: "token_exchange_failed" });
      }

      if (message === "apple_jwks_fetch_failed") {
        return reply.code(502).send({ message: "apple_jwks_fetch_failed" });
      }

      return reply.code(401).send({ message: "invalid_id_token" });
    }
  });

  app.post("/v1/auth/email/register", async (req, reply) => {
    // Per-IP register rate limit. Mirrors login limit but tighter
    // (registration is even more abuse-prone — it creates User rows).
    const rl = await enforceRateLimit({
      key: `auth:email-register:ip:${readClientIp(req)}`,
      bound: "global",
      max: AUTH_REGISTER_RATE_LIMIT_PER_IP_PER_MIN,
      windowSec: AUTH_RATE_LIMIT_WINDOW_SEC,
    });
    if (!rl.allowed) {
      if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
      logAuthRateLimited(req, "auth.email_register", rl.resetAtMs, { scope: "ip", store: rl.store });
      return replyRateLimited(reply, rl.resetAtMs, rl.store);
    }

    const body = EmailRegisterBody.parse(req.body);

    let user;
    let resumed = false;
    try {
      ({ user, resumed } = await registerWithEmailPassword({
        email: body.email,
        password: body.password,
        displayName: body.displayName ?? null,
        registrationChannel: parseRegistrationChannel(body.clientChannel),
        ...emailLocaleFields(body.locale),
      }));
    } catch (err) {
      if (err instanceof EmailAlreadyExistsError) {
        auditAuthEvent(req, {
          userId: null,
          action: "auth.email_register",
          outcome: "failure",
          severity: "info",
          metadata: { reason: "email_already_exists", email: body.email },
        });
        return reply.code(409).send({
          error: {
            code: "EMAIL_ALREADY_EXISTS",
            message: "An account already exists for this email.",
            timestamp: new Date().toISOString(),
          },
        });
      }
      if (err instanceof WeakPasswordError) {
        // D24 — same code as reset/change; the form states the policy.
        auditAuthEvent(req, {
          userId: null,
          action: "auth.email_register",
          outcome: "failure",
          severity: "info",
          metadata: { reason: err.code },
        });
        return reply.code(400).send({
          error: {
            code: err.code,
            message: "Password does not meet the password requirements.",
            timestamp: new Date().toISOString(),
          },
        });
      }
      throw err;
    }

    // EV4 — email registrations no longer issue a session. The
    // user must prove ownership of the inbox via the verification
    // email; only the verify endpoint mints a JWT. Google/Apple
    // routes above are unaffected (OAuth pre-verifies upstream).
    const toEmail = user.email ?? body.email;
    const dispatch = await dispatchVerificationEmail({
      userId: user.id,
      toEmail,
      returnPath: verificationReturnPath(body.next),
      ...emailLocaleFields(user.locale),
    });
    if (dispatch.delivery === "failed" || dispatch.delivery === "unconfirmed") {
      auditAuthEvent(req, {
        userId: user.id,
        action: "auth.email_verification_send",
        outcome: "failure",
        severity: "warning",
        metadata: { email: toEmail, delivery: dispatch.delivery, error: dispatch.error },
      });
    }

    auditAuthEvent(req, {
      userId: user.id,
      action: "auth.email_register",
      outcome: "success",
      resourceId: user.id,
      metadata: {
        provider: user.provider,
        email: user.email,
        displayName: body.displayName ?? null,
        verificationSent: dispatch.delivered,
        verificationDelivery: dispatch.delivery,
        // F-22 — an unfinished signup by the same registrant, finished now.
        resumed,
        // OA-02 — the channel recorded on the account (attribution only).
        registrationChannel: user.registrationChannel,
      },
    });

    if (!resumed) {
      fireRegisterCompletedAnalytics(user.id, req, {
        provider: user.provider,
        method: "email_password",
        registrationChannel: user.registrationChannel,
      });
    }

    // F-06 — `verificationSent` is true only when the provider ACCEPTED the
    // email; `verificationDelivery` says which honest state applies and
    // `resendAfterSec` is the real per-address cooldown. The registrant just
    // created (or proved the password of) this account, so none of it tells
    // them anything about an address they do not control.
    return reply.code(201).send({
      verificationSent: dispatch.delivered,
      verificationDelivery: dispatch.delivery,
      resendAfterSec: dispatch.retryAfterSec,
      email: toEmail,
    });
  });

  // Public, unauthenticated availability check for the register page.
  // Returns only { available: boolean } — never names, IDs, providers,
  // or any other user metadata. Rate-limited per IP to make scripted
  // enumeration uneconomical. Format errors return { available: false,
  // reason: "INVALID_FORMAT" } so the UI can distinguish them from a
  // real existence hit.
  app.get("/v1/auth/email/availability", async (req, reply) => {
    const rl = await enforceRateLimit({
      key: `auth:email-availability:ip:${readClientIp(req)}`,
      bound: "global",
      max: AUTH_EMAIL_AVAILABILITY_RATE_LIMIT_PER_IP_PER_MIN,
      windowSec: AUTH_RATE_LIMIT_WINDOW_SEC,
    });
    if (!rl.allowed) {
      if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
      return replyRateLimited(reply, rl.resetAtMs, rl.store);
    }

    const query = (req.query ?? {}) as Record<string, unknown>;
    const emailRaw = typeof query.email === "string" ? query.email : "";

    const parsed = z.string().email().safeParse(emailRaw);
    if (!parsed.success) {
      return reply.code(200).send({ available: false, reason: "INVALID_FORMAT" });
    }

    const available = await isEmailAvailableForRegistration(parsed.data);
    if (available) {
      return reply.code(200).send({ available: true });
    }
    return reply.code(200).send({ available: false, reason: "EMAIL_ALREADY_EXISTS" });
  });

  app.post("/v1/auth/email/login", async (req, reply) => {
    // Phase E10.1 — DEF-037 closure. Per-IP rate limit to defeat
    // credential-stuffing / password-spray attacks at ingress. The
    // bucket is bounded; legitimate users typing wrong passwords a
    // few times stay well under it. Returns 429 with no enumeration
    // detail.
    const rl = await enforceRateLimit({
      key: `auth:email-login:ip:${readClientIp(req)}`,
      bound: "global",
      max: AUTH_LOGIN_RATE_LIMIT_PER_IP_PER_MIN,
      windowSec: AUTH_RATE_LIMIT_WINDOW_SEC,
    });
    if (!rl.allowed) {
      if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
      logAuthRateLimited(req, "auth.email_login", rl.resetAtMs, { scope: "ip", store: rl.store });
      return replyLoginRateLimited(reply, rl);
    }

    const body = EmailLoginBody.parse(req.body);

    // B-21 — a per-ACCOUNT budget beside the per-address one: distributed
    // credential stuffing against one account spreads over many addresses and
    // never trips the per-address bucket. Keyed on the normalised identifier
    // the person typed (hashed — no address in a Redis key), NOT on whether an
    // account exists, so an unknown address is throttled exactly like a real
    // one and the 429 is byte-for-byte the same: no enumeration. Checked before
    // the password work, so a refused attempt costs nothing and says nothing.
    // Logged, not chained (F-01).
    const accountRl = await enforceRateLimit({
      key: `auth:email-login:account:${loginAccountKey(body.email)}`,
      bound: "global",
      max: AUTH_LOGIN_RATE_LIMIT_PER_ACCOUNT,
      windowSec: AUTH_LOGIN_ACCOUNT_WINDOW_SEC,
    });
    if (!accountRl.allowed) {
      if (isLimiterUnavailable(accountRl)) return replyLimiterUnavailable(reply, accountRl);
      logAuthRateLimited(req, "auth.email_login", accountRl.resetAtMs, { scope: "account", store: accountRl.store });
      return replyLoginRateLimited(reply, accountRl);
    }

    const user = await loginWithEmailPassword({
      email: body.email,
      password: body.password,
    });

    if (!user) {
      auditAuthEvent(req, {
        userId: null,
        action: "auth.email_login",
        outcome: "failure",
        severity: "warning",
        metadata: {
          email: body.email,
          reason: "invalid_credentials",
        },
      });

      /*
       * ONE ANSWER FOR BOTH FAILURES.
       *
       * Unknown email and wrong password arrive here through the same branch
       * and leave through this same response, byte for byte. That is the
       * anti-enumeration contract and it is unchanged — `loginWithEmailPassword`
       * returns null for "no such account", "account has no password" and
       * "password did not match" alike, and this route never learns which.
       *
       * What changed is the SHAPE. It used to answer `{ message:
       * "invalid_credentials" }`, which carries no `error.code`, so the web
       * client could not recognise it and fell back to bucketing by HTTP
       * status. The 401 bucket means "your session expired" — correct
       * everywhere inside the app, and actively wrong on the sign-in page,
       * where it told a person who had simply mistyped their password that
       * their session had expired and they should sign in again. They were
       * signing in.
       *
       * The code is the canonical `INVALID_CREDENTIALS` the platform's own
       * ErrorCode enum already defines at 401, and the message is the safe
       * sentence a person can act on. It names neither the email nor the
       * password as the thing that was wrong, because the server does not
       * know and must not appear to.
       */
      return reply.code(401).send({
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Email or password is incorrect.",
          timestamp: new Date().toISOString(),
        },
      });
    }

    // EV4 — verify gate: run AFTER credential check (response shape
    // identical to wrong-password) but BEFORE MFA (don't fingerprint
    // MFA status on unverified accounts).
    if (!user.emailVerifiedAt) {
      auditAuthEvent(req, {
        userId: user.id,
        action: "auth.email_login",
        outcome: "failure",
        severity: "info",
        metadata: {
          email: body.email,
          reason: "email_not_verified",
        },
      });
      return reply.code(403).send({
        error: {
          code: "EMAIL_NOT_VERIFIED",
          message: "Please verify your email address before signing in.",
          timestamp: new Date().toISOString(),
        },
      });
    }

    // R8.1.2 — second-factor gate. Email/password is the primary
    // attack surface for credential stuffing; MFA matters most here.
    const gate = await gateLoginWithMfa(req, reply, user, "email_password");
    if (gate.mfaIssued) return reply;

    const token = signJwt(jwtPayloadFromUser(user, "PASSWORD"), jwtSecret, 60 * 60 * 24 * 30);
    // Phase 2.5 — record AuthenticatedSession for the user-facing
    // sessions inventory. B1-F-008: mandatory — no row, no session.
    const admitted = await recordSessionOrRefuse(req, reply, user, token);
    if (!admitted) return reply;

    signInSucceeded(req, {
      user,
      sessionRowId: admitted.sessionId,
      authMethod: "PASSWORD",
      method: "email_password",
      audit: {
        action: "auth.email_login",
        metadata: {
          provider: user.provider,
          email: user.email,
        },
      },
    });

    maybeSetWebCookie(req, reply, token);
    return reply.code(200).send({ token, user: toAuthUserProjection(user) });
  });

  app.post("/v1/auth/password-reset/request", async (req, reply) => {
    // Phase E10.1 — DEF-037 closure. Per-IP rate limit to defeat
    // password-reset abuse (mailbox flooding + enumeration via timing).
    // Bucket is tighter than login because legitimate users rarely
    // request password resets more than a handful of times per minute.
    const rl = await enforceRateLimit({
      key: `auth:password-reset:ip:${readClientIp(req)}`,
      bound: "global",
      max: AUTH_PASSWORD_RESET_RATE_LIMIT_PER_IP_PER_MIN,
      windowSec: AUTH_RATE_LIMIT_WINDOW_SEC,
    });
    if (!rl.allowed) {
      if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
      logAuthRateLimited(req, "auth.password_reset_requested", rl.resetAtMs, { scope: "ip", store: rl.store });
      // B-09 — this is a 429, not the handler's 200: the per-address limit
      // is the same for every address, so it discloses nothing about any one
      // account. The flat { message: "too_many_requests" } body is what the web
      // and native forms read (ForgotPasswordModal, forgot-password.tsx); a
      // limiter outage (rl.store "unavailable") answers the same way.
      return reply
        .code(429)
        .header("Retry-After", String(Math.max(1, Math.ceil((rl.resetAtMs - Date.now()) / 1000))))
        .send({ message: "too_many_requests" });
    }

    const body = PasswordResetRequestBody.parse(req.body);

    try {
      const result = await createPasswordResetTokenForEmail(body.email);

      auditAuthEvent(req, {
        userId: null,
        action: "auth.password_reset_requested",
        outcome: "success",
        metadata: {
          email: body.email,
          userMatched: Boolean(result),
        },
      });

      if (!result) {
        return reply.code(200).send({ ok: true });
      }

      const webBase = process.env.WEB_BASE_URL || "https://www.proovra.com";
      // PHASE 11 — /reset-password is a nav path (query-carried token, not a
      // resource id), composed via the canonical internalNavPath + the ONE
      // absolute-internal-URL builder (same pattern as
      // email-verification.service.ts's buildVerifyUrl).
      const resetUrl = absoluteInternalUrl(
        webBase,
        internalNavPath(`/reset-password?token=${encodeURIComponent(result.rawToken)}`),
      );

      // F-06 — the transport reports a refusal or a timeout as an outcome,
      // not an exception; only the not-configured service throws. Both are
      // recorded. The response stays neutral (non-enumerating) either way.
      let sendOutcome: string;
      try {
        const emailService = getEmailService();
        sendOutcome = (await emailService.sendPasswordResetEmail(body.email, resetUrl, ...emailLocaleArgs(result.user.locale))).kind;
      } catch {
        sendOutcome = "threw";
      }
      if (sendOutcome !== "acknowledged") {
        auditAuthEvent(req, {
          userId: null,
          action: "auth.password_reset_email_send",
          outcome: "failure",
          severity: "warning",
          metadata: {
            email: body.email,
            delivery: sendOutcome,
          },
        });
      }

      return reply.code(200).send({ ok: true });
    } catch {
      auditAuthEvent(req, {
        userId: null,
        action: "auth.password_reset_requested",
        outcome: "failure",
        severity: "warning",
        metadata: {
          email: body.email,
          reason: "request_failed",
        },
      });

      return reply.code(200).send({ ok: true });
    }
  });

  app.post("/v1/auth/password-reset/confirm", async (req, reply) => {
    // PRO-A1-09
    const confirmRl = await enforceRateLimit({
      key: `auth:password-reset-confirm:ip:${readClientIp(req)}`,
      bound: "global",
      max: AUTH_EMAIL_VERIFY_RATE_LIMIT_PER_IP_PER_MIN,
      windowSec: AUTH_RATE_LIMIT_WINDOW_SEC,
    });
    // RG-22 (matrix review NEW-RG-22-1) — a limiter outage is 503, not a 429.
    if (isLimiterUnavailable(confirmRl)) return replyLimiterUnavailable(reply, confirmRl);
    if (!confirmRl.allowed) return replyRateLimited(reply, confirmRl.resetAtMs, confirmRl.store);
    const body = PasswordResetConfirmBody.parse(req.body);

    // PRO-A1-08 — revocation commits with the password change.
    const res = await resetPasswordWithToken({
      token: body.token,
      newPassword: body.newPassword,
      inTransaction: async (tx, userId) => {
        await revokeAllSessionsForUser(
          { userId, reason: "PASSWORD_CHANGED", actorUserId: userId },
          tx,
          { securityEvent: false },
        );
        await cancelOutstandingStepUpChallenges(userId, tx);
      },
    });

    if (!res.ok) {
      // PRO-S1-01 — an invalid reset token names no account: logged, not chained.
      logAnonymousAuthOutcome(req, "auth.password_reset_confirm", String(res.reason));

      return reply.code(400).send({ message: res.reason });
    }

    // D13 / N-6 — sessions and step-ups ended in the reset transaction; event after commit.
    emitAllSessionsRevokedEvent({ userId: res.userId, reason: "PASSWORD_CHANGED", actorUserId: res.userId });

    auditAuthEvent(req, {
      userId: null,
      action: "auth.password_reset_confirm",
      outcome: "success",
      metadata: {
        passwordChanged: true,
        sessionsRevoked: true,
      },
    });

    return reply.code(200).send({ ok: true });
  });

  // EV4 — email verification: consume the link, auto-sign-in.
  app.post("/v1/auth/email/verify", async (req, reply) => {
    const rl = await enforceRateLimit({
      key: `auth:email-verify:ip:${readClientIp(req)}`,
      bound: "global",
      max: AUTH_EMAIL_VERIFY_RATE_LIMIT_PER_IP_PER_MIN,
      windowSec: AUTH_RATE_LIMIT_WINDOW_SEC,
    });
    if (!rl.allowed) {
      if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
      return replyRateLimited(reply, rl.resetAtMs, rl.store);
    }

    const parsed = EmailVerifyBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "INVALID_REQUEST",
          message: "Missing or malformed verification token.",
          timestamp: new Date().toISOString(),
        },
      });
    }

    const result = await confirmVerificationToken(parsed.data.token, parsed.data);
    if (!result.ok) {
      auditAuthEvent(req, {
        userId: null,
        action: "auth.email_verification_confirm",
        outcome: "failure",
        severity: "info",
        metadata: { reason: result.reason },
      });
      const proof = passwordProofRefusal(result.reason);
      if (proof) return reply.code(403).send(proof);
      // B1-F-004 (residual pass 2026-11-17) — another account already holds
      // this address verified (a Google/Apple sign-in made while this
      // registration was unverified). Only the holder of the emailed token
      // reaches this answer; no account id or method is named.
      if (result.reason === "address_held_by_existing_account") {
        return reply.code(409).send({
          error: {
            code: "EXISTING_ACCOUNT_SIGN_IN_REQUIRED",
            message:
              "An account already uses this email address. Sign in to it the way you did before (for example with Google or Apple); this unfinished registration was not activated.",
            timestamp: new Date().toISOString(),
          },
        });
      }
      return reply.code(400).send({
        error: {
          code: "INVALID_OR_EXPIRED",
          message: "Verification link is invalid or has expired.",
          timestamp: new Date().toISOString(),
        },
      });
    }

    // Re-fetch the canonical row (the consume helper returns a
    // narrow projection); JWT payload + session inventory need it.
    const fullUser = await prisma.user.findUnique({ where: { id: result.user.id } });
    if (!fullUser) {
      return reply.code(500).send({
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Verification succeeded but the account could not be loaded.",
          timestamp: new Date().toISOString(),
        },
      });
    }

    // PRO-A1-10 — the verify link passes the same second-factor gate as every sign-in.
    const gate = await gateLoginWithMfa(req, reply, fullUser, "email_verification");
    if (gate.mfaIssued) return reply;

    // §10.2 correction — email-verification proves EMAIL POSSESSION, not a
    // password credential for this session; classify MAGIC_LINK (fails closed
    // for SSO-required Organizations; independently-allowed Personal use
    // unchanged).
    const token = signJwt(jwtPayloadFromUser(fullUser, "MAGIC_LINK"), jwtSecret, 60 * 60 * 24 * 30);
    const admitted = await recordSessionOrRefuse(req, reply, fullUser, token);
    if (!admitted) return reply;
    maybeSetWebCookie(req, reply, token);
    // OA-04 — the verification link signs the person in; that is a sign-in.
    signInSucceeded(req, {
      user: fullUser,
      sessionRowId: admitted.sessionId,
      authMethod: "MAGIC_LINK",
      method: "email_verification",
      audit: {
        action: "auth.email_verification_confirm",
        metadata: { provider: fullUser.provider, email: fullUser.email },
      },
    });

    return reply.code(200).send({ token, user: toAuthUserProjection(fullUser) });
  });

  // EV4 — email verification: resend the link. Always returns 200
  // `{ ok: true }` so the surface cannot be used for enumeration.
  app.post("/v1/auth/email/resend-verification", async (req, reply) => {
    const rl = await enforceRateLimit({
      key: `auth:email-resend:ip:${readClientIp(req)}`,
      bound: "global",
      max: AUTH_EMAIL_RESEND_RATE_LIMIT_PER_IP_PER_MIN,
      windowSec: AUTH_RATE_LIMIT_WINDOW_SEC,
    });
    if (!rl.allowed) {
      if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
      return replyRateLimited(reply, rl.resetAtMs, rl.store);
    }

    // F-06 — every branch answers the same body, including the cooldown the
    // client should wait before asking again (the real per-address window).
    const neutral = { ok: true, retryAfterSec: EMAIL_VERIFICATION_RESEND_RETRY_AFTER_SEC };
    const parsed = z
      .object({ email: z.string().email().max(320), next: z.string().max(2048).optional() })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply.code(200).send(neutral);
    }

    const spec = await processResendVerification(
      parsed.data.email,
      verificationReturnPath(parsed.data.next),
    );
    auditAuthEvent(req, {
      userId: spec.userId,
      action: "auth.email_verification_resend",
      outcome: spec.outcome,
      severity: spec.severity,
      metadata: {
        email: parsed.data.email,
        ...(spec.reason ? { reason: spec.reason } : {}),
        ...(spec.error ? { error: spec.error } : {}),
      },
    });
    return reply.code(200).send(neutral);
  });

  // ---------------------------------------------------------------------------
  // PHASE R8.1.2 — login-time MFA verify.
  //
  // Accepts the short-lived pending token issued by `gateLoginWithMfa`
  // PLUS either a TOTP `code` OR a one-time `recoveryCode`. Delegates
  // the cryptographic check to the canonical orchestrator (the same
  // path step-up uses), so the verification logic exists in EXACTLY
  // one place.
  //
  // On success: issues the canonical session JWT + cookie (identical
  //   to a non-MFA login).
  // On failure: 401 + bounded reason, audit + security event.
  //
  // Rate-limited per-userId (5 attempts / 60 s). The pending token's
  // sid is consumed on FIRST verify attempt so even a successful
  // login cannot reuse it to issue a second session.
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // AUTH-LOCKOUT-NONTOTP — the second factors a sign-in accepts are the ones the
  // person enrolled. These routes act on the SAME open sign-in challenge the
  // pending token names (mfa_pending_challenges, owned by mfa.service); they
  // never mint a session. /v1/auth/mfa/verify is still the only completion.
  // ---------------------------------------------------------------------------

  /** The open sign-in challenge the request's pending token (body or cookie) names. */
  async function openLoginChallengeFromRequest(req: FastifyRequest) {
    const cookiePending =
      (req.cookies as { proovra_mfa_pending?: string } | undefined)?.proovra_mfa_pending ?? null;
    const raw =
      typeof req.body === "object" && req.body !== null ? (req.body as Record<string, unknown>) : {};
    const token = typeof raw.mfaPendingToken === "string" ? raw.mfaPendingToken : cookiePending;
    if (!token) return null;
    let payload;
    try {
      payload = verifyMfaPendingTokenSignature(token, jwtSecret as string);
    } catch {
      return null;
    }
    const jti = typeof payload.sid === "string" ? payload.sid : null;
    if (!jti) return null;
    return loadOpenLoginChallenge({ jti, userId: payload.sub });
  }

  /**
   * What THIS person can answer a sign-in with, strongest first. A phone code
   * is offered only when the messaging provider is configured; a passkey only
   * when the WebAuthn relying party is configured (userHasActivePasskey checks
   * it).
   *
   * The code's verification attempt is recorded under a tenant: the person's
   * personal workspace or, before that exists, their earliest ACTIVE workspace
   * membership (where the phone was enrolled from). Both come from
   * persistence; nothing in the request chooses it.
   */
  async function signInMethodsFor(userId: string) {
    const [status, passkey, contact, personalTeam] = await Promise.all([
      readMfaStatus({ userId }),
      userHasActivePasskey(prisma, userId),
      resolveActiveContactFactor({ userId }),
      prisma.team.findFirst({ where: { ownerUserId: userId, isPersonal: true }, select: { id: true } }),
    ]);
    const personal =
      personalTeam ??
      (contact
        ? await prisma.teamMember
            .findFirst({
              where: { userId, status: "ACTIVE" },
              orderBy: { createdAt: "asc" },
              select: { teamId: true },
            })
            .then((m) => (m ? { id: m.teamId } : null))
        : null);
    const methods: SignInMethod[] = [];
    if (passkey) methods.push("PASSKEY");
    if (status.factors.some((f) => f.status === "ACTIVE" && f.kind === "TOTP")) methods.push("TOTP");
    const contactUsable =
      contact !== null && personal !== null && getMessagingProvider().isConfigured() ? contact : null;
    if (contactUsable) methods.push(contactUsable.kind);
    if (status.recoveryCodesRemaining > 0) methods.push("RECOVERY_CODE");
    return {
      methods,
      contact:
        contactUsable && personal
          ? {
              factorId: contactUsable.factorId,
              kind: contactUsable.kind,
              destinationMask: contactUsable.destinationMask,
              teamId: personal.id,
            }
          : null,
    };
  }

  app.post("/v1/auth/mfa/methods", async (req, reply) => {
    const challenge = await openLoginChallengeFromRequest(req);
    if (!challenge) return reply.code(401).send({ message: "mfa_pending_invalid" });
    const limited = await enforceRateLimit({
      key: `mfa-methods:${challenge.userId}`,
      bound: "global",
      max: 20,
      windowSec: 60,
    });
    if (isLimiterUnavailable(limited)) return replyLimiterUnavailable(reply, limited);
    if (!limited.allowed) return reply.code(429).send({ message: "rate_limited" });
    const raw = typeof req.body === "object" && req.body !== null ? (req.body as Record<string, unknown>) : {};
    const handoff = raw.handoff === true;
    const { methods, contact } = await signInMethodsFor(challenge.userId);

    let passkeyOptions: Record<string, unknown> | null = null;
    let passkeyHandoffUrl: string | null = null;
    if (methods.includes("PASSKEY")) {
      const built = await buildPasskeyAssertionOptions(prisma, challenge.userId);
      if (built) {
        const handoffToken = handoff ? randomBytes(32).toString("base64url") : null;
        const armed = await armLoginPasskey({
          jti: challenge.jti,
          userId: challenge.userId,
          challenge: built.challenge,
          handoffTokenHash: handoffToken ? hashLoginPasskeyHandoffToken(handoffToken) : null,
        });
        if (armed) {
          passkeyOptions = handoffToken ? null : built.options;
          passkeyHandoffUrl = handoffToken ? loginPasskeyHandoffUrl(handoffToken) : null;
        }
      }
    }
    return reply.code(200).send({
      methods,
      destinationMask: contact?.destinationMask ?? null,
      passkeyOptions,
      passkeyHandoffUrl,
    });
  });

  app.post("/v1/auth/mfa/send-code", async (req, reply) => {
    const challenge = await openLoginChallengeFromRequest(req);
    if (!challenge) return reply.code(401).send({ message: "mfa_pending_invalid" });
    const limited = await enforceRateLimit({
      key: `mfa-send-code:${challenge.userId}`,
      bound: "global",
      max: 5,
      windowSec: 600,
    });
    if (isLimiterUnavailable(limited)) return replyLimiterUnavailable(reply, limited);
    if (!limited.allowed) return reply.code(429).send({ message: "rate_limited" });
    const { contact } = await signInMethodsFor(challenge.userId);
    if (!contact) return reply.code(409).send({ message: "mfa_method_unavailable" });
    try {
      // The destination is read from the enrolled factor, never from the request.
      const resolved = await resolveStepUpDestination({ userId: challenge.userId, factorId: contact.factorId });
      const verification = await startVerification({
        teamId: contact.teamId,
        channel: resolved.kind,
        phoneE164OrRaw: resolved.destination,
        initiatedByUserId: challenge.userId,
        purpose: "SIGN_IN_MFA",
        ipAddress: req.ip ?? null,
        userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
      });
      if (verification.status === "rate_limited") return reply.code(429).send({ message: "rate_limited" });
      const armed = await armLoginContactCode({
        jti: challenge.jti,
        userId: challenge.userId,
        factorId: contact.factorId,
        verificationAttemptId: verification.attempt.id,
        teamId: contact.teamId,
      });
      if (!armed) return reply.code(401).send({ message: "mfa_pending_invalid" });
      auditAuthEvent(req, {
        userId: challenge.userId,
        action: "auth.mfa_code_sent",
        outcome: "success",
        severity: "info",
        metadata: { channel: resolved.kind },
      });
      return reply.code(200).send({ sent: true, channel: resolved.kind, destinationMask: contact.destinationMask });
    } catch (err) {
      if (err instanceof VerificationError) {
        return reply
          .code(err.code === "rate_limited" ? 429 : 503)
          .send({ message: err.code === "rate_limited" ? "rate_limited" : "mfa_method_unavailable" });
      }
      // A factor revoked between the listing and the send resolves to nothing.
      return reply.code(409).send({ message: "mfa_method_unavailable" });
    }
  });

  // The mobile app's system browser: options for, and the answer to, the passkey
  // ceremony of ONE sign-in, named by a single-use handoff token. It proves the
  // passkey; the app that holds the pending token completes the sign-in.
  const LoginPasskeyHandoffBody = z.object({
    token: z.string().min(32).max(128),
    assertion: z.record(z.string(), z.unknown()).optional(),
  });

  app.post("/v1/auth/mfa/passkey-handoff/options", async (req, reply) => {
    // PRO-A1-09 — bounded per client address.
    const optionsRl = await enforceRateLimit({
      key: `auth:mfa-passkey-handoff-options:ip:${readClientIp(req)}`,
      bound: "global",
      max: AUTH_EMAIL_VERIFY_RATE_LIMIT_PER_IP_PER_MIN,
      windowSec: AUTH_RATE_LIMIT_WINDOW_SEC,
    });
    // RG-22 (matrix review NEW-RG-22-2) — a limiter outage is 503, not a 429.
    if (isLimiterUnavailable(optionsRl)) return replyLimiterUnavailable(reply, optionsRl);
    if (!optionsRl.allowed) return replyRateLimited(reply, optionsRl.resetAtMs, optionsRl.store);
    const parsed = LoginPasskeyHandoffBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ message: "invalid_body" });
    const challenge = await loadOpenLoginChallengeByHandoff(parsed.data.token);
    if (!challenge || !challenge.passkeyChallenge) {
      return reply.code(401).send({ message: "mfa_pending_invalid" });
    }
    const built = await buildPasskeyAssertionOptions(prisma, challenge.userId, challenge.passkeyChallenge);
    if (!built) return reply.code(409).send({ message: "mfa_method_unavailable" });
    return reply.code(200).send({ passkeyOptions: built.options });
  });

  app.post("/v1/auth/mfa/passkey-handoff/answer", async (req, reply) => {
    const parsed = LoginPasskeyHandoffBody.safeParse(req.body);
    if (!parsed.success || !parsed.data.assertion) return reply.code(400).send({ message: "invalid_body" });
    const limited = await enforceRateLimit({
      key: `mfa-passkey-handoff:${hashLoginPasskeyHandoffToken(parsed.data.token)}`,
      bound: "global",
      max: 5,
      windowSec: 300,
    });
    if (isLimiterUnavailable(limited)) return replyLimiterUnavailable(reply, limited);
    if (!limited.allowed) return reply.code(429).send({ message: "rate_limited" });
    const challenge = await loadOpenLoginChallengeByHandoff(parsed.data.token);
    if (!challenge || !challenge.passkeyChallenge) {
      return reply.code(401).send({ message: "mfa_pending_invalid" });
    }
    const verified = await verifyPasskeyAssertion(prisma, {
      userId: challenge.userId,
      expectedChallenge: challenge.passkeyChallenge,
      assertion: parsed.data.assertion,
    });
    const marked =
      verified !== null &&
      (await markLoginPasskeyVerifiedByHandoff({ id: challenge.id, expectedChallenge: challenge.passkeyChallenge }));
    auditAuthEvent(req, {
      userId: challenge.userId,
      action: "auth.mfa_passkey_handoff",
      outcome: marked ? "success" : "failure",
      severity: marked ? "info" : "warning",
      metadata: {},
    });
    if (!marked) return reply.code(401).send({ message: "mfa_invalid" });
    return reply.code(200).send({ verified: true });
  });

  app.post("/v1/auth/mfa/verify", async (req, reply) => {
    // The pending token may arrive either as a body field (JSON
    // clients) OR as the `proovra_mfa_pending` HTTP-only cookie
    // (browser flows). The body wins if both are present. A request
    // with no token has no challenge to act on. A malformed body with
    // a token is not a verify attempt, so the cookie stays: it is the
    // only copy the browser holds, and page JS cannot restore it.
    const cookiePending =
      (req.cookies as { proovra_mfa_pending?: string } | undefined)
        ?.proovra_mfa_pending ?? null;
    const rawBody =
      typeof req.body === "object" && req.body !== null
        ? (req.body as Record<string, unknown>)
        : {};
    const candidateBody = {
      mfaPendingToken:
        typeof rawBody.mfaPendingToken === "string"
          ? rawBody.mfaPendingToken
          : cookiePending ?? "",
      code: rawBody.code,
      recoveryCode: rawBody.recoveryCode,
      passkeyAssertion: rawBody.passkeyAssertion,
      contactCode: rawBody.contactCode,
      passkeyHandoff: rawBody.passkeyHandoff,
    };
    if (!candidateBody.mfaPendingToken) {
      return reply.code(401).send({ message: "mfa_pending_invalid" });
    }
    const parsed = LoginMfaVerifyBody.safeParse(candidateBody);
    if (!parsed.success) {
      return reply.code(400).send({ message: "invalid_body" });
    }
    const body = parsed.data;

    // 1) Verify the pending token SIGNATURE. R8.1.3 moved the
    //    actual replay-protection check off the in-process deny list
    //    and onto the durable `MfaPendingChallenge` row (consumed
    //    below in step 2.5 with a single atomic UPDATE).
    let pendingPayload;
    try {
      pendingPayload = verifyMfaPendingTokenSignature(
        body.mfaPendingToken,
        jwtSecret,
      );
    } catch (err) {
      clearMfaPendingCookie(req, reply);
      const reason =
        err instanceof Error ? err.message : "pending_token_invalid";
      // PRO-S1-01 — a pending token that fails its signature names no
      // account (it runs before the limiter): logged, not chained.
      logAnonymousAuthOutcome(req, "auth.mfa_verify", reason);
      safeEmitSecurityEvent({
        teamId: null,
        eventType: "auth_login_failed",
        severity: "WARNING",
        details: { reason: "mfa_pending_token_invalid" },
      });
      return reply.code(401).send({ message: "mfa_pending_invalid" });
    }

    const userId = pendingPayload.sub;
    const challengeJti =
      typeof pendingPayload.sid === "string" ? pendingPayload.sid : null;
    if (!challengeJti) {
      // Should never happen — signMfaPendingToken always sets sid.
      clearMfaPendingCookie(req, reply);
      return reply.code(401).send({ message: "mfa_pending_invalid" });
    }
    if (await loginMfaIsRateLimited(userId)) {
      // F-01 — logged, not chained (see logAuthRateLimited).
      req.log.warn({ action: "auth.mfa_verify", userId, scope: "user" }, "auth.rate_limited");
      return reply.code(429).send({ message: "rate_limited" });
    }

    // PRO-A1-05 — claim one checked attempt before the answer is looked at.
    const attempt = await claimLoginChallengeAttempt({ jti: challengeJti, userId });
    if (attempt !== "ok") {
      clearMfaPendingCookie(req, reply);
      auditAuthEvent(req, {
        userId,
        action: "auth.mfa_verify",
        outcome: "failure",
        severity: "warning",
        metadata: { reason: `challenge_${attempt}` },
      });
      // A replayed (completed) challenge keeps its own answer.
      return reply.code(401).send({ message: attempt === "consumed" ? "mfa_challenge_already_used" : "mfa_challenge_expired" });
    }

    // 2) Verify the second factor. Exactly one of code|recoveryCode
    //    was guaranteed by zod refine().
    let verifyOk = false;
    let verifyMethod: "totp" | "recovery_code" | "passkey" | "contact_code" = "totp";
    if (body.passkeyAssertion || body.passkeyHandoff || body.contactCode) {
      // AUTH-LOCKOUT-NONTOTP — answered against the state this sign-in's own
      // challenge row carries; another sign-in's ceremony or code cannot.
      const open = await loadOpenLoginChallenge({ jti: challengeJti, userId });
      if (body.passkeyAssertion) {
        verifyMethod = "passkey";
        verifyOk =
          open !== null &&
          open.passkeyChallenge !== null &&
          (await verifyPasskeyAssertion(prisma, {
            userId,
            expectedChallenge: open.passkeyChallenge,
            assertion: body.passkeyAssertion,
          })) !== null;
      } else if (body.passkeyHandoff) {
        verifyMethod = "passkey";
        verifyOk = open !== null && open.passkeyVerifiedAt !== null;
      } else {
        verifyMethod = "contact_code";
        if (open?.contactFactorId && open.contactVerificationAttemptId && open.contactTeamId) {
          try {
            // Re-read the factor: one revoked since the code was sent answers nothing.
            const resolved = await resolveStepUpDestination({ userId, factorId: open.contactFactorId });
            const checked = await checkVerification({
              teamId: open.contactTeamId,
              phoneE164OrRaw: resolved.destination,
              code: body.contactCode!,
              initiatedByUserId: userId,
              verificationAttemptId: open.contactVerificationAttemptId,
              ipAddress: req.ip ?? null,
            });
            verifyOk = checked.status === "approved";
          } catch {
            verifyOk = false;
          }
        }
      }
    } else if (body.code) {
      verifyMethod = "totp";
      const r = await verifyActiveTotp({
        userId,
        code: body.code,
      });
      verifyOk = r.ok;
    } else if (body.recoveryCode) {
      verifyMethod = "recovery_code";
      // B1-F-002 — checking a recovery code spends it, so it is checked only
      // for a sign-in that can still complete. A spent or expired pending
      // token (a replay) must not burn one of the person's codes.
      if (await loadOpenLoginChallenge({ jti: challengeJti, userId })) {
        const r = await consumeRecoveryCode({
          userId,
          code: body.recoveryCode,
          ipAddress: req.ip ?? null,
        });
        verifyOk = r.ok;
      }
    }

    if (!verifyOk) {
      // Do NOT clear the pending cookie here — the user may retry
      // within the 5-min window. Rate-limit above bounds the retries.
      // PRO-A1-05 — the last allowed failed attempt ends the challenge.
      await recordPendingChallengeFailure(challengeJti);
      auditAuthEvent(req, {
        userId,
        action: "auth.mfa_verify",
        outcome: "failure",
        severity: "warning",
        metadata: { method: verifyMethod },
      });
      safeEmitSecurityEvent({
        teamId: null,
        eventType: "auth_login_failed",
        severity: "WARNING",
        details: {
          actorUserId: userId,
          phase: "mfa_verify",
          method: verifyMethod,
        },
      });
      return reply.code(401).send({ message: "mfa_invalid" });
    }

    // 2.5) Atomically consume the durable pending challenge. This is
    //      R8.1.3's source-of-truth replay check — works across
    //      instances/regions because the WHERE clause includes
    //      `consumedAt: null` AND `expiresAt > now`. If a parallel
    //      verify already won the race (replay) or the challenge
    //      expired between signature-verify and now, this fails.
    const consume = await consumeMfaPendingChallenge({
      jti: challengeJti,
      expectedUserId: userId,
      expectedPurpose: "LOGIN",
    });
    if (!consume.ok) {
      clearMfaPendingCookie(req, reply);
      auditAuthEvent(req, {
        userId,
        action: "auth.mfa_verify",
        outcome: "failure",
        severity: "warning",
        metadata: {
          reason: consume.reason ?? "challenge_consume_failed",
          method: verifyMethod,
        },
      });
      const msg =
        consume.reason === "expired"
          ? "mfa_challenge_expired"
          : consume.reason === "already_consumed"
            ? "mfa_challenge_already_used"
            : "mfa_pending_invalid";
      return reply.code(401).send({ message: msg });
    }

    // 3) Success — load user (re-fetch so we get current platformRole
    //    and provider) and issue the canonical session.
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      // Vanishingly rare: pending token was issued but the user was
      // hard-deleted in the 5-minute window. Fail closed.
      return reply.code(401).send({ message: "user_not_found" });
    }
    // B-05 (IDENT-010) — a pending token issued before the account closed
    // must not mint a session after it: the new iat would pass the closure's
    // ALL_FOR_USER revocation.
    if (await isAccountClosed(user.id, prisma)) {
      clearMfaPendingCookie(req, reply);
      return reply.code(401).send({ message: "mfa_pending_invalid" });
    }
    /**
     * 2026-10-28 — SSO PROVENANCE SURVIVES THE MFA STEP. The SAML ACS and the
     * OIDC callback reach this endpoint too, and they sign their VERIFIED
     * provenance (method, connection, primary-ceremony time, IdP context and
     * instant) into the pending token. It is server-signed and its challenge
     * row was consumed above, so it is carried into the final session rather
     * than collapsed to PASSWORD — which dropped the connection and left an
     * SSO-required Organization refusing a session that had in fact come
     * through its IdP. Every other pending token keeps PASSWORD, unchanged.
     */
    const ssoProvenance =
      (pendingPayload.authMethod === "SAML" || pendingPayload.authMethod === "OIDC") &&
      typeof pendingPayload.ssoConnId === "string" &&
      pendingPayload.ssoConnId.length > 0
        ? {
            authMethod: pendingPayload.authMethod,
            ssoConnId: pendingPayload.ssoConnId,
            authAt:
              typeof pendingPayload.authAt === "number"
                ? pendingPayload.authAt
                : Math.floor(Date.now() / 1000),
            idp: {
              authnContext:
                typeof pendingPayload.idpCtx === "string" ? pendingPayload.idpCtx : null,
              authAt:
                typeof pendingPayload.idpAuthAt === "number"
                  ? new Date(pendingPayload.idpAuthAt * 1000)
                  : null,
            },
          }
        : null;
    // PRO-008 (AUTH-02) / PRA-A-14 — the PRIMARY ceremony survives the second
    // factor: a social primary stays SOCIAL_OAUTH and an email-verification
    // link stays MAGIC_LINK (it proved mailbox possession, never a password).
    // Only the three non-SSO values gateLoginWithMfa signs are read from the
    // server-signed pending token; SAML/OIDC come only with their verified
    // connection (ssoProvenance); anything else is the password ceremony.
    const primaryAuthMethod: SupportedAuthProvenance =
      ssoProvenance?.authMethod ?? nonSsoPrimaryCeremony(pendingPayload.authMethod);
    const token = signJwt(
      {
        // §10.3 correction — MFA AUGMENTS the primary method (PASSWORD for an
        // email/password login; SAML/OIDC when the pending token carries a
        // verified SSO provenance), it does not replace it. Preserve the
        // primary provenance + record mfaAt.
        ...jwtPayloadFromUser(
          {
            id: user.id,
            provider: user.provider,
            email: user.email,
            platformRole: user.platformRole,
          },
          primaryAuthMethod,
        ),
        ...(ssoProvenance
          ? { authAt: ssoProvenance.authAt, ssoConnId: ssoProvenance.ssoConnId }
          : {}),
        mfaAt: Math.floor(Date.now() / 1000),
      },
      jwtSecret,
      60 * 60 * 24 * 30,
    );

    // PRA-A-04 — no login_completed and no success audit here: the second
    // factor is proven, but the sign-in succeeds only once its session is
    // admitted below (signInSucceeded).
    if (verifyMethod === "recovery_code") {
      // B1-F-002 — a spent recovery code is its own entry on the person's
      // "Account & security activity" timeline (GET
      // /v1/identity-security/security-events reads `auth.*` audit rows for
      // the caller), with how many remain: a code they did not use is the
      // sign of a leaked batch, and a low count is the cue to generate more.
      // There is no security-alert email or push channel in the product.
      const remaining = await prisma.mfaRecoveryCode
        .count({ where: { userId: user.id, usedAt: null, batchInvalidatedAt: null } })
        .catch(() => null);
      auditAuthEvent(req, {
        userId: user.id,
        action: "auth.mfa_recovery_code_used",
        outcome: "success",
        severity: "warning",
        resourceId: user.id,
        metadata: { recoveryCodesRemaining: remaining },
      });
    }

    // Clear the pending cookie + set the canonical session cookie
    // in a single response. After this point the pending token is
    // useless — the durable challenge row's `consumedAt` was flipped
    // atomically above, so any replay attempt is rejected by the
    // database before any side effect can occur.
    void consume; // keep var alive for telemetry diff in followups
    // Session-inventory parity (2026-07-16). This is the completion path
    // for EVERY MFA-enrolled login (any provider): the primary-credential
    // handlers return early at their MFA gate, so this handler is where
    // the real session is issued. It previously set the cookie without
    // writing an AuthenticatedSession row, leaving MFA users with an
    // empty session list. Same canonical helper as every other path.
    let sessionRowId: string;
    if (ssoProvenance) {
      const completion = await recordSsoSessionThroughMfa(req, user, token, ssoProvenance, ssoProvenance.idp);
      if (!completion.allowed) {
        clearMfaPendingCookie(req, reply);
        auditAuthEvent(req, {
          userId: user.id,
          action: "auth.mfa_verify",
          outcome: "blocked",
          severity: "warning",
          resourceId: user.id,
          metadata: { method: verifyMethod, authMethod: primaryAuthMethod, reason: completion.reason },
        });
        return reply.code(403).send({ message: completion.reason });
      }
      sessionRowId = completion.sessionId;
    } else {
      const admitted = await recordSessionOrRefuse(req, reply, user, token);
      if (!admitted) {
        auditAuthEvent(req, {
          userId: user.id,
          action: "auth.mfa_verify",
          outcome: "blocked",
          severity: "warning",
          resourceId: user.id,
          metadata: { method: verifyMethod, authMethod: primaryAuthMethod, reason: "session_unavailable" },
        });
        return reply;
      }
      sessionRowId = admitted.sessionId;
    }
    // PRA-A-04 — recorded only now, for the admitted session.
    signInSucceeded(req, {
      user,
      sessionRowId,
      authMethod: primaryAuthMethod,
      method: `mfa_${verifyMethod}`,
      audit: { action: "auth.mfa_verify", metadata: { method: verifyMethod } },
    });
    clearMfaPendingCookie(req, reply);
    maybeSetWebCookie(req, reply, token);
    return reply.code(200).send({ token, user: toAuthUserProjection(user) });
  });

  // IDENT-007 — the last step of a sign-in that had to enrol a factor. The
  // enrolment token proves the primary sign-in; a factor verified during it
  // proves the second. The new session keeps the primary provenance, exactly as
  // /v1/auth/mfa/verify does, and the enrolment token ends here.
  app.post("/v1/auth/mfa/enrollment/complete", { preHandler: requireAuth }, async (req, reply) => {
    if (req.user?.tokenScope !== MFA_ENROLLMENT_SCOPE) {
      return reply.code(403).send({ message: "mfa_enrollment_token_required" });
    }
    const userId = req.user.sub;
    const credential = resolveSessionCredential(req);
    const enrolledFactorId = credential ? enrolledFactorIdOf(credential.token) : null;
    const factor = enrolledFactorId
      ? await prisma.mfaFactor.findFirst({
          where: { id: enrolledFactorId, userId, status: "ACTIVE" },
          select: { id: true },
        })
      : null;
    if (!factor) {
      return reply.code(409).send({ message: "mfa_factor_not_enrolled" });
    }
    // PRO-A1-01 — another ACTIVE factor: the account was already protected.
    const otherActive = await prisma.mfaFactor.findFirst({
      where: { userId, status: "ACTIVE", revokedAt: null, id: { not: factor.id } },
      select: { id: true },
    });
    if (otherActive) {
      clearMfaEnrollmentCookie(req, reply);
      auditAuthEvent(req, {
        userId,
        action: "auth.mfa_enrollment_completed",
        outcome: "blocked",
        severity: "warning",
        resourceId: userId,
        metadata: { reason: "factor_already_held" },
      });
      return reply.code(409).send({ message: "mfa_factor_already_held" });
    }
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return reply.code(401).send({ message: "mfa_pending_invalid" });
    }
    // B-05 (IDENT-010) — a closed account never completes a sign-in.
    if (await isAccountClosed(user.id, prisma)) {
      clearMfaEnrollmentCookie(req, reply);
      return reply.code(401).send({ message: "mfa_pending_invalid" });
    }
    const authMethod = resolveSupportedProvenance(req.user.authMethod) ?? "PASSWORD";
    const token = signJwt(
      {
        ...jwtPayloadFromUser(
          { id: user.id, provider: user.provider, email: user.email, platformRole: user.platformRole },
          authMethod,
        ),
        ...(req.user.authAt ? { authAt: req.user.authAt } : {}),
        ...(req.user.ssoConnId ? { ssoConnId: req.user.ssoConnId } : {}),
        mfaAt: Math.floor(Date.now() / 1000),
      },
      jwtSecret,
      60 * 60 * 24 * 30,
    );
    // PRA-A-04 — the success audit is written below, once the new session is admitted.
    if (req.user.sessionIdHash) {
      await revokeSession({
        teamId: null,
        userId: user.id,
        sessionIdHash: req.user.sessionIdHash,
        reason: "USER_LOGGED_OUT",
        actorUserId: user.id,
      });
    }
    const ssoMethod = authMethod === "SAML" || authMethod === "OIDC" ? authMethod : null;
    let sessionRowId: string;
    if (ssoMethod && req.user.ssoConnId) {
      const completion = await recordSsoSessionThroughMfa(req, user, token, {
        authMethod: ssoMethod,
        ssoConnId: req.user.ssoConnId,
      });
      if (!completion.allowed) {
        clearMfaEnrollmentCookie(req, reply);
        auditAuthEvent(req, {
          userId: user.id,
          action: "auth.mfa_enrollment_completed",
          outcome: "blocked",
          severity: "warning",
          resourceId: user.id,
          metadata: { method: authMethod, reason: completion.reason },
        });
        return reply.code(403).send({ message: completion.reason });
      }
      sessionRowId = completion.sessionId;
    } else {
      const admitted = await recordSessionOrRefuse(req, reply, user, token);
      if (!admitted) {
        auditAuthEvent(req, {
          userId: user.id,
          action: "auth.mfa_enrollment_completed",
          outcome: "blocked",
          severity: "warning",
          resourceId: user.id,
          metadata: { method: authMethod, reason: "session_unavailable" },
        });
        return reply;
      }
      sessionRowId = admitted.sessionId;
    }
    clearMfaEnrollmentCookie(req, reply);
    maybeSetWebCookie(req, reply, token);
    // OA-04 — a sign-in finished by enrolling the required second factor.
    // PRA-A-04 — recorded (analytics + success audit) only for the admitted session.
    signInSucceeded(req, {
      user,
      sessionRowId,
      authMethod,
      method: "mfa_enrollment_completed",
      audit: { action: "auth.mfa_enrollment_completed", metadata: { method: authMethod } },
    });
    return reply.code(200).send({ token, user: toAuthUserProjection(user) });
  });

  // AUD-020 — sign-out ENDS the session; it does not merely forget the cookie.
  //
  // This used to clear the browser cookie and answer 200 while the token itself
  // stayed valid for the rest of its 30 days: a copied bearer, or the same
  // cookie value replayed, kept working after the person had signed out.
  //
  // Now the presented credential — bearer first, else the session cookie, the
  // same resolution `requireAuth` uses — is verified and THAT session is
  // revoked through the canonical registry (SINGLE_SESSION by its sid) and its
  // inventory row ended. Only this session: the person stays signed in on their
  // other devices; "sign out all devices" remains its own explicit action.
  //
  // FAIL CLOSED: when the revocation cannot be recorded the response is 503
  // `logout_incomplete`, never a false 200; the cookie is KEPT (B8-F-001).
  app.post("/v1/auth/logout", async (req, reply) => {
    clearMfaEnrollmentCookie(req, reply);
    let userId: string | null = null;
    const credential = resolveSessionCredential(req);
    let payload: ReturnType<typeof verifyJwt> | null = null;
    if (credential) {
      try {
        payload = verifyJwt(credential.token, jwtSecret);
        userId = payload.sub;
      } catch {
        // An invalid or expired token has no live session to end.
        payload = null;
      }
    }

    // B8-F-001 — cleared only after the session ended (or none was live).
    const clearSessionCookie = () => {
      if (req.headers["x-web-client"] === "1" || credential?.source === "cookie") {
        // AUD-021 exact host/origin parsing lives in the helper.
        // B8-F-007 — also ends a session the SSO/SAML setters wrote on SSO_COOKIE_DOMAIN.
        for (const domain of sessionCookieClearDomains(
          req.headers.host,
          typeof req.headers.origin === "string" ? req.headers.origin : undefined,
        )) {
          reply.clearCookie("proovra_session", { path: "/", domain });
        }
      }
    };

    let sessionEnded = false;
    if (
      payload &&
      payload.mfa !== "pending" &&
      typeof payload.sid === "string" &&
      payload.sid.length > 0
    ) {
      try {
        await endOwnSession({
          userId: payload.sub,
          sessionIdHash: hashSessionId(payload.sid),
          reason: "USER_LOGGED_OUT",
          inventoryReason: "USER_LOGOUT",
        });
        sessionEnded = true;
      } catch (err) {
        req.log.error(
          {
            requestId: req.id,
            errorMessage: err instanceof Error ? err.message : "logout_revocation_failed",
          },
          "auth.logout_revocation_failed",
        );
        auditAuthEvent(req, {
          userId,
          action: "auth.logout",
          outcome: "failure",
          metadata: { reason: "revocation_unavailable" },
        });
        return reply.code(503).send({
          ok: false,
          error: { code: "logout_incomplete" },
        });
      }
    }

    clearSessionCookie();
    // PRO-S1-01 — only a sign-out that ended a session is an audit fact; a
    // cookie-less (or already-dead) logout is anonymous, gate-exempt and
    // unthrottled, so it is logged and counted instead of chained.
    if (sessionEnded) {
      auditAuthEvent(req, {
        userId,
        action: "auth.logout",
        outcome: "success",
        metadata: {
          webClient: req.headers["x-web-client"] === "1",
          sessionEnded,
        },
      });
    } else {
      logAnonymousAuthOutcome(req, "auth.logout", "no_live_session");
    }

    return reply.code(200).send({ ok: true });
  });

  app.get("/v1/auth/me", { preHandler: requireAuth }, async (req: FastifyRequest) => {
    const userId = getAuthUserId(req);
    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user) return { user: null };

    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        firstName: user.firstName,
        lastName: user.lastName,
        avatarUrl: user.avatarUrl,
        locale: user.locale,
        timezone: user.timezone,
        country: user.country,
        bio: user.bio,
        provider: user.provider,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        ...(user.platformRole === "admin" ? { role: "admin" as const } : {}),
      },
    };
  });

  // ---------------------------------------------------------------------------
  // PHASE R8.1.9 — session-light: lightweight "am I signed in?" probe.
  //
  // UX-ONLY endpoint. Returns ONLY { authenticated: boolean }. Never
  // returns user id, email, team, workspace, role, capabilities,
  // pending MFA state, or error detail. Used by surfaces (e.g. the
  // MFA recovery verify page) that need to choose between
  // "Continue to home" vs "Return to sign in" without revealing
  // whose session is present.
  //
  // Hard rules:
  //   - NEVER mutates session state.
  //   - NEVER refreshes the session cookie.
  //   - Pending MFA tokens (mfa: "pending") are NOT authenticated.
  //   - Invalid / expired / missing tokens collapse to false.
  //   - Failure to read the session revocation registry collapses
  //     to false (fail-closed for the boolean — better to send
  //     the user back to /login on a Prisma blip than to spuriously
  //     claim a session exists).
  // ---------------------------------------------------------------------------
  app.get("/v1/auth/session-light", async (req) => {
    try {
      const authHeader = req.headers.authorization ?? "";
      const bearer = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const cookieToken =
        (req.cookies as { proovra_session?: string } | undefined)
          ?.proovra_session ?? null;
      const token = bearer || cookieToken;
      if (!token) return { authenticated: false };

      const payload = verifyJwt(token, jwtSecret);
      // Pending MFA tokens are NOT a session — they only authorize
      // the verify-mfa endpoint.
      if (payload.mfa === "pending") return { authenticated: false };
      // PRO-A1-13 — restricted-scope tokens are refused by every ordinary route.
      if (isRestrictedScope((payload as { scope?: unknown }).scope)) return { authenticated: false };

      // Confirm the session is not on the revocation deny list.
      // We don't fail open on a registry read error — the boolean
      // collapses to false.
      //
      // B1-F-013 (free-audit 0ea0) — ONE READING OF "SIGNED IN". This probe
      // checked signature, pending and the deny list only, so it answered
      // true for a token the auth middleware refuses: an unsupported provenance, a
      // token with no `sid`/`iat` (unrevocable), or a session whose inventory
      // row records it as ended. The same three refusals apply here, in the
      // same order, so the probe is false whenever every route would 401.
      if (resolveSupportedProvenance(payload.authMethod) === null) {
        return { authenticated: false };
      }
      const sid = typeof payload.sid === "string" && payload.sid.length > 0 ? payload.sid : null;
      const iat = typeof payload.iat === "number" ? payload.iat : null;
      if (sid === null || iat === null) return { authenticated: false };
      try {
        const { isSessionRevoked, hashSessionId } = await import(
          "../services/identity-security/session-revocation.service.js"
        );
        const revoked = await isSessionRevoked({
          userId: payload.sub,
          sessionIdHash: hashSessionId(sid),
          iat,
        });
        if (revoked) return { authenticated: false };
        const sessionRow = await prisma.authenticatedSession.findFirst({
          where: { userId: payload.sub, sessionIdHash: hashSessionId(sid) },
          select: { revokedAtUtc: true },
        });
        if (sessionRow?.revokedAtUtc) return { authenticated: false };
      } catch {
        return { authenticated: false };
      }
      return { authenticated: true };
    } catch {
      // Invalid signature, expired token, malformed payload —
      // collapse to false. NEVER expose the specific reason.
      return { authenticated: false };
    }
  });
}