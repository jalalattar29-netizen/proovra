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
 * LEGACY SIGN-INS (PRA-A-19). `login_completed` analytics events count as a
 * sign-in ONLY before the session inventory began — the first interactive
 * session row on record (`readSessionInventoryStart`). From that instant on
 * the session row is the one authority, for the People "Last sign-in" AND for
 * the period figures (signed-in / active accounts): one definition, one
 * boundary, and the boundary is returned to the page. A `login_completed`
 * written after it (whatever its ordering relative to the row) never counts.
 *
 * LAST ACTIVITY / ACTIVE
 * ---------------------------------------------------------------------------
 * A qualifying authenticated user action is either
 *   - a SERVER-written analytics event carrying the acting account's id whose
 *     type is in `QUALIFYING_ACTIVITY_EVENT_TYPES` — every one of them is
 *     written by an authenticated API route for the person who made the
 *     request, so it counts the same whether the request came from the web
 *     app, the native app or the browser extension (PRA-A-05/06, PRA-C-10);
 *   - or the browser's consent-gated `page_view`;
 *   - or a durable record of the person's own work (evidence they captured,
 *     a report they asked for — `admin/account-activity.service.ts`).
 * Every other analytics type that is emitted is classified in
 * `NON_ACTIVITY_ANALYTICS_EVENT_TYPES` with the reason. A contract test fails
 * when an emitted type is in neither list, or a listed type has no emitter.
 * The full inventory and definition: docs/architecture/account-activity-definition.md.
 */
import type { FastifyRequest } from "fastify";
import type { Prisma, PrismaClient } from "@prisma/client";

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

/** The analytics event that recorded a sign-in before the session inventory. */
export const LEGACY_SIGN_IN_EVENT_TYPE = "login_completed";

/**
 * PRA-A-19 — the instant the session inventory began: the first interactive
 * sign-in row on record. Before it, `login_completed` is the record of a
 * sign-in; from it on, only the session row is. Null when no interactive
 * session row exists yet (then every `login_completed` is legacy).
 */
export async function readSessionInventoryStart(client: PrismaClient): Promise<Date | null> {
  const first = await client.authenticatedSession.findFirst({
    where: interactiveSignInSessionWhere(),
    orderBy: { issuedAtUtc: "asc" },
    select: { issuedAtUtc: true },
  });
  return first?.issuedAtUtc ?? null;
}

/** `login_completed` rows that count as a sign-in: only those before the inventory began. */
export function legacySignInEventWhere(
  inventoryStart: Date | null,
): Prisma.AnalyticsEventWhereInput {
  return {
    eventType: LEGACY_SIGN_IN_EVENT_TYPE,
    userId: { not: null },
    ...(inventoryStart ? { createdAt: { lt: inventoryStart } } : {}),
  };
}

/**
 * Analytics event types that count as a signed-in person doing something.
 * An allow-list: an event type nobody classified is not activity.
 *
 * Every type except `page_view` is written by an AUTHENTICATED API route with
 * `userId` = the account that made the request (`getAuthUserId(req)` /
 * `actor.userId`), never by a worker, a webhook or a sweep. That is what makes
 * it client-independent: the native app and the browser extension call the
 * same routes and are counted the same way, without any client tracking.
 *
 * NOT here: login_completed (a sign-in is its own figure — listing it made
 * every sign-in also read as "Last activity" at the same instant),
 * register_completed, and everything in NON_ACTIVITY_ANALYTICS_EVENT_TYPES.
 */
export const QUALIFYING_ACTIVITY_EVENT_TYPES = [
  // navigation by a signed-in person — the browser's own report, sent only
  // after analytics consent (apps/web/lib/analytics.ts)
  "page_view",
  // cases (cases.routes.ts). `case_list_viewed` is deliberately activity: it
  // is written by GET /v1/cases, which a client calls only because a person
  // opened a screen (cases page, evidence picker, extension popup); no client
  // polls it. It is the server-side counterpart of a page view, so it counts
  // navigation for people who did not accept analytics and for native users.
  "case_created",
  "case_list_viewed",
  "case_viewed",
  "case_access_granted",
  "case_exported",
  "case_updated",
  "case_deleted",
  "case_evidence_added",
  "case_evidence_removed",
  "case_shared",
  "case_access_revoked",
  // workspace (teams.routes.ts) — the names the routes emit; the old
  // allow-list named `team_member_invited` / `team_member_joined`, which
  // nothing writes.
  "team_viewed",
  "team_updated",
  "team_invite_created",
  "team_invite_accepted",
  "team_member_role_changed",
  "team_member_removed",
  "team_case_linked",
  "team_case_unlinked",
  // review and search (ai.routes.ts, search.routes.ts)
  "ai_chat_request",
  "ai_capture_session_review",
  "search_suggestions_requested",
  // billing actions the person took on a billing route (billing.routes.ts)
  "billing_checkout_started",
  "billing_storage_addon_checkout_started",
  "subscription_plan_changed",
  "subscription_cancellation_requested",
  // Enterprise batch jobs (enterprise.routes.ts)
  "batch_job_created",
  "batch_job_processing_started",
  "batch_job_cancelled",
  // a workspace security operator's own console actions (mfa-admin.routes.ts)
  "mfa_recovery_digest_preferences_viewed",
  "mfa_recovery_digest_snoozed",
  "mfa_recovery_digest_resumed",
  "mfa_recovery_digest_preview_generated",
  "mfa_recovery_digest_test_sent",
  "mfa_recovery_digest_test_failed",
  "mfa_recovery_event_feed_viewed",
] as const;

/**
 * Every OTHER analytics event type the code emits, classified as not activity.
 * Together with QUALIFYING_ACTIVITY_EVENT_TYPES this covers every emitter; the
 * contract test (`account-activity-definition.test.ts`) enforces it.
 */
export const NON_ACTIVITY_ANALYTICS_EVENT_TYPES = {
  // A sign-in is counted as a sign-in (session inventory; legacy event before it).
  login_completed: "sign-in ceremony — its own figure (Last sign-in / signed in)",
  register_completed: "registration on its own",
  // PRA-A-07 — written by the WORKER under the evidence owner for every
  // generation, including the completion fan-out after an outside party's
  // intake submission. A person's request is counted from the durable
  // `report_generation_requests.requested_by_user_id` row instead.
  report_generated: "written by the report worker; the person's request is counted from the request row",
  // Written by billing.service.ts for provider webhooks, registration and plan
  // sync (system session ids). `billing_plan_changed` and
  // `billing_storage_addon_canceled` share the name with a route event, so the
  // name cannot tell a person from the platform; neither counts.
  billing_plan_changed: "written by the platform (registration, plan sync); the route variant is refused in production",
  billing_storage_addon_canceled: "written by the platform as well as the route; the name cannot tell them apart",
  billing_checkout_completed: "provider webhook",
  billing_payment_succeeded: "provider webhook",
  billing_payment_failed: "provider webhook",
  billing_payment_refunded: "provider webhook",
  billing_subscription_created: "provider webhook",
  billing_subscription_updated: "provider webhook",
  billing_subscription_canceled: "provider webhook",
  billing_storage_addon_activated: "provider webhook",
  billing_storage_addon_updated: "provider webhook",
  billing_storage_addon_past_due: "provider webhook",
  billing_storage_addon_pending: "provider webhook",
  billing_storage_addon_expired: "provider webhook",
  billing_storage_addon_failed: "provider webhook",
  team_seat_limit_reached: "limit event written by the platform",
  // Account recovery is a ceremony like a password reset, and the routes
  // accept an anonymous caller (the emailed token is the credential).
  mfa_recovery_verify_succeeded: "account-recovery ceremony (may be anonymous)",
  mfa_recovery_verify_failed: "account-recovery ceremony (may be anonymous)",
  mfa_recovery_verify_page_viewed: "account-recovery ceremony (may be anonymous)",
} as const satisfies Record<string, string>;

/** Event types that are deliberately NOT activity, with the reason shown to the owner. */
export const NON_ACTIVITY_EVENT_NOTES = [
  "A sign-in on its own (shown as Last sign-in), sign-out, password reset and account recovery",
  "Registration on its own (register_completed)",
  "Guest and anonymous traffic (events without an account)",
  "Payment, subscription, credit and limit events written by the platform or a provider webhook",
  "Evidence submitted by an outside party through an intake link, and reports the platform generated without a person's request (including after an intake submission)",
  "Background sweeps, automated retries, system maintenance, session heartbeats, polling and health probes (no activity record is written for them)",
] as const;

export const ACTIVE_USER_DEFINITION =
  "Distinct registered accounts that are not closed and that either signed in interactively or performed a qualifying signed-in action in the period: captured evidence, requested a report, or did something the server recorded for that account — working with cases, workspaces, search, AI review, billing or batch jobs from the web app, the native app or the browser extension — or opened a page in a browser that accepted analytics.";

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
