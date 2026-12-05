/**
 * Phase 19 — `requireStepUpForSensitiveAction` middleware helper.
 *
 * One reusable helper that every sensitive route calls AFTER its
 * permission check but BEFORE its mutation. Returns null on success;
 * on failure it writes a structured response and returns the response
 * so the route can early-return.
 *
 * Failure modes:
 *   - missing `x-proovra-step-up-challenge-id` header -> 401
 *     STEP_UP_REQUIRED (frontend can start a challenge and retry).
 *   - challenge not found / expired / wrong purpose / wrong resource
 *     -> 401 STEP_UP_REQUIRED.
 *   - challenge OK but current risk level is CRITICAL -> 403
 *     HIGH_RISK_ACTION_BLOCKED.
 *
 * Hard invariants:
 *   - The challenge is consumed (single-use) inside this helper.
 *     The caller MUST proceed with the mutation in the same request.
 *   - The risk level is read AFTER consumption — so risk that arrived
 *     between challenge approval and action still blocks. The order
 *     is: consume -> read risk -> proceed or block.
 *   - Critical risk fires `high_risk_action_blocked` SecurityEvent;
 *     step-up-required fires `high_risk_action_step_up_required`.
 *   - Errors never leak the OTP code, raw phone, or session token.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import type { PrismaClient } from "@prisma/client";
import {
  PLATFORM_ADMIN_STEP_UP_MAX_AGE_SECONDS,
  type StepUpPurpose,
  type StepUpRefusalReason,
  riskBlocksAction,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { safeEmitSecurityEvent } from "../security/security-event.service.js";
import {
  StepUpError,
  consumeApprovedChallenge,
} from "./step-up.service.js";
import { getRiskSnapshotForUser } from "./risk.service.js";
import { isSessionQuarantined } from "../access-control/session-quarantine.service.js";

const STEP_UP_HEADER = "x-proovra-step-up-challenge-id";

export type RequireStepUpInput = {
  req: FastifyRequest;
  reply: FastifyReply;
  teamId: string;
  userId: string;
  purpose: StepUpPurpose;
  resourceKind?: string | null;
  resourceId?: string | null;
  /**
   * T-028 — WHY this action needs a step-up, carried to the client as
   * `error.details.reason` (policy flag, elevated session risk, save policy).
   * Optional and additive: a caller that names none sends no reason.
   */
  reason?: StepUpRefusalReason | null;
};

export type RequireStepUpFailure = {
  sent: true;
};

export type RequireStepUpSuccess = {
  sent: false;
  /**
   * The SERVER-VERIFIED challenge id (consumed via `consumeApprovedChallenge`,
   * bound to actor + org + purpose). Callers that must record a strong-auth
   * proof reference (break-glass, high-security) use THIS, never a raw header.
   */
  verifiedChallengeId: string;
  /**
   * 2026-10-28 — the authenticator kind that answered (PASSKEY, IDP_REAUTH,
   * TOTP, SMS, WHATSAPP; null on a legacy row). Recorded as a CATEGORY on the
   * audit of the action it authorised — never anything secret.
   */
  method?: string | null;
};

/**
 * Returns { sent: false } on success — caller proceeds with the
 * mutation. Returns { sent: true } when the response has already
 * been sent (401/403); caller must early-return.
 */
const CHALLENGE_ID_SHAPE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * IDENT-019 — the quarantine decision this middleware applies before any
 * step-up: the request's own session (req.user.sessionIdHash), when it has an
 * inventory row that is quarantined. Returns that session's id, else null.
 * Exported so a projection that offers a step-up-gated action (EP-0450's
 * `viewerCanRenew`) answers with the same rule instead of a copy of it.
 */
export async function quarantinedStepUpSessionId(
  req: unknown,
  userId: string,
  client: PrismaClient = defaultPrisma,
): Promise<string | null> {
  const sessionIdHash = (req as { user?: { sessionIdHash?: string | null } }).user?.sessionIdHash ?? null;
  if (!sessionIdHash) return null;
  const session = await client.authenticatedSession.findFirst({
    where: { userId, sessionIdHash },
    select: { id: true },
  });
  if (!session) return null;
  return (await isSessionQuarantined({ sessionId: session.id }, client)) ? session.id : null;
}

export async function requireStepUpForSensitiveAction(
  input: RequireStepUpInput,
  client: PrismaClient = defaultPrisma,
): Promise<RequireStepUpFailure | RequireStepUpSuccess> {
  /*
   * IDENT-019 — A QUARANTINED SESSION DOES NOT PERFORM STEP-UP-GATED ACTIONS.
   *
   * Quarantine means the session keeps its reads and loses its high-privilege
   * actions (schema: AuthenticatedSession.quarantinedAtUtc). The runtime
   * adaptive gate enforced that only on the routes that call it, so a
   * quarantined session could still answer a step-up and suspend a member,
   * release a legal hold or change retention. Every action that demands a
   * step-up is high-privilege by definition, so the refusal lives here, once,
   * before any challenge is considered. Same answer as the adaptive gate.
   */
  {
    const quarantinedSessionId = await quarantinedStepUpSessionId(input.req, input.userId, client);
    if (quarantinedSessionId) {
      safeEmitSecurityEvent(
        {
          teamId: input.teamId,
          eventType: "privileged_session_blocked",
          severity: "WARNING",
          details: {
            sessionId: quarantinedSessionId,
            subjectUserId: input.userId,
            purpose: input.purpose,
            reason: "session_quarantined",
          },
        },
        client,
      );
      input.reply.code(403).send({
        error: {
          code: "session_quarantined",
          message: "This session is quarantined; privileged actions blocked.",
        },
      });
      return { sent: true };
    }
  }

  const headerValue = input.req.headers[STEP_UP_HEADER];
  const presented =
    typeof headerValue === "string"
      ? headerValue.trim()
      : Array.isArray(headerValue) && headerValue[0]
        ? String(headerValue[0]).trim()
        : "";
  // RT-001 — an id that cannot exist is no challenge at all. Handed to the
  // database it raised an invalid-uuid error, a 500 and a critical alert, which
  // any signed-in member could fire at will.
  const challengeId = CHALLENGE_ID_SHAPE.test(presented) ? presented : "";

  if (!challengeId) {
    safeEmitSecurityEvent(
      {
        teamId: input.teamId,
        eventType: "high_risk_action_step_up_required",
        severity: "INFO",
        details: {
          actorUserId: input.userId,
          purpose: input.purpose,
          resourceKind: input.resourceKind ?? null,
          resourceId: input.resourceId ?? null,
          reason: "no_challenge_header",
        },
      },
      client,
    );
    input.reply.code(401).send({
      error: {
        code: "STEP_UP_REQUIRED",
        // PHASE 12B CLUSTER 9 — `message` + `details` are REQUIRED for the
        // canonical client error normalizer (`apps/web/lib/api.ts`) to
        // recognise this body as a structured error. Without a `message` it
        // fell through to the status bucket and re-coded the response as
        // plain `UNAUTHORIZED`, so `useStepUpAction` never saw
        // STEP_UP_REQUIRED and the challenge modal never opened — the gate
        // read as "you are signed out" on every sensitive action.
        // The gate itself is unchanged: still 401, still unsatisfiable
        // without a verified challenge id.
        message: "Step-up verification required.",
        details: {
          purpose: input.purpose,
          resourceKind: input.resourceKind ?? null,
          resourceId: input.resourceId ?? null,
          // PRO-A1Z-02 / PRO-O1Z-04 — the workspace this action's challenge is
          // consumed against (additive), so a client mints it there.
          teamId: input.teamId ?? null,
          ...(input.reason ? { reason: input.reason } : {}),
        },
        // Retained at the top level for pre-existing consumers.
        purpose: input.purpose,
        resourceKind: input.resourceKind ?? null,
        resourceId: input.resourceId ?? null,
      },
    });
    return { sent: true };
  }

  // Risk check FIRST so a CRITICAL actor never gets to consume an
  // approval. CRITICAL blocks the action entirely.
  try {
    const risk = await getRiskSnapshotForUser(
      { teamId: input.teamId, userId: input.userId },
      client,
    );
    if (riskBlocksAction(risk.level)) {
      safeEmitSecurityEvent(
        {
          teamId: input.teamId,
          eventType: "high_risk_action_blocked",
          severity: "HIGH",
          details: {
            actorUserId: input.userId,
            purpose: input.purpose,
            resourceKind: input.resourceKind ?? null,
            resourceId: input.resourceId ?? null,
            score: risk.score,
            level: risk.level,
          },
        },
        client,
      );
      input.reply.code(403).send({
        error: {
          code: "HIGH_RISK_ACTION_BLOCKED",
          message: "Access restricted. Contact a workspace administrator.",
        },
      });
      return { sent: true };
    }
  } catch {
    // Fail closed for sensitive actions on risk-evaluator outage.
    safeEmitSecurityEvent(
      {
        teamId: input.teamId,
        eventType: "high_risk_action_blocked",
        severity: "WARNING",
        details: {
          actorUserId: input.userId,
          purpose: input.purpose,
          reason: "risk_evaluator_unavailable",
        },
      },
      client,
    );
    input.reply.code(503).send({
      error: { code: "RISK_EVALUATION_UNAVAILABLE" },
    });
    return { sent: true };
  }

  try {
    const consumed = await consumeApprovedChallenge(
      {
        teamId: input.teamId,
        userId: input.userId,
        challengeId,
        purpose: input.purpose,
        resourceKind: input.resourceKind ?? null,
        resourceId: input.resourceId ?? null,
        // PHASE 12B B3 — the session spending the elevation. Read from the
        // AUTHENTICATED request (never a body/header field the caller controls),
        // so a challenge approved in one session cannot be replayed from
        // another. `req.user.sessionIdHash` is the same canonical value the
        // session-revocation store keys on.
        sessionIdHash:
          (input.req as { user?: { sessionIdHash?: string | null } }).user
            ?.sessionIdHash ?? null,
        // OA-23 (owner decision 2D) — a request acting in the PLATFORM ADMIN
        // context (it passed a platform-authority gate) spends only an
        // approval at most five minutes old. Everything else keeps the
        // approval's own lifetime. This only ever narrows.
        maxApprovalAgeSeconds:
          (input.req as { platformAdminContext?: boolean }).platformAdminContext === true
            ? PLATFORM_ADMIN_STEP_UP_MAX_AGE_SECONDS
            : null,
      },
      client,
    );
    return {
      sent: false,
      verifiedChallengeId: challengeId,
      method: consumed.method ?? null,
    };
  } catch (err) {
    if (err instanceof StepUpError) {
      safeEmitSecurityEvent(
        {
          teamId: input.teamId,
          eventType: "high_risk_action_step_up_required",
          severity: "INFO",
          details: {
            actorUserId: input.userId,
            purpose: input.purpose,
            resourceKind: input.resourceKind ?? null,
            resourceId: input.resourceId ?? null,
            reason: err.code,
          },
        },
        client,
      );
      input.reply.code(401).send({
        error: {
          code: "STEP_UP_REQUIRED",
          // Same normalizer contract as the no-header branch above.
          message: "Step-up verification required.",
          details: {
            purpose: input.purpose,
            resourceKind: input.resourceKind ?? null,
            resourceId: input.resourceId ?? null,
            teamId: input.teamId ?? null,
            ...(input.reason ? { reason: input.reason } : {}),
          },
          purpose: input.purpose,
          resourceKind: input.resourceKind ?? null,
          resourceId: input.resourceId ?? null,
        },
      });
      return { sent: true };
    }
    throw err;
  }
}
