import type { FastifyReply, FastifyRequest } from "fastify";
import { createErrorResponse, ErrorCode } from "../errors.js";
import { requireAuth } from "./auth.js";
import { resolvePlatformAdmin } from "../services/platform-admin.service.js";
import {
  PLATFORM_ADMIN_MFA_REQUIRED,
  PLATFORM_ADMIN_MFA_WINDOW_SECONDS,
  PLATFORM_ADMIN_REVERIFICATION_REQUIRED,
  PLATFORM_ADMIN_REVERIFY_PURPOSE,
} from "@proovra/shared";
import {
  resolveRequestPlatformVerification,
  type PlatformSessionVerification,
} from "../services/platform-admin-verification.service.js";

/**
 * AUD-0021 — did this request's session verify a second factor? (`mfaAt` is set
 * only by an MFA challenge or enrollment.) Every place that grants PLATFORM
 * authority asks this as well as the platform-admin resolver.
 */
export function platformSessionVerifiedMfa(req: FastifyRequest): boolean {
  return typeof (req.user as { mfaAt?: number | null } | undefined)?.mfaAt === "number";
}

/**
 * OA-23 (owner decision 2D) — is this request's session CURRENTLY verified for
 * the platform admin context: a second factor verified within the previous 30
 * minutes, at sign-in or by an in-place re-verification from this session.
 * Every place that grants PLATFORM authority outside `requirePlatformAdmin`
 * asks this. A positive answer also marks the request as acting in the
 * platform admin context (see `markPlatformAdminContext`).
 */
export async function platformSessionCurrentlyVerified(req: FastifyRequest): Promise<boolean> {
  const verification = await resolveRequestPlatformVerification(req);
  if (verification.state !== "verified") return false;
  markPlatformAdminContext(req);
  return true;
}

/**
 * OA-23 — a request that passed a platform-authority gate. The step-up
 * middleware reads this to demand that an approval spent on a platform
 * mutation is at most five minutes old.
 */
export function markPlatformAdminContext(req: FastifyRequest): void {
  (req as FastifyRequest & { platformAdminContext?: boolean }).platformAdminContext = true;
}
export function inPlatformAdminContext(req: unknown): boolean {
  return (req as { platformAdminContext?: boolean } | null)?.platformAdminContext === true;
}

/**
 * OA-23 / OA-34 — the refusal for a platform administrator whose session is
 * not currently verified. Two distinct, machine-readable reasons:
 *   PLATFORM_ADMIN_MFA_REQUIRED            the session never verified a second
 *                                          factor: sign in again with it.
 *   PLATFORM_ADMIN_REVERIFICATION_REQUIRED the 30-minute window lapsed: the
 *                                          session is kept; answer a
 *                                          PLATFORM_ADMIN_REVERIFY challenge
 *                                          and repeat the request.
 */
export function platformVerificationRefusal(
  verification: Exclude<PlatformSessionVerification, { state: "verified" }>,
): { reason: string; message: string; details: Record<string, unknown> } {
  if (verification.state === "mfa_required") {
    return {
      reason: PLATFORM_ADMIN_MFA_REQUIRED,
      message:
        "Platform administration requires a session verified with a second factor. Sign in again and complete the second-factor check.",
      details: { reason: PLATFORM_ADMIN_MFA_REQUIRED },
    };
  }
  return {
    reason: PLATFORM_ADMIN_REVERIFICATION_REQUIRED,
    message:
      "Platform administration needs your second factor verified within the last 30 minutes. Verify again to continue; you stay signed in.",
    details: {
      reason: PLATFORM_ADMIN_REVERIFICATION_REQUIRED,
      purpose: PLATFORM_ADMIN_REVERIFY_PURPOSE,
      windowSeconds: PLATFORM_ADMIN_MFA_WINDOW_SECONDS,
    },
  };
}

/**
 * THE platform-admin gate for every `/v1/admin/*` route.
 *
 * ADM-001 (2026-08-27): the decision now comes from `resolvePlatformAdmin`,
 * which reads current authoritative state on every request. A token carrying a
 * historical `role: "admin"` claim no longer grants anything — see the module
 * comment on `platform-admin.service.ts` for why the claim is advisory only.
 *
 * A presented-but-withdrawn grant is logged at WARN. It is not an error (the
 * denial is correct and expected after an offboarding) but it is the signal an
 * operator wants when a demoted account keeps knocking, and it would otherwise
 * be indistinguishable from an ordinary non-admin 403.
 */
export async function requirePlatformAdmin(
  req: FastifyRequest,
  reply: FastifyReply
) {
  await requireAuth(req, reply);
  if (reply.sent) return;

  const userId = req.user!.sub;
  const role =
    (req.user as { platformRole?: string | null; role?: string | null } | undefined)
      ?.platformRole ??
    (req.user as { role?: string | null } | undefined)?.role ??
    null;

  const decision = await resolvePlatformAdmin(userId, role);

  if (!decision.allowed) {
    if (decision.claimedAdmin) {
      req.log.warn(
        {
          userId,
          source: decision.source,
          url: req.url,
        },
        "admin.stale_platform_admin_claim_refused"
      );
    }
    return reply.code(403).send(
      createErrorResponse(
        ErrorCode.FORBIDDEN,
        req.id,
        undefined,
        "Admin access required"
      )
    );
  }
  // AUD-0021 — platform authority needs a session that VERIFIED a second
  // factor (`mfaAt`, set only by an MFA challenge or enrollment). Sign-in
  // already requires it for platform administrators; this refuses every other
  // way a session could arrive here without one (tokens issued before the
  // rule, an OAuth or SSO session, an extension token).
  //
  // OA-23 (owner decision 2D) — and that verification must be RECENT: within
  // the previous 30 minutes, at sign-in or by an in-place re-verification
  // from this same session. A lapsed window is a distinct refusal that keeps
  // the ordinary session (no 401, nothing revoked).
  const verification = await resolveRequestPlatformVerification(req);
  if (verification.state !== "verified") {
    const refusal = platformVerificationRefusal(verification);
    req.log.warn(
      { userId, url: req.url },
      verification.state === "mfa_required"
        ? "admin.platform_session_without_mfa_refused"
        : "admin.platform_session_reverification_required",
    );
    return reply.code(403).send(
      createErrorResponse(ErrorCode.FORBIDDEN, req.id, refusal.details, refusal.message)
    );
  }
  markPlatformAdminContext(req);
}
