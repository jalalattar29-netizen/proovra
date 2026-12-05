/**
 * SIGN-IN AND ACTIVITY — the ONE definition the owner's figures read (OA-03,
 * OA-04, OA-43).
 *
 * LAST SIGN-IN
 * ---------------------------------------------------------------------------
 * A successful INTERACTIVE sign-in: a person proved who they are and a session
 * was issued. Every such sign-in — password, the email-verification link that
 * signs the person in, Google/Apple, OIDC, SAML, and any of those finished
 * through a second factor — writes one `authenticated_sessions` row before the
 * session is handed out ("no session without its inventory row"), and nothing
 * else in the product mints a session: there is no refresh endpoint. That row,
 * not an analytics event, is therefore the record of a sign-in.
 *
 * NOT a sign-in:
 *   - a session adopted from a legacy token (`ADOPTED_LEGACY`) — written on a
 *     later request, not at a sign-in;
 *   - a browser-extension token (`parentSessionIdHash` set) — derived from a
 *     web session that was already signed in;
 *   - anything that only touches `lastSeenAtUtc` / the heartbeat — that is
 *     request traffic, including background polling.
 *
 * `login_completed` analytics events are kept as a SECOND source for accounts
 * whose sign-ins predate the session inventory; the two are combined, never
 * compared.
 *
 * LAST ACTIVITY / ACTIVE
 * ---------------------------------------------------------------------------
 * A qualifying authenticated user action is an analytics event carrying the
 * account's id whose type is in `QUALIFYING_ACTIVITY_EVENT_TYPES`: things a
 * signed-in person does (opens a page, creates or changes evidence, generates
 * or downloads a report, starts a checkout, signs in or out). Registration on
 * its own is not activity. Provider-webhook and limit events are not activity
 * either (the platform wrote them, not the person), and neither is anything
 * without an account id (guest and anonymous traffic).
 */
import type { FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";

import { writeAnalyticsEvent } from "../analytics-event.service.js";

/** The server-proven ceremonies a session row can carry (`jwt.ts`). */
export const INTERACTIVE_SIGN_IN_METHODS = [
  "PASSWORD",
  "MAGIC_LINK",
  "SOCIAL_OAUTH",
  "SAML",
  "OIDC",
] as const;

/**
 * The session rows that record an interactive sign-in.
 *
 * `authMethod: null` is included: rows written before the method was recorded
 * (2026-10-28) were written only by sign-ins. `ADOPTED_LEGACY` and any other
 * value are excluded, as is every extension-derived session.
 */
export function interactiveSignInSessionWhere(): Prisma.AuthenticatedSessionWhereInput {
  return {
    parentSessionIdHash: null,
    OR: [{ authMethod: { in: [...INTERACTIVE_SIGN_IN_METHODS] } }, { authMethod: null }],
  };
}

/** The same predicate for raw SQL over `authenticated_sessions` (alias `s`). */
export const INTERACTIVE_SIGN_IN_SESSION_SQL = `s."parent_session_id_hash" IS NULL AND (s."auth_method" IS NULL OR s."auth_method" IN ('PASSWORD','MAGIC_LINK','SOCIAL_OAUTH','SAML','OIDC'))`;

/**
 * Analytics event types that count as a signed-in person doing something.
 * An allow-list: an event type nobody classified is not activity.
 */
export const QUALIFYING_ACTIVITY_EVENT_TYPES = [
  // NOT here: login_completed, logout_completed, password_reset_completed.
  // A sign-in is counted as a sign-in (the session inventory) and shown as
  // "Last sign-in". Listing its event here made every sign-in also read as
  // "Last activity" at the same instant, which is the one confusion the two
  // figures exist to prevent (browser verification, 2026-12-05).
  // navigation by a signed-in person
  "page_view",
  "pricing_page_viewed",
  "billing_overview_viewed",
  "dashboard_viewed",
  "admin_dashboard_viewed",
  // evidence
  "evidence_created",
  "evidence_uploaded",
  "evidence_completed",
  "evidence_locked",
  "evidence_archived",
  "evidence_restored",
  "evidence_deleted",
  "evidence_delete_restored",
  // reports and packages
  "report_generated",
  "report_downloaded",
  "verification_package_generated",
  "verification_package_downloaded",
  // checkout the person started
  "billing_checkout_started",
  "billing_checkout_redirected",
  // workspace membership actions
  "team_member_invited",
  "team_member_joined",
  "team_member_removed",
] as const;

/** Event types that are deliberately NOT activity, with the reason shown to the owner. */
export const NON_ACTIVITY_EVENT_NOTES = [
  "Registration on its own (register_completed)",
  "Guest and anonymous traffic (events without an account)",
  "Payment, subscription, credit and limit events written by the platform or a provider webhook",
  "Evidence submitted by an outside party through an intake link, and reports a worker generated on its own",
  "Session heartbeats, background refreshes, polling and health probes (no event is written for them)",
] as const;

export const ACTIVE_USER_DEFINITION =
  "Distinct registered accounts that are not closed and that either signed in interactively or performed a qualifying signed-in action in the period: captured evidence, requested a report, or did something recorded as a signed-in activity event.";

/**
 * Record that an interactive sign-in completed, for the traffic funnel.
 *
 * Fire-and-forget, exactly like the password and Google/Apple routes: the
 * session row is the record of the sign-in; this event only keeps the funnel's
 * "logins" stage complete for the ceremonies that never emitted it (the
 * email-verification link, OIDC, SAML, second-factor enrolment).
 */
export function noteInteractiveSignIn(
  userId: string,
  req: FastifyRequest | undefined,
  metadata: Record<string, unknown>,
): void {
  void writeAnalyticsEvent({
    eventType: "login_completed",
    userId,
    // Path only: an SSO callback URL carries the IdP's code and state.
    path: req?.url ? req.url.split("?")[0] ?? null : null,
    entityType: "user",
    entityId: userId,
    severity: "info",
    metadata,
    req,
    skipSessionUpsert: true,
  }).catch(() => null);
}
