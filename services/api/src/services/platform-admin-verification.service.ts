import type { PrismaClient } from "@prisma/client";
import {
  PLATFORM_ADMIN_MFA_WINDOW_SECONDS,
  PLATFORM_ADMIN_REVERIFY_PURPOSE,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../db.js";

/**
 * OA-23 / OA-34 (owner decision 2D, 2026-12-05) — HOW RECENTLY THIS SESSION
 * VERIFIED A SECOND FACTOR, FOR THE PLATFORM ADMIN CONTEXT.
 *
 * Before this the platform gate asked only whether the session had EVER
 * verified a second factor (`mfaAt` in a token that lives thirty days). The
 * rule now: the privileged admin context needs a second factor verified within
 * the previous thirty minutes.
 *
 * Two things count as a verification, both bound to THIS session:
 *   1. the sign-in's own second-factor check (`mfaAt`, server-signed); and
 *   2. an APPROVED step-up challenge of purpose PLATFORM_ADMIN_REVERIFY that
 *      this user started from this session — the in-place re-verification.
 *      It is answered by an enrolled factor through the existing step-up
 *      service, with that service's replay protection and rate limits.
 *
 * What does NOT change: a session that never verified a second factor is still
 * refused outright (`mfa_required`) and cannot become privileged by answering
 * a challenge — it signs in again, exactly as before. A lapsed window never
 * ends the ordinary session; it only withholds the admin context.
 *
 * FAIL CLOSED: a lookup that throws is "re-verification required", never
 * "verified".
 */
export type PlatformSessionVerification =
  | {
      state: "verified";
      /** Epoch seconds of the verification that currently counts. */
      verifiedAtSec: number;
      /** Epoch seconds at which the admin context lapses. */
      expiresAtSec: number;
      via: "sign_in" | "reverification";
    }
  | { state: "reverification_required"; lastVerifiedAtSec: number | null }
  | { state: "mfa_required" };

export type PlatformSessionFacts = {
  userId: string;
  /** `req.user.mfaAt` — epoch seconds, or null when the session never verified. */
  mfaAtSec: number | null | undefined;
  /** `req.user.sessionIdHash` — the session a re-verification is bound to. */
  sessionIdHash: string | null | undefined;
};

export async function resolvePlatformSessionVerification(
  facts: PlatformSessionFacts,
  client: PrismaClient = defaultPrisma,
  nowMs: number = Date.now(),
): Promise<PlatformSessionVerification> {
  if (typeof facts.mfaAtSec !== "number") return { state: "mfa_required" };
  const nowSec = Math.floor(nowMs / 1000);
  const windowStartSec = nowSec - PLATFORM_ADMIN_MFA_WINDOW_SECONDS;

  if (facts.mfaAtSec > windowStartSec) {
    return {
      state: "verified",
      verifiedAtSec: facts.mfaAtSec,
      expiresAtSec: facts.mfaAtSec + PLATFORM_ADMIN_MFA_WINDOW_SECONDS,
      via: "sign_in",
    };
  }

  // A re-verification is only ever attributable to a session that has an id.
  if (!facts.sessionIdHash) {
    return { state: "reverification_required", lastVerifiedAtSec: facts.mfaAtSec };
  }

  let latest: { approvedAtUtc: Date | null } | null;
  try {
    latest = await client.stepUpChallenge.findFirst({
      where: {
        initiatedByUserId: facts.userId,
        purpose: PLATFORM_ADMIN_REVERIFY_PURPOSE,
        sessionIdHash: facts.sessionIdHash,
        status: "APPROVED",
        approvedAtUtc: { gt: new Date(windowStartSec * 1000) },
        // A factor-answered approval only: the challenge names the enrolled
        // factor it was minted for (never a password or a young session).
        factorId: { not: null },
      },
      orderBy: { approvedAtUtc: "desc" },
      select: { approvedAtUtc: true },
    });
  } catch {
    return { state: "reverification_required", lastVerifiedAtSec: facts.mfaAtSec };
  }

  if (latest?.approvedAtUtc) {
    const verifiedAtSec = Math.floor(latest.approvedAtUtc.getTime() / 1000);
    return {
      state: "verified",
      verifiedAtSec,
      expiresAtSec: verifiedAtSec + PLATFORM_ADMIN_MFA_WINDOW_SECONDS,
      via: "reverification",
    };
  }
  return { state: "reverification_required", lastVerifiedAtSec: facts.mfaAtSec };
}

/** The same question, asked of a request `requireAuth` has populated. */
export async function resolveRequestPlatformVerification(
  req: { user?: { sub: string; mfaAt?: number | null; sessionIdHash?: string | null } },
  client: PrismaClient = defaultPrisma,
): Promise<PlatformSessionVerification> {
  if (!req.user) return { state: "mfa_required" };
  return resolvePlatformSessionVerification(
    { userId: req.user.sub, mfaAtSec: req.user.mfaAt, sessionIdHash: req.user.sessionIdHash },
    client,
  );
}
