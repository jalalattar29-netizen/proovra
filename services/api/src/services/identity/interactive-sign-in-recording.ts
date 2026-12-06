/**
 * PRA-A-04 / PRA-A-14 — THE ONE WAY A SUCCESSFUL INTERACTIVE SIGN-IN IS RECORDED.
 *
 * A sign-in is successful only once its session exists: the inventory row has
 * been written AND every admission check that can still refuse it has passed
 * (`recordSessionOrRefuse`, and for SSO `completeSsoSession`: managed identity,
 * seats, the Organization's concurrent-session limit). The `login_completed`
 * analytics event and the "success" audit row used to be written before those
 * checks on the Google, Apple and MFA-verify paths, so a refused sign-in still
 * moved the owner's Last sign-in and left a success audit behind.
 *
 * The ordering is now carried by the type: `recordInteractiveSignInSuccess`
 * takes the id of the session row it is about (`AuthenticatedSession.id`), and
 * the callers get that id only from the admission step that wrote the row and
 * let it stand. Never the session hash, the sid or the token.
 *
 * IDEMPOTENT PER SESSION ROW: the event carries `sessionRowId`; a second call
 * for the same row (a retried completion) writes nothing. A new sign-in is a
 * new row (the sid is random per token), so a double submit that the nonce,
 * challenge or code consumption lets through twice would still be two real
 * sessions, never one session counted twice.
 *
 * The write happens strictly AFTER the session row committed; it is not in the
 * same transaction (the row is written by the shared inventory recorder, the
 * analytics table has no outbox). A crash between the two loses the analytics
 * event, never invents one: the row itself is the primary Last sign-in source
 * (`sign-in-activity.ts`).
 *
 * `authMethod` (how the person proved who they are: PASSWORD, MAGIC_LINK,
 * SOCIAL_OAUTH, SAML, OIDC), `provider` (the account's `users.provider`),
 * `method` (the ceremony detail, e.g. `id_token`, `mfa_totp`) and `client`
 * (web | native, attribution only) are kept as distinct fields.
 */
import type { FastifyRequest } from "fastify";
import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { writeAnalyticsEvent } from "../analytics-event.service.js";
import type { SupportedAuthProvenance } from "../jwt.js";

export type InteractiveSignInSuccess = {
  userId: string;
  /** `AuthenticatedSession.id` of the admitted session — never its hash or token. */
  sessionRowId: string;
  authMethod: SupportedAuthProvenance;
  /** Ceremony detail (`email_password`, `id_token`, `mfa_totp`, `saml`, …). */
  method: string;
  /** `users.provider` (EMAIL | GOOGLE | APPLE), when known. */
  provider?: string | null;
  /** Client attribution (web | native), when the route knows it. */
  client?: "web" | "native" | null;
};

export type InteractiveSignInRecordOutcome = "recorded" | "duplicate" | "failed";

/** Path only: an SSO callback URL carries the IdP's code and state. */
function pathOnly(req: FastifyRequest | undefined): string | null {
  return req?.url ? (req.url.split("?")[0] ?? null) : null;
}

/**
 * Write the `login_completed` event for one admitted session, once.
 * Never throws: an analytics failure must not undo a sign-in that happened.
 */
export async function recordInteractiveSignInSuccess(
  req: FastifyRequest | undefined,
  input: InteractiveSignInSuccess,
  client: PrismaClient = defaultPrisma,
): Promise<InteractiveSignInRecordOutcome> {
  try {
    const existing = await client.analyticsEvent.findFirst({
      where: {
        eventType: "login_completed",
        userId: input.userId,
        metadata: { path: ["sessionRowId"], equals: input.sessionRowId },
      },
      select: { id: true },
    });
    if (existing) return "duplicate";
    await writeAnalyticsEvent({
      db: client,
      eventType: "login_completed",
      userId: input.userId,
      path: pathOnly(req),
      entityType: "user",
      entityId: input.userId,
      severity: "info",
      metadata: {
        sessionRowId: input.sessionRowId,
        authMethod: input.authMethod,
        method: input.method,
        ...(input.provider ? { provider: input.provider } : {}),
        ...(input.client ? { client: input.client } : {}),
      },
      req,
      skipSessionUpsert: true,
    });
    return "recorded";
  } catch {
    return "failed";
  }
}

/**
 * Fire-and-forget form for routes: the response does not wait for analytics.
 * Ordering is preserved because the caller only reaches this after admission.
 */
export function noteAdmittedInteractiveSignIn(
  req: FastifyRequest | undefined,
  input: InteractiveSignInSuccess,
  client: PrismaClient = defaultPrisma,
): void {
  void recordInteractiveSignInSuccess(req, input, client);
}
