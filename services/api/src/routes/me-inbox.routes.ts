/**
 * Phase C — Operational Inbox.
 *
 * GET /v1/me/inbox
 *
 * Caller-scoped operational inbox. Returns the unified stream of
 * "things that require this user's attention right now" derived from
 * existing canonical signals. The endpoint is read-only and never
 * creates a new signal — it only aggregates what other systems
 * already own.
 *
 * Signal sources (each one is a REAL backend table, not invented):
 *
 *   1. Pending organization invites addressed to the caller (Phase
 *      2.7X Stage 5 email-matched invites). Reuses the same query
 *      shape as the account-priorities endpoint that Attention
 *      Architecture Phase 7 removed as a duplicate authority.
 *
 *   2. Admin pending invites — count of open invites in orgs where
 *      the caller is ORG_OWNER / ORG_ADMIN, surfaced as a single
 *      operational item per org (so a 20-invite backlog renders as
 *      one inbox row, not 20).
 *
 *   3. Governance notifications — rows from `GovernanceNotification`
 *      for teams the caller is a member of, where
 *      `acknowledgedAtUtc IS NULL`. These are workspace-scoped
 *      governance signals (legal hold placed, destruction pending,
 *      retention conflict, lifecycle drift, export blocked, etc.)
 *      that already carry severity + dedupe + occurrence counting
 *      server-side. The inbox is the operator-visible surface for
 *      that pre-built pipeline.
 *
 *   4. Onboarding items — derived from membership state (no org yet,
 *      no email identity). Same logic as the priorities endpoint.
 *
 * Hard rules:
 *
 *   - Caller-scoped. We never return inbox items for a different
 *     user, even if the caller is an admin in the same org. Items
 *     are operator-relevant to THIS account.
 *
 *   - Workspace-scoped governance notifications are filtered to
 *     teams the caller is a Team member of. We do NOT surface
 *     notifications for teams the caller has no relationship with,
 *     even when ORG_OWNER of the parent org — the existing
 *     governance notification model is team-scoped by design.
 *
 *   - Read state is INHERENT in source backend state, not tracked
 *     here. An invite is "resolved" when accepted/revoked/expired.
 *     A governance notification is "resolved" when its
 *     `acknowledgedAtUtc` is set. We do NOT introduce a separate
 *     read-state column to avoid the "infinite unread growth" the
 *     brief explicitly forbids.
 *
 *   - No new events emitted; this is a pure read. The underlying
 *     systems own the audit chain.
 *
 *   - No cross-org / cross-workspace data leak. Every query is
 *     scoped to memberships the caller already has.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { caseVisibleToWhere, evidenceVisibleThroughCasesWhere } from "../services/cases/case-visibility.js";
import { secondReviewForRound } from "../services/evidence-review/second-review.service.js";
import { evaluateMemberAccess } from "../services/identity/access-policy.service.js";
import { z } from "zod";
import { prisma } from "../db.js";
import { getAuthUserId } from "../auth.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { requireAuth } from "../middleware/auth.js";
import { requireLegalAcceptance } from "../middleware/require-legal-acceptance.js";
// PHASE 12 REMEDIATION — AUTH-002 (2026-08-06). The ONE canonical answer to
// "which workspaces may this caller see?", replacing four independent
// status-blind derivations in this file.
import {
  listAccessibleWorkspaces,
  resolveAccessibleWorkspace,
} from "../services/access/accessible-workspaces.js";
import {
  incidentInReach,
  viewerReachInWorkspace,
  type ViewerReach,
} from "../services/access/record-reach.js";
import {
  isPreferenceEnabled,
  OPTIONAL_INAPP_CATEGORY_TO_TYPE,
  type NotificationPreferenceType,
} from "../services/notifications/notification-preferences.service.js";
import {
  getCachedOperationsSummary,
  invalidateOperationsSummary,
  setCachedOperationsSummary,
} from "../services/notifications/operations-summary-cache.js";
// ATTENTION ARCHITECTURE PHASE 1 — this file is now explicitly a PERSONAL
// NOTIFICATION system. The three modules below are the canonical authorities
// for what that means: personal attention state (per-user, never shared),
// category classification (which channels an event projects onto), and the
// projection split itself. The route name is unchanged here on purpose —
// route migration is Phase 5; semantics come first.
import {
  derivePersonalAttentionState,
  LEGACY_ACTION_ALIASES,
  type PersonalAttentionState,
  type PersonalAttentionAction,
} from "../services/notifications/personal-attention-state.js";
import {
  sharedConditionFingerprint,
} from "../services/notifications/attention-projection.js";
import {
  buildSourceCompleteness,
  exhaustivelyEvaluatedSources,
  type SourceCompleteness,
} from "../services/notifications/source-completeness.js";
import {
  classifyCategory,
  countsAsWorkload,
  isGuidance,
  producesOperationalCondition,
  scopeForCategory,
  type AttentionChannel,
  type ConditionAuthority,
} from "../services/notifications/notification-classification.js";
import { emitPlatformAudit } from "../services/audit/tenant-audit.service.js";
import {
  boundedOtsFailureCode,
  parseOtsChainFailureCode,
  formatTimestampForReportUtc,
  OTS_FAILURE_LABELS,
  REVIEW_ESCALATION_ACTIVE_STATUSES,
  type OtsFailureCode, TSA_NOT_OBTAINED_SUPPORT_STATEMENT, tsaFailureNote } from "@proovra/shared";
import { evidenceScopeForMany } from "@proovra/shared-runtime";
import { conditionMessageFor, conditionTextFor } from "../services/operations/condition-presentation.service.js";
import { presentReviewEscalationSummary } from "@proovra/shared";
import type { Prisma } from "@prisma/client";
import {
  NOTIFICATION_HISTORY_SOURCE,
  readNotificationMessage,
  type NotificationMessage,
  type NotificationMessageParams,
} from "@proovra/shared/i18n";

/**
 * Phase IA-enterprise — server-driven filter enum. Every chip the
 * frontend renders maps to one of these keys; the backend applies the
 * filter AFTER aggregation so admin-only items never reach a non-admin
 * caller even via crafted requests (the admin items are simply not
 * included in the aggregation pool for that caller).
 *
 *   all              — no filter
 *   critical         — tone === "critical"
 *   assigned_to_me   — discussion_assigned + review_escalation
 *   review           — review_decision + review_escalation
 *   governance       — governance + access_review_pending
 *   failures         — communication_failure + report_failure
 *                      + verification_package_failure + ots_failure
 *   security         — security_event_high + mfa_recovery_pending
 *   mentions         — discussion_mention
 *   unread           — currently equivalent to `all` because the
 *                      inbox has no per-user read-state model;
 *                      documented honestly so the chip can ship.
 *   due_soon         — has a dueAt within the next 7 days
 *   overdue          — has a dueAt in the past
 *   admin            — admin-only categories (mfa_recovery_pending,
 *                      communication_failure, org_admin,
 *                      report_failure, verification_package_failure)
 */
const INBOX_FILTER_KEYS = [
  "all",
  "critical",
  "assigned_to_me",
  "review",
  "governance",
  "failures",
  "security",
  "mentions",
  "unread",
  "due_soon",
  "overdue",
  "admin",
  // Operations-Center redesign — every key below is backed by a real
  // server-side query (category membership or state-join predicate):
  //   invitations    — org_invite
  //   intake         — the three intake categories
  //   reports        — report_failure
  //   packages       — verification_package_failure
  //   integrity      — ots_failure (deterministic integrity pipeline)
  //   collaboration  — collaboration-team notifications + discussion
  //                    mentions/assignments
  //   snoozed        — items with an ACTIVE snooze (normally hidden)
  //   archived       — items the reader ARCHIVED (see the note below)
  "invitations",
  "intake",
  "reports",
  "packages",
  "integrity",
  "collaboration",
  "snoozed",
  "archived",
  // LEGACY WIRE NAME. Normalized to `archived` before anything reads it —
  // see `normalizeInboxFilter`.
  "history",
] as const;
type InboxFilter = (typeof INBOX_FILTER_KEYS)[number];

/**
 * `history` WAS A DIFFERENT QUESTION, AND THE RENAME MADE IT A LIE.
 *
 * The filter shipped as "History", meaning "things I have already dealt with"
 * — read OR archived. When the product renamed the control to "Archived", the
 * predicate was not narrowed with it, so selecting Archived returned every
 * notification the reader had merely OPENED alongside the ones they had
 * actually filed away. That is the user-visible defect this normalization and
 * the two predicates below exist to close.
 *
 * The canonical key is `archived` and it means exactly one thing:
 *
 *     archived  ⇔  dismissedAt != null      (`dismissedAt` is the legacy
 *                                            column name for `archivedAt`)
 *
 * READ IS NOT ARCHIVED. Reading is something that happens to a notification
 * as you look at it; archiving is a decision to file it. A reader who opens
 * fifty notifications has archived none of them.
 *
 * `history` stays accepted on the wire — shipped clients send it, and the
 * response still carries `historyAvailable` for the same reason — but it is
 * normalized here so exactly one predicate exists downstream. This mirrors
 * the `snooze`→`remind` alias table: one implementation, two names, and no
 * second behaviour able to appear behind the older one.
 */
export function normalizeInboxFilter(
  filter: InboxFilter | undefined,
): InboxFilter | undefined {
  return filter === "history" ? "archived" : filter;
}

/**
 * THE FOUR AXES, AND WHY `filter` COULD NOT CARRY THEM ALL.
 *
 * `filter` is a SINGLE-VALUED enum that mixed four independent questions:
 *
 *     all | unread            a read-state question
 *     archived                a lifecycle question
 *     critical                a severity question
 *     mentions | reports | …  a category question
 *
 * One slot, four meanings, so any two of them were mutually exclusive by
 * accident rather than by design. That is what made the notification metric
 * cards misbehave: `Unread` wrote `filter`, the severity cards wrote `tone`,
 * and clicking `High` while `Unread` was selected sent BOTH — an intersection
 * the reader never asked for, which usually returned nothing and could only be
 * escaped by clicking the old card again to clear it.
 *
 * The axes are now separate, and each has exactly one meaning:
 *
 *     lifecycle   active | archived        (default active)
 *     readState   any | unread | read      (default any)
 *     tone        critical|high|warning|info
 *     filter      a CATEGORY, or `all`
 *
 * They compose: `Unread + Mentions`, `Archived + High`, `High + Reports +
 * Overdue` are all expressible now, and none of them needs a second endpoint.
 *
 * BACKWARD COMPATIBILITY IS NOT OPTIONAL. `?filter=archived` and
 * `?filter=unread` are shipped URLs — people have them bookmarked, and the
 * previous pass's own tests assert them — so they are still accepted and
 * DECOMPOSED here into the axis each one was really asking about. A caller
 * that sends the old spelling gets the same answer it always did; a caller
 * that sends the axes gets combinations the old spelling could not express.
 */
export type InboxLifecycle = "active" | "archived";
/**
 * `read` is the third answer to the read-state question, and it is what makes
 * "I read it — where did it go?" answerable: All shows everything, Unread what
 * has not been opened, Read what has. It used to be missing, so a client asking
 * for it failed schema validation — which (see the route) silently discarded
 * EVERY query parameter, workspace narrowing included, and answered a
 * different question entirely.
 */
export type InboxReadState = "any" | "unread" | "read";

export interface InboxAxes {
  lifecycle: InboxLifecycle;
  readState: InboxReadState;
  /** A CATEGORY filter, or "all". Never `unread`/`archived`/`history`. */
  filter: InboxFilter;
}

export function resolveInboxAxes(input: {
  filter?: InboxFilter;
  lifecycle?: InboxLifecycle;
  readState?: InboxReadState;
}): InboxAxes {
  let lifecycle: InboxLifecycle = input.lifecycle ?? "active";
  let readState: InboxReadState = input.readState ?? "any";
  let filter: InboxFilter = normalizeInboxFilter(input.filter) ?? "all";

  // The legacy single-slot spellings decompose into the axis they meant. An
  // explicit axis parameter always wins, so a client that sends both is not
  // silently overruled by its own compatibility value.
  if (filter === "archived") {
    if (input.lifecycle === undefined) lifecycle = "archived";
    filter = "all";
  } else if (filter === "unread") {
    if (input.readState === undefined) readState = "unread";
    filter = "all";
  }
  // `snoozed` remains a state VIEW rather than an axis: it inverts the default
  // visibility rule instead of narrowing within it, so it stays in `filter`.
  return { lifecycle, readState, filter };
}

const inboxQuerySchema = z.object({
  // Opaque cursor. Encodes a forward offset into the post-filter,
  // post-sort items array. Base64-encoded for forward compatibility
  // (we may swap to a richer payload later without breaking clients).
  cursor: z.string().optional(),
  pageSize: z.coerce.number().int().min(1).max(50).optional(),
  filter: z.enum(INBOX_FILTER_KEYS).optional(),
  // All-workspaces scope — the page may narrow to ONE workspace,
  // validated against the caller's memberships server-side.
  workspaceId: z.string().uuid().optional(),
  // Existing tone enum — same key as the in-page chips. Server-side
  // tone filtering complements the filter enum.
  tone: z.enum(["critical", "high", "warning", "info"]).optional(),
  /** See `resolveInboxAxes` — independent of `filter`, and of each other. */
  lifecycle: z.enum(["active", "archived"]).optional(),
  readState: z.enum(["any", "unread", "read"]).optional(),
  /**
   * NOTIFICATION HISTORY in the active feed — see `readResolvedHistory`.
   *
   * `include=resolved` adds the reader's resolved notifications (their
   * notification-history snapshots) to All and Read, beside the live items.
   * It is opt-in because the same endpoint also answers the header bell and
   * Home, which are current-attention surfaces: a resolved notification has
   * no place in "what needs me now". The Notifications page (web and mobile)
   * sends it; Unread and Archived ignore it.
   */
  include: z.enum(["resolved"]).optional(),
  /**
   * WHICH ORDERING of the same population.
   *
   * `priority` (the default, and the Operations Center's) answers "what should
   * I work on": priority, then deadline posture, then tone, then recency. The
   * header bell asks a different question — "what just happened" — and sorting
   * that by priority means a week-old P1 sits above a notification from two
   * minutes ago, which is not a recent-activity list.
   *
   * Both are orderings of ONE aggregation. This is deliberately not a second
   * endpoint: a second endpoint would be a second visibility predicate waiting
   * to drift from this one.
   *
   * THE NOTIFICATIONS PAGE ADDS THREE MORE, for the same reason and under the
   * same rule: one aggregation, one visibility predicate, several orderings.
   *
   *   newest        the page default — "what just happened"
   *   oldest        the backlog reading of the same list
   *   unread_first  unread ahead of read, newest within each half
   *   severity      worst first — distinct from `priority`, which leads with
   *                 P1..P5 and reaches tone only as its third key
   *
   * `recent` is the legacy spelling of `newest` and stays accepted for the
   * shipped header bell. `priority` remains the DEFAULT so the Operations
   * Center and every existing caller are unchanged by this addition.
   */
  sort: z
    .enum(["priority", "recent", "newest", "oldest", "unread_first", "severity"])
    .optional(),
});

/** The canonical ordering names, after `recent` is folded into `newest`. */
type InboxSort = "priority" | "newest" | "oldest" | "unread_first" | "severity";

export function normalizeInboxSort(
  sort:
    | "priority"
    | "recent"
    | "newest"
    | "oldest"
    | "unread_first"
    | "severity"
    | undefined,
): InboxSort {
  if (!sort) return "priority";
  return sort === "recent" ? "newest" : sort;
}

const DEFAULT_PAGE_SIZE = 25;

/** A source row id that may be handed to a `@db.Uuid` column. Anything else is
 *  never sent to the database as an id — it would be a 500, not a no-op. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const decoded = Buffer.from(cursor, "base64").toString("utf8");
    const parsed = JSON.parse(decoded) as { offset?: number };
    const offset = parsed.offset;
    if (typeof offset !== "number" || !Number.isFinite(offset) || offset < 0) {
      return 0;
    }
    return Math.floor(offset);
  } catch {
    // Malformed cursor falls through to the start of the list. We do
    // NOT throw — clients should not be able to crash the inbox by
    // sending a bad cursor.
    return 0;
  }
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), "utf8").toString("base64");
}

async function requireAuthAndLegal(
  req: FastifyRequest,
  reply: Parameters<typeof requireAuth>[1],
) {
  await requireAuth(req, reply);
  // `requireAuth` REPLIES on failure rather than throwing, so without this the
  // next guard runs on a request that already has a response, sees no
  // `req.user`, and sends a second 401. Fastify raises FST_ERR_REP_ALREADY_SENT
  // and logs it at error level — so a client holding a stale token turned every
  // poll of this route into an internal-error entry, which is exactly the noise
  // that makes a log stop being read.
  //
  // Observed live: a token invalidated by an API restart produced
  //   'Reply was already sent, did you forget to "return reply" in
  //    "/v1/me/inbox/summary" (GET)?'
  // on every inbox poll.
  //
  // `if (reply.sent) return;` is the established idiom here — require-platform-admin,
  // ai, billing, cases, enterprise, evidence and organizations all use it. These
  // two call sites simply missed it.
  if (reply.sent) return;
  await requireLegalAcceptance(req, reply);
}

type InboxTone = "info" | "warning" | "high" | "critical";
type InboxCategory =
  | "onboarding"
  | "org_invite"
  | "org_admin"
  | "governance"
  | "review_decision"
  // Phase C2 — operational evidence collaboration signals.
  // `discussion_mention` — the caller is @-mentioned in a workspace
  //   discussion thread. `DiscussionMention.notifiedAtUtc` is its READ
  //   state (unread while NULL) — never its existence.
  // `discussion_assigned` — a discussion thread in the caller's
  //   workspace has assignedToUserId = caller AND status is not
  //   RESOLVED or CLOSED.
  // Deep-link metadata in `context` lets the inbox row open the
  // exact evidence/matter surface anchored to the thread.
  | "discussion_mention"
  | "discussion_assigned"
  // Phase IA-cleanup — post-/collaboration attention center expansion.
  // Each new category is backed by a REAL model and gated to the actor
  // it concerns. Admin-only categories never surface to non-admins.
  //   * `review_escalation` — ReviewEscalation rows where
  //       assignedToUserId = caller AND status = OPEN. Operator action
  //       surface for the workflow-tier escalation pipeline.
  //   * `access_review_pending` — AccessReview rows where the caller
  //       is the subject (`subjectUserId = userId`) OR the initiator
  //       (`initiatedByUserId = userId`) AND status = PENDING. Never
  //       leaks access reviews where the caller has no relationship.
  //   * `mfa_recovery_pending` — MfaRecoveryRequest rows in
  //       PENDING_ADMIN_REVIEW for teams where the caller is OWNER or
  //       ADMIN. Never surfaces to non-admins (the same gate that the
  //       Identity & Security console uses).
  //   * `communication_failure` — CommunicationMessage rows with
  //       status = FAILED in the last 24h for teams where the caller
  //       is OWNER or ADMIN. Same admin gate as messaging-ops mutate.
  //   * `security_event_high` — SecurityEvent rows for THIS caller's
  //       userId with severity = HIGH in the last 7 days. Never
  //       surfaces other users' events even to admins; the security
  //       center is the surface for cross-user inspection.
  | "review_escalation"
  | "access_review_pending"
  | "mfa_recovery_pending"
  | "communication_failure"
  | "security_event_high"
  // Phase IA-enterprise — operational failure surfacing. All three are
  // sourced from existing persistence: `report_failure` and
  // `verification_package_failure` come from OperationalIncident rows
  // (category REPORT / PACKAGE) populated by the incident-generator
  // service. `ots_failure` comes from Evidence rows where
  // otsStatus = "FAILED" (the Phase-12 OTS anchoring pipeline writes
  // this terminal state, encoding the specific failure code in
  // `otsFailureReason` — e.g. OTS_GLOBAL_BUDGET_EXHAUSTED). We never
  // surface PENDING / RETRY_SCHEDULED / WAITING_CONFIRMATIONS — those
  // are normal lifecycle states and would be noise.
  | "report_failure"
  | "verification_package_failure"
  | "ots_failure"
  // Phase IA-reliability — intake action-required signals. All three
  // source from canonical persisted state — NO migration. We deliberately
  // surface only ACTIONABLE statuses; normal successful submissions
  // never appear here.
  //   * `intake_submission_pending_review` — EvidenceRequest rows with
  //       status RESPONSE_RECEIVED or UNDER_REVIEW + no assigned
  //       reviewer. The team needs to claim and triage.
  //   * `intake_required_items_missing` — EvidenceRequest rows in
  //       PARTIALLY_FULFILLED or NEEDS_MORE_INFO. The contributor (or
  //       a team requester following up) needs to supply more.
  //   * `intake_link_expiring` — WorkflowIntakeLink rows in ACTIVE
  //       state whose `expiresAtUtc` is within the next 7 days. The
  //       creator should renew or revoke.
  | "intake_submission_pending_review"
  | "intake_required_items_missing"
  | "intake_link_expiring"
  // Operations-Center redesign — collaboration-team notifications
  // (CollaborationTeamNotification rows: invites accepted, role changes,
  // replies, removals …). The COLLAB ROW's `readAt` is the single source
  // of read truth for this category: reading in the Operations Center
  // updates the row, so the Team page reflects it — and vice versa.
  | "collaboration"
  // Forensic completion — first-class RFC3161 timestamping failures and
  // real case assignments (CaseAssignment model, status ACTIVE).
  | "tsa_failure"
  | "case_assignment";

/**
 * Phase IA-enterprise — bounded operator-priority tier per item.
 *
 *   P1 — Critical operational failure or critical-tone signal that
 *        blocks downstream work (report / package / OTS failure,
 *        critical-tone governance).
 *   P2 — Requires action (escalations, access reviews, MFA approval
 *        queue, security events, communication failures, conflict
 *        adjudication, org invites).
 *   P3 — Assigned-to-me (discussion mentions + assigned threads).
 *   P4 — Governance / admin notifications.
 *   P5 — Awareness / onboarding signals.
 */
type InboxPriority = "P1" | "P2" | "P3" | "P4" | "P5";

export type InboxItem = {
  /**
   * Stable, deterministic identifier for this item. Composite of
   * (sourceTable, sourceId). The frontend keys lists on this and an
   * eventual receipt model could read-track on this key.
   */
  id: string;
  /**
   * Phase IA-reliability — deterministic per-user state key. By
   * convention `itemKey === id` so the four mutation endpoints
   * (/v1/me/inbox/items/:itemKey/{read,unread,dismiss,snooze}) accept
   * the same value the frontend already has on every row. The key
   * prefix MUST be one of `INBOX_ITEM_KEY_PREFIXES` — the mutation
   * endpoints reject any other prefix to prevent enumeration.
   */
  itemKey: string;
  category: InboxCategory;
  tone: InboxTone;
  /**
   * Phase IA-enterprise — operator-facing priority tier. Driven by
   * category + tone via `priorityForItem()`. Sorting prefers priority
   * over tone so a P1 INFO never sits below a P5 WARNING.
   */
  priority: InboxPriority;
  title: string;
  body: string;
  href: string;
  /** ISO timestamp of the most recent occurrence of this item. */
  occurredAt: string;
  /**
   * Phase IA-reliability — per-user read state. Driven by an
   * InboxItemState row keyed by (userId, itemKey). `readAt` is the
   * timestamp on the state row; `isRead` is its boolean projection
   * for convenience.
   */
  isRead: boolean;
  readAt?: string | null;
  /**
   * LEGACY FIELD NAME, kept for shipped clients. Product name: `archivedAt`.
   * Set only when the user archived an earlier occurrence. This is PERSONAL
   * state and is never read as a shared suppression — see
   * `personal-attention-state.ts`.
   */
  dismissedAt?: string | null;
  /** LEGACY FIELD NAME. Product name: `remindAt`. Null after expiry. */
  snoozedUntil?: string | null;
  /**
   * PHASE 1 — the canonical personal attention state, on three orthogonal
   * axes (readState / lifecycle / remindAt). `isRead`, `dismissedAt` and
   * `snoozedUntil` above are the same three facts under their legacy names;
   * they are emitted from this value rather than beside it, so the two can
   * never disagree.
   */
  attention: PersonalAttentionState;
  /**
   * PHASE 1 — which channels this event projects onto, and who owns lifecycle
   * truth for the shared condition when it produces one. Consumers use this
   * instead of re-deriving "is this operational?" from the category name.
   */
  classification: {
    channels: readonly AttentionChannel[];
    conditionAuthority: ConditionAuthority;
    scope: "ACCOUNT" | "WORKSPACE" | "ORGANIZATION";
    /**
     * PHASE 1.6 — guidance is excluded. "Nothing needs doing, here is how to
     * start" is not workload, and counting it as workload is how an attention
     * surface teaches operators to stop believing it.
     */
    countsAsWorkload: boolean;
    /**
     * PHASE 1.3 — the identity of the SHARED operational condition this event
     * also projects onto, or null when it projects onto none.
     *
     * It is deliberately NOT the `itemKey`. They are computed from the same
     * two facts and they are different things: `itemKey` addresses one
     * person's copy of a message and is what the archive endpoint writes;
     * this addresses the workspace's single piece of work and is what
     * Operations adjudicates. Emitting both, plainly labelled, is what lets a
     * notification link to its condition without either surface inferring the
     * other's identity.
     */
    sharedConditionFingerprint: string | null;
  };
  /** Operator-visible action capabilities. All true today; future
   * categories that don't make sense to mark read or snooze can flip
   * these without breaking the UI. */
  canMarkRead: boolean;
  canDismiss: boolean;
  canSnooze: boolean;
  /**
   * IN_APP-honesty — true when the item's category maps to an OPTIONAL
   * preference type whose IN_APP toggle the user disabled for this
   * workspace. Suppressed items are excluded from the live view, the
   * summary count, bulk-read targets, and history sync — but stay in
   * `allItems` so the EMAIL/digest channel remains fully independent.
   */
  suppressedInApp?: boolean;
  /**
   * Optional deadline for the action. Populated when the underlying
   * source carries a real expiry / due date (access review dueAtUtc,
   * MFA recovery expiresAt, org invite expiresAt). null otherwise —
   * we never fabricate a deadline.
   */
  dueAt?: string | null;
  /**
   * Optional context for the operator (org name, workspace name).
   * Never PII; only short identifiers + names already visible to the
   * caller.
   */
  context: Record<string, string | number | null>;
  /**
   * The same title and body as a key + params (user content verbatim, every
   * other part a code), so a client can say it in the reader's language
   * through the shared notification authority (renderNotificationMessage).
   * `title` / `body` stay the English text for clients that predate it.
   */
  message?: NotificationMessage | null;
  /**
   * NOTIFICATION HISTORY ONLY — set on a row served from its snapshot after
   * the source stopped emitting it (see `historyItemFromSnapshot`). A live
   * item never carries it. LEGACY NAME, kept for shipped clients; the honest
   * name is `sourceClearedAt`, emitted beside it: it says the notification
   * left the live feed, never that a workspace condition was resolved.
   */
  resolvedAt?: string | null;
  sourceClearedAt?: string | null;
  resolutionSource?: string | null;
};

/**
 * Phase IA-reliability — allowlist of valid itemKey source-type
 * prefixes. The four mutation endpoints reject any key whose left
 * side isn't in this set, so a hostile client cannot use the
 * endpoint to spray InboxItemState rows with arbitrary content. The
 * scoping in the table (one row per (userId, itemKey)) means a
 * misaligned key has no impact on other users, but this allowlist
 * also keeps the table free of garbage for storage hygiene.
 *
 * Update this list whenever a new InboxCategory is added with an id
 * prefix the aggregator emits. The mapping is intentionally manual
 * so a forgotten allowlist entry surfaces as a 400 rather than a
 * silent write.
 */
const INBOX_ITEM_KEY_PREFIXES = new Set<string>([
  "onboarding",
  "org_invite",
  "org_admin",
  "governance",
  "review_decision",
  "discussion_mention",
  "discussion_assigned",
  "review_escalation",
  "access_review_pending",
  "mfa_recovery_pending",
  "communication_failure",
  "security_event_high",
  "report_failure",
  "verification_package_failure",
  "ots_failure",
  "intake_submission_pending_review",
  "intake_required_items_missing",
  "intake_link_expiring",
  "collaboration",
  // Remediation 2026-07-14 — these two categories emitted items whose
  // keys the mutation endpoints rejected 400 (forgotten allowlist
  // entries, exactly the failure mode this manual list is designed to
  // surface). Keys match the aggregation emitters verbatim:
  // `tsa_failure:${evidence.id}` / `case_assignment:${assignment.id}`.
  "tsa_failure",
  "case_assignment",
]);

/**
 * PHASE 2.2 — EVERY source this aggregation evaluates, declared.
 *
 * The completeness descriptor is TOTAL over this list, so a source added to
 * the aggregation without being added here is a source nothing can vouch for
 * — and `mayInferResolutionFromAbsence` fails closed on exactly that case,
 * which means the mistake costs a stale History row instead of a fabricated
 * resolution.
 *
 * It is deliberately the same set as the itemKey prefixes: one source, one
 * key prefix, one snapshot `sourceType`. Deriving it keeps the two from
 * drifting, which they would if this were a second hand-written list.
 */
const INBOX_EVALUATED_SOURCES: readonly string[] = Object.freeze([
  ...INBOX_ITEM_KEY_PREFIXES,
]);

/**
 * Phase IA-reliability — validate that an itemKey claims one of the
 * known source prefixes and stays under the schema's 200-char cap.
 * Returns the parsed source-type prefix on success and null on any
 * shape failure. The caller surfaces null as a 400.
 */
function parseInboxItemKey(itemKey: string): {
  sourceType: string;
  sourceId: string | null;
} | null {
  if (typeof itemKey !== "string" || itemKey.length === 0) return null;
  if (itemKey.length > 200) return null;
  // Source type is everything before the first ":". The rest (possibly
  // containing additional ":" separators — e.g. org_admin:<orgId>:pending_invites
  // — is the source id half. Either may be empty for keys like
  // "onboarding:no_organizations" where the right side is a literal.
  const colon = itemKey.indexOf(":");
  if (colon < 1 || colon === itemKey.length - 1) return null;
  const sourceType = itemKey.slice(0, colon);
  if (!INBOX_ITEM_KEY_PREFIXES.has(sourceType)) return null;
  const sourceId = itemKey.slice(colon + 1);
  // The right side must be benign — letters/digits, ":", "-", "_", ".".
  // No "/", "?", "<", ">", whitespace, etc. — these don't appear in
  // any UUID / slug we emit and would indicate a crafted payload.
  if (!/^[A-Za-z0-9_.:-]+$/.test(sourceId)) return null;
  return { sourceType, sourceId };
}

/**
 * Phase IA-enterprise — priority tier per category. The spec maps:
 *   P1 — report / package / OTS failure, critical-tone signals
 *   P2 — escalation / access review / MFA approval / security event /
 *        communication failure / review conflict / org invite
 *   P3 — discussion mention + discussion assigned
 *   P4 — governance + org admin rollup
 *   P5 — onboarding + review awareness
 *
 * `tone === "critical"` upgrades any item to P1 so a CRITICAL
 * governance event isn't buried behind a P2 personal escalation.
 */
function priorityForItem(item: {
  category: InboxCategory;
  tone: InboxTone;
}): InboxPriority {
  if (item.tone === "critical") return "P1";
  switch (item.category) {
    case "report_failure":
    case "verification_package_failure":
    case "ots_failure":
    case "tsa_failure":
      return "P1";
    case "review_escalation":
    case "access_review_pending":
    case "mfa_recovery_pending":
    case "security_event_high":
    case "communication_failure":
    case "org_invite":
    case "intake_submission_pending_review":
    case "intake_required_items_missing":
      return "P2";
    case "intake_link_expiring":
      return "P4";
    case "review_decision":
      // Conflict-detected workflows are P2; awaiting-second awareness
      // items are P5. Distinguished by id-prefix because both share
      // the same category name.
      return "P2"; // upgraded below per-id when known
    case "discussion_mention":
    case "discussion_assigned":
    case "collaboration":
    case "case_assignment":
      return "P3";
    case "governance":
    case "org_admin":
      return "P4";
    case "onboarding":
      return "P5";
    default:
      // Future-proof: unknown categories default to "needs action"
      // rather than getting hidden at the bottom.
      return "P2";
  }
}

/**
 * Phase IA-enterprise — filter membership. For category-keyed filters
 * we use this table; tone/due-date filters live inline because they
 * need runtime data.
 */
/**
 * The category axis, expressed as a snapshot `where` fragment.
 *
 * The archive is a DATABASE query, so a category narrowing has to be pushed
 * down rather than applied to the page after it comes back — filtering the
 * page would silently shrink it and make the "of N" count disagree with the
 * rows beneath it.
 *
 * Filters with no category membership (`all`, and the severity/deadline keys
 * the archive does not model) contribute nothing, which is the correct answer
 * rather than an empty result: a key that names no categories is not asking
 * about categories.
 */
function ARCHIVE_CATEGORY_MEMBERS(
  filter: InboxFilter,
): { category?: { in: string[] } } {
  const members = FILTER_CATEGORY_MEMBERS[filter];
  return members && members.length > 0 ? { category: { in: [...members] } } : {};
}

const FILTER_CATEGORY_MEMBERS: Partial<
  Record<InboxFilter, ReadonlyArray<InboxCategory>>
> = {
  assigned_to_me: ["discussion_assigned", "review_escalation", "case_assignment"],
  review: [
    "review_decision",
    "review_escalation",
    "intake_submission_pending_review",
  ],
  // intake_link_expiring is an INTAKE operational deadline, NOT a
  // governance (retention/legal-hold/destruction) event — it lives under
  // `intake` (core) + `admin` (resolution requires ADMIN: revoke/extend
  // are requireAdmin in workflow-intake-links.routes.ts) + the dueAt
  // Due-soon/Overdue lenses. It is deliberately NOT a governance member.
  governance: ["governance", "access_review_pending"],
  failures: [
    "communication_failure",
    "report_failure",
    "verification_package_failure",
    "ots_failure",
    "tsa_failure",
    // intake_required_items_missing surfaces as a "failure" in the
    // sense that the intake didn't complete — operators expect to find
    // it under Failures alongside report/package issues.
    "intake_required_items_missing",
  ],
  security: ["security_event_high", "mfa_recovery_pending"],
  mentions: ["discussion_mention"],
  admin: [
    "mfa_recovery_pending",
    "communication_failure",
    "org_admin",
    "report_failure",
    "verification_package_failure",
    "intake_submission_pending_review",
    "intake_link_expiring",
  ],
  // Operations-Center redesign — additional real category filters.
  invitations: ["org_invite"],
  intake: [
    "intake_submission_pending_review",
    "intake_required_items_missing",
    "intake_link_expiring",
  ],
  reports: ["report_failure"],
  packages: ["verification_package_failure"],
  integrity: ["ots_failure", "tsa_failure"],
  collaboration: [
    "collaboration",
    "discussion_mention",
    "discussion_assigned",
  ],
};

/**
 * IS THIS ITEM VISIBLE TO ITS RECIPIENT RIGHT NOW?
 *
 * THE predicate behind the badge, the list and bulk-read. It was written out
 * by hand in four places — the page's `visibleItems`, the page's `scopeItems`,
 * the summary's `visible` and `mark-all-read`'s `targets` — all textually
 * identical, and all deciding the same question for surfaces that are required
 * to agree.
 *
 * Four copies of one rule is how the badge and the list come to disagree: an
 * edit lands in the count and not the list, and the number beside the bell
 * stops matching the rows behind it. That is the exact failure this file was
 * just repaired for, arriving by a different route, so the rule is bound once.
 *
 * `unread` is then simply `visible && !isRead`. There is no second unread
 * predicate anywhere: `isRead` is computed in ONE place, in the aggregation,
 * from the recipient's own `InboxItemState` row.
 */
export function isVisibleToRecipient(
  item: Pick<InboxItem, "suppressedInApp" | "dismissedAt" | "snoozedUntil">,
  nowMs: number,
): boolean {
  // IN_APP-honesty — a disabled optional type is invisible in the app.
  if (item.suppressedInApp) return false;
  if (item.dismissedAt != null) return false;
  if (isActivelySnoozed(item, nowMs)) return false;
  return true;
}

/** Snoozed and not yet due. Split out because the `snoozed` view inverts it. */
export function isActivelySnoozed(
  item: Pick<InboxItem, "snoozedUntil">,
  nowMs: number,
): boolean {
  return (
    item.snoozedUntil != null &&
    new Date(item.snoozedUntil).getTime() > nowMs
  );
}

/**
 * Is this item inside the requested workspace scope?
 *
 * `null` means "every workspace the caller belongs to" — the Operations
 * Center's default. A workspace id narrows to items owned by it.
 *
 * Bound here beside the visibility rule because the badge and the list must
 * agree on scope for exactly the reason they must agree on visibility: a count
 * taken over one population and a list taken over another is a number nothing
 * on screen adds up to.
 */
function isInWorkspaceScope(
  item: Pick<InboxItem, "context">,
  workspaceId: string | null,
): boolean {
  if (!workspaceId) return true;
  const itemWorkspaceId = item.context?.teamId;
  // PHASE 2.4 — NARROWING IS NOT DISCARDING.
  //
  // This was `item.context?.teamId === workspaceId`, which silently deleted
  // every notification that has no workspace at all: your own HIGH-severity
  // security events, and the organization invitation waiting for you to
  // accept it. Those are ACCOUNT- and ORGANIZATION-scoped — addressed to the
  // person, not to a tenant — so they are not "in a different workspace", and
  // treating them as if they were meant an invite could become invisible the
  // moment the user selected a workspace, which is when they are most likely
  // to be looking.
  //
  // The rule is now: an item is excluded only if it BELONGS to a workspace
  // and that workspace is not the selected one. No workspace binding, no
  // exclusion.
  if (itemWorkspaceId == null) return true;
  return itemWorkspaceId === workspaceId;
}

/** Visible AND not yet read. The one definition of the badge's population. */
export function isUnreadForRecipient(
  item: Pick<
    InboxItem,
    "suppressedInApp" | "dismissedAt" | "snoozedUntil" | "isRead"
  >,
  nowMs: number,
): boolean {
  return isVisibleToRecipient(item, nowMs) && !item.isRead;
}

export function matchesFilter(
  item: InboxItem,
  filter: InboxFilter | undefined,
  nowMs: number,
): boolean {
  if (!filter || filter === "all") return true;
  // Phase IA-reliability — `unread` is now a REAL filter against the
  // per-user InboxItemState join; an item is unread when no state row
  // exists or its `readAt` is null. (Dismissed and snoozed items are
  // already filtered out upstream.)
  if (filter === "unread") return !item.isRead;
  // Operations-Center redesign — snoozed shows ONLY actively-snoozed
  // items (they are included upstream when this filter is requested);
  // history shows read or dismissed items whose source signal still
  // exists. Both are state-join-backed, never decorative.
  if (filter === "snoozed") {
    return (
      item.snoozedUntil != null &&
      new Date(item.snoozedUntil).getTime() > nowMs
    );
  }
  // ARCHIVED IS ARCHIVED. This branch read `item.isRead || item.dismissedAt
  // != null` — the old "History" question — which is why the Archived filter
  // returned read-but-active notifications alongside genuinely archived ones.
  // See `normalizeInboxFilter` for the full account; `history` never reaches
  // here as itself.
  if (filter === "archived") {
    return item.dismissedAt != null;
  }
  if (filter === "critical") return item.tone === "critical";
  if (filter === "overdue") {
    return item.dueAt !== null && item.dueAt !== undefined
      ? new Date(item.dueAt).getTime() < nowMs
      : false;
  }
  if (filter === "due_soon") {
    if (!item.dueAt) return false;
    const due = new Date(item.dueAt).getTime();
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    return due >= nowMs && due <= nowMs + sevenDays;
  }
  const members = FILTER_CATEGORY_MEMBERS[filter];
  if (!members) return true;
  return members.includes(item.category);
}

const PRIORITY_ORDER: Record<InboxPriority, number> = {
  P1: 5,
  P2: 4,
  P3: 3,
  P4: 2,
  P5: 1,
};

const TONE_PRIORITY: Record<InboxTone, number> = {
  critical: 4,
  high: 3,
  warning: 2,
  info: 1,
};

/**
 * Phase IA-enterprise — operator-friendly sort.
 *
 *   priority (P1..P5)  →
 *   due-date posture (overdue → due-soon → no-due) →
 *   tone (critical..info) →
 *   occurredAt desc
 *
 * The due-date posture step keeps overdue items above future-due items
 * within the same priority tier; otherwise sorting purely on
 * occurredAt would surface a stale overdue item below a fresh-but-
 * future item.
 */
function compareInboxItems(a: InboxItem, b: InboxItem, nowMs: number): number {
  // A RESOLVED notification (history merged into All / Read) is not work. The
  // priority ordering answers "what should I work on", so every live item
  // ranks above every resolved one, and resolved rows read newest first —
  // their stored priority and deadline describe a condition that is gone.
  const aResolved = a.resolvedAt != null;
  const bResolved = b.resolvedAt != null;
  if (aResolved !== bResolved) return aResolved ? 1 : -1;
  if (aResolved) return compareInboxItemsByRecency(a, b);
  const dp =PRIORITY_ORDER[b.priority] - PRIORITY_ORDER[a.priority];
  if (dp !== 0) return dp;
  const aDueScore = dueScore(a.dueAt, nowMs);
  const bDueScore = dueScore(b.dueAt, nowMs);
  if (aDueScore !== bDueScore) return bDueScore - aDueScore;
  const dt = TONE_PRIORITY[b.tone] - TONE_PRIORITY[a.tone];
  if (dt !== 0) return dt;
  const dOccurred = b.occurredAt.localeCompare(a.occurredAt);
  if (dOccurred !== 0) return dOccurred;
  // PHASE 2.7 — A UNIQUE TIE-BREAK, because the ordering is paginated.
  //
  // This comparator used to end at `occurredAt`, which is not unique: a
  // fan-out that emits several items from one event stamps them all with the
  // same instant. `Array.prototype.sort` is stable, but the input order is
  // the emitter order, which changes as sources are added and as per-category
  // caps bite — so two requests over identical data could order those items
  // differently. Under offset pagination that is not cosmetic: an item can be
  // pushed across the page boundary between requests and be shown twice, or
  // skipped entirely.
  //
  // `itemKey` is stable, unique per item, and already the identity every
  // mutation uses. The recency comparator has always tie-broken on it; this
  // one now does too, so both orderings are total.
  return a.itemKey.localeCompare(b.itemKey);
}

/**
 * NEWEST FIRST, and deterministic when two things happened at once.
 *
 * The bell shows "the five most recent", so recency is the only ranking that
 * answers the question it asks. Two notifications can carry the same
 * `occurredAt` — a fan-out that emits several items from one event does
 * exactly that — and a comparator that returned 0 there would let the page
 * order shuffle between two requests over identical data, which reads as items
 * jumping around. `itemKey` is stable, unique per item and already the
 * identity every mutation uses, so it is the tie-break.
 */
function compareInboxItemsByRecency(a: InboxItem, b: InboxItem): number {
  const dt = b.occurredAt.localeCompare(a.occurredAt);
  if (dt !== 0) return dt;
  return a.itemKey.localeCompare(b.itemKey);
}

/**
 * OLDEST FIRST — the same total ordering, reversed on its primary key only.
 *
 * The tie-break stays ASCENDING on `itemKey` rather than flipping with the
 * timestamp. Reversing both would be the mirror image of newest-first, which
 * sounds tidier and is wrong for the job: the tie-break exists to make the
 * ordering TOTAL so offset pagination cannot show or skip a row, and any
 * stable unique key does that. Keeping it fixed means the two directions
 * disagree only about the thing the reader asked them to disagree about.
 */
function compareInboxItemsByOldest(a: InboxItem, b: InboxItem): number {
  const dt = a.occurredAt.localeCompare(b.occurredAt);
  if (dt !== 0) return dt;
  return a.itemKey.localeCompare(b.itemKey);
}

/** UNREAD FIRST, then newest within each half. */
function compareInboxItemsByUnreadFirst(a: InboxItem, b: InboxItem): number {
  const au = a.isRead ? 1 : 0;
  const bu = b.isRead ? 1 : 0;
  if (au !== bu) return au - bu;
  return compareInboxItemsByRecency(a, b);
}

/**
 * HIGHEST SEVERITY FIRST, then newest within each tone.
 *
 * Distinct from the operator `priority` ordering, which leads with P1..P5 and
 * consults tone only as its third key. This one answers "show me the worst
 * things first" literally.
 */
function compareInboxItemsBySeverity(a: InboxItem, b: InboxItem): number {
  const dt = TONE_PRIORITY[b.tone] - TONE_PRIORITY[a.tone];
  if (dt !== 0) return dt;
  return compareInboxItemsByRecency(a, b);
}

/**
 * THE ONE PLACE AN ORDERING IS CHOSEN.
 *
 * Every ordering here is TOTAL (unique final tie-break on `itemKey`) and every
 * one is applied to the FULL filtered population before the page is sliced —
 * not to the rows a page happens to hold. Both properties are load-bearing
 * under offset pagination: a partial ordering lets an item drift across a page
 * boundary between two requests and be served twice or skipped, and sorting
 * after slicing would reorder page 2 without ever consulting page 1.
 */
export function sortInboxItems(
  items: InboxItem[],
  sort: InboxSort,
  nowMs: number,
): void {
  switch (sort) {
    case "newest":
      items.sort(compareInboxItemsByRecency);
      return;
    case "oldest":
      items.sort(compareInboxItemsByOldest);
      return;
    case "unread_first":
      items.sort(compareInboxItemsByUnreadFirst);
      return;
    case "severity":
      items.sort(compareInboxItemsBySeverity);
      return;
    case "priority":
    default:
      items.sort((a, b) => compareInboxItems(a, b, nowMs));
  }
}

function dueScore(dueAt: string | null | undefined, nowMs: number): number {
  if (!dueAt) return 0;
  const due = new Date(dueAt).getTime();
  if (due < nowMs) return 2; // overdue — surface highest
  if (due <= nowMs + 7 * 24 * 60 * 60 * 1000) return 1; // due soon
  return 0;
}

// ---------------------------------------------------------------------------
// Operations-Center completion — persistent history snapshots.
//
// `operations_inbox_snapshots` preserves a per-user copy of every surfaced
// item so History survives source resolution. The table may not exist on an
// un-migrated environment; a cached one-time probe downgrades gracefully
// (History reports historyAvailable:false, sync/no-ops elsewhere).
// ---------------------------------------------------------------------------
let snapshotTableState: "unknown" | "available" | "missing" = "unknown";

async function snapshotsAvailable(): Promise<boolean> {
  if (snapshotTableState === "unknown") {
    try {
      await prisma.operationsInboxSnapshot.findFirst({ select: { id: true } });
      snapshotTableState = "available";
    } catch (err) {
      const code = (err as { code?: string })?.code;
      snapshotTableState =
        code === "P2021" || code === "P2022" ? "missing" : "available";
    }
  }
  return snapshotTableState === "available";
}

/**
 * ONE PAGE OF THE ARCHIVE, IN THE REQUESTED ORDER.
 *
 * The archive is served from the snapshot table rather than from the live
 * aggregation, because an archived notification must stay readable after its
 * source stops emitting it. That means the ordering has to be expressed to the
 * DATABASE — it cannot be a comparator over an in-memory array the way the
 * live path's is — and it still has to be TOTAL, so offset pagination cannot
 * serve a row twice or skip one.
 *
 * Three of the four orderings are a plain multi-key `orderBy`. The fourth is
 * not, and the reason is worth stating: `severity` is a VarChar holding
 * "critical" | "high" | "warning" | "info", so ordering on the column sorts it
 * ALPHABETICALLY — critical, high, info, warning — which puts `info` above
 * `warning` and quietly mis-ranks the one thing the reader asked to rank.
 *
 * Rather than reach for raw SQL and restate the whole `where` clause in a
 * second dialect, this walks the tones in canonical rank order and pages
 * ACROSS them: one `groupBy` yields all four counts, and the page is then
 * taken from whichever tone(s) the requested window actually spans — usually
 * one findMany, at most a few. The predicate object is the SAME one the count
 * above uses, so the page and the total can never describe different
 * populations.
 */
const ARCHIVED_TONE_RANK = ["critical", "high", "warning", "info"] as const;

type SnapshotWhere = NonNullable<
  Parameters<typeof prisma.operationsInboxSnapshot.findMany>[0]
>["where"];

type SnapshotRow = Awaited<
  ReturnType<typeof prisma.operationsInboxSnapshot.findMany>
>[number];

async function readArchivedPage(
  where: SnapshotWhere,
  sort: InboxSort,
  offset: number,
  pageSize: number,
): Promise<SnapshotRow[]> {
  if (sort !== "severity") {
    // Every one of these ends on `itemKey`, which is unique per row, so the
    // ordering is total and the page boundary is stable between requests.
    const orderBy =
      sort === "oldest"
        ? [
            { sourceOccurredAtUtc: "asc" as const },
            { itemKey: "asc" as const },
          ]
        : sort === "unread_first"
          ? [
              // Unread is `readAtUtc IS NULL`, so nulls must sort FIRST —
              // Postgres defaults NULLs last on ASC, which would have put
              // every read row above every unread one.
              { readAtUtc: { sort: "asc" as const, nulls: "first" as const } },
              { sourceOccurredAtUtc: "desc" as const },
              { itemKey: "asc" as const },
            ]
          : [
              // `newest`, and the `priority` default: the archive is a
              // history, and operator priority is a work queue's question, so
              // both resolve to most-recent-first here.
              { sourceOccurredAtUtc: "desc" as const },
              { itemKey: "asc" as const },
            ];
    return prisma.operationsInboxSnapshot.findMany({
      where,
      orderBy,
      skip: offset,
      take: pageSize,
    });
  }

  const grouped = await prisma.operationsInboxSnapshot.groupBy({
    by: ["severity"],
    where,
    _count: { _all: true },
  });
  const countByTone = new Map<string, number>(
    grouped.map((g) => [g.severity, g._count._all]),
  );

  const page: SnapshotRow[] = [];
  // `skipRemaining` walks the virtual concatenation of the tone buckets;
  // `remaining` is how much of the requested page is still unfilled.
  let skipRemaining = offset;
  let remaining = pageSize;
  for (const tone of ARCHIVED_TONE_RANK) {
    if (remaining <= 0) break;
    const inTone = countByTone.get(tone) ?? 0;
    if (inTone === 0) continue;
    if (skipRemaining >= inTone) {
      // The whole bucket sits behind the requested window.
      skipRemaining -= inTone;
      continue;
    }
    const take = Math.min(remaining, inTone - skipRemaining);
    const slice = await prisma.operationsInboxSnapshot.findMany({
      where: { ...where, severity: tone },
      orderBy: [
        { sourceOccurredAtUtc: "desc" as const },
        { itemKey: "asc" as const },
      ],
      skip: skipRemaining,
      take,
    });
    page.push(...slice);
    remaining -= slice.length;
    skipRemaining = 0;
  }
  return page;
}

/** Bounded metadata copy — string/number/null values only, capped. The
 *  source `context` map already contains ONLY fields the user saw. */
function boundedSnapshotMetadata(
  context: Record<string, string | number | null>,
): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  let n = 0;
  for (const [k, v] of Object.entries(context ?? {})) {
    if (n >= 20) break;
    if (v === null || typeof v === "number") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, 300);
    else continue;
    n += 1;
  }
  return out;
}

/** The message key the snapshot keeps beside the bounded context. */
const SNAPSHOT_MESSAGE_FIELD = "__message";

/**
 * The bounded context plus the item's structured message (bounded too), so a
 * history row can be said in the reader's language later — the stored English
 * title/body remain for a row written before messages existed.
 */
function snapshotMetadataWithMessage(
  context: Record<string, string | number | null>,
  message: NotificationMessage | null | undefined,
): Prisma.InputJsonObject {
  const meta: Record<string, Prisma.InputJsonValue | null> = { ...boundedSnapshotMetadata(context) };
  const read = readNotificationMessage(message);
  if (read) {
    const params: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(read.params).slice(0, 12)) {
      params[k] = typeof v === "string" ? v.slice(0, 600) : v;
    }
    meta[SNAPSHOT_MESSAGE_FIELD] = { key: read.key.slice(0, 64), params };
  }
  return meta;
}

/** A history row's context (without the kept message) and its message. */
function splitSnapshotMetadata(metadata: unknown): {
  context: Record<string, string | number | null>;
  message: NotificationMessage | null;
} {
  const raw = metadata && typeof metadata === "object" ? { ...(metadata as Record<string, unknown>) } : {};
  const message = readNotificationMessage(raw[SNAPSHOT_MESSAGE_FIELD]);
  delete raw[SNAPSHOT_MESSAGE_FIELD];
  return { context: raw as Record<string, string | number | null>, message };
}

/**
 * How an item projects onto channels and conditions — ONE derivation, used by
 * the live finalize loop and by notification history alike, so a history row
 * cannot describe its category differently from the live item it was.
 */
function itemClassification(
  category: InboxCategory,
  itemKey: string,
): InboxItem["classification"] {
  const classification = classifyCategory(category);
  // The shared condition's identity, when this category produces one.
  // Derived from the SOURCE row id — never from the recipient, never
  // from the filename, reason, provider or date.
  const parsedKey = parseInboxItemKey(itemKey);
  return {
    channels: classification?.channels ?? ["notification"],
    conditionAuthority: classification?.conditionAuthority ?? "none",
    scope: scopeForCategory(category),
    countsAsWorkload: countsAsWorkload(category),
    sharedConditionFingerprint:
      producesOperationalCondition(category) && parsedKey?.sourceId
        ? sharedConditionFingerprint(category, parsedKey.sourceId)
        : null,
  };
}

/**
 * ONE notification-history row, as the reader may see it.
 *
 * Served by BOTH history views — the Archived lifecycle, and the resolved
 * history the active feed merges into All and Read — so the tenant redaction,
 * the kept localisable message and the action capabilities are decided in
 * one place. A row whose workspace the caller can no longer access keeps ONLY
 * safe personal-state metadata: no title, body, deep link or context.
 *
 * A resolved row offers no actions: the condition behind it is gone, so
 * there is nothing left to read, archive or be reminded of through it.
 */
function historyItemFromSnapshot(
  s: SnapshotRow,
  access: HistoryAccess,
  now: Date,
): InboxItem {
  const accessible = historyRowAccessible(s, access);
  const category = s.category as InboxCategory;
  const resolvedAt = s.resolvedAtUtc ? s.resolvedAtUtc.toISOString() : null;
  const live = s.resolvedAtUtc == null;
  const shared = {
    id: s.itemKey,
    itemKey: s.itemKey,
    category,
    tone: s.severity as InboxTone,
    priority: s.priority as InboxPriority,
    occurredAt: s.sourceOccurredAtUtc.toISOString(),
    isRead: s.readAtUtc != null,
    readAt: s.readAtUtc ? s.readAtUtc.toISOString() : null,
    dismissedAt: s.dismissedAtUtc ? s.dismissedAtUtc.toISOString() : null,
    resolvedAt,
    sourceClearedAt: resolvedAt,
    resolutionSource: s.resolutionSource ?? null,
    classification: itemClassification(category, s.itemKey),
  };
  if (!accessible) {
    return {
      ...shared,
      title: "[No longer accessible — workspace access removed]",
      message: { key: "history.unavailable", params: {} },
      body: "This historical item belongs to a workspace you no longer have access to.",
      href: "",
      snoozedUntil: null,
      attention: derivePersonalAttentionState(
        { readAt: s.readAtUtc, dismissedAt: s.dismissedAtUtc, snoozedUntil: null },
        now,
      ),
      canMarkRead: false,
      canDismiss: false,
      canSnooze: false,
      dueAt: null,
      context: {},
    };
  }
  return {
    ...shared,
    title: s.title,
    body: s.body,
    href: s.href,
    snoozedUntil: s.snoozedUntilUtc ? s.snoozedUntilUtc.toISOString() : null,
    attention: derivePersonalAttentionState(
      {
        readAt: s.readAtUtc,
        dismissedAt: s.dismissedAtUtc,
        snoozedUntil: s.snoozedUntilUtc,
      },
      now,
    ),
    canMarkRead: live,
    canDismiss: live,
    canSnooze: live,
    dueAt: s.dueAtUtc ? s.dueAtUtc.toISOString() : null,
    ...splitSnapshotMetadata(s.metadataJson),
  };
}

/**
 * What the caller may still read of their notification history.
 *
 * B2B-F-05 (free-audit 0ea0): redaction tested workspace access only, so a
 * snapshot captured while a record was reachable kept its title, body and
 * link after the record's case was restricted away from the reader, and an
 * organization item kept its content after the reader left the organization.
 * The record rule (case-visibility.ts) and ACTIVE organization membership are
 * now re-evaluated for the ids a snapshot names (N1 / A2-06, AUTH-002).
 */
type HistoryAccess = {
  teamIds: ReadonlySet<string>;
  closedEvidenceIds: ReadonlySet<string>;
  closedCaseIds: ReadonlySet<string>;
  activeOrgIds: ReadonlySet<string>;
};

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function snapshotContextId(s: SnapshotRow, key: "evidenceId" | "caseId"): string | null {
  const raw = s.metadataJson && typeof s.metadataJson === "object" ? (s.metadataJson as Record<string, unknown>)[key] : null;
  return typeof raw === "string" && UUID_SHAPE.test(raw) ? raw : null;
}

function isOrgAdminSnapshot(s: SnapshotRow): boolean {
  return s.teamId == null && s.orgId != null && s.category === "org_admin";
}

function historyRowAccessible(s: SnapshotRow, access: HistoryAccess): boolean {
  if (s.teamId != null && !access.teamIds.has(s.teamId)) return false;
  // An organization ADMIN item is about running the organization; it is read
  // only while the caller is still an ACTIVE member of it.
  if (isOrgAdminSnapshot(s) && !access.activeOrgIds.has(s.orgId as string)) return false;
  const evidenceId = snapshotContextId(s, "evidenceId");
  if (evidenceId && access.closedEvidenceIds.has(evidenceId)) return false;
  const caseId = snapshotContextId(s, "caseId");
  if (caseId && access.closedCaseIds.has(caseId)) return false;
  return true;
}

/** The workspaces, records, cases and organizations the caller may still read. */
async function accessibleTeamIdsFor(
  userId: string,
  rows: readonly SnapshotRow[],
): Promise<HistoryAccess> {
  // AUTH-002 — derived from the canonical accessible-workspace resolver, so
  // losing access (revocation, suspension, access expiry, a suspended parent
  // Organization) redacts. Skipped when no row is workspace-bound.
  const evidenceIds = [...new Set(rows.map((r) => snapshotContextId(r, "evidenceId")).filter((v): v is string => !!v))];
  const caseIds = [...new Set(rows.map((r) => snapshotContextId(r, "caseId")).filter((v): v is string => !!v))];
  const orgIds = [...new Set(rows.filter(isOrgAdminSnapshot).map((r) => r.orgId as string))];
  const [teamIds, closedEvidence, closedCases, activeOrgs] = await Promise.all([
    rows.some((r) => r.teamId != null)
      ? listAccessibleWorkspaces({ userId }).then((ws) => ws.map((w) => w.workspaceId))
      : Promise.resolve([] as string[]),
    evidenceIds.length > 0
      ? prisma.evidence.findMany({
          where: { id: { in: evidenceIds }, NOT: evidenceVisibleThroughCasesWhere(userId) },
          select: { id: true },
        })
      : Promise.resolve([] as Array<{ id: string }>),
    caseIds.length > 0
      ? prisma.case.findMany({
          where: { id: { in: caseIds }, NOT: caseVisibleToWhere(userId) },
          select: { id: true },
        })
      : Promise.resolve([] as Array<{ id: string }>),
    orgIds.length > 0
      ? prisma.organizationMembership.findMany({
          where: { userId, organizationId: { in: orgIds }, status: "ACTIVE" },
          select: { organizationId: true },
        })
      : Promise.resolve([] as Array<{ organizationId: string }>),
  ]);
  return {
    teamIds: new Set(teamIds),
    closedEvidenceIds: new Set(closedEvidence.map((r) => r.id)),
    closedCaseIds: new Set(closedCases.map((r) => r.id)),
    activeOrgIds: new Set(activeOrgs.map((r) => r.organizationId)),
  };
}

/**
 * How many resolved history rows one active-feed request may merge. History
 * is bounded by the snapshot retention sweep
 * (`OPERATIONS_SNAPSHOT_RETENTION_DAYS` after a row was last seen live), and
 * this caps the per-request read on top of it; reaching it is reported as
 * truncation (`truncated[NOTIFICATION_HISTORY_SOURCE]`), never silently.
 */
export const RESOLVED_HISTORY_TAKE = 500;

/**
 * Per-half bound of the discussion-mention source: up to this many UNREAD
 * mentions (the actionable half, whose cap is reported as truncation) and up
 * to this many most-recently-read mentions (the read-history half).
 */
const MENTION_SOURCE_TAKE = 100;

/**
 * Filters that ask about a LIVE posture — an active reminder, an open
 * deadline. A resolved notification has neither, so history never answers
 * them.
 */
const LIVE_ONLY_FILTERS: ReadonlySet<InboxFilter> = new Set<InboxFilter>([
  "snoozed",
  "due_soon",
  "overdue",
]);

/**
 * RESOLVED NOTIFICATION HISTORY, for the active feed's All and Read views.
 *
 * Most inbox items are live projections of a condition — a failed report, a
 * pending intake, an expiring link. When the condition clears, the live item
 * is gone, and its notification left All and Read with it: a notification the
 * reader had seen, perhaps read, simply stopped existing. The snapshot table
 * already kept it (that is its job — the Archived view reads it), but only
 * archived rows were ever served.
 *
 * This reads the reader's RESOLVED, NOT-ARCHIVED snapshots — the history the
 * live projection can no longer produce — under the SAME axes the live list
 * honours (read state, tone, category, workspace), so it merges into one
 * population that is sorted and paginated as a whole:
 *
 *   - no duplicates: every key the live aggregation still emits is excluded
 *     here (dismissed, snoozed and in-app-suppressed live items included), so
 *     a live item always wins over its own snapshot;
 *   - Unread never contains history: the bell's unread population is the live
 *     set, and the page's Unread view is that same population;
 *   - Archived is not this: archived rows stay on the archived lifecycle;
 *   - bounded: newest first, at most RESOLVED_HISTORY_TAKE rows, with
 *     overflow reported rather than dropped silently.
 */
async function readResolvedHistory(input: {
  userId: string;
  liveKeys: readonly string[];
  filter: InboxFilter;
  readState: InboxReadState;
  tone: InboxTone | undefined;
  workspaceId: string | undefined;
  now: Date;
}): Promise<{ items: InboxItem[]; truncated: boolean }> {
  const none = { items: [], truncated: false };
  if (input.readState === "unread") return none;
  if (LIVE_ONLY_FILTERS.has(input.filter)) return none;
  // `critical` is a severity filter; it composes with an explicit tone only
  // when they agree, exactly as the live predicates do.
  const severity: InboxTone | null | undefined =
    input.filter === "critical"
      ? input.tone && input.tone !== "critical"
        ? null
        : "critical"
      : input.tone;
  if (severity === null) return none;
  if (!(await snapshotsAvailable())) return none;

  const rows = await prisma.operationsInboxSnapshot.findMany({
    where: {
      userId: input.userId,
      resolvedAtUtc: { not: null },
      dismissedAtUtc: null,
      ...(input.liveKeys.length > 0
        ? { itemKey: { notIn: [...input.liveKeys] } }
        : {}),
      ...(severity ? { severity } : {}),
      ...(input.readState === "read" ? { readAtUtc: { not: null } } : {}),
      ...ARCHIVE_CATEGORY_MEMBERS(input.filter),
      // Narrowing keeps account-tier rows (NULL teamId), as the live view
      // and the archive both do.
      ...(input.workspaceId
        ? { OR: [{ teamId: input.workspaceId }, { teamId: null }] }
        : {}),
    },
    orderBy: [{ sourceOccurredAtUtc: "desc" }, { itemKey: "asc" }],
    take: RESOLVED_HISTORY_TAKE + 1,
  });
  const truncated = rows.length > RESOLVED_HISTORY_TAKE;
  const kept = truncated ? rows.slice(0, RESOLVED_HISTORY_TAKE) : rows;
  const accessibleTeamIds = await accessibleTeamIdsFor(input.userId, kept);
  return {
    items: kept.map((s) => historyItemFromSnapshot(s, accessibleTeamIds, input.now)),
    truncated,
  };
}

/** At most this many read-state mirror statements per sync (see below). */
const SNAPSHOT_READ_MIRROR_MAX_STATEMENTS = 8;

/**
 * THE SNAPSHOT KEEPS THE READ STATE THE READER SAW.
 *
 * Once an item resolves, its snapshot is the only place its read state lives
 * — the Read view of notification history is answered from `readAtUtc`. The
 * inbox mutations mirror into it, but two sources own a read time of their
 * own: a mention read by opening its thread (the Discussion tab stamps
 * `notifiedAtUtc`, which is exactly where the bell's deep link lands) and a
 * collaboration notification read on the Team page. Neither goes through
 * this module, so their snapshot stayed "unread" forever, and a resolved
 * notification the reader had opened would have come back unread.
 *
 * While the item is live its effective read time is known here, so the
 * snapshot is brought into step on every sync. Each statement is guarded by
 * the value it saw, so a mutation that lands between the aggregation and
 * this write is never overwritten; any drift left over converges on the
 * next request. Grouped by target value and bounded per request.
 */
async function mirrorSnapshotReadState(
  userId: string,
  items: readonly InboxItem[],
  existing: ReadonlyArray<{ itemKey: string; readAtUtc: Date | null }>,
): Promise<void> {
  const seen = new Map(
    existing.map((e) => [e.itemKey, e.readAtUtc?.toISOString() ?? null] as const),
  );
  const byTarget = new Map<string | null, string[]>();
  for (const it of items) {
    if (!seen.has(it.itemKey)) continue;
    const want = it.readAt ?? null;
    const had = seen.get(it.itemKey) ?? null;
    if (want === had) continue;
    // Only an unread→read or read→unread change is mirrored; a read time that
    // merely differs keeps the snapshot's first read (read is stamped once).
    if (want !== null && had !== null) continue;
    const group = byTarget.get(want) ?? [];
    group.push(it.itemKey);
    byTarget.set(want, group);
  }
  let statements = 0;
  for (const [readAt, groupKeys] of byTarget) {
    if (statements >= SNAPSHOT_READ_MIRROR_MAX_STATEMENTS) break;
    await prisma.operationsInboxSnapshot.updateMany({
      where: {
        userId,
        itemKey: { in: groupKeys },
        readAtUtc: readAt === null ? { not: null } : null,
      },
      data: { readAtUtc: readAt === null ? null : new Date(readAt) },
    });
    statements += 1;
  }
}

/**
 * Upsert snapshots for every currently-live item and mark previously-live
 * snapshots RESOLVED when their source stopped emitting them. Title/body
 * are written ONCE at first surface and never rewritten. Bounded per request
 * (four statements, plus the bounded read-state mirror). Failures never break the inbox response.
 *
 * PHASE 2.2 — THE AUTO-RESOLUTION IS NOW GATED ON COMPLETENESS.
 *
 * This function used to resolve every snapshot absent from `items`. `items`
 * is capped per category and substitutes an empty array for any source whose
 * query threw, so a single failed read marked an entire category resolved
 * with `resolutionSource: "SOURCE_STATE"` — system provenance on a conclusion
 * nothing supported. `completeness` is now required, and absence is only
 * treated as resolution for sources this evaluation actually read to the end.
 */
export async function syncInboxSnapshots(
  userId: string,
  items: InboxItem[],
  now: Date,
  log: FastifyRequest["log"],
  completeness: SourceCompleteness,
): Promise<void> {
  if (!(await snapshotsAvailable())) return;
  try {
    const keys = items.map((i) => i.itemKey);
    if (keys.length > 0) {
      const existing = await prisma.operationsInboxSnapshot.findMany({
        where: { userId, itemKey: { in: keys } },
        select: { itemKey: true, readAtUtc: true },
      });
      const existingSet = new Set(existing.map((e) => e.itemKey));
      const missing = items.filter((i) => !existingSet.has(i.itemKey));
      if (missing.length > 0) {
        await prisma.operationsInboxSnapshot.createMany({
          data: missing.map((i) => {
            const colon = i.itemKey.indexOf(":");
            return {
              userId,
              itemKey: i.itemKey,
              sourceType: colon > 0 ? i.itemKey.slice(0, colon) : i.category,
              sourceId: colon > 0 ? i.itemKey.slice(colon + 1).slice(0, 200) : null,
              teamId:
                typeof i.context?.teamId === "string" ? i.context.teamId : null,
              orgId:
                typeof i.context?.organizationId === "string"
                  ? i.context.organizationId
                  : null,
              category: i.category,
              severity: i.tone,
              priority: i.priority,
              title: i.title.slice(0, 300),
              body: i.body.slice(0, 1200),
              href: i.href.slice(0, 300),
              dueAtUtc: i.dueAt ? new Date(i.dueAt) : null,
              sourceOccurredAtUtc: new Date(i.occurredAt),
              readAtUtc: i.readAt ? new Date(i.readAt) : null,
              dismissedAtUtc: i.dismissedAt ? new Date(i.dismissedAt) : null,
              snoozedUntilUtc: i.snoozedUntil ? new Date(i.snoozedUntil) : null,
              metadataJson: snapshotMetadataWithMessage(i.context, i.message),
            };
          }),
          skipDuplicates: true,
        });
      }
      // Still live: refresh lastSeen and clear any earlier resolution
      // (a source that re-fires under the same key is live again).
      await prisma.operationsInboxSnapshot.updateMany({
        where: { userId, itemKey: { in: keys } },
        data: {
          lastSeenAtUtc: now,
          resolvedAtUtc: null,
          resolutionSource: null,
          resolvedByUserId: null,
        },
      });
      await mirrorSnapshotReadState(userId, items, existing);
    }
    // ---------------------------------------------------------------------
    // Previously live, absent now. THIS IS ONLY EVIDENCE OF RESOLUTION FOR
    // SOURCES WE READ EXHAUSTIVELY.
    //
    // The `sourceType` predicate is the whole fix. A snapshot whose source
    // was degraded (query threw, empty array substituted) or truncated (rows
    // past the cap never read) is left exactly as it was: still unresolved,
    // still in History as an open item, waiting for an evaluation that can
    // actually see it. Nothing is lost by waiting; a false resolution can
    // never be undone.
    // ---------------------------------------------------------------------
    const resolvableSourceTypes = exhaustivelyEvaluatedSources(completeness);
    if (resolvableSourceTypes.length > 0) {
      await prisma.operationsInboxSnapshot.updateMany({
        where: {
          userId,
          resolvedAtUtc: null,
          sourceType: { in: resolvableSourceTypes },
          ...(keys.length > 0 ? { itemKey: { notIn: keys } } : {}),
        },
        // Provenance is labeled SYSTEM/source-state — no human resolver is
        // ever fabricated for automatic resolutions.
        data: { resolvedAtUtc: now, resolutionSource: "SOURCE_STATE" },
      });
    }
    if (completeness.anyIncomplete) {
      // Say so out loud. An operator debugging "why is this still in my
      // history" deserves to find the reason in the log rather than in the
      // source of this function.
      log.warn(
        { userId, incompleteSources: completeness.incompleteSources },
        "inbox.snapshot_sync_partial_no_auto_resolution",
      );
    }
  } catch (err) {
    log.error({ err, userId }, "inbox.snapshot_sync_failed");
  }
}

/**
 * Operations-Center completion — the CANONICAL aggregation, shared by:
 *   GET  /v1/me/inbox           (the Operations Center page)
 *   GET  /v1/me/inbox/summary   (the header bell — cached)
 *   POST /v1/me/inbox/mark-all-read
 *
 * One computation means the badge, the page, and bulk actions can never
 * disagree on authorization, category scope, or read state. Returns the
 * post-state item set with dismissed items REMOVED (History reads the
 * persistent snapshot table instead) and actively-snoozed items removed
 * unless `opts.includeSnoozed` is set (the live `snoozed` filter).
 */
export type InboxAggregationResult =
  | {
      ok: true;
      caller: { id: string; email: string | null; displayName: string | null };
      allItems: InboxItem[];
      degradedSources: string[];
      truncated: Record<string, boolean>;
      anyTruncated: boolean;
      /**
       * PHASE 2.2 / 2.3 — per-source "did we read this to the end?".
       *
       * Carried on the RESULT rather than recomputed by each consumer,
       * because the snapshot sync, the response envelope and the digest all
       * have to agree about which sources this particular run may draw
       * conclusions from. Two derivations of that answer is how one surface
       * comes to auto-resolve what another still shows as open.
       */
      completeness: SourceCompleteness;
      generatedAt: Date;
    }
  | { ok: false };

/**
 * EXPORTED at module scope so the digest scheduler runs the EXACT same
 * canonical aggregation as the Operations Center page, the Bell summary,
 * and bulk read — digests never depend on a prior UI visit and never use
 * a second aggregator.
 */
export async function buildInboxAggregation(
    userId: string,
    log: FastifyRequest["log"],
  ): Promise<InboxAggregationResult> {
      const now = new Date();
      const nowMs = now.getTime();

      // Phase IA-securityEvent-driftFix — bounded source isolation.
      //
      // The inbox aggregates ~16 distinct backend queries. Before this
      // wrapper, a single failing source — e.g. the
      // `prisma.securityEvent.findMany({ severity: "HIGH" })` query
      // erroring with "operator does not exist: character varying =
      // 'SecurityEventSeverity'" on a schema-drift production — would
      // bubble up as a 500 and destroy the entire endpoint.
      //
      // `safelyLoadSource` lets us run each OPTIONAL source under a
      // bounded try/catch. On failure:
      //   * the source name is recorded in `degradedSources`
      //   * a structured error is logged at error level
      //   * the caller continues with the requested fallback (usually
      //     an empty array) so the rest of the inbox keeps working
      //
      // CORE sources (user lookup, org memberships, team memberships,
      // org invites, governance notifications) are deliberately NOT
      // wrapped — if those fail the operator deserves a 500 rather
      // than a silently broken attention center.
      //
      // The contract is exposed on the response envelope as
      // `degraded: boolean` + `degradedSources: string[]` so the UI
      // can render an honest banner without inventing fake states.
      const degradedSources: string[] = [];
      async function safelyLoadSource<T>(
        name: string,
        fn: () => Promise<T>,
        fallback: T,
      ): Promise<T> {
        try {
          return await fn();
        } catch (err) {
          degradedSources.push(name);
          log.error(
            {
              err,
              source: name,
              userId,
              route: "/v1/me/inbox",
            },
            "inbox.source_failed",
          );
          return fallback;
        }
      }

      // -----------------------------------------------------------------
      // Caller identity probe.
      // -----------------------------------------------------------------
      const me = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, displayName: true },
      });
      if (!me) {
        return { ok: false as const };
      }
      const callerEmail = (me.email ?? "").trim().toLowerCase();

      // -----------------------------------------------------------------
      // Caller's org memberships (for admin-pending-invite rollup).
      // -----------------------------------------------------------------
      // ARCH-004 — the caller's own inbox reflects Organizations they may
      // actually act in. A suspended or revoked membership contributes nothing.
      // B2B-F-10 — CUSTOMER organizations only, the filter /v1/me/orgs and
      // every other product surface apply. The personal bootstrap grants
      // ORG_OWNER on a SYSTEM container; counting it hid the "no organization
      // yet" guidance from every bootstrapped (fresh) account while legacy
      // accounts without the container still saw it, and fed SYSTEM ids into
      // the admin pending-invite rollup.
      const orgMemberships = await prisma.organizationMembership.findMany({
        where: { userId, status: "ACTIVE", organization: { kind: "CUSTOMER" } },
        select: {
          role: true,
          organization: {
            select: { id: true, name: true, status: true },
          },
        },
      });
      const adminOrgIds = orgMemberships
        .filter((m) => m.role === "ORG_OWNER" || m.role === "ORG_ADMIN")
        .map((m) => m.organization.id);
      const orgNameById = new Map<string, string>(
        orgMemberships.map((m) => [m.organization.id, m.organization.name]),
      );

      // -----------------------------------------------------------------
      // Caller's ACCESSIBLE workspaces (scopes every inbox source below).
      // -----------------------------------------------------------------
      // PHASE 12 REMEDIATION — AUTH-002 (2026-08-06).
      //
      // This block used to be `prisma.teamMember.findMany({ where: { userId }})`
      // with NO status predicate, plus a `team.findMany({ ownerUserId })`
      // fallback that swept in OWNED workspaces as well as Personal ones.
      // A SUSPENDED or REVOKED member therefore kept receiving that
      // workspace's governance notifications, workflow items and reviewer
      // work on the primary operator landing surface.
      //
      // It is now the ONE canonical accessible-workspace resolver, which
      // requires ACTIVE membership, honours member access expiry, applies
      // parent-Organization lifecycle to ORGANIZATION-provisioned
      // workspaces, fails closed on an unprovable workspace kind, and
      // restricts the ownership fallback to PERSONAL Space (identity mode).
      const accessibleWorkspaces = await listAccessibleWorkspaces({ userId });
      const teamIds = accessibleWorkspaces.map((w) => w.workspaceId);
      // WORKSPACE-SCOPE CONVERGENCE — the canonical Evidence population across
      // every workspace this caller can reach.
      //
      // The inbox previously read `teamId: { in: teamIds }`, which omitted the
      // legacy NULL-team Evidence of every PERSONAL workspace in the list. The
      // consequence was not a smaller list — it was a CONTRADICTION: Operations
      // opened a managed condition for a personal workspace's failed timestamp
      // (it reads through the canonical scope) while the owner's notifications
      // never mentioned it, because the row the alert would have been built
      // from was invisible to this query.
      //
      // Built from the workspaces already loaded above, so it costs no extra
      // round trip and each personal arm is bound to that workspace's own
      // owner rather than to an assumption about who the caller is.
      const inboxEvidenceScope = evidenceScopeForMany(
        accessibleWorkspaces.map((w) => ({
          physicalWorkspaceId: w.workspaceId,
          workspaceKind: w.kind,
          personalOwnerUserId: w.ownerUserId,
        })),
      );
      // Members re-audit (third round, N1) — workspace reach is necessary,
      // never sufficient: no inbox item is built from a record (its title,
      // file name, case id, discussion title or review work) linked to a
      // restricted case the caller cannot see. The canonical narrowing rule
      // (case-visibility.ts), exactly as the reports list applies it; a
      // legacy personal-scope row is the owner's own.
      const inboxRecordVisible: Prisma.EvidenceWhereInput = {
        OR: [{ teamId: null }, evidenceVisibleThroughCasesWhere(userId)],
      };
      // A2-06 — the same narrowing for the sources that name a record or a
      // case by id rather than through an Evidence relation: operational
      // incidents (`relatedEvidenceId`) and evidence requests (`caseId`). One
      // reach per workspace (`record-reach.ts`), resolved once and only when a
      // source needs it; a failure fails the source closed through
      // `safelyLoadSource`, never open.
      let inboxReachByWorkspace: Promise<Map<string, ViewerReach>> | null = null;
      const loadInboxReach = (): Promise<Map<string, ViewerReach>> =>
        (inboxReachByWorkspace ??= Promise.all(
          teamIds.map(async (workspaceId) => [workspaceId, await viewerReachInWorkspace(workspaceId, userId)] as const),
        ).then((entries) => new Map(entries)));
      const incidentsInInboxReach = async (): Promise<Prisma.OperationalIncidentWhereInput> => {
        const reach = await loadInboxReach();
        return {
          OR: teamIds.map((workspaceId) => ({
            AND: [{ teamId: workspaceId }, incidentInReach(reach.get(workspaceId)!)],
          })),
        };
      };
      const requestsInInboxReach = async (): Promise<Prisma.EvidenceRequestWhereInput> => {
        const reach = await loadInboxReach();
        return {
          AND: [
            { OR: [{ evidenceId: null }, { evidence: inboxRecordVisible }] },
            {
              OR: teamIds.map((workspaceId): Prisma.EvidenceRequestWhereInput => {
                const hiddenCaseIds = reach.get(workspaceId)!.hidden.caseIds;
                return hiddenCaseIds.length === 0
                  ? { teamId: workspaceId }
                  : { teamId: workspaceId, OR: [{ caseId: null }, { caseId: { notIn: hiddenCaseIds } }] };
              }),
            },
          ],
        };
      };
      const teamNameById = new Map<string, string>(
        accessibleWorkspaces.map((w) => [w.workspaceId, w.name] as [string, string]),
      );

      // -----------------------------------------------------------------
      // Source 1: pending org invites addressed to the caller.
      // -----------------------------------------------------------------
      const pendingOrgInvites = callerEmail
        ? await prisma.organizationInvite.findMany({
            where: {
              email: callerEmail,
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: now },
            },
            select: {
              id: true,
              role: true,
              expiresAt: true,
              createdAt: true,
              organization: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: "asc" },
          })
        : [];

      // -----------------------------------------------------------------
      // Source 2: admin pending-invite rollup (one item per org).
      // -----------------------------------------------------------------
      const adminPendingByOrg =
        adminOrgIds.length === 0
          ? []
          : await prisma.organizationInvite.groupBy({
              by: ["organizationId"],
              where: {
                organizationId: { in: adminOrgIds },
                acceptedAt: null,
                revokedAt: null,
                expiresAt: { gt: now },
              },
              _count: { id: true },
              _max: { createdAt: true },
            });

      // Adjudicator subset.
      //
      // AUTH-002 — this used to re-query TeamMember with no status
      // predicate, so a SUSPENDED or REVOKED OWNER/ADMIN was still treated
      // as an adjudicator. The role now comes from the resolver, which only
      // reports roles held by ACTIVE members of live workspaces.
      // `role` here is CANONICAL (DB MEMBER maps to REVIEWER), so the
      // OWNER/ADMIN test selects exactly the same tier as before.
      const adjudicatorTeamIds = accessibleWorkspaces
        .filter((w) => w.role === "OWNER" || w.role === "ADMIN")
        .map((w) => w.workspaceId);

      // (a) Conflict-detected workflows where caller is adjudicator.
      //
      // A workflow is in conflict_detected when FIRST and SECOND
      // decisions exist AND they differ AND no ADJUDICATION row exists.
      // We do this in one round trip by selecting all workflows with
      // FIRST+SECOND decisions in adjudicator teams and filtering in
      // memory.
      const conflictCandidates =
        adjudicatorTeamIds.length === 0
          ? []
          : await prisma.workflowReviewDecision.findMany({
              where: {
                teamId: { in: adjudicatorTeamIds },
                stage: { in: ["FIRST", "SECOND", "ADJUDICATION"] },
                // N1 sweep — the review queue's own reach (review-operations
                // listReviewQueue): no conflict on a record the caller cannot see.
                workflow: { evidence: inboxRecordVisible },
              },
              select: {
                workflowId: true,
                teamId: true,
                stage: true,
                decision: true,
                decidedAt: true,
                round: true,
                workflow: { select: { decisionRound: true } },
              },
            });

      type StageMap = Map<
        string,
        {
          teamId: string;
          first?: { decision: string };
          second?: { decision: string; decidedAt: Date };
          adjudication?: boolean;
        }
      >;
      const stagesByWorkflow: StageMap = new Map();
      for (const r of conflictCandidates) {
        // Only the CURRENT decision round is live (2026-10-23).
        if (r.round !== r.workflow.decisionRound) continue;
        const entry = stagesByWorkflow.get(r.workflowId) ?? {
          teamId: r.teamId,
        };
        if (r.stage === "FIRST") entry.first = { decision: r.decision };
        else if (r.stage === "SECOND")
          entry.second = { decision: r.decision, decidedAt: r.decidedAt };
        else if (r.stage === "ADJUDICATION") entry.adjudication = true;
        stagesByWorkflow.set(r.workflowId, entry);
      }
      const conflictWorkflows: Array<{
        workflowId: string;
        teamId: string;
        decidedAt: Date;
      }> = [];
      for (const [workflowId, entry] of stagesByWorkflow) {
        if (
          entry.first &&
          entry.second &&
          !entry.adjudication &&
          entry.first.decision !== entry.second.decision
        ) {
          conflictWorkflows.push({
            workflowId,
            teamId: entry.teamId,
            decidedAt: entry.second.decidedAt,
          });
        }
      }

      // (b) Workflows where caller submitted FIRST and SECOND is still
      // pending. We surface this as awareness only.
      const myFirstDecisions =
        teamIds.length === 0
          ? []
          : (
            await prisma.workflowReviewDecision.findMany({
              where: {
                reviewerUserId: userId,
                stage: "FIRST",
                teamId: { in: teamIds },
                // Only reviews still open can await a peer (fourth audit:
                // bounded, so the per-item check below stays small).
                workflow: { status: { notIn: ["APPROVED_INTERNAL", "REJECTED_INSUFFICIENT", "CLOSED", "NEEDS_INFO"] } },
              },
              orderBy: { decidedAt: "desc" },
              take: 50,
              select: {
                workflowId: true,
                teamId: true,
                decidedAt: true,
                round: true,
                workflow: { select: { decisionRound: true, status: true, evidenceId: true } },
              },
            })
          ).filter((d) => d.round === d.workflow.decisionRound);
      // Filter to ones that DON'T yet have a SECOND row.
      const myFirstWorkflowIds = myFirstDecisions.map((d) => d.workflowId);
      const secondsForMyFirsts =
        myFirstWorkflowIds.length === 0
          ? []
          : await prisma.workflowReviewDecision.findMany({
              where: {
                workflowId: { in: myFirstWorkflowIds },
                stage: "SECOND",
              },
              select: { workflowId: true, round: true, workflow: { select: { decisionRound: true } } },
            });
      const haveSecond = new Set<string>(
        secondsForMyFirsts
          .filter((s) => s.round === s.workflow.decisionRound)
          .map((s) => s.workflowId),
      );
      // ...and only where a second review is actually awaited (third audit:
      // every single-reviewer verdict stayed "awaiting peer review" for
      // good). A finished or waiting-for-information review awaits nobody;
      // an open one awaits a second reviewer only when its round requires it.
      const FINISHED_FOR_PEER_REVIEW = new Set(["APPROVED_INTERNAL", "REJECTED_INSUFFICIENT", "CLOSED", "NEEDS_INFO"]);
      const pendingSecondForMe: typeof myFirstDecisions = [];
      for (const d of myFirstDecisions) {
        if (haveSecond.has(d.workflowId)) continue;
        if (FINISHED_FOR_PEER_REVIEW.has(String(d.workflow.status))) continue;
        const second = await secondReviewForRound({
          workflowId: d.workflowId,
          teamId: d.teamId,
          evidenceId: d.workflow.evidenceId,
          round: d.round,
        }).catch(() => ({ required: false }));
        if (second.required) pendingSecondForMe.push(d);
      }

      // (c) TEAM-SPEC R3 — reviews the caller should HAND OFF: a FIRST
      //     decision (by someone else) left the current round awaiting an
      //     independent SECOND reviewer, nobody but the first reviewer holds
      //     the review yet, and the caller holds `review.assign` there (the
      //     permission the reassign route requires). Same round rule and
      //     record reach as (b); the item disappears once the review is
      //     reassigned, decided or closed.
      type AssignSecondRow = { workflowId: string; teamId: string; decidedAt: Date; round: number };
      const assignSecondForMe = await safelyLoadSource(
        "review_assign_second",
        async (): Promise<AssignSecondRow[]> => {
          if (teamIds.length === 0) return [];
          const firsts = (
            await prisma.workflowReviewDecision.findMany({
              where: {
                stage: "FIRST",
                teamId: { in: teamIds },
                reviewerUserId: { not: userId },
                workflow: {
                  status: { notIn: ["APPROVED_INTERNAL", "REJECTED_INSUFFICIENT", "CLOSED", "NEEDS_INFO"] },
                  evidence: inboxRecordVisible,
                },
              },
              orderBy: { decidedAt: "desc" },
              take: 50,
              select: {
                workflowId: true,
                teamId: true,
                decidedAt: true,
                round: true,
                reviewerUserId: true,
                workflow: { select: { decisionRound: true, evidenceId: true, assignedToUserId: true } },
              },
            })
          ).filter(
            (d) =>
              d.round === d.workflow.decisionRound &&
              (d.workflow.assignedToUserId === null || d.workflow.assignedToUserId === d.reviewerUserId),
          );
          if (firsts.length === 0) return [];
          const seconds = await prisma.workflowReviewDecision.findMany({
            where: { workflowId: { in: firsts.map((d) => d.workflowId) }, stage: "SECOND" },
            select: { workflowId: true, round: true },
          });
          const roundOf = new Map(firsts.map((d) => [d.workflowId, d.round]));
          const decidedSecond = new Set(
            seconds.filter((x) => roundOf.get(x.workflowId) === x.round).map((x) => x.workflowId),
          );
          const assignerTeams = new Map<string, boolean>();
          const out: AssignSecondRow[] = [];
          for (const d of firsts) {
            if (decidedSecond.has(d.workflowId)) continue;
            let mayAssign = assignerTeams.get(d.teamId);
            if (mayAssign === undefined) {
              mayAssign = (await evaluateMemberAccess({ teamId: d.teamId, userId, permission: "review.assign" })).allowed;
              assignerTeams.set(d.teamId, mayAssign);
            }
            if (!mayAssign) continue;
            const second = await secondReviewForRound({
              workflowId: d.workflowId,
              teamId: d.teamId,
              evidenceId: d.workflow.evidenceId,
              round: d.round,
            }).catch(() => ({ required: false }));
            if (second.required) out.push({ workflowId: d.workflowId, teamId: d.teamId, decidedAt: d.decidedAt, round: d.round });
          }
          return out;
        },
        [],
      );

      // -----------------------------------------------------------------
      // Source 3: unacknowledged governance notifications for teams
      // the caller is a member of.
      // -----------------------------------------------------------------
      const governanceCandidates =
        teamIds.length === 0
          ? []
          : await prisma.governanceNotification.findMany({
              where: {
                teamId: { in: teamIds },
                acknowledgedAtUtc: null,
              },
              select: {
                id: true,
                teamId: true,
                kind: true,
                severity: true,
                lastSeenAtUtc: true,
                occurrenceCount: true,
                metadata: true,
                relatedIncidentId: true,
              },
              orderBy: [
                { severity: "desc" },
                { lastSeenAtUtc: "desc" },
              ],
              take: 100,
            });

      /**
       * ACTIVE ATTENTION vs IMMUTABLE HISTORY.
       *
       * NOTIFICATION SEMANTICS CLOSURE (2026-09-08). `GovernanceNotification`
       * has no resolved state — deliberately: it is an append-and-acknowledge
       * audit record, and mutating history to fake a resolution would destroy
       * the thing it exists to preserve. But the inbox selected on
       * `acknowledgedAtUtc: null` alone, so a notification about a condition
       * that had since HEALED stayed in a person's active attention list until
       * somebody clicked it away. The domain was fixed and the product still
       * said it was not.
       *
       * A notification that points at an operational condition is active
       * exactly while that condition is: the incident lifecycle is the
       * canonical resolver — `resolveConditionFromSourceRecovery` and the
       * evidence-integrity resolver already close conditions from domain truth
       * — and reading its status here is reading THAT authority, not building a
       * second one. Nothing is written; the row is untouched and remains in the
       * workspace's history.
       *
       * A notification with no incident link has no domain condition to consult
       * and stays active until acknowledged, which is the behaviour it always
       * had.
       */
      const resolvedIncidentIds = new Set<string>();
      {
        const linkedIncidentIds = [
          ...new Set(
            governanceCandidates
              .map((g) => g.relatedIncidentId)
              .filter((v): v is string => typeof v === "string" && v.length > 0),
          ),
        ];
        if (linkedIncidentIds.length > 0) {
          try {
            const closed = await prisma.operationalIncident.findMany({
              where: {
                id: { in: linkedIncidentIds },
                status: { notIn: ["OPEN", "ACKNOWLEDGED"] },
              },
              select: { id: true },
            });
            for (const row of closed) resolvedIncidentIds.add(row.id);
          } catch {
            // Unreadable is NOT proof of recovery. Every candidate stays
            // active, which is the conservative direction: a stale item is
            // noise, a hidden live one is a missed problem.
          }
        }
      }

      const governanceRows = governanceCandidates.filter(
        (g) => !g.relatedIncidentId || !resolvedIncidentIds.has(g.relatedIncidentId),
      );

      // -----------------------------------------------------------------
      // Source 4: Phase C2 — discussion mentions of the caller.
      //
      // READ IS NOT DELETION. `notifiedAtUtc` is the mention's READ state —
      // the Discussion tab stamps it when the thread is opened, which is
      // exactly where the bell's deep link lands. This source used to select
      // `notifiedAtUtc IS NULL` only, so opening a mention from the bell
      // removed the notification from the bell, the Notifications page and
      // the Read view at once: reading it deleted it.
      //
      // The source carries every UNREAD mention however old (the actionable
      // half, capped and reported as truncated when the cap bites) and, beside
      // it, the most recent READ mentions however old (the history half).
      // `notifiedAtUtc` is OR-ed into the item's read state below — the
      // collaboration model, applied to the other row that owns a read
      // timestamp.
      //
      // READ HISTORY HAS NO CREATION-TIME WINDOW. It was bounded to mentions
      // CREATED in the last 30 days, so a mention made 31 days ago vanished
      // from All and Read the moment it was read. The halves are separate
      // queries so read history can never push an unread mention past its
      // cap, and so the history half's bound never marks the actionable source
      // incomplete: a read mention past that bound is still served, from its
      // notification-history snapshot (`readResolvedHistory`), because the
      // snapshot sync resolves what this fully-read source no longer emits.
      //
      // The query is scoped to teamIds the caller is a member of so
      // cross-workspace mentions cannot leak. Each mention rolls up to one
      // inbox item with deep-link metadata (evidenceId + threadId +
      // messageId) so the frontend opens the exact thread.
      // -----------------------------------------------------------------
      const mentionSelect = {
        id: true,
        teamId: true,
        threadId: true,
        messageId: true,
        notifiedAtUtc: true,
        createdAt: true,
        message: {
          select: {
            thread: {
              select: {
                id: true,
                title: true,
                evidenceId: true,
                status: true,
              },
            },
          },
        },
      } as const;
      const mentionRows =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "discussion_mention",
              async () => {
                const readHalf = (read: boolean) =>
                  prisma.discussionMention.findMany({
                    where: {
                      teamId: { in: teamIds },
                      mentionedUserId: userId,
                      notifiedAtUtc: read ? { not: null } : null,
                      // N1 sweep — the thread title is the record's content: a
                      // mention on a record the caller cannot see (a restricted
                      // case they are not on) contributes no item.
                      message: { thread: { evidence: inboxRecordVisible } },
                    },
                    select: mentionSelect,
                    orderBy: read
                      ? [
                          { notifiedAtUtc: "desc" as const },
                          { createdAt: "desc" as const },
                          { id: "asc" as const },
                        ]
                      : [{ createdAt: "desc" as const }, { id: "asc" as const }],
                    take: MENTION_SOURCE_TAKE,
                  });
                const [unreadMentions, readMentions] = await Promise.all([
                  readHalf(false),
                  readHalf(true),
                ]);
                return [...unreadMentions, ...readMentions];
              },
              [],
            );

      // -----------------------------------------------------------------
      // Source 5: Phase C2 — unresolved discussion threads assigned to
      // the caller. Threads in status RESOLVED or CLOSED do not surface.
      // -----------------------------------------------------------------
      const PER_CATEGORY_TAKE = 50;
      const assignedThreads =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "discussion_assigned",
              () =>
                prisma.discussionThread.findMany({
                  where: {
                    teamId: { in: teamIds },
                    assignedToUserId: userId,
                    status: { notIn: ["RESOLVED", "CLOSED"] },
                    // N1 sweep — as mentions: no thread title from a record
                    // the caller cannot see.
                    evidence: inboxRecordVisible,
                  },
                  select: {
                    id: true,
                    teamId: true,
                    evidenceId: true,
                    title: true,
                    status: true,
                    escalatedAtUtc: true,
                    updatedAt: true,
                  },
                  orderBy: { updatedAt: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-cleanup — Source 6: workflow-tier escalations assigned
      // to the caller. ReviewEscalation is the canonical operator-action
      // surface (status OPEN means it still needs human action). We
      // workspace-scope to all teams the caller belongs to so both
      // adjudicator and assignee see their queue items.
      // -----------------------------------------------------------------
      const myReviewEscalations =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "review_escalation",
              () =>
                prisma.reviewEscalation.findMany({
                  // Escalations assigned to the caller, AND unassigned ones
                  // in workspaces the caller owns or administers — where a
                  // reviewer escalation goes (2026-10-23).
                  where: {
                    // T-060 / T-169 (stage C) — active means OPEN, ACKNOWLEDGED
                    // or REASSIGNED (the shared set). Acknowledging an
                    // escalation never makes it "no longer active".
                    status: { in: [...REVIEW_ESCALATION_ACTIVE_STATUSES] },
                    // N1 sweep — the review queue's own reach: an escalation
                    // (its summary and record id) on a record linked to a
                    // restricted case the caller cannot see is not offered.
                    workflow: { evidence: inboxRecordVisible },
                    OR: [
                      { teamId: { in: teamIds }, assignedToUserId: userId },
                      ...(adjudicatorTeamIds.length > 0
                        ? [{ teamId: { in: adjudicatorTeamIds }, assignedToUserId: null }]
                        : []),
                    ],
                  },
                  select: {
                    id: true,
                    teamId: true,
                    workflowId: true,
                    evidenceId: true,
                    reason: true,
                    severity: true,
                    safeSummary: true,
                    assignedToUserId: true,
                    status: true,
                    createdAt: true,
                    updatedAt: true,
                  },
                  orderBy: { updatedAt: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-cleanup — Source 7: access reviews where the caller is
      // the SUBJECT (their access is being reviewed) OR the INITIATOR
      // (they kicked the review off). We deliberately do NOT surface
      // every pending access review in the workspace — that would leak
      // governance signal to actors with no role in the review.
      // Admin/team-wide queue lives in the access-review console.
      // -----------------------------------------------------------------
      const myAccessReviews = await safelyLoadSource(
        "access_review_pending",
        () =>
          prisma.accessReview.findMany({
            where: {
              // PHASE 2.5 — TENANT ISOLATION.
              //
              // This predicate was `status + (subject OR initiator)` with NO
              // workspace scope, and `AccessReview.teamId` is NOT NULL — so
              // every row this query returned belonged to some workspace, and
              // nothing checked that the caller could still reach it. A user
              // whose membership had been REVOKED, SUSPENDED, or expired kept
              // receiving that workspace's access reviews on their personal
              // attention surface, complete with a deep link into it, for as
              // long as the review stayed PENDING.
              //
              // "The caller is the subject" is not a tenancy gate. It says who
              // the row is ABOUT, not which tenant it belongs to or whether
              // the caller may still see that tenant's data. The gate is
              // membership, and `teamIds` is the ONE canonical accessible-
              // workspace set (ACTIVE membership, live parent organization,
              // honoured access expiry) that every other source here uses.
              teamId: { in: teamIds },
              status: { in: ["PENDING", "IN_PROGRESS"] },
              OR: [
                { subjectUserId: userId },
                { initiatedByUserId: userId },
              ],
            },
            select: {
              id: true,
              teamId: true,
              kind: true,
              status: true,
              dueAtUtc: true,
              subjectKind: true,
              subjectUserId: true,
              initiatedByUserId: true,
              createdAt: true,
            },
            orderBy: [{ dueAtUtc: "asc" }, { createdAt: "desc" }],
            take: PER_CATEGORY_TAKE,
          }),
        [],
      );

      // -----------------------------------------------------------------
      // Phase IA-cleanup — Source 8: pending MFA recovery requests for
      // teams where the caller is OWNER or ADMIN. This mirrors the
      // gating on the existing Identity & Security console
      // (/security-center) — admins see the queue, non-admins never do.
      // The endpoint we call when the admin opens the queue (
      // /v1/identity/mfa-admin/recovery-requests/:teamId) enforces the
      // same gate server-side, so even a forged inbox would be blocked
      // at the action surface.
      // -----------------------------------------------------------------
      const pendingMfaRecovery =
        adjudicatorTeamIds.length === 0
          ? []
          : await safelyLoadSource(
              "mfa_recovery_pending",
              () =>
                prisma.mfaRecoveryRequest.findMany({
                  where: {
                    teamId: { in: adjudicatorTeamIds },
                    status: "PENDING_ADMIN_REVIEW",
                  },
                  select: {
                    id: true,
                    teamId: true,
                    userId: true,
                    reason: true,
                    requiredApprovals: true,
                    approvalCount: true,
                    createdAt: true,
                  },
                  orderBy: { createdAt: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-cleanup — Source 9: recent communication delivery
      // failures for teams where the caller is OWNER or ADMIN. Same
      // admin gate as messaging-ops mutations. We scope to the last
      // 24h to keep the inbox actionable (older failures still appear
      // in /communications). Only surfaces the failed-status rows.
      // -----------------------------------------------------------------
      const FAILURE_WINDOW_MS = 24 * 60 * 60 * 1000;
      const failureCutoff = new Date(now.getTime() - FAILURE_WINDOW_MS);
      const failedCommunications =
        adjudicatorTeamIds.length === 0
          ? []
          : await safelyLoadSource(
              "communication_failure",
              () =>
                prisma.communicationMessage.findMany({
                  where: {
                    teamId: { in: adjudicatorTeamIds },
                    status: "FAILED",
                    updatedAt: { gte: failureCutoff },
                  },
                  select: {
                    id: true,
                    teamId: true,
                    channel: true,
                    purpose: true,
                    errorCode: true,
                    recipientPreview: true,
                    attemptCount: true,
                    updatedAt: true,
                  },
                  orderBy: { updatedAt: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-cleanup — Source 10: high-severity security events for
      // THIS caller's identity in the last 7 days. We scope to
      // userId = caller so admins do NOT see other users' security
      // events via this endpoint — the security center is the
      // canonical cross-user surface. SecurityEventSeverity enum is
      // INFO | WARNING | HIGH (no CRITICAL — verified in schema), so
      // HIGH is the elevated tone for this category.
      // -----------------------------------------------------------------
      const SECURITY_EVENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
      const securityCutoff = new Date(now.getTime() - SECURITY_EVENT_WINDOW_MS);
      const myHighSecurityEvents = await safelyLoadSource(
        "security_event_high",
        () =>
          prisma.securityEvent.findMany({
            where: {
              userId,
              severity: "HIGH",
              createdAt: { gte: securityCutoff },
            },
            select: {
              id: true,
              teamId: true,
              eventType: true,
              severity: true,
              createdAt: true,
              // B7A-F-006 — the withdrawn-key notice names its record (or certificate).
              details: true,
            },
            orderBy: { createdAt: "desc" },
            take: PER_CATEGORY_TAKE,
          }),
        [],
      );

      // -----------------------------------------------------------------
      // Phase IA-enterprise — Source 11: report generation failure
      // incidents. OperationalIncident is the canonical aggregator
      // populated by `incident-generator.service.ts`; rows in
      // (OPEN | ACKNOWLEDGED) state with category REPORT are the
      // operator-relevant surface. Workspace-scoped to caller's teams.
      // Severity (CRITICAL | HIGH | WARNING | INFO) maps directly to
      // inbox tone.
      // -----------------------------------------------------------------
      const reportIncidents =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "report_failure",
              async () =>
                prisma.operationalIncident.findMany({
                  where: {
                    ...(await incidentsInInboxReach()),
                    category: "REPORT",
                    status: { in: ["OPEN", "ACKNOWLEDGED"] },
                  },
                  select: {
                    id: true,
                    teamId: true,
                    title: true,
                    safeSummary: true,
                    severity: true,
                    status: true,
                    occurrenceCount: true,
                    relatedEvidenceId: true,
                    relatedJobId: true,
                    requestId: true,
                    traceId: true,
                    lastSeenAtUtc: true,
                    firstSeenAtUtc: true,
                    // For the catalogue sentence only; never sent.
                    sourceId: true,
                    category: true,
                    fingerprint: true,
                    messageCode: true,
                    messageParams: true,
                  },
                  orderBy: { lastSeenAtUtc: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-enterprise — Source 12: verification package failure
      // incidents. Same persistence + scoping as report failures, just
      // category PACKAGE.
      // -----------------------------------------------------------------
      const packageIncidents =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "verification_package_failure",
              async () =>
                prisma.operationalIncident.findMany({
                  where: {
                    ...(await incidentsInInboxReach()),
                    category: "PACKAGE",
                    status: { in: ["OPEN", "ACKNOWLEDGED"] },
                  },
                  select: {
                    id: true,
                    teamId: true,
                    title: true,
                    safeSummary: true,
                    severity: true,
                    status: true,
                    occurrenceCount: true,
                    relatedEvidenceId: true,
                    relatedJobId: true,
                    requestId: true,
                    traceId: true,
                    lastSeenAtUtc: true,
                    firstSeenAtUtc: true,
                    // For the catalogue sentence only; never sent.
                    sourceId: true,
                    category: true,
                    fingerprint: true,
                    messageCode: true,
                    messageParams: true,
                  },
                  orderBy: { lastSeenAtUtc: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-enterprise — Source 13: OTS anchoring failures.
      // The OTS pipeline writes its terminal state directly on Evidence
      // (otsStatus = "FAILED" + a machine-readable code in
      // otsFailureReason — e.g. "OTS_GLOBAL_BUDGET_EXHAUSTED" or the
      // normalized error from the OTS binary). We deliberately do NOT
      // surface PENDING / WAITING_CONFIRMATIONS / RETRY_SCHEDULED —
      // those are normal lifecycle states and would be alert spam.
      // We also exclude soft-deleted evidence.
      // -----------------------------------------------------------------
      const otsFailedEvidence =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "ots_failure",
              () =>
                prisma.evidence.findMany({
                  where: {
                    AND: [inboxEvidenceScope, inboxRecordVisible],
                    // A failed proof, or a proof the active Bitcoin main chain
                    // contradicts (the independent check said FAILED).
                    OR: [{ otsStatus: "FAILED" }, { otsChainVerificationStatus: "FAILED" }],
                    deletedAt: null,
                  },
                  select: {
                    id: true,
                    teamId: true,
                    caseLinks: {
                      orderBy: { linkedAtUtc: "asc" },
                      select: { caseId: true },
                      take: 1,
                    },
                    title: true,
                    originalFileName: true,
                    otsStatus: true,
                    otsFailureReason: true,
                    // The independent Bitcoin-chain check of the stored proof.
                    otsChainVerificationStatus: true,
                    otsChainCheckedAtUtc: true,
                    otsChainVerifiedAtUtc: true,
                    otsChainBlockHeight: true,
                    otsChainBlockHash: true,
                    otsChainBlockTimeUtc: true,
                    otsChainConfirmations: true,
                    otsChainVerifier: true,
                    otsChainFailureCode: true,
                    otsUpgradedAtUtc: true,
                    otsHash: true,
                    updatedAt: true,
                  },
                  orderBy: { otsUpgradedAtUtc: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-reliability — Source 14: intake submissions pending
      // review. We surface EvidenceRequest rows whose response has
      // arrived (RESPONSE_RECEIVED) or is being reviewed (UNDER_REVIEW)
      // but no reviewer has claimed ownership yet. Workspace-scoped via
      // caller's teamIds.
      // -----------------------------------------------------------------
      const pendingReviewRequests =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "intake_submission_pending_review",
              async () =>
                prisma.evidenceRequest.findMany({
                  where: {
                    ...(await requestsInInboxReach()),
                    status: { in: ["RESPONSE_RECEIVED", "UNDER_REVIEW"] },
                    assignedReviewerUserId: null,
                  },
                  select: {
                    id: true,
                    teamId: true,
                    title: true,
                    status: true,
                    priority: true,
                    dueAtUtc: true,
                    updatedAt: true,
                  },
                  orderBy: [{ dueAtUtc: "asc" }, { updatedAt: "desc" }],
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-reliability — Source 15: intake submissions where
      // required items are missing. We use the canonical
      // EvidenceRequest.status values that explicitly mean "submission
      // is incomplete" — PARTIALLY_FULFILLED + NEEDS_MORE_INFO. We do
      // NOT join EvidenceRequestDeliverable here because the parent
      // status already encodes the incompleteness; the deliverables
      // table is the operator detail view at /evidence-requests/:id.
      // -----------------------------------------------------------------
      const incompleteRequests =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "intake_required_items_missing",
              async () =>
                prisma.evidenceRequest.findMany({
                  where: {
                    ...(await requestsInInboxReach()),
                    status: { in: ["PARTIALLY_FULFILLED", "NEEDS_MORE_INFO"] },
                  },
                  select: {
                    id: true,
                    teamId: true,
                    title: true,
                    status: true,
                    priority: true,
                    dueAtUtc: true,
                    updatedAt: true,
                  },
                  orderBy: [{ dueAtUtc: "asc" }, { updatedAt: "desc" }],
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Phase IA-reliability — Source 16: intake links approaching
      // expiry. Window: next 7 days, ACTIVE links only. We
      // intentionally cap at the WORKSPACE scope (not just the
      // creator) so any team member sees the rollup; revocation /
      // renewal still requires the operator role on the target route.
      // -----------------------------------------------------------------
      const INTAKE_LINK_EXPIRY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
      const intakeLinkExpiryCutoff = new Date(
        nowMs + INTAKE_LINK_EXPIRY_WINDOW_MS,
      );
      const expiringIntakeLinks =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "intake_link_expiring",
              () =>
                prisma.workflowIntakeLink.findMany({
                  where: {
                    teamId: { in: teamIds },
                    status: "ACTIVE",
                    expiresAtUtc: {
                      gt: now,
                      lt: intakeLinkExpiryCutoff,
                    },
                  },
                  select: {
                    id: true,
                    teamId: true,
                    status: true,
                    expiresAtUtc: true,
                    usedCount: true,
                    maxUses: true,
                    updatedAt: true,
                  },
                  orderBy: { expiresAtUtc: "asc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Forensic completion — Source 18: RFC3161 TIMESTAMPING failures.
      // The TSA pipeline writes its terminal state on Evidence
      // (tsaStatus = "FAILED" + a bounded reason in tsaFailureReason).
      // Normal lifecycle states (pending / retry-scheduled) never alert;
      // records where timestamping was never promised (tsaStatus null)
      // never alert. Soft-deleted evidence is excluded.
      // -----------------------------------------------------------------
      const tsaFailedEvidence =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "tsa_failure",
              () =>
                prisma.evidence.findMany({
                  where: {
                    AND: [inboxEvidenceScope, inboxRecordVisible],
                    tsaStatus: "FAILED",
                    deletedAt: null,
                  },
                  select: {
                    id: true,
                    teamId: true,
                    caseLinks: {
                      orderBy: { linkedAtUtc: "asc" },
                      select: { caseId: true },
                      take: 1,
                    },
                    title: true,
                    originalFileName: true,
                    tsaFailureReason: true,
                    // AUD-47 (2026-10-20) — the bounded code is what the item states.
                    tsaFailureCode: true,
                    updatedAt: true,
                  },
                  orderBy: { updatedAt: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Forensic completion — Source 19: CASE ASSIGNMENTS. Real
      // CaseAssignment rows (status ACTIVE) addressed to the caller —
      // never a fabricated assignment concept. Resolved when the
      // assignment leaves ACTIVE (completed / removed).
      // -----------------------------------------------------------------
      const myCaseAssignments =
        teamIds.length === 0
          ? []
          : await safelyLoadSource(
              "case_assignment",
              () =>
                prisma.caseAssignment.findMany({
                  where: {
                    teamId: { in: teamIds },
                    assignedToUserId: userId,
                    status: "ACTIVE",
                    // Members audit ACC-09 — an assignment never reaches past
                    // the restricted-case rule: a case the assignee cannot
                    // open contributes no item (and no case name).
                    case: caseVisibleToWhere(userId),
                  },
                  select: {
                    id: true,
                    teamId: true,
                    caseId: true,
                    role: true,
                    note: true,
                    assignedAtUtc: true,
                    case: { select: { name: true } },
                  },
                  orderBy: { assignedAtUtc: "desc" },
                  take: PER_CATEGORY_TAKE,
                }),
              [],
            );

      // -----------------------------------------------------------------
      // Operations-Center redesign — Source 17: collaboration-team
      // notifications addressed to THIS caller (CollaborationTeamNotification
      // rows: invite accepted, role change, discussion reply, removal…).
      // Read AND unread rows, so read items render as read and stay in All
      // and Read; the row's own `readAt` is the single source of read truth
      // for this category — reading here or on the Team page updates the
      // same row.
      //
      // Like mentions, two bounded halves and NO creation-time window: every
      // unread row (the cap reported as truncated), and the most recently
      // read rows. A 30-day `createdAt` window used to drop a read
      // notification out of every view once it aged past it; a read row past
      // the history half's bound is served from its notification-history
      // snapshot instead.
      // -----------------------------------------------------------------
      const collabSelect = {
        id: true,
        workspaceId: true,
        teamId: true,
        type: true,
        title: true,
        body: true,
        readAt: true,
        createdAt: true,
      } as const;
      const collabNotifications = await safelyLoadSource(
        "collaboration",
        async () => {
          // PHASE 2.5 — TENANT ISOLATION.
          //
          // `userId` alone answers "who was this addressed to", not "may
          // they still see the workspace it came from". Every row carries
          // a NOT NULL `workspaceId`, and a caller removed from that
          // workspace kept receiving its team notifications — titles,
          // bodies and deep links — on their personal surface.
          //
          // Mind the naming collision this model carries: `workspaceId`
          // is the TEAM (workspace) id — the emitter below resolves it
          // through `teamNameById` and publishes it as `context.teamId` —
          // while the nullable `teamId` column is the CollaborationTeam,
          // a feature entity inside the workspace. The tenancy gate is
          // therefore `workspaceId`, and using the column literally named
          // `teamId` here would have gated on the wrong thing entirely.
          const readHalf = (read: boolean) =>
            prisma.collaborationTeamNotification.findMany({
              where: {
                userId,
                workspaceId: { in: teamIds },
                readAt: read ? { not: null } : null,
              },
              select: collabSelect,
              orderBy: read
                ? [{ readAt: "desc" as const }, { createdAt: "desc" as const }, { id: "asc" as const }]
                : [{ createdAt: "desc" as const }, { id: "asc" as const }],
              take: PER_CATEGORY_TAKE,
            });
          const [unreadRows, readRows] = await Promise.all([
            readHalf(false),
            readHalf(true),
          ]);
          return [...unreadRows, ...readRows];
        },
        [],
      );

      // -----------------------------------------------------------------
      // Truncation tracking. We expose a per-category boolean so the
      // frontend can render an honest "showing latest N" banner and
      // point operators at the canonical console for the full set.
      // No silent data loss.
      // -----------------------------------------------------------------
      // Per-query take limit constants. The legacy queries (governance,
      // mentions) used 100; the new Phase-IA-cleanup queries use 50 to
      // keep page weight bounded. The truncated flag compares against
      // the exact limit of THAT query so we never lie about whether
      // results were capped.
      //
      // Mentions and collaboration notifications count only their UNREAD
      // half: that is the actionable read whose cap can hide something. Their
      // read-history half is bounded separately and its overflow stays
      // reachable through notification history, so it must not mark the
      // source incomplete (which would also stop every all-clear and every
      // snapshot auto-resolution for a reader with a long history).
      const LEGACY_TAKE = 100;
      const truncated = {
        governance: governanceRows.length >= LEGACY_TAKE,
        discussion_mention:
          mentionRows.filter((m) => m.notifiedAtUtc == null).length >=
          MENTION_SOURCE_TAKE,
        discussion_assigned: assignedThreads.length >= PER_CATEGORY_TAKE,
        review_escalation: myReviewEscalations.length >= PER_CATEGORY_TAKE,
        access_review_pending: myAccessReviews.length >= PER_CATEGORY_TAKE,
        mfa_recovery_pending: pendingMfaRecovery.length >= PER_CATEGORY_TAKE,
        communication_failure: failedCommunications.length >= PER_CATEGORY_TAKE,
        security_event_high: myHighSecurityEvents.length >= PER_CATEGORY_TAKE,
        // Phase IA-enterprise — failure categories.
        report_failure: reportIncidents.length >= PER_CATEGORY_TAKE,
        verification_package_failure:
          packageIncidents.length >= PER_CATEGORY_TAKE,
        ots_failure: otsFailedEvidence.length >= PER_CATEGORY_TAKE,
        // Phase IA-reliability — intake categories.
        intake_submission_pending_review:
          pendingReviewRequests.length >= PER_CATEGORY_TAKE,
        intake_required_items_missing:
          incompleteRequests.length >= PER_CATEGORY_TAKE,
        intake_link_expiring:
          expiringIntakeLinks.length >= PER_CATEGORY_TAKE,
        collaboration:
          collabNotifications.filter((n) => n.readAt == null).length >=
          PER_CATEGORY_TAKE,
        tsa_failure: tsaFailedEvidence.length >= PER_CATEGORY_TAKE,
        case_assignment: myCaseAssignments.length >= PER_CATEGORY_TAKE,
      };
      const anyTruncated = Object.values(truncated).some((v) => v);

      // -----------------------------------------------------------------
      // Assemble the unified items array.
      //
      // Phase IA-enterprise + Phase IA-reliability — items are
      // assembled WITHOUT downstream-derived fields (priority comes
      // from category+tone+id; itemKey === id; isRead / canMarkRead
      // / canDismiss / canSnooze come from the per-user state join).
      // Centralizing those assignments below means an emitter loop
      // can never set them inconsistently.
      // -----------------------------------------------------------------
      type AssembledItem = Omit<
        InboxItem,
        | "priority"
        | "itemKey"
        | "isRead"
        | "readAt"
        | "dismissedAt"
        | "snoozedUntil"
        | "canMarkRead"
        | "canDismiss"
        | "canSnooze"
        // PHASE 1 — both are computed centrally in the finalize loop from the
        // canonical modules, so an emitter can never classify its own item.
        | "attention"
        | "classification"
      >;
      const items: Array<AssembledItem> = [];

      // Onboarding — only when no org membership.
      if (orgMemberships.length === 0) {
        items.push({
          id: "onboarding:no_organizations",
          category: "onboarding",
          tone: "info",
          title: "You haven't joined an organization yet",
          message: { key: "onboarding.no_organization", params: {} },
          body: "Organizations group workspaces for governance, members, and audit. Create one, or accept an invite token.",
          href: "/organizations",
          occurredAt: now.toISOString(),
          context: {},
        });
      }
      if (orgMemberships.length > 0 && !callerEmail) {
        items.push({
          id: "onboarding:no_email_identity",
          category: "onboarding",
          tone: "info",
          title: "Add an email to your account",
          message: { key: "onboarding.no_email", params: {} },
          body: "Email-matched invites and audit-trail attribution require an email identity.",
          href: "/settings",
          occurredAt: now.toISOString(),
          context: {},
        });
      }

      // Pending org invites — one item per invite, addressed to caller.
      for (const inv of pendingOrgInvites) {
        items.push({
          id: `org_invite:${inv.id}`,
          category: "org_invite",
          tone: "high",
          title: `Organization invite waiting: ${inv.organization.name}`,
          message: { key: "org_invite", params: { org: inv.organization.name, role: inv.role, expiresAt: inv.expiresAt.toISOString() } },
          body: `You have been invited to join ${inv.organization.name} as ${humanizeOrganizationRole(inv.role)}. Accept before ${formatTimestampForReportUtc(
            inv.expiresAt,
          )}.`,
          href: "/organizations",
          occurredAt: inv.createdAt.toISOString(),
          context: {
            organizationId: inv.organization.id,
            organizationName: inv.organization.name,
            role: inv.role,
            expiresAt: inv.expiresAt.toISOString(),
          },
        });
      }

      // Admin pending invites — one rollup item per org with N pending.
      for (const row of adminPendingByOrg) {
        if (!row.organizationId) continue;
        const count = row._count.id;
        const orgName = orgNameById.get(row.organizationId) ?? "your organization";
        items.push({
          id: `org_admin:${row.organizationId}:pending_invites`,
          category: "org_admin",
          tone: "warning",
          title: `${count} pending invite${count === 1 ? "" : "s"} in ${orgName}`,
          message: { key: "org_admin.pending_invites", params: { org: orgNameById.get(row.organizationId) ?? null, count } },
          body: `As an admin you can resend or revoke open invites from this organization's detail page.`,
          href: `/organizations/${row.organizationId}`,
          occurredAt: (row._max.createdAt ?? now).toISOString(),
          context: {
            organizationId: row.organizationId,
            organizationName: orgName,
            pendingCount: count,
          },
        });
      }

      // Phase B.3 — review_decision items.
      //
      // (a) Conflict-detected workflows where caller is adjudicator.
      //     High tone — these block workflow resolution and only the
      //     caller's role can act.
      for (const c of conflictWorkflows) {
        items.push({
          id: `review_decision:conflict:${c.workflowId}`,
          category: "review_decision",
          tone: "high",
          title: `Reviewer conflict — adjudication required`,
          message: { key: "review.conflict", params: {} },
          body: `Two reviewers disagreed on this workflow. As team OWNER/ADMIN you can resolve it via the multi-stage review panel.`,
          href: `/reviewer-ops/${encodeURIComponent(c.workflowId)}`,
          occurredAt: c.decidedAt.toISOString(),
          context: {
            workflowId: c.workflowId,
            teamId: c.teamId,
            stage: "ADJUDICATION",
          },
        });
      }

      // (b) Workflows where caller submitted FIRST and SECOND is
      //     still pending. Awareness only — info tone.
      for (const d of pendingSecondForMe) {
        items.push({
          id: `review_decision:awaiting_second:${d.workflowId}`,
          category: "review_decision",
          tone: "info",
          title: `Your first-stage decision is awaiting peer review`,
          message: { key: "review.awaiting_second", params: {} },
          body: `Independence policy requires a different reviewer to submit the second-stage decision. No action needed from you.`,
          href: `/reviewer-ops/${encodeURIComponent(d.workflowId)}`,
          occurredAt: d.decidedAt.toISOString(),
          context: {
            workflowId: d.workflowId,
            teamId: d.teamId,
            stage: "SECOND_AWAITED",
          },
        });
      }

      // (c) TEAM-SPEC R3 — assign an independent second reviewer. Actionable
      //     for an assignment manager (P2, like a conflict). One item per
      //     workflow + round, so a dismissal never hides a later round.
      for (const d of assignSecondForMe) {
        items.push({
          id: `review_decision:assign_second:${d.workflowId}:${d.round}`,
          category: "review_decision",
          tone: "warning",
          title: `Assign an independent second reviewer`,
          message: { key: "review.assign_second", params: {} },
          body: `A first review decision is recorded and this review needs a second decision by a different reviewer. Reassign it to start the second review.`,
          href: `/reviewer-ops/${encodeURIComponent(d.workflowId)}`,
          occurredAt: d.decidedAt.toISOString(),
          context: {
            workflowId: d.workflowId,
            teamId: d.teamId,
            stage: "SECOND_ASSIGNMENT",
          },
        });
      }

      // Governance notifications — one item per unacknowledged row.
      for (const g of governanceRows) {
        const teamName = teamNameById.get(g.teamId) ?? "workspace";
        const toneMap: Record<typeof g.severity, InboxTone> = {
          CRITICAL: "critical",
          HIGH: "high",
          WARNING: "warning",
          INFO: "info",
        };
        items.push({
          id: `governance:${g.id}`,
          category: "governance",
          tone: toneMap[g.severity] ?? "info",
          title: `${governanceKindTitle(g.kind)} — ${teamName}`,
          message: { key: "governance", params: { kind: g.kind, team: teamNameById.get(g.teamId) ?? null, occurrences: g.occurrenceCount } },
          body: governanceKindBody(g.kind, g.occurrenceCount),
          href: governanceKindHref(g.kind),
          occurredAt: g.lastSeenAtUtc.toISOString(),
          context: {
            teamId: g.teamId,
            teamName,
            kind: g.kind,
            severity: g.severity,
            occurrenceCount: g.occurrenceCount,
          },
        });
      }

      // -----------------------------------------------------------------
      // IN_APP preference verdicts (one cached lookup per workspace ×
      // type). Suppression is applied as an ANNOTATION in the finalize
      // loop below — never at emit time — so the EMAIL/digest channel
      // stays independent of the IN_APP toggles. The category → type
      // mapping is the canonical OPTIONAL_INAPP_CATEGORY_TO_TYPE;
      // mandatory types (SLA_NEAR_BREACH, GOVERNANCE_UPDATE) are absent
      // from it and therefore can never be suppressed.
      // -----------------------------------------------------------------
      const preferenceCache = new Map<string, boolean>();
      async function isAllowed(
        teamIdLookup: string | null,
        type: NotificationPreferenceType,
      ): Promise<boolean> {
        // No teamId → fall back to the global default (in-app
        // enabled). This handles legacy rows where the teamId field
        // may be nullable on the source.
        if (!teamIdLookup) return true;
        const key = `${teamIdLookup}|${type}`;
        const cached = preferenceCache.get(key);
        if (cached !== undefined) return cached;
        const allowed = await isPreferenceEnabled({
          userId,
          teamId: teamIdLookup,
          preferenceType: type,
          channel: "IN_APP",
        });
        preferenceCache.set(key, allowed);
        return allowed;
      }

      // -----------------------------------------------------------------
      // SOURCE-OWNED READ STATE. Two sources carry their own read timestamp
      // on the source row — a mention's `notifiedAtUtc` (the Discussion tab)
      // and a collaboration notification's `readAt` (the Team page). Each is
      // collected here and OR-ed into the per-user state in the finalize
      // loop, so a read on either surface reads on every surface.
      // -----------------------------------------------------------------
      const sourceReadAtByKey = new Map<string, Date>();

      // -----------------------------------------------------------------
      // Phase C2 — discussion mentions (one inbox item per mention), read
      // and unread. Tone = high because an explicit @-mention is the
      // strongest operational coordination signal Phase 16 emits.
      // -----------------------------------------------------------------
      for (const m of mentionRows) {
        const thread = m.message?.thread;
        if (!thread) continue;
        if (m.notifiedAtUtc) {
          sourceReadAtByKey.set(`discussion_mention:${m.id}`, m.notifiedAtUtc);
        }
        items.push({
          id: `discussion_mention:${m.id}`,
          category: "discussion_mention",
          tone: "high",
          title: `You were mentioned in "${thread.title}"`,
          message: { key: "discussion.mention", params: { thread: thread.title } },
          body: `A reviewer or investigator @-mentioned you in a workspace discussion. Open the thread to respond.`,
          href: `/evidence/${encodeURIComponent(thread.evidenceId)}?tab=discussion&thread=${encodeURIComponent(thread.id)}`,
          occurredAt: m.createdAt.toISOString(),
          context: {
            teamId: m.teamId,
            evidenceId: thread.evidenceId,
            threadId: thread.id,
            messageId: m.messageId,
            threadStatus: thread.status,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase C2 — unresolved threads assigned to the caller. Tone =
      // warning by default; escalated threads bump to high.
      // Phase G3.1 — respect per-workspace ASSIGNED_THREAD toggle.
      // -----------------------------------------------------------------
      for (const t of assignedThreads) {
        items.push({
          id: `discussion_assigned:${t.id}`,
          category: "discussion_assigned",
          tone: t.escalatedAtUtc ? "high" : "warning",
          title: `Discussion assigned to you: "${t.title}"`,
          message: { key: "discussion.assigned", params: { thread: t.title, status: t.status, escalated: t.escalatedAtUtc ? 1 : 0 } },
          body: t.escalatedAtUtc
            ? `An escalated discussion is assigned to you. Status: ${humanizeThreadStatus(t.status)}.`
            : `An open discussion is assigned to you. Status: ${humanizeThreadStatus(t.status)}.`,
          href: `/evidence/${encodeURIComponent(t.evidenceId)}?tab=discussion&thread=${encodeURIComponent(t.id)}`,
          occurredAt: t.updatedAt.toISOString(),
          dueAt: null,
          context: {
            teamId: t.teamId,
            evidenceId: t.evidenceId,
            threadId: t.id,
            threadStatus: t.status,
            escalated: t.escalatedAtUtc ? 1 : 0,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-cleanup — review escalations assigned to caller.
      // ReviewEscalation severity is "INFO" | "WARNING" | "HIGH" |
      // "CRITICAL" (matches IncidentSeverity); we map directly. The
      // deep-link goes to the canonical escalations console scoped to
      // the workflow id.
      // -----------------------------------------------------------------
      const escalationToneMap: Record<string, InboxTone> = {
        CRITICAL: "critical",
        HIGH: "high",
        WARNING: "warning",
        INFO: "info",
      };
      for (const esc of myReviewEscalations) {
        items.push({
          id: `review_escalation:${esc.id}`,
          category: "review_escalation",
          tone: escalationToneMap[esc.severity] ?? "warning",
          title: esc.assignedToUserId
            ? // 2026-12-02 — a committed reassignment says so to its new assignee.
              esc.status === "REASSIGNED"
              ? `Escalation reassigned to you: ${humanizeEscalationReason(esc.reason)}`
              : `Escalation assigned to you: ${humanizeEscalationReason(esc.reason)}`
            : // Only a reviewer's Escalate is "a review escalated"; an unassigned
              // escalation raised by the engine (SLA, policy) says so (audit F12).
              esc.reason === "REVIEWER_ESCALATED"
              ? `Review escalated to your workspace's admins: ${humanizeEscalationReason(esc.reason)}`
              : `Escalation for your workspace's admins: ${humanizeEscalationReason(esc.reason)}`,
          message: {
            key: "escalation.assigned",
            params: {
              reason: esc.reason,
              // T-083 (stage D) — catalog words, never the engine's.
              summary: presentReviewEscalationSummary(esc.safeSummary),
              ...(esc.assignedToUserId ? {} : { toWorkspace: 1 }),
              ...(esc.assignedToUserId && esc.status === "REASSIGNED" ? { reassigned: 1 } : {}),
            },
          },
          body: presentReviewEscalationSummary(esc.safeSummary),
          // A reviewer escalation opens the record's Review tab, where it is
          // decided or closed; other escalations keep the console.
          href:
            esc.reason === "REVIEWER_ESCALATED" && esc.evidenceId
              ? `/evidence/${encodeURIComponent(esc.evidenceId)}?tab=review`
              : `/reviewer-ops/escalations?escalationId=${encodeURIComponent(esc.id)}`,
          occurredAt: esc.updatedAt.toISOString(),
          dueAt: null,
          context: {
            teamId: esc.teamId,
            workflowId: esc.workflowId,
            evidenceId: esc.evidenceId ?? null,
            reason: esc.reason,
            severity: esc.severity,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-cleanup — access reviews where the caller is subject
      // or initiator. We surface PENDING + IN_PROGRESS as warning tone
      // (HIGH if dueAt is in the past). dueAt is real — we never invent.
      // -----------------------------------------------------------------
      for (const ar of myAccessReviews) {
        const overdue =
          ar.dueAtUtc !== null && ar.dueAtUtc.getTime() < now.getTime();
        const subjectLine =
          ar.subjectUserId === userId
            ? "Your access is being reviewed"
            : "An access review you initiated is pending";
        items.push({
          id: `access_review_pending:${ar.id}`,
          category: "access_review_pending",
          tone: overdue ? "high" : "warning",
          title: subjectLine,
          message: { key: "access_review", params: { kind: ar.kind, subject: ar.subjectUserId === userId ? 1 : 0, overdue: overdue ? 1 : 0 } },
          body: overdue
            ? `${humanizeAccessReviewKind(ar.kind)}. Past due — please act in the access reviews console.`
            : `${humanizeAccessReviewKind(ar.kind)}. Open the access reviews console to certify, revoke, or suspend.`,
          href: `/security-center/identity/access-reviews?reviewId=${encodeURIComponent(ar.id)}`,
          occurredAt: ar.createdAt.toISOString(),
          dueAt: ar.dueAtUtc ? ar.dueAtUtc.toISOString() : null,
          context: {
            teamId: ar.teamId,
            kind: ar.kind,
            status: ar.status,
            subjectKind: ar.subjectKind,
            isSubject: ar.subjectUserId === userId ? 1 : 0,
            isInitiator: ar.initiatedByUserId === userId ? 1 : 0,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-cleanup — pending MFA recovery requests (admin queue).
      // Only the team OWNER/ADMIN caller's queue. The destination
      // console (/security-center/mfa-recovery) enforces the same gate
      // server-side at action time.
      // -----------------------------------------------------------------
      for (const req of pendingMfaRecovery) {
        const teamName = teamNameById.get(req.teamId) ?? "workspace";
        items.push({
          id: `mfa_recovery_pending:${req.id}`,
          category: "mfa_recovery_pending",
          tone: "high",
          title: `MFA recovery request pending — ${teamName}`,
          message: { key: "mfa_recovery", params: { team: teamNameById.get(req.teamId) ?? null, approvals: req.approvalCount, required: req.requiredApprovals } },
          body: `A member has requested a lost-factor reset. Approvals: ${req.approvalCount}/${req.requiredApprovals}. Quorum-based approval forces re-enrollment; it does NOT grant a session.`,
          href: `/security-center/mfa-recovery?requestId=${encodeURIComponent(req.id)}`,
          occurredAt: req.createdAt.toISOString(),
          dueAt: null,
          context: {
            teamId: req.teamId,
            teamName,
            subjectUserId: req.userId,
            requiredApprovals: req.requiredApprovals,
            approvalCount: req.approvalCount,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-cleanup — recent failed communications (admin queue).
      // Same admin gate as messaging-ops mutations. We render one item
      // per failed message and deep-link to /communications with the
      // failed-status filter pre-applied. The phone preview is the
      // masked HMAC preview (e.g. "+••• 1234"); never raw.
      // -----------------------------------------------------------------
      for (const msg of failedCommunications) {
        const teamName = teamNameById.get(msg.teamId) ?? "workspace";
        items.push({
          id: `communication_failure:${msg.id}`,
          category: "communication_failure",
          tone: "warning",
          title: `Failed ${humanizeCommunicationChannel(msg.channel)} delivery — ${teamName}`,
          message: { key: "communication_failure", params: { channel: msg.channel, purpose: msg.purpose, team: teamNameById.get(msg.teamId) ?? null, recipient: msg.recipientPreview, attempts: msg.attemptCount } },
          // The provider's error code is diagnostic data for Messaging
          // operations, where it is shown in context — never notification copy.
          body: `${humanizeCommunicationPurpose(msg.purpose)} to ${msg.recipientPreview} failed after ${msg.attemptCount} attempt${msg.attemptCount === 1 ? "" : "s"}. Open Messaging operations to retry or cancel.`,
          href: `/communications?status=FAILED&messageId=${encodeURIComponent(msg.id)}`,
          occurredAt: msg.updatedAt.toISOString(),
          dueAt: null,
          context: {
            teamId: msg.teamId,
            teamName,
            channel: msg.channel,
            purpose: msg.purpose,
            errorCode: msg.errorCode ?? null,
            attemptCount: msg.attemptCount,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-cleanup — high-severity security events for the
      // caller (user-scoped). Always private to the actor; the
      // Identity & Security console is the surface for cross-user
      // inspection. We deep-link to the Account Security home where
      // the user can see their personal security events feed.
      // -----------------------------------------------------------------
      for (const ev of myHighSecurityEvents) {
        // B7A-F-006 — the owner's withdrawn-signing-key notice links to the
        // record it is about (or the destruction requests for a certificate),
        // where the replacement control and its limits are shown.
        const keyNotice = ev.eventType === "signing_key_compromise_notice" ? signingKeyNoticeTarget(ev.details) : null;
        items.push({
          id: `security_event_high:${ev.id}`,
          category: "security_event_high",
          tone: "high",
          title: `Security alert: ${humanizeSecurityEventType(ev.eventType)}`,
          message: { key: "security_alert", params: { eventType: ev.eventType } },
          body: keyNotice
            ? "Everything already issued stays exactly as it was; verification now shows that signature as made by a revoked key. Open it to see what can be replaced."
            : `A high-severity event on your account was recorded. Open Account security to review the timeline.`,
          href: keyNotice ?? "/settings/security",
          occurredAt: ev.createdAt.toISOString(),
          dueAt: null,
          context: {
            teamId: ev.teamId ?? null,
            eventType: ev.eventType,
            severity: ev.severity,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-enterprise — report-generation failure incidents.
      // Maps IncidentSeverity → InboxTone directly. Deep-link prefers
      // the related evidence detail when set (most actionable), else
      // the Operations / Observability console where the incident
      // lives.
      // -----------------------------------------------------------------
      const incidentSeverityTone: Record<string, InboxTone> = {
        CRITICAL: "critical",
        HIGH: "high",
        WARNING: "warning",
        INFO: "info",
      };
      for (const inc of reportIncidents) {
        const teamName = inc.teamId
          ? teamNameById.get(inc.teamId) ?? "workspace"
          : "workspace";
        const occBlurb =
          inc.occurrenceCount > 1
            ? ` Seen ${inc.occurrenceCount} times.`
            : "";
        const status = inc.status === "ACKNOWLEDGED" ? " (acknowledged)" : "";
        items.push({
          id: `report_failure:${inc.id}`,
          category: "report_failure",
          tone: incidentSeverityTone[inc.severity] ?? "high",
          title: `Report generation failure — ${teamName}${status}`,
          message: { key: "report_failure", params: incidentMessageParams(inc, inc.teamId ? teamNameById.get(inc.teamId) ?? null : null) },
          // The ONE catalogue's sentence (2026-10-14), the stored text only for a
          // row with no valid message.
          body: `${conditionTextFor(conditionMessageFor(inc))?.summary ?? inc.safeSummary}${occBlurb}`,
          href: inc.relatedEvidenceId
            ? `/evidence/${encodeURIComponent(inc.relatedEvidenceId)}?tab=integrity`
            : `/operations?incident=${encodeURIComponent(inc.id)}`,
          occurredAt: inc.lastSeenAtUtc.toISOString(),
          dueAt: null,
          context: {
            teamId: inc.teamId ?? null,
            teamName,
            incidentId: inc.id,
            evidenceId: inc.relatedEvidenceId ?? null,
            occurrenceCount: inc.occurrenceCount,
            incidentStatus: inc.status,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-enterprise — verification package failure incidents.
      // Same persistence + projection as report failures.
      // -----------------------------------------------------------------
      for (const inc of packageIncidents) {
        const teamName = inc.teamId
          ? teamNameById.get(inc.teamId) ?? "workspace"
          : "workspace";
        const occBlurb =
          inc.occurrenceCount > 1
            ? ` Seen ${inc.occurrenceCount} times.`
            : "";
        const status = inc.status === "ACKNOWLEDGED" ? " (acknowledged)" : "";
        items.push({
          id: `verification_package_failure:${inc.id}`,
          category: "verification_package_failure",
          tone: incidentSeverityTone[inc.severity] ?? "high",
          title: `Verification package failure — ${teamName}${status}`,
          message: { key: "package_failure", params: incidentMessageParams(inc, inc.teamId ? teamNameById.get(inc.teamId) ?? null : null) },
          // The ONE catalogue's sentence (2026-10-14), the stored text only for a
          // row with no valid message.
          body: `${conditionTextFor(conditionMessageFor(inc))?.summary ?? inc.safeSummary}${occBlurb}`,
          href: inc.relatedEvidenceId
            ? `/evidence/${encodeURIComponent(inc.relatedEvidenceId)}?tab=integrity`
            : `/operations?incident=${encodeURIComponent(inc.id)}`,
          occurredAt: inc.lastSeenAtUtc.toISOString(),
          dueAt: null,
          context: {
            teamId: inc.teamId ?? null,
            teamName,
            incidentId: inc.id,
            evidenceId: inc.relatedEvidenceId ?? null,
            occurrenceCount: inc.occurrenceCount,
            incidentStatus: inc.status,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-enterprise — OTS anchoring failures. Per-evidence row
      // with otsStatus = "FAILED". The failure code lives in
      // `otsFailureReason` — we humanize known codes and pass through
      // unknown error text (bounded at the schema layer).
      //
      // Tone: GLOBAL_BUDGET_EXHAUSTED → "critical" (terminal — the
      // proof will never anchor on the public chain); other failures
      // → "high" (operator-actionable, often transient infrastructure).
      // -----------------------------------------------------------------
      for (const ev of otsFailedEvidence) {
        const teamName = ev.teamId
          ? teamNameById.get(ev.teamId) ?? "workspace"
          : "workspace";
        // The proof itself failed (otsStatus FAILED), or the proof is intact
        // but the independent Bitcoin main-chain check contradicted it.
        const chainFailed = ev.otsStatus !== "FAILED" && ev.otsChainVerificationStatus === "FAILED";
        // ET-OTS-04 — the bounded code; historical rows carry raw command text.
        const proofCode = boundedOtsFailureCode(ev.otsFailureReason) ?? "OTS_PROCESSING_FAILED";
        const reasonCode = chainFailed
          ? parseOtsChainFailureCode(ev.otsChainFailureCode) ?? "OTS_CHAIN_VERIFICATION_FAILED"
          : proofCode;
        const terminal = chainFailed || proofCode === "OTS_GLOBAL_BUDGET_EXHAUSTED";
        const evidenceLabel =
          ev.title ?? ev.originalFileName ?? ev.id.slice(0, 8);
        items.push({
          id: `ots_failure:${ev.id}`,
          category: "ots_failure",
          tone: terminal ? "critical" : "high",
          title: chainFailed
            ? `Bitcoin verification failed — ${evidenceLabel}`
            : `OpenTimestamps proof failed — ${evidenceLabel}`,
          message: { key: "ots_failure", params: { evidence: evidenceLabel, chain: chainFailed ? 1 : 0, code: proofCode } },
          body: chainFailed
            ? "The OpenTimestamps proof does not match the referenced block in the active Bitcoin main chain. Open the evidence Integrity tab for the verification details and operator runbook."
            : `${humanizeOtsFailureReason(proofCode)} Open the evidence Integrity tab for the preservation status and operator runbook.`,
          href: `/evidence/${encodeURIComponent(ev.id)}?tab=integrity`,
          occurredAt: (ev.otsUpgradedAtUtc ?? ev.updatedAt).toISOString(),
          dueAt: null,
          context: {
            teamId: ev.teamId ?? null,
            teamName,
            evidenceId: ev.id,
            caseId: ev.caseLinks[0]?.caseId ?? null,
            failureCode: reasonCode,
            otsHash: ev.otsHash ?? null,
          },
        });
      }


      // -----------------------------------------------------------------
      // Forensic completion — RFC3161 timestamping failure items. P1:
      // the record's time-based evidentiary confidence is affected and
      // an operator decision is required. The reason is the bounded
      // pipeline reason, never provider internals.
      // -----------------------------------------------------------------
      for (const ev of tsaFailedEvidence) {
        const teamName = ev.teamId
          ? teamNameById.get(ev.teamId) ?? "workspace"
          : "workspace";
        const evidenceLabel =
          ev.title ?? ev.originalFileName ?? ev.id.slice(0, 8);
        // AUD-47 (2026-10-20) — the canonical note for the recorded code; the
        // provider's raw response text (tsa_failure_reason) never reaches a
        // notification.
        const reason = tsaFailureNote(ev.tsaFailureCode ?? null, Boolean(ev.tsaFailureReason)) ?? "Timestamping failed.";
        items.push({
          id: `tsa_failure:${ev.id}`,
          category: "tsa_failure",
          tone: "high",
          title: `Trusted timestamp failed — ${evidenceLabel}`,
          message: { key: "tsa_failure", params: { evidence: evidenceLabel, code: ev.tsaFailureCode ?? null } },
          // 2026-10-29: there is no retry (a later token would certify a later
          // moment), so the body states what remains supported instead.
          body: `${reason} ${TSA_NOT_OBTAINED_SUPPORT_STATEMENT} Open the evidence Integrity tab for the timestamping status.`,
          href: `/evidence/${encodeURIComponent(ev.id)}?tab=integrity`,
          occurredAt: ev.updatedAt.toISOString(),
          dueAt: null,
          context: {
            teamId: ev.teamId ?? null,
            teamName,
            evidenceId: ev.id,
            caseId: ev.caseLinks[0]?.caseId ?? null,
            failureReason: reason,
          },
        });
      }

      // -----------------------------------------------------------------
      // Forensic completion — active case assignments addressed to the
      // caller. Resolved automatically when the assignment leaves ACTIVE.
      // -----------------------------------------------------------------
      for (const ca of myCaseAssignments) {
        const teamName = ca.teamId
          ? teamNameById.get(ca.teamId) ?? "workspace"
          : "workspace";
        items.push({
          id: `case_assignment:${ca.id}`,
          category: "case_assignment",
          tone: "warning",
          title: `Case assigned to you: "${ca.case?.name ?? "Untitled case"}"`,
          message: { key: "case_assignment", params: { case: ca.case?.name ?? null, role: String(ca.role), note: ca.note ?? null } },
          body: ca.note
            ? `Role: ${humanizeCaseAssignmentRole(String(ca.role))}. ${ca.note}`
            : `Role: ${humanizeCaseAssignmentRole(String(ca.role))}. Open the case to begin.`,
          href: `/cases/${encodeURIComponent(ca.caseId)}`,
          occurredAt: ca.assignedAtUtc.toISOString(),
          dueAt: null,
          context: {
            teamId: ca.teamId ?? null,
            teamName,
            caseId: ca.caseId,
            role: String(ca.role),
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-reliability — intake_submission_pending_review.
      // Maps to P2 (action required). Deep-link goes to the canonical
      // evidence-request detail surface.
      // -----------------------------------------------------------------
      for (const r of pendingReviewRequests) {
        const teamName = r.teamId
          ? teamNameById.get(r.teamId) ?? "workspace"
          : "workspace";
        const dueOverdue =
          r.dueAtUtc !== null && r.dueAtUtc.getTime() < nowMs;
        items.push({
          id: `intake_submission_pending_review:${r.id}`,
          category: "intake_submission_pending_review",
          tone: dueOverdue ? "high" : "warning",
          title: `Intake submission awaiting review — ${teamName}`,
          message: { key: "intake.review", params: { team: r.teamId ? teamNameById.get(r.teamId) ?? null : null, title: r.title ?? null, status: r.status } },
          body: `"${r.title ?? "Untitled request"}" is in ${r.status.toLowerCase().replace(/_/g, " ")} state with no assigned reviewer. Open evidence requests to claim it.`,
          href: `/evidence-requests/${encodeURIComponent(r.id)}`,
          occurredAt: r.updatedAt.toISOString(),
          dueAt: r.dueAtUtc ? r.dueAtUtc.toISOString() : null,
          context: {
            teamId: r.teamId ?? null,
            teamName,
            requestId: r.id,
            status: r.status,
            priority: r.priority,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-reliability — intake_required_items_missing. The
      // parent status carries the "incomplete" signal explicitly so we
      // don't need a deliverable join here.
      // -----------------------------------------------------------------
      for (const r of incompleteRequests) {
        const teamName = r.teamId
          ? teamNameById.get(r.teamId) ?? "workspace"
          : "workspace";
        const dueOverdue =
          r.dueAtUtc !== null && r.dueAtUtc.getTime() < nowMs;
        const reason =
          r.status === "NEEDS_MORE_INFO"
            ? "the reviewer requested more information"
            : "required deliverables are still outstanding";
        items.push({
          id: `intake_required_items_missing:${r.id}`,
          category: "intake_required_items_missing",
          tone: dueOverdue ? "high" : "warning",
          title: `Intake incomplete — ${teamName}`,
          message: { key: "intake.incomplete", params: { team: r.teamId ? teamNameById.get(r.teamId) ?? null : null, title: r.title ?? null, moreInfo: r.status === "NEEDS_MORE_INFO" ? 1 : 0 } },
          body: `"${r.title ?? "Untitled request"}" cannot complete because ${reason}. Open evidence requests for the checklist.`,
          href: `/evidence-requests/${encodeURIComponent(r.id)}`,
          occurredAt: r.updatedAt.toISOString(),
          dueAt: r.dueAtUtc ? r.dueAtUtc.toISOString() : null,
          context: {
            teamId: r.teamId ?? null,
            teamName,
            requestId: r.id,
            status: r.status,
            priority: r.priority,
          },
        });
      }

      // -----------------------------------------------------------------
      // Phase IA-reliability — intake_link_expiring. P4 (awareness)
      // because the link still works today; the operator's call is
      // whether to rotate / extend before expiry. dueAt is the real
      // expiresAtUtc so the operator can see the deadline.
      // -----------------------------------------------------------------
      for (const link of expiringIntakeLinks) {
        const teamName = link.teamId
          ? teamNameById.get(link.teamId) ?? "workspace"
          : "workspace";
        const useFraction =
          link.maxUses !== null && link.maxUses !== undefined
            ? ` (${link.usedCount}/${link.maxUses} uses)`
            : "";
        items.push({
          id: `intake_link_expiring:${link.id}`,
          category: "intake_link_expiring",
          tone: "info",
          title: `Intake link expiring soon — ${teamName}`,
          message: { key: "intake.link_expiring", params: { team: link.teamId ? teamNameById.get(link.teamId) ?? null : null, expiresAt: link.expiresAtUtc.toISOString(), used: link.maxUses !== null && link.maxUses !== undefined ? link.usedCount : null, max: link.maxUses ?? null } },
          body: `An active intake link${useFraction} expires on ${formatTimestampForReportUtc(link.expiresAtUtc)}. Open intake links to renew or revoke.`,
          href: `/intake-links?linkId=${encodeURIComponent(link.id)}`,
          occurredAt: link.updatedAt.toISOString(),
          dueAt: link.expiresAtUtc.toISOString(),
          context: {
            teamId: link.teamId ?? null,
            teamName,
            linkId: link.id,
            usedCount: link.usedCount,
            maxUses: link.maxUses ?? null,
          },
        });
      }

      // -----------------------------------------------------------------
      // Operations-Center redesign — collaboration items + source-truth
      // read state. The collaboration ROW's `readAt` is the canonical read
      // owner for these items (the Team page writes it), so it is collected
      // alongside them and OR-ed into the per-user state below.
      // -----------------------------------------------------------------
      for (const n of collabNotifications) {
        const wsName = teamNameById.get(n.workspaceId) ?? "workspace";
        const key = `collaboration:${n.id}`;
        if (n.readAt) sourceReadAtByKey.set(key, n.readAt);
        items.push({
          id: key,
          category: "collaboration",
          tone: "info",
          title: n.title,
          message: { key: "collaboration", params: { type: n.type, title: n.title, body: n.body ?? null } },
          body: n.body ?? "Open the collaboration team page for details.",
          href: n.teamId
            ? `/collaboration-teams/${encodeURIComponent(n.teamId)}/collaboration`
            : "/collaboration-teams",
          occurredAt: n.createdAt.toISOString(),
          context: {
            teamId: n.workspaceId,
            teamName: wsName,
            collaborationTeamId: n.teamId ?? null,
            type: n.type,
          },
        });
      }
      // -----------------------------------------------------------------
      // Per-user state join — ONE round trip, over EVERY assembled item.
      //
      // WHY IT IS HERE AND NOT EARLIER
      //
      // This join used to run in the MIDDLE of assembly, against a snapshot
      // of `items` taken at that moment. Four categories were emitted after
      // it — `intake_submission_pending_review`, `intake_required_items_missing`,
      // `intake_link_expiring` and `collaboration` — and only the last of
      // those was given a compensating second fetch. The other three were
      // therefore joined against nothing: their `InboxItemState` row was
      // written correctly by every mutation and then never read back, so
      // `isRead` was permanently `false` and `dismissedAt` permanently
      // `null`.
      //
      // The user-visible consequence was exact and reproducible: `Mark read`,
      // `Mark all as read` and `Dismiss` all returned 200, all persisted, and
      // the header badge stayed on the same number forever — because the
      // unread count and the list are both derived from these fields.
      // `mark-all-read` re-targeted the same item on every invocation for the
      // same reason.
      //
      // Reading state AFTER assembly is finished is the property that makes
      // that class of bug unreachable: a category added below cannot be
      // forgotten here, because there is no "here" left to forget. Anything
      // that appends to `items` must do so above this line — which is also
      // where the aggregation naturally ends.
      //
      // The table is owned by THIS user (FK is ON DELETE CASCADE) and every
      // query is additionally scoped by `userId = caller` for defense in
      // depth.
      // -----------------------------------------------------------------
      const assembledKeys = items.map((it) => it.id);
      const stateRows =
        assembledKeys.length === 0
          ? []
          : await prisma.inboxItemState.findMany({
              where: {
                userId,
                itemKey: { in: assembledKeys },
              },
              select: {
                itemKey: true,
                readAt: true,
                dismissedAt: true,
                snoozedUntil: true,
              },
            });
      const stateByKey = new Map(
        stateRows.map((row) => [row.itemKey, row] as const),
      );

      // -----------------------------------------------------------------
      // Phase IA-enterprise — finalize: assign priority to every item,
      // apply the requested server-side filters (filter + tone), sort
      // by the operator-friendly comparator, then paginate.
      //
      // Phase IA-reliability — fold per-user state into each item and
      // drop dismissed / actively-snoozed items from the default
      // result. Snooze expiry is timestamp-based so we never need a
      // cron — a snoozed item simply re-emerges on the next request
      // after `snoozedUntil` passes.
      //
      // Operations-Center completion — the aggregation returns EVERY item
      // ANNOTATED with its per-user state (dismissed / snoozed included).
      // Consumers apply visibility: the page hides dismissed + actively-
      // snoozed items by default (the `snoozed` filter opts them back
      // in), the summary counts only default-visible unread items, and
      // the snapshot sync needs the full set so a dismissed/snoozed item
      // is never falsely marked resolved. History reads the persistent
      // snapshot table, not this live set.
      // -----------------------------------------------------------------
      const allItems: InboxItem[] = [];
      for (const it of items) {
        const state = stateByKey.get(it.id);
        // review_decision awaiting_second is awareness-only — demote
        // from the default P2 to P5. Recognized by its id prefix.
        const isAwaitingSecond = it.id.startsWith(
          "review_decision:awaiting_second:",
        );
        const basePriority = priorityForItem(it);
        const priority: InboxPriority = isAwaitingSecond ? "P5" : basePriority;
        // Collaboration and mention items OR the source row's read time into
        // the read state, so a read on the Team page or in the Discussion tab
        // reads here too.
        const sourceReadAt = sourceReadAtByKey.get(it.id) ?? null;
        const effectiveReadAt = state?.readAt ?? sourceReadAt;
        // IN_APP-honesty — annotate (never drop) items whose OPTIONAL
        // preference type is disabled for this workspace.
        const optionalType = OPTIONAL_INAPP_CATEGORY_TO_TYPE.get(it.category);
        const teamIdForPref =
          typeof it.context?.teamId === "string" ? it.context.teamId : null;
        const suppressedInApp =
          optionalType != null &&
          !(await isAllowed(teamIdForPref, optionalType));
        // PHASE 1 — ONE derivation of personal state, from the canonical
        // module, feeding BOTH the legacy field names and the new `attention`
        // object. Emitting them from a single value is what makes it
        // impossible for `isRead` and `attention.readState` to drift.
        const attention = derivePersonalAttentionState(
          {
            readAt: effectiveReadAt ?? null,
            dismissedAt: state?.dismissedAt ?? null,
            snoozedUntil: state?.snoozedUntil ?? null,
          },
          now,
        );
        allItems.push({
          ...it,
          itemKey: it.id,
          priority,
          isRead: attention.readState === "READ",
          readAt: effectiveReadAt ? effectiveReadAt.toISOString() : null,
          dismissedAt: state?.dismissedAt
            ? state.dismissedAt.toISOString()
            : null,
          snoozedUntil: attention.remindAt,
          attention,
          classification: itemClassification(it.category, it.id),
          canMarkRead: true,
          canDismiss: true,
          canSnooze: true,
          ...(suppressedInApp ? { suppressedInApp: true } : {}),
        } satisfies InboxItem);
      }

      // PHASE 2.2 — the completeness verdict for THIS run. Built once, from
      // the two signals the aggregation already produced, and handed to every
      // consumer so nothing has to re-derive "could we see everything?".
      const completeness = buildSourceCompleteness({
        knownSources: INBOX_EVALUATED_SOURCES,
        degradedSources,
        truncated,
      });

      return {
        ok: true as const,
        caller: me,
        allItems,
        degradedSources,
        truncated,
        anyTruncated,
        completeness,
        generatedAt: now,
      };
}

export async function meInboxRoutes(app: FastifyInstance) {
  app.get(
    "/v1/me/inbox",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const now = new Date();
      const nowMs = now.getTime();

      // Phase IA-enterprise — parse pagination + filter query. The
      // schema rejects malformed input by silently falling through to
      // defaults (decodeCursor swallows bad cursors and returns 0), so
      // callers never see a 4xx for benign client glitches.
      const parsed = inboxQuerySchema.safeParse(req.query ?? {});
      const queryParams: z.infer<typeof inboxQuerySchema> = parsed.success
        ? parsed.data
        : {};
      const pageSize = queryParams.pageSize ?? DEFAULT_PAGE_SIZE;
      const offset = decodeCursor(queryParams.cursor);
      // Normalized at the boundary, so exactly one spelling of each reaches
      // the predicates below and a legacy wire name cannot grow a second
      // behaviour behind it.
      // Decomposed at the boundary into four independent axes, so exactly
      // one spelling of each reaches the predicates below and a legacy wire
      // name cannot grow a second behaviour behind it.
      const axes = resolveInboxAxes(queryParams);
      const requestedFilter: InboxFilter = axes.filter;
      const requestedLifecycle = axes.lifecycle;
      const requestedReadState = axes.readState;
      const requestedTone = queryParams.tone;
      const requestedWorkspaceId = queryParams.workspaceId;
      const requestedSort = normalizeInboxSort(queryParams.sort);

      // Workspace narrowing — the caller may only narrow to a workspace
      // they belong to (anti-enumeration 403 otherwise). Validated up
      // front so BOTH the live view and the history view honor it.
      if (requestedWorkspaceId) {
        // AUTH-002 — this used `findUnique` with `select: { teamId }` and no
        // status predicate, so a REVOKED member could still narrow the inbox
        // to a workspace they had been removed from. It now asks the
        // canonical resolver, which requires ACTIVE membership and a live
        // parent Organization.
        const accessible = await resolveAccessibleWorkspace({
          userId,
          workspaceId: requestedWorkspaceId,
        });
        if (!accessible) {
          return reply.code(403).send({ error: { code: "not_a_member" } });
        }
      }

      // ---------------------------------------------------------------
      // Operations-Center completion — HISTORY is served from the
      // PERSISTENT snapshot table, so items remain available after the
      // canonical source resolves. Snapshot rows are per-user copies of
      // content the user was already authorized to see when it was
      // surfaced; every query is userId-scoped.
      // ---------------------------------------------------------------
      if (requestedLifecycle === "archived") {
        if (!(await snapshotsAvailable())) {
          return reply.code(200).send({
            generatedAt: now.toISOString(),
            degraded: false,
            degradedSources: [],
            historyAvailable: false,
            summary: { total: 0, byTone: {}, byCategory: {}, byPriority: {} },
            metricSummary: {
              total: 0,
              unread: 0,
              byTone: { critical: 0, high: 0, warning: 0, info: 0 },
            },
            truncated: {},
            anyTruncated: false,
            pagination: {
              offset: 0,
              pageSize,
              returned: 0,
              nextCursor: null,
              totalEstimate: 0,
              totalIsExact: true,
              appliedFilter: requestedFilter,
              appliedTone: requestedTone ?? null,
            },
            items: [],
          });
        }
        const where = {
          userId,
          // ==============================================================
          // THE ARCHIVED DEFECT, AND WHERE IT ACTUALLY LIVED.
          //
          // This `where` had NO lifecycle predicate. The snapshot table
          // holds a per-user row for EVERY item ever surfaced — that is its
          // job, so History could outlive source resolution — so the query
          // returned the reader's entire notification history and the
          // Archived view showed active, unarchived notifications beside
          // the archived ones.
          //
          // The predicate in `matchesFilter` was wrong in the same
          // direction (`isRead || dismissedAt != null`), but it was never
          // the cause: this branch returns before the live path runs. Both
          // are corrected, because leaving a wrong-but-unreachable copy of
          // a rule is how it comes back.
          //
          // `dismissedAtUtc` is the legacy column name for `archivedAt`,
          // and the per-item action handler mirrors every archive/unarchive
          // into it in the same transaction as `InboxItemState`, so it is
          // the authoritative archived marker here.
          // ==============================================================
          dismissedAtUtc: { not: null },
          ...(requestedTone ? { severity: requestedTone } : {}),
          // The archive honours the SAME axes the active feed does, so
          // "Archived + Reports" narrows rather than being silently ignored.
          //
          // `readState` is accepted here for completeness and is expected to
          // return nothing: archiving writes `readAt` in the same mutation as
          // `dismissedAt`, so an archived-and-unread row cannot exist. The UI
          // disables that combination rather than offering it; honouring it
          // here means the API answers the question asked instead of quietly
          // answering a different one.
          ...(requestedReadState === "unread" ? { readAtUtc: null } : {}),
          ...(requestedReadState === "read" ? { readAtUtc: { not: null } } : {}),
          ...(ARCHIVE_CATEGORY_MEMBERS(requestedFilter)),
          // Membership was validated above, so narrowing the snapshot
          // window to one workspace is safe here.
          //
          // PHASE 2.4 — and narrowing keeps account-tier rows, for the same
          // reason the live view does. A snapshot with a NULL `teamId` is an
          // org invite or a personal security event: it belongs to the
          // caller, not to a tenant, so `teamId = <selected>` would have
          // deleted their own history the moment they picked a workspace.
          ...(requestedWorkspaceId
            ? { OR: [{ teamId: requestedWorkspaceId }, { teamId: null }] }
            : {}),
        };
        // THE METRIC BASIS, for the archive. Same rule as the live path:
        // lifecycle + category + workspace, WITHOUT the tone and read-state
        // the cards themselves set. Expressed as its own predicate rather
        // than reusing `where`, which carries both of those.
        const metricWhere = {
          userId,
          dismissedAtUtc: { not: null },
          ...(requestedWorkspaceId
            ? { OR: [{ teamId: requestedWorkspaceId }, { teamId: null }] }
            : {}),
          ...ARCHIVE_CATEGORY_MEMBERS(requestedFilter),
        };
        const [total, rows, metricTotal, metricUnread, metricTones] =
          await Promise.all([
            prisma.operationsInboxSnapshot.count({ where }),
            readArchivedPage(where, requestedSort, offset, pageSize),
            prisma.operationsInboxSnapshot.count({ where: metricWhere }),
            prisma.operationsInboxSnapshot.count({
              where: { ...metricWhere, readAtUtc: null },
            }),
            prisma.operationsInboxSnapshot.groupBy({
              by: ["severity"],
              where: metricWhere,
              _count: { _all: true },
            }),
          ]);
        const toneCount = (t: string): number =>
          metricTones.find((g) => g.severity === t)?._count._all ?? 0;
        const archivedMetricSummary = {
          total: metricTotal,
          unread: metricUnread,
          byTone: {
            critical: toneCount("critical"),
            high: toneCount("high"),
            warning: toneCount("warning"),
            info: toneCount("info"),
          },
        };
        // Membership-loss redaction — snapshots whose workspace the
        // caller can no longer access keep ONLY safe personal-state
        // metadata; tenant-sensitive content and deep links are
        // withheld. Organization-side audit trails are unaffected.
        // AUTH-002 — THE defect this redaction existed to prevent. The set
        // was rebuilt from `teamMember.findMany({ where: { userId } })` with
        // no status predicate, so a REVOKED row satisfied the "can still
        // access" test and the redaction was inert: historical snapshots
        // from a workspace the caller had been removed from rendered in
        // full, deep links included. It now derives from the canonical
        // accessible-workspace resolver, so losing access — by revocation,
        // suspension, access expiry, or the parent Organization being
        // suspended — actually redacts.
        const accessibleTeamIds = await accessibleTeamIdsFor(userId, rows);
        const items = rows.map((s) =>
          historyItemFromSnapshot(s, accessibleTeamIds, now),
        );
        const nextOffset = offset + items.length;
        return reply.code(200).send({
          generatedAt: now.toISOString(),
          degraded: false,
          degradedSources: [],
          historyAvailable: true,
          summary: { total, byTone: {}, byCategory: {}, byPriority: {} },
          metricSummary: archivedMetricSummary,
          truncated: {},
          anyTruncated: false,
          pagination: {
            offset,
            pageSize,
            returned: items.length,
            nextCursor: nextOffset < total ? encodeCursor(nextOffset) : null,
            totalEstimate: total,
            totalIsExact: true,
            appliedFilter: requestedFilter,
            appliedTone: requestedTone ?? null,
          },
          // PHASE 2.1 — WHICH HISTORY THIS IS.
          //
          // There are two histories in this product and they answer different
          // questions:
          //
          //   NOTIFICATION HISTORY  messages previously addressed to ME, and
          //                         what I did with each of them.
          //   OPERATIONS HISTORY    a workspace condition's shared lifecycle:
          //                         OPEN / ACKNOWLEDGED / RESOLVED /
          //                         SUPPRESSED / REOPENED, with the events
          //                         and the operator behind each transition.
          //
          // This endpoint serves the FIRST, from a per-user snapshot table.
          // It is stated on the envelope because these rows carry a column
          // named `resolvedAtUtc`, and a reader who assumes that is the
          // Operations status would be treating one person's mail as the
          // workspace's record of what was done. The canonical Operations
          // history is `OperationalIncidentEvent`, read through the
          // Operations surface, and nothing here substitutes for it.
          historyKind: "PERSONAL_NOTIFICATION",
          isOperationsLifecycleHistory: false,
          items,
        });
      }

      const agg = await buildInboxAggregation(userId, req.log);
      if (!agg.ok) {
        return reply.code(401).send({ message: "Unknown caller" });
      }
      const {
        allItems,
        degradedSources,
        truncated: sourceTruncated,
        anyTruncated: anySourceTruncated,
        completeness,
        caller: me,
      } = agg;

      // Persist/refresh history snapshots for everything surfaced in this
      // response window (bounded; skipped gracefully on un-migrated envs).
      await syncInboxSnapshots(
        userId,
        // Suppressed items accrue no operational history.
        allItems.filter((it) => !it.suppressedInApp),
        now,
        req.log,
        completeness,
      );

      // Visibility (per-user state) BEFORE category/tone filters: dismissed
      // and actively-snoozed items are hidden by default; the `snoozed`
      // filter shows exactly the actively-snoozed set.
      const visibleItems = allItems.filter((it) => {
        // The `snoozed` view is the ONE surface that inverts the rule: it
        // exists to show what the default hides. Everything else resolves
        // through the shared predicate.
        if (requestedFilter === "snoozed") {
          return (
            !it.suppressedInApp &&
            isActivelySnoozed(it, nowMs) &&
            it.dismissedAt == null
          );
        }
        return isVisibleToRecipient(it, nowMs);
      });

      // -----------------------------------------------------------------
      // HYBRID summary contract (UX remediation 2026-07-14).
      //
      // scopeItems — the workspace-scoped ACTIVE attention set: same
      // authorization/preference/state visibility as the default view
      // (never suppressed, never dismissed, never actively snoozed —
      // regardless of the requested filter), narrowed only by the
      // validated workspace selector. This feeds `scopeSummary`, so the
      // severity cards keep showing real operational conditions even
      // while a non-matching category filter is selected. The category/
      // tone-filtered `summary` below remains the FILTERED result scope.
      // Both derive from the one authorized aggregation — no second
      // aggregation runs.
      // -----------------------------------------------------------------
      const scopeItems = allItems.filter((it) => {
        if (!isVisibleToRecipient(it, nowMs)) return false;
        // The SAME scope rule the summary applies, so the badge and this list
        // describe one population.
        if (!isInWorkspaceScope(it, requestedWorkspaceId ?? null)) return false;
        return true;
      });
      // Actual-item override signal (2026-07-15). The filter-independent
      // per-category presence + deadline posture over the workspace scope.
      // Every scopeItem is ALREADY membership/role-authorized by the
      // aggregation, so this set is a backend-authorized, leak-proof,
      // filter-stable answer to "does an eligible item exist in category
      // X?" — the frontend uses it to REVEAL a category chip that static
      // plan/participation eligibility would otherwise hide (e.g. a FREE
      // user mentioned inside a paid Team, or a downgraded user's
      // historical assignment). It never hides a category and never adds
      // an item — visibility only. No second aggregation runs.
      const scopeCategoryCount = (category: InboxCategory): number =>
        scopeItems.filter((i) => i.category === category).length;

      // -----------------------------------------------------------------
      // THE METRIC-CARD BASIS.
      //
      // The six cards are ALTERNATIVE primary filters, so their counts have
      // to describe the population the reader is currently looking at, minus
      // the one axis the cards themselves set.
      //
      //   IN   lifecycle (active / archived), category, workspace
      //   OUT  tone, read-state — the axes the cards ARE
      //
      // Leaving tone in would make each card count only the rows it had
      // already selected: pick High, and High reads 8 while every other card
      // reads 0, which destroys the one thing the row is for — telling you
      // what is waiting behind the OTHER cards.
      //
      // Leaving the advanced filters OUT was the actual defect. `scopeSummary`
      // is deliberately filter-independent (it answers "does an eligible item
      // exist in category X?" for the filter-chip reveal, and must not shrink
      // when a filter narrows), and the cards were reading it. So selecting
      // Archived showed the ACTIVE severity distribution above a list of
      // archived rows.
      //
      // A separate, purpose-named summary rather than a change to
      // `scopeSummary`: the two answer different questions, and collapsing
      // them would have broken the chip-reveal signal instead.
      // -----------------------------------------------------------------
      const metricItems = scopeItems.filter((it) =>
        matchesFilter(it, requestedFilter, nowMs),
      );
      const metricSummary = {
        total: metricItems.length,
        unread: metricItems.filter((i) => !i.isRead).length,
        byTone: {
          critical: metricItems.filter((i) => i.tone === "critical").length,
          high: metricItems.filter((i) => i.tone === "high").length,
          warning: metricItems.filter((i) => i.tone === "warning").length,
          info: metricItems.filter((i) => i.tone === "info").length,
        },
      };
      const scopeSummary = {
        total: scopeItems.length,
        unread: scopeItems.filter((i) => !i.isRead).length,
        // PHASE 1.6 — WORKLOAD is not the same number as TOTAL, and saying so
        // is the point. Guidance ("you haven't joined an organization yet")
        // is a Home concern; counting it here produced a permanent non-zero
        // attention count for a brand-new workspace where literally nothing
        // needed doing. `countsAsWorkload` is the canonical predicate.
        workload: scopeItems.filter((i) => i.classification.countsAsWorkload)
          .length,
        guidance: scopeItems.filter((i) => isGuidance(i.category)).length,
        byTone: {
          critical: scopeItems.filter((i) => i.tone === "critical").length,
          high: scopeItems.filter((i) => i.tone === "high").length,
          warning: scopeItems.filter((i) => i.tone === "warning").length,
          info: scopeItems.filter((i) => i.tone === "info").length,
        },
        byCategory: {
          onboarding: scopeCategoryCount("onboarding"),
          org_invite: scopeCategoryCount("org_invite"),
          org_admin: scopeCategoryCount("org_admin"),
          governance: scopeCategoryCount("governance"),
          review_decision: scopeCategoryCount("review_decision"),
          discussion_mention: scopeCategoryCount("discussion_mention"),
          discussion_assigned: scopeCategoryCount("discussion_assigned"),
          review_escalation: scopeCategoryCount("review_escalation"),
          access_review_pending: scopeCategoryCount("access_review_pending"),
          mfa_recovery_pending: scopeCategoryCount("mfa_recovery_pending"),
          communication_failure: scopeCategoryCount("communication_failure"),
          security_event_high: scopeCategoryCount("security_event_high"),
          report_failure: scopeCategoryCount("report_failure"),
          verification_package_failure: scopeCategoryCount(
            "verification_package_failure",
          ),
          ots_failure: scopeCategoryCount("ots_failure"),
          intake_submission_pending_review: scopeCategoryCount(
            "intake_submission_pending_review",
          ),
          intake_required_items_missing: scopeCategoryCount(
            "intake_required_items_missing",
          ),
          intake_link_expiring: scopeCategoryCount("intake_link_expiring"),
          collaboration: scopeCategoryCount("collaboration"),
          tsa_failure: scopeCategoryCount("tsa_failure"),
          case_assignment: scopeCategoryCount("case_assignment"),
        },
        // Deadline posture over the scope — powers due_soon / overdue
        // filter eligibility (only 5 categories carry a real dueAt, so a
        // scope with none must not show permanent empty deadline filters).
        deadlines: {
          dueSoon: scopeItems.filter((i) => {
            if (!i.dueAt) return false;
            const due = new Date(i.dueAt).getTime();
            return due >= nowMs && due <= nowMs + 7 * 24 * 60 * 60 * 1000;
          }).length,
          overdue: scopeItems.filter(
            (i) => i.dueAt != null && new Date(i.dueAt).getTime() < nowMs,
          ).length,
        },
      };

      const liveListed = visibleItems.filter((it) => {
        // PHASE 2.4 — through the SHARED predicate, not a second copy of it.
        // This site carried its own inline `context?.teamId !== workspaceId`
        // test, so the list and the counts above it applied two textually
        // similar rules — and when the account-scope fix landed in one, the
        // other would have kept discarding org invites. One rule, one place.
        if (!isInWorkspaceScope(it, requestedWorkspaceId ?? null)) return false;
        if (requestedTone && it.tone !== requestedTone) return false;
        // READ STATE is its own axis now, so it composes with a category
        // rather than competing with it for the single `filter` slot. This is
        // what makes "Unread + Mentions" expressible.
        if (requestedReadState === "unread" && it.isRead) return false;
        if (requestedReadState === "read" && !it.isRead) return false;
        if (!matchesFilter(it, requestedFilter, nowMs)) return false;
        return true;
      });

      // NOTIFICATION HISTORY joins the list, never the counts above it. The
      // metric cards, the scope summary and the bell describe CURRENT
      // attention; All and Read describe what the reader was told, so the
      // resolved notifications the live projection can no longer produce are
      // merged here, into the one population that is then sorted and paged.
      // See `readResolvedHistory` for why there can be no duplicate.
      const history =
        queryParams.include === "resolved"
          ? await readResolvedHistory({
              userId,
              liveKeys: allItems.map((it) => it.itemKey),
              filter: requestedFilter,
              readState: requestedReadState,
              tone: requestedTone,
              workspaceId: requestedWorkspaceId,
              now,
            })
          : { items: [], truncated: false };
      const filteredItems =
        history.items.length > 0 ? [...liveListed, ...history.items] : liveListed;
      // A capped history read is reported like a capped source, under its own
      // name; it never enters `completeness`, which is about current sources.
      const truncated: Record<string, boolean> = history.truncated
        ? { ...sourceTruncated, [NOTIFICATION_HISTORY_SOURCE]: true }
        : sourceTruncated;
      const anyTruncated = anySourceTruncated || history.truncated;

      // ONE population, several orderings. See the `sort` field on the query
      // schema for why the bell cannot use the Operations Center's, and
      // `sortInboxItems` for why every ordering is total and applied to the
      // whole population rather than to the page.
      sortInboxItems(filteredItems, requestedSort, nowMs);

      const totalEstimate = filteredItems.length;
      // Exact when no source query hit its take limit. If we capped a
      // category, the true total may be higher — we say so honestly.
      const totalIsExact = !anyTruncated;
      const pagedItems = filteredItems.slice(offset, offset + pageSize);
      const nextOffset = offset + pagedItems.length;
      const nextCursor =
        nextOffset < filteredItems.length ? encodeCursor(nextOffset) : null;

      // -----------------------------------------------------------------
      // Summary counts. Computed over the FULL filtered set so the UI's
      // tone tiles + category counters reflect the entire attention
      // queue, not just the current page.
      // -----------------------------------------------------------------
      const summary = {
        total: filteredItems.length,
        byTone: {
          critical: filteredItems.filter((i) => i.tone === "critical").length,
          high: filteredItems.filter((i) => i.tone === "high").length,
          warning: filteredItems.filter((i) => i.tone === "warning").length,
          info: filteredItems.filter((i) => i.tone === "info").length,
        },
        byCategory: {
          onboarding: filteredItems.filter((i) => i.category === "onboarding")
            .length,
          org_invite: filteredItems.filter((i) => i.category === "org_invite")
            .length,
          org_admin: filteredItems.filter((i) => i.category === "org_admin")
            .length,
          governance: filteredItems.filter((i) => i.category === "governance")
            .length,
          review_decision: filteredItems.filter(
            (i) => i.category === "review_decision",
          ).length,
          discussion_mention: filteredItems.filter(
            (i) => i.category === "discussion_mention",
          ).length,
          discussion_assigned: filteredItems.filter(
            (i) => i.category === "discussion_assigned",
          ).length,
          // Phase IA-cleanup — attention categories.
          review_escalation: filteredItems.filter(
            (i) => i.category === "review_escalation",
          ).length,
          access_review_pending: filteredItems.filter(
            (i) => i.category === "access_review_pending",
          ).length,
          mfa_recovery_pending: filteredItems.filter(
            (i) => i.category === "mfa_recovery_pending",
          ).length,
          communication_failure: filteredItems.filter(
            (i) => i.category === "communication_failure",
          ).length,
          security_event_high: filteredItems.filter(
            (i) => i.category === "security_event_high",
          ).length,
          // Phase IA-enterprise — failure categories.
          report_failure: filteredItems.filter(
            (i) => i.category === "report_failure",
          ).length,
          verification_package_failure: filteredItems.filter(
            (i) => i.category === "verification_package_failure",
          ).length,
          ots_failure: filteredItems.filter((i) => i.category === "ots_failure")
            .length,
          // Phase IA-reliability — intake action categories.
          intake_submission_pending_review: filteredItems.filter(
            (i) => i.category === "intake_submission_pending_review",
          ).length,
          intake_required_items_missing: filteredItems.filter(
            (i) => i.category === "intake_required_items_missing",
          ).length,
          intake_link_expiring: filteredItems.filter(
            (i) => i.category === "intake_link_expiring",
          ).length,
          collaboration: filteredItems.filter(
            (i) => i.category === "collaboration",
          ).length,
          tsa_failure: filteredItems.filter(
            (i) => i.category === "tsa_failure",
          ).length,
          case_assignment: filteredItems.filter(
            (i) => i.category === "case_assignment",
          ).length,
        },
        byPriority: {
          P1: filteredItems.filter((i) => i.priority === "P1").length,
          P2: filteredItems.filter((i) => i.priority === "P2").length,
          P3: filteredItems.filter((i) => i.priority === "P3").length,
          P4: filteredItems.filter((i) => i.priority === "P4").length,
          P5: filteredItems.filter((i) => i.priority === "P5").length,
        },
      };

      return reply.code(200).send({
        generatedAt: now.toISOString(),
        caller: {
          userId: me.id,
          email: me.email,
          displayName: me.displayName,
        },
        // Phase IA-securityEvent-driftFix — honest degraded-source
        // signal. When ≥1 optional source threw (e.g., schema drift,
        // transient DB error), the response still returns 200 with the
        // remaining sources intact, and the UI reads these fields to
        // render a banner explaining what is currently unavailable.
        // CORE sources (user, memberships, invites, governance) are
        // not wrapped — their failure produces a 500 by design.
        degraded: degradedSources.length > 0,
        degradedSources,
        // FILTERED result scope — reflects the active category/tone
        // filter (kept under its long-standing name for compatibility).
        summary,
        // WORKSPACE scope — active-item totals BEFORE category/tone
        // filters (hybrid contract): the severity cards read this so a
        // non-matching filter can never hide live critical/high
        // conditions. Absent on History responses (snapshot store, not
        // the live aggregation).
        scopeSummary,
        metricSummary,
        // Phase IA-cleanup — honest pagination signal. Per-category +
        // top-level boolean. UI banners read these so the operator
        // knows when to drill into the canonical console for the
        // remainder; we never silently truncate.
        truncated,
        anyTruncated,
        // PHASE 2.3 — DEGRADED-STATE HONESTY, as one field instead of two
        // that each surface has to combine correctly.
        //
        // `degraded` says a source threw. `anyTruncated` says a source was
        // capped. Both mean the same thing to the person reading the screen —
        // "you are not looking at everything" — and leaving them separate is
        // how one banner ends up checking one flag. `completeness` carries
        // the per-source verdict, the reason, and the single boolean any
        // surface needs before it is allowed to say "all clear".
        completeness: {
          bySource: completeness.bySource,
          anyIncomplete: completeness.anyIncomplete,
          incompleteSources: completeness.incompleteSources,
          // NEVER render "0 issues" / "everything healthy" when this is
          // false. Home consumes the same field for the same reason.
          mayAssertAllClear: completeness.mayAssertAllClear,
        },
        // Phase IA-enterprise — pagination block. `nextCursor` is null
        // when the client has seen every item; otherwise pass it back
        // verbatim on the next request. `totalEstimate` + `totalIsExact`
        // power the "Showing X of Y" indicator honestly.
        pagination: {
          offset,
          pageSize,
          returned: pagedItems.length,
          nextCursor,
          totalEstimate,
          totalIsExact,
          appliedFilter: requestedFilter,
          appliedTone: requestedTone ?? null,
        },
        items: pagedItems,
      });
    },
  );

  // ---------------------------------------------------------------------
  // Operations-Center completion — CACHED full-fidelity summary.
  //
  // GET /v1/me/inbox/summary
  //
  // The bell polls this instead of the full aggregation. It is computed
  // from the SAME buildInboxAggregation the page uses (identical
  // authorization, categories, and per-user state), cached per USER for
  // a short TTL, and explicitly invalidated by every state mutation
  // (read / unread / dismiss / snooze / bulk read). The cache key is the
  // caller's user id — entries can never be shared across users or
  // tenants, and the aggregation itself is membership-scoped so no
  // cross-organization count can enter the entry. Source-side changes
  // are bounded by the TTL (≤45s staleness), user mutations reconcile
  // immediately.
  //
  // The old two-category summary (mentions + assignments only) is NOT
  // restored — every count below is derived from the full item set.
  // ---------------------------------------------------------------------
  app.get(
    "/v1/me/inbox/summary",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      /**
       * WORKSPACE SCOPE — the badge counts what the dropdown lists.
       *
       * The bell shows the active workspace's notifications, so a badge
       * counted across every workspace the caller belongs to would be a number
       * that no list on screen adds up to. The scope is validated against
       * ACTIVE membership by the same resolver the list endpoint uses, and it
       * is part of the cache key, so one workspace's count can never be served
       * for another.
       */
      const scope = z
        .object({ workspaceId: z.string().uuid().optional() })
        .safeParse(req.query ?? {});
      if (!scope.success) {
        return reply.code(400).send({ message: "INBOX_SCOPE_INVALID" });
      }
      const workspaceId = scope.data.workspaceId ?? null;
      if (workspaceId) {
        const accessible = await resolveAccessibleWorkspace({
          userId,
          workspaceId,
        });
        // Anti-enumerating: the same refusal a non-member gets from the list.
        if (!accessible) {
          return reply.code(403).send({ error: { code: "not_a_member" } });
        }
      }

      const cached = await getCachedOperationsSummary(userId, workspaceId);
      if (cached) {
        try {
          return reply.code(200).send(JSON.parse(cached));
        } catch {
          /* fall through to recompute on a corrupt entry */
        }
      }
      const agg = await buildInboxAggregation(userId, req.log);
      if (!agg.ok) {
        return reply.code(401).send({ message: "Unknown caller" });
      }
      const nowMs = agg.generatedAt.getTime();
      // THE badge population, from the shared predicate. The list endpoint
      // resolves through the same one, so the number beside the bell and the
      // rows behind it cannot describe different sets.
      const visible = agg.allItems.filter(
        (it) =>
          isVisibleToRecipient(it, nowMs) && isInWorkspaceScope(it, workspaceId),
      );
      // PHASE 1.6 — GUIDANCE IS NOT A NOTIFICATION, so it is not a badge.
      //
      // The bell answers "what happened that I should know about?". Onboarding
      // guidance is the one category where nothing happened and nobody is
      // waiting: it is a getting-started prompt that Home owns. Counting it
      // put a permanent unread badge on a brand-new account with literally
      // nothing to do, which is the fastest way to teach somebody that the
      // number beside the bell does not mean anything.
      //
      // It stays VISIBLE in the list — a person who opens their notifications
      // should still find the prompt. It simply does not demand attention it
      // has not earned.
      //
      // This became load-bearing with Phase 2.4: account-tier items no longer
      // vanish when a workspace is selected (that fix stopped org invitations
      // and personal security events from being hidden), so guidance now
      // reaches the workspace-scoped count too, and the live bell suite caught
      // it immediately.
      const unreadItems = visible.filter(
        (i) => isUnreadForRecipient(i, nowMs) && !isGuidance(i.category),
      );
      const assignedCats = FILTER_CATEGORY_MEMBERS.assigned_to_me ?? [];
      const summary = {
        unread: unreadItems.length,
        critical: unreadItems.filter((i) => i.tone === "critical").length,
        high: unreadItems.filter((i) => i.tone === "high").length,
        assignedToMe: unreadItems.filter((i) =>
          assignedCats.includes(i.category),
        ).length,
        overdue: unreadItems.filter(
          (i) => i.dueAt != null && new Date(i.dueAt).getTime() < nowMs,
        ).length,
        total: visible.length,
        hasTruncatedSources: agg.anyTruncated,
        degraded: agg.degradedSources.length > 0,
        degradedSources: agg.degradedSources,
        // PHASE 2.3 — the bell needs this too. A badge reading "0" over a
        // partial read is the same lie as a dashboard reading "all clear",
        // told in less space; the client renders an indeterminate state
        // instead of a confident zero when this is false.
        completeness: {
          anyIncomplete: agg.completeness.anyIncomplete,
          incompleteSources: agg.completeness.incompleteSources,
          mayAssertAllClear: agg.completeness.mayAssertAllClear,
        },
        generatedAtUtc: agg.generatedAt.toISOString(),
        // Echoed so a client can tell WHICH scope this count describes, and so
        // a response cached under one workspace cannot be mistaken for another.
        workspaceId,
      };
      await setCachedOperationsSummary(
        userId,
        JSON.stringify(summary),
        workspaceId,
      );
      return reply.code(200).send(summary);
    },
  );

  // ---------------------------------------------------------------------
  // Operations-Center completion — BULK mark-read.
  //
  // POST /v1/me/inbox/mark-all-read   body: { filter?: <InboxFilter>, workspaceId?: <uuid> }
  //
  // The FRONTEND never supplies item keys for mass updates: the server
  // re-runs the canonical aggregation for the caller and marks exactly
  // the currently-visible unread items (optionally narrowed by ONE
  // validated backend filter — the same enum the page chips use).
  // Because the aggregation is membership-scoped, the operation can only
  // ever touch the caller's own attention state within their own
  // workspaces — never another user's state, never another tenant's
  // items.
  //
  // Semantics: read ≠ resolve / dismiss / acknowledge / complete. Bulk
  // read changes ONLY the caller's attention state. Collaboration items
  // update their canonical row readAt in the same transaction.
  // ---------------------------------------------------------------------
  app.post(
    "/v1/me/inbox/mark-all-read",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      /**
       * B2B-F-01 — SCOPE. `workspaceId` (optional) narrows the bulk read to the
       * population the bell / native tab is showing: items of that workspace
       * plus account- and organization-tier items (no workspace binding), the
       * SAME `isInWorkspaceScope` predicate the summary badge counts with. It
       * is validated against ACTIVE membership by the resolver the summary and
       * list use, with the same anti-enumerating 403.
       *
       * NO SCOPE (no body, `{}`, or only `filter`) KEEPS THE ACCOUNT-WIDE
       * behaviour on purpose. Older native builds send `{}` and the web bell
       * that is live today sends `{}`; web also ships ahead of the API
       * (B8-F-401), so both directions of version skew have to keep a working
       * button. Narrowing `{}` to the personal workspace would silently turn an
       * old client's "Mark all read" into a partial read that leaves the badge
       * it is labelled against non-zero — a broken journey — while the
       * account-wide read only changes the caller's OWN attention state (no
       * data reach, reversible per item with "Mark unread"). New clients send
       * their scope; an old API ignores the unknown field (non-strict schema)
       * and answers with the old account-wide read, so the new contract is
       * safe against an older API too. The response echoes `workspaceId` (null
       * = account-wide) so a client can tell which read it got.
       */
      const body = z
        .object({
          filter: z.string().min(1).max(32).optional(),
          workspaceId: z.string().uuid().nullable().optional(),
        })
        .safeParse(req.body ?? {});
      if (
        !body.success &&
        body.error.issues.some((i) => i.path[0] === "workspaceId")
      ) {
        return reply.code(400).send({ message: "INBOX_SCOPE_INVALID" });
      }
      const rawFilter = body.success ? body.data.filter : undefined;
      const scopeWorkspaceId = body.success
        ? (body.data.workspaceId ?? null)
        : null;
      if (scopeWorkspaceId) {
        const accessible = await resolveAccessibleWorkspace({
          userId,
          workspaceId: scopeWorkspaceId,
        });
        if (!accessible) {
          return reply.code(403).send({ error: { code: "not_a_member" } });
        }
      }
      // Archived and snoozed are state views, not attention queues —
      // bulk-reading them is rejected explicitly. Both spellings of the
      // archive are named because the guard runs on the RAW body value,
      // before normalization: accepting `history` here while rejecting
      // `archived` would leave the old name as a way around the new rule.
      if (
        rawFilter &&
        (!INBOX_FILTER_KEYS.includes(rawFilter as InboxFilter) ||
          rawFilter === "history" ||
          rawFilter === "archived" ||
          rawFilter === "snoozed")
      ) {
        return reply.code(400).send({
          message: "INBOX_FILTER_INVALID",
          details: "filter must be a bulk-readable Operations Center filter.",
        });
      }
      const bulkFilter = rawFilter as InboxFilter | undefined;
      const agg = await buildInboxAggregation(userId, req.log);
      if (!agg.ok) {
        return reply.code(401).send({ message: "Unknown caller" });
      }
      const now = new Date();
      const nowMs = now.getTime();
      // EXACTLY the population the badge counts, optionally narrowed by one
      // validated filter. Bulk-read reaching a different set from the count is
      // how "Mark all as read" leaves a non-zero badge behind.
      const targets = agg.allItems.filter((it) => {
        if (!isUnreadForRecipient(it, nowMs)) return false;
        if (bulkFilter && !matchesFilter(it, bulkFilter, nowMs)) return false;
        if (!isInWorkspaceScope(it, scopeWorkspaceId)) return false;
        return true;
      });
      if (targets.length === 0) {
        return reply
          .code(200)
          .send({
            markedRead: 0,
            filter: bulkFilter ?? null,
            workspaceId: scopeWorkspaceId,
          });
      }
      const keys = targets.map((t) => t.itemKey);
      const collabIds = targets
        .filter((t) => t.category === "collaboration")
        .map((t) => t.itemKey.slice("collaboration:".length))
        .filter((id) => UUID_RE.test(id));
      const mentionIds = targets
        .filter((t) => t.category === "discussion_mention")
        .map((t) => t.itemKey.slice("discussion_mention:".length))
        .filter((id) => UUID_RE.test(id));
      const snapAvail = await snapshotsAvailable();
      await prisma.$transaction(async (tx) => {
        if (collabIds.length > 0) {
          // Canonical read owner for collaboration items is the collab row.
          await tx.collaborationTeamNotification.updateMany({
            where: { userId, id: { in: collabIds }, readAt: null },
            data: { readAt: now },
          });
        }
        if (mentionIds.length > 0) {
          // The Discussion tab's read state for the same @-mentions.
          await tx.discussionMention.updateMany({
            where: { mentionedUserId: userId, id: { in: mentionIds }, notifiedAtUtc: null },
            data: { notifiedAtUtc: now },
          });
        }
        await tx.inboxItemState.createMany({
          data: keys.map((k) => {
            const colon = k.indexOf(":");
            return {
              userId,
              itemKey: k,
              sourceType: colon > 0 ? k.slice(0, colon) : k,
              sourceId: colon > 0 ? k.slice(colon + 1).slice(0, 200) : null,
              readAt: now,
            };
          }),
          skipDuplicates: true,
        });
        // `readAt: null` — a row read concurrently (another device, between
        // the aggregation above and this write) keeps its own first read time.
        await tx.inboxItemState.updateMany({
          where: { userId, itemKey: { in: keys }, readAt: null },
          data: { readAt: now },
        });
        if (snapAvail) {
          await tx.operationsInboxSnapshot.updateMany({
            where: { userId, itemKey: { in: keys }, readAtUtc: null },
            data: { readAtUtc: now },
          });
        }
      });
      await invalidateOperationsSummary(userId);
      // PLATFORM — a bulk-read spans the caller's own inbox items across
      // however many workspaces they belong to; there is no single owning
      // Workspace to attribute the event to.
      await emitPlatformAudit({
        action: "inbox.bulk_mark_read",
        outcome: "success",
        sourceApp: "API",
        actorUserId: userId,
        resourceType: "user",
        resourceId: userId,
        correlationId: req.id ?? null,
        metadata: {
          markedRead: keys.length,
          appliedFilter: bulkFilter ?? null,
          workspaceId: scopeWorkspaceId,
        },
      }).catch(() => undefined);
      return reply
        .code(200)
        .send({
          markedRead: keys.length,
          filter: bulkFilter ?? null,
          workspaceId: scopeWorkspaceId,
        });
    },
  );

  // ---------------------------------------------------------------------
  // Phase IA-reliability — per-item mutation endpoints.
  //
  //   POST /v1/me/inbox/items/:itemKey/read
  //   POST /v1/me/inbox/items/:itemKey/unread
  //   POST /v1/me/inbox/items/:itemKey/dismiss
  //   POST /v1/me/inbox/items/:itemKey/snooze
  //
  // Each one validates the itemKey prefix against `INBOX_ITEM_KEY_PREFIXES`
  // (defense against enumeration / arbitrary writes), then upserts the
  // per-user InboxItemState row by the compound (userId, itemKey)
  // unique. Writes are idempotent — a repeated mark-read POST never
  // creates a duplicate row.
  //
  // Security model:
  //   * `userId = getAuthUserId(req)` is the authority. No request
  //     parameter, query string, or body field can substitute another
  //     user's id.
  //   * The endpoint never reads or returns OTHER users' state — the
  //     upsert key is always (caller, itemKey).
  //   * itemKey is constrained by `parseInboxItemKey()` to a known
  //     prefix + a benign right-hand pattern. Arbitrary keys 400.
  // ---------------------------------------------------------------------

  const itemKeyParamsSchema = z.object({
    itemKey: z.string().min(1).max(200),
  });

  const snoozeBodySchema = z.object({
    snoozedUntil: z.string().datetime(),
  });

  /**
   * Reject malformed item keys + extract the parsed source-type +
   * source-id pair (used to populate the audit-context columns on
   * the InboxItemState row). On reject, the caller's reply has
   * already been short-circuited with 400.
   */
  async function resolveItemKey(
    req: FastifyRequest,
    reply: Parameters<typeof requireAuth>[1],
  ): Promise<{ itemKey: string; sourceType: string; sourceId: string } | null> {
    const parsed = itemKeyParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      await reply.code(400).send({
        message: "INBOX_ITEM_KEY_INVALID",
        details: "itemKey path parameter is missing or longer than 200 chars.",
      });
      return null;
    }
    const { itemKey } = parsed.data;
    const decoded = parseInboxItemKey(itemKey);
    if (!decoded) {
      await reply.code(400).send({
        message: "INBOX_ITEM_KEY_INVALID",
        details:
          "itemKey must start with a known source-type prefix and contain only safe characters.",
      });
      return null;
    }
    // PRO-N1-15 — a key that names nothing the caller has seen (no state row,
    // no inbox snapshot row) may still be a live, not-yet-snapshotted item, so
    // it is not refused outright; but such NEW rows are bounded per user, so a
    // script can no longer create unlimited InboxItemState rows for keys that
    // name nothing.
    const userId = getAuthUserId(req);
    const known =
      (await prisma.inboxItemState.count({ where: { userId, itemKey } })) > 0 ||
      ((await snapshotsAvailable()) &&
        (await prisma.operationsInboxSnapshot.count({ where: { userId, itemKey } })) > 0);
    if (!known) {
      const bound = await enforceRateLimit({
        key: `inbox-item-state:new:${userId}`,
        bound: "global",
        max: 120,
        windowSec: 3600,
      });
      if (!bound.allowed) {
        reply.header("Retry-After", String(Math.max(1, Math.ceil((bound.resetAtMs - Date.now()) / 1000))));
        await reply.code(bound.store === "unavailable" ? 503 : 429).send({
          message: bound.store === "unavailable" ? "TEMPORARILY_UNAVAILABLE" : "INBOX_ITEM_STATE_RATE_LIMITED",
        });
        return null;
      }
    }
    return {
      itemKey,
      sourceType: decoded.sourceType,
      sourceId: decoded.sourceId ?? "",
    };
  }

  /**
   * Operations-Center completion — TRANSACTIONAL state mutation.
   *
   * CANONICAL READ-STATE OWNERSHIP: for `collaboration:*` items the
   * CollaborationTeamNotification ROW's `readAt` is the canonical read
   * state (the Team page reads/writes the same row); InboxItemState is a
   * derived mirror. Both records are written inside ONE database
   * transaction — read, unread, and dismiss all use this path — so
   * partial success is impossible: if either write fails the whole
   * mutation rolls back and neither store changes. The collab update is
   * scoped to `userId = caller`, so a crafted itemKey can never mutate
   * another user's notification, and the operation is idempotent
   * (repeated read/unread converges on the same state).
   *
   * The persistent history snapshot mirrors the state change in the same
   * transaction when the snapshot table exists. The per-user summary
   * cache is invalidated after commit so the bell reconciles.
   */
  async function applyStateMutation(
    userId: string,
    parsed: { itemKey: string; sourceType: string; sourceId: string },
    delta: {
      readAt?: Date | null;
      dismissedAt?: Date | null;
      snoozedUntil?: Date | null;
    },
  ) {
    const isCollab =
      parsed.sourceType === "collaboration" && UUID_RE.test(parsed.sourceId);
    // A mention's own `notifiedAtUtc` is the Discussion tab's read state. It is
    // kept in step here so the two surfaces cannot disagree about whether the
    // same @-mention has been read — see the mention source in the aggregation.
    const isMention =
      parsed.sourceType === "discussion_mention" && UUID_RE.test(parsed.sourceId);
    const snapAvail = await snapshotsAvailable();
    const row = await prisma.$transaction(async (tx) => {
      /*
       * READ IS STAMPED ONCE.
       *
       * Reading an already-read notification — a second device, a double tap,
       * an Open after a Mark read — used to overwrite `readAt` with the later
       * instant, so "when did I read this?" drifted every time it was asked.
       * A read keeps the FIRST read time; only `unread` clears it.
       */
      if (delta.readAt instanceof Date) {
        const existing = await tx.inboxItemState.findUnique({
          where: { userId_itemKey: { userId, itemKey: parsed.itemKey } },
          select: { readAt: true },
        });
        if (existing?.readAt) delta = { ...delta, readAt: existing.readAt };
      }
      if (isCollab && "readAt" in delta) {
        await tx.collaborationTeamNotification.updateMany({
          // A read never re-stamps a row the Team page already read.
          where: {
            id: parsed.sourceId,
            userId,
            ...(delta.readAt ? { readAt: null } : {}),
          },
          data: { readAt: delta.readAt ?? null },
        });
      }
      if (isMention && "readAt" in delta) {
        // Scoped to the caller as the MENTIONED user: a crafted key naming
        // somebody else's mention updates nothing.
        await tx.discussionMention.updateMany({
          where: {
            id: parsed.sourceId,
            mentionedUserId: userId,
            ...(delta.readAt ? { notifiedAtUtc: null } : {}),
          },
          data: { notifiedAtUtc: delta.readAt ?? null },
        });
      }
      const stateRow = await tx.inboxItemState.upsert({
        where: { userId_itemKey: { userId, itemKey: parsed.itemKey } },
        create: {
          userId,
          itemKey: parsed.itemKey,
          sourceType: parsed.sourceType,
          sourceId: parsed.sourceId || null,
          readAt: delta.readAt ?? null,
          dismissedAt: delta.dismissedAt ?? null,
          snoozedUntil: delta.snoozedUntil ?? null,
        },
        update: delta,
        select: {
          itemKey: true,
          readAt: true,
          dismissedAt: true,
          snoozedUntil: true,
          updatedAt: true,
        },
      });
      if (snapAvail) {
        await tx.operationsInboxSnapshot.updateMany({
          where: { userId, itemKey: parsed.itemKey },
          data: {
            ...("readAt" in delta ? { readAtUtc: delta.readAt ?? null } : {}),
            ...("dismissedAt" in delta
              ? { dismissedAtUtc: delta.dismissedAt ?? null }
              : {}),
            ...("snoozedUntil" in delta
              ? { snoozedUntilUtc: delta.snoozedUntil ?? null }
              : {}),
          },
        });
      }
      return stateRow;
    });
    await invalidateOperationsSummary(userId);
    return row;
  }
  // ==========================================================================
  // PERSONAL ATTENTION MUTATIONS (Attention Architecture, Phase 1.1).
  //
  // Every one of these writes PER-USER state and nothing else. None of them
  // can reach `OperationalIncident`, and there is no code path from this
  // section to a shared status — see `personal-attention-state.ts` for why
  // that separation is load-bearing rather than stylistic.
  //
  // NAMES. The product now says ARCHIVE and REMIND ME LATER. The persisted
  // columns keep their historical names (`dismissedAt`, `snoozedUntil`) so
  // every existing row stays interpretable exactly as it was written, and the
  // legacy URLs keep working — `/dismiss` and `/snooze` resolve through
  // `LEGACY_ACTION_ALIASES` into the SAME handler as their canonical name, so
  // the two names cannot acquire two behaviours.
  // ==========================================================================

  /**
   * ONE response shape for every personal mutation.
   *
   * It carries the legacy trio (shipped clients read `isRead` / `dismissedAt`
   * / `snoozedUntil`) AND the canonical `attention` object, both derived from
   * the same row by the same function the aggregation uses. A mutation
   * response that disagreed with the next list read is exactly the class of
   * bug the unread-badge suite was written for.
   */
  function personalStateResponse(row: {
    itemKey: string;
    readAt: Date | null;
    dismissedAt: Date | null;
    snoozedUntil: Date | null;
  }) {
    const attention = derivePersonalAttentionState(row, new Date());
    return {
      itemKey: row.itemKey,
      isRead: attention.readState === "READ",
      readAt: row.readAt ? row.readAt.toISOString() : null,
      dismissedAt: row.dismissedAt ? row.dismissedAt.toISOString() : null,
      snoozedUntil: attention.remindAt,
      attention,
    };
  }

  app.post(
    "/v1/me/inbox/items/:itemKey/read",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const parsed = await resolveItemKey(req, reply);
      if (!parsed) return;
      const row = await applyStateMutation(userId, parsed, { readAt: new Date() });
      return reply.code(200).send(personalStateResponse(row));
    },
  );

  app.post(
    "/v1/me/inbox/items/:itemKey/unread",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const parsed = await resolveItemKey(req, reply);
      if (!parsed) return;
      const row = await applyStateMutation(userId, parsed, { readAt: null });
      return reply.code(200).send(personalStateResponse(row));
    },
  );

  /**
   * ARCHIVE — file this notification out of my active feed.
   *
   * What it is NOT: a decision that the underlying work is done, a signal to
   * anybody else, or an input to any shared status. If a second admin is
   * looking at the same unresolved condition, this call changes nothing they
   * can see. `attention-arch-two-admin-invariant.test.ts` holds that line.
   */
  const archiveHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const userId = getAuthUserId(req);
    const parsed = await resolveItemKey(req, reply);
    if (!parsed) return;
    const row = await applyStateMutation(userId, parsed, {
      dismissedAt: new Date(),
      // Archiving implicitly marks the item read — we'd rather be strict
      // about read-state than have an "archived but unread" ghost polluting
      // unread counters. For collaboration items the canonical row's readAt
      // updates in the same transaction.
      readAt: new Date(),
    });
    return reply.code(200).send(personalStateResponse(row));
  };

  /** UNARCHIVE — put it back in my active feed. Equally personal. */
  const unarchiveHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const userId = getAuthUserId(req);
    const parsed = await resolveItemKey(req, reply);
    if (!parsed) return;
    const row = await applyStateMutation(userId, parsed, { dismissedAt: null });
    return reply.code(200).send(personalStateResponse(row));
  };

  /** REMIND ME LATER — defer it until a time I choose. */
  const remindHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const userId = getAuthUserId(req);
    const parsed = await resolveItemKey(req, reply);
    if (!parsed) return;
    // `remindAt` is the canonical body field; `snoozedUntil` is accepted for
    // shipped clients. Exactly one implementation reads whichever arrived.
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const bodyResult = snoozeBodySchema.safeParse({
      snoozedUntil: raw.remindAt ?? raw.snoozedUntil,
    });
    if (!bodyResult.success) {
      return reply.code(400).send({
        message: "SNOOZE_PAYLOAD_INVALID",
        details:
          "Body must include `remindAt` (or legacy `snoozedUntil`) as an ISO-8601 datetime.",
      });
    }
    const snoozedUntil = new Date(bodyResult.data.snoozedUntil);
    // Defensive bounds — the reminder must be in the future and no farther
    // than one year out. A past reminder is pointless; forever is archive.
    const now = new Date();
    const maxSnooze = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    if (snoozedUntil.getTime() <= now.getTime()) {
      return reply.code(400).send({
        message: "SNOOZE_PAYLOAD_INVALID",
        details: "remindAt must be in the future.",
      });
    }
    if (snoozedUntil.getTime() > maxSnooze.getTime()) {
      return reply.code(400).send({
        message: "SNOOZE_PAYLOAD_INVALID",
        details: "remindAt cannot be more than 365 days out.",
      });
    }
    const row = await applyStateMutation(userId, parsed, { snoozedUntil });
    return reply.code(200).send(personalStateResponse(row));
  };

  // CANONICAL names.
  app.post("/v1/me/inbox/items/:itemKey/archive", { preHandler: requireAuthAndLegal }, archiveHandler);
  app.post("/v1/me/inbox/items/:itemKey/unarchive", { preHandler: requireAuthAndLegal }, unarchiveHandler);
  app.post("/v1/me/inbox/items/:itemKey/remind", { preHandler: requireAuthAndLegal }, remindHandler);

  // BACKWARD-COMPATIBLE aliases for shipped clients.
  //
  // Registered as LITERAL paths, not built from the alias table. Every route
  // in this service must be statically resolvable — the capability analyzer
  // walks the source to produce the canonical route inventory, and a path
  // assembled from a template literal is a route that inventory cannot see.
  // An unlisted route is an unaudited route, which is a worse trade than the
  // small duplication of writing three URLs out.
  //
  // The duplication is bounded by pointing at the SAME handler constant, so
  // there is still exactly one implementation behind each pair of names, and
  // by the assertion below, which fails at boot if the alias table and these
  // registrations ever disagree about which legacy names exist.
  app.post("/v1/me/inbox/items/:itemKey/dismiss", { preHandler: requireAuthAndLegal }, archiveHandler);
  app.post("/v1/me/inbox/items/:itemKey/undismiss", { preHandler: requireAuthAndLegal }, unarchiveHandler);
  app.post("/v1/me/inbox/items/:itemKey/snooze", { preHandler: requireAuthAndLegal }, remindHandler);

  // The alias table is the DOCUMENTED list of legacy names. These are the
  // REGISTERED ones. They must be the same set: a name added to the table
  // without a registration is a route the product promises and does not
  // serve, and a registration missing from the table is an undocumented
  // legacy surface nobody will remember to retire.
  const REGISTERED_LEGACY_ALIASES = ["dismiss", "undismiss", "snooze"] as const;
  const canonicalTargets: Record<string, PersonalAttentionAction> = {
    dismiss: "archive",
    undismiss: "unarchive",
    snooze: "remind",
  };
  for (const legacyName of Object.keys(LEGACY_ACTION_ALIASES)) {
    if (!REGISTERED_LEGACY_ALIASES.includes(legacyName as never)) {
      throw new Error(
        `me-inbox: LEGACY_ACTION_ALIASES declares "${legacyName}" but no route registers it.`,
      );
    }
    if (canonicalTargets[legacyName] !== LEGACY_ACTION_ALIASES[legacyName]) {
      throw new Error(
        `me-inbox: legacy alias "${legacyName}" is registered against the wrong canonical action.`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Governance-notification kind → operator-readable copy.
//
// Every kind in `GovernanceNotificationKind` is mapped here. If a new
// kind is added to the schema without a mapping, we fall back to a
// generic readable label — but the test suite asserts every known
// kind has a mapping so the fallback path is a regression signal.
// ---------------------------------------------------------------------------
/**
 * An incident item's message params: the condition's code and params (so the
 * summary is said in the reader's language), its stored summary as the
 * verbatim fallback, and the acknowledgement / occurrence facts.
 */
function incidentMessageParams(
  inc: Parameters<typeof conditionMessageFor>[0] & { status: string; occurrenceCount: number; safeSummary: string },
  team: string | null,
): NotificationMessageParams {
  const condition = conditionMessageFor(inc);
  return {
    team,
    acknowledged: inc.status === "ACKNOWLEDGED" ? 1 : 0,
    occurrences: inc.occurrenceCount,
    conditionCode: condition?.code ?? null,
    conditionParams: condition ? JSON.stringify(condition.params) : null,
    summary: inc.safeSummary,
  };
}

function governanceKindTitle(kind: string): string {
  switch (kind) {
    case "DESTRUCTION_PENDING":
      return "Evidence destruction pending review";
    case "DESTRUCTION_APPROVED":
      return "Evidence destruction approved";
    case "DESTRUCTION_EXECUTED":
      return "Evidence destruction executed";
    case "DESTRUCTION_BLOCKED":
      return "Evidence destruction blocked";
    case "LEGAL_HOLD_PLACED":
      return "Legal hold placed";
    case "LEGAL_HOLD_RELEASED":
      return "Legal hold released";
    case "RETENTION_CONFLICT":
      return "Retention policy conflict";
    case "RETENTION_EXTENSION_APPLIED":
      return "Retention extension applied";
    case "LIFECYCLE_DRIFT":
      return "Evidence lifecycle drift";
    case "IMMUTABLE_RECONCILIATION_FAILURE":
      return "Object-lock reconciliation failure";
    case "GOVERNANCE_INCIDENT_RAISED":
      return "Governance incident raised";
    case "EXPORT_BLOCKED":
      return "Export blocked by governance";
    default:
      return `Governance event: ${kind.toLowerCase().replace(/_/g, " ")}`;
  }
}

function governanceKindBody(kind: string, occurrenceCount: number): string {
  const occBlurb =
    occurrenceCount > 1 ? ` Seen ${occurrenceCount} times.` : "";
  switch (kind) {
    case "DESTRUCTION_PENDING":
      return `An evidence item is awaiting destruction review.${occBlurb}`;
    case "LEGAL_HOLD_PLACED":
      return `A legal hold has been placed on evidence in this workspace.${occBlurb}`;
    case "RETENTION_CONFLICT":
      return `A retention policy conflict needs governance review.${occBlurb}`;
    case "IMMUTABLE_RECONCILIATION_FAILURE":
      return `Object-lock reconciliation failed for evidence in this workspace.${occBlurb}`;
    case "EXPORT_BLOCKED":
      return `An evidence export was blocked by governance policy.${occBlurb}`;
    default:
      return `A governance event requires acknowledgement.${occBlurb}`;
  }
}

function governanceKindHref(kind: string): string {
  switch (kind) {
    case "DESTRUCTION_PENDING":
    case "DESTRUCTION_APPROVED":
    case "DESTRUCTION_EXECUTED":
    case "DESTRUCTION_BLOCKED":
      return "/governance/destruction";
    case "LEGAL_HOLD_PLACED":
    case "LEGAL_HOLD_RELEASED":
      return "/governance/lifecycle";
    case "RETENTION_CONFLICT":
    case "RETENTION_EXTENSION_APPLIED":
      return "/governance/retention";
    case "EXPORT_BLOCKED":
      return "/governance";
    default:
      return "/governance";
  }
}

// ---------------------------------------------------------------------------
// Phase IA-cleanup — operator-readable labels for the new categories.
//
// Escalation reasons are validated by the service layer against a fixed
// catalog (`REVIEW_ESCALATION_REASONS` in the shared package). We render
// the common ones as short human strings; unknown reasons fall through
// to a normalized snake-case-to-readable transform so the inbox never
// shows a raw enum.
// ---------------------------------------------------------------------------
function humanizeEscalationReason(reason: string): string {
  switch (reason) {
    case "SLA_BREACH":
    case "SLA_NEAR_BREACH":
      return "SLA breach";
    case "REVIEWER_INACTIVITY":
      return "Reviewer inactivity";
    case "QUEUE_BACKLOG":
      return "Queue backlog";
    case "CONFLICT_DETECTED":
      return "Reviewer conflict";
    case "MANUAL_ESCALATION":
      return "Manual escalation";
    case "QC_FAILURE":
      return "QC failure";
    default:
      return reason
        .toLowerCase()
        .replace(/_/g, " ")
        .replace(/^./, (c) => c.toUpperCase());
  }
}

// Bounded list of high-severity SecurityEvent eventType strings the
// platform emits today. Unknown types fall through to the normalized
// snake-case-to-readable transform — never raw, never invented.
// ---------------------------------------------------------------------------
// Phase IA-enterprise — OTS failure-reason humanizer. The OTS pipeline
// writes a small set of machine-readable codes (with at least
// "OTS_GLOBAL_BUDGET_EXHAUSTED" being terminal) plus the normalized
// stderr from the OpenTimestamps binary. We map known codes to a
// 1-sentence operator explanation and pass through unknown codes
// truncated. We never invent a failure mode the code didn't emit.
// ---------------------------------------------------------------------------
function humanizeOtsFailureReason(code: OtsFailureCode): string {
  // ET-OTS-04 — one label per bounded code; stored text never reaches a member.
  if (code === "OTS_GLOBAL_BUDGET_EXHAUSTED") {
    return `${(OTS_FAILURE_LABELS[code] ?? OTS_FAILURE_LABELS.OTS_PROCESSING_FAILED)} No further attempts will be made.`;
  }
  return (OTS_FAILURE_LABELS[code] ?? OTS_FAILURE_LABELS.OTS_PROCESSING_FAILED);
}

// ---------------------------------------------------------------------------
// NO RAW ENUM IN NOTIFICATION COPY.
//
// Every value below used to be interpolated verbatim — "as ORG_MEMBER",
// "Status: IN_PROGRESS", "Review kind: STALE_ACCESS", "EVIDENCE_REQUEST to …",
// "Role: lead". Each known value has a reviewed phrase; an unknown future value
// falls through `readableCode`, so a new enum member degrades to words, never
// to the identifier.
// ---------------------------------------------------------------------------
function readableCode(code: string): string {
  return code
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
}

function humanizeOrganizationRole(role: string): string {
  switch (role) {
    case "ORG_OWNER":
      return "an owner";
    case "ORG_ADMIN":
      return "an administrator";
    case "ORG_SECURITY_ADMIN":
      return "a security administrator";
    case "ORG_BILLING_ADMIN":
      return "a billing administrator";
    case "ORG_AUDITOR":
      return "an auditor";
    case "ORG_MEMBER":
      return "a member";
    default:
      return `a ${readableCode(role.replace(/^ORG_/, "")).toLowerCase()}`;
  }
}

function humanizeThreadStatus(status: string): string {
  switch (status) {
    case "OPEN":
      return "Open";
    case "IN_PROGRESS":
      return "In progress";
    case "RESOLVED":
      return "Resolved";
    case "CLOSED":
      return "Closed";
    default:
      return readableCode(status);
  }
}

function humanizeAccessReviewKind(kind: string): string {
  switch (kind) {
    case "PERIODIC_MEMBER_REVIEW":
      return "Periodic member review";
    case "STALE_ACCESS":
      return "Stale access review";
    case "UNUSED_SERVICE_ACCOUNT":
      return "Unused service account review";
    case "EXPIRING_TEMPORARY_ACCESS":
      return "Expiring temporary access review";
    case "SUSPICIOUS_ACCESS_PATTERN":
      return "Suspicious access review";
    case "EMERGENCY_REVOCATION_FOLLOWUP":
      return "Emergency revocation follow-up";
    default:
      return readableCode(kind);
  }
}

function humanizeCommunicationChannel(channel: string): string {
  switch (channel) {
    case "SMS":
      return "SMS";
    case "WHATSAPP":
      return "WhatsApp";
    case "EMAIL":
      return "email";
    case "SYSTEM":
      return "system";
    default:
      return readableCode(channel).toLowerCase();
  }
}

function humanizeCommunicationPurpose(purpose: string): string {
  switch (purpose) {
    case "OTP":
      return "A verification code";
    case "EVIDENCE_REQUEST":
      return "An evidence request";
    case "INTAKE_LINK":
      return "An intake link";
    case "REVIEW_ESCALATION":
      return "A review escalation";
    case "REVIEW_REMINDER":
      return "A review reminder";
    case "CONTRIBUTOR_CLARIFICATION":
      return "A clarification request";
    case "COLLABORATION_MENTION":
      return "A mention notice";
    case "GOVERNANCE_ALERT":
      return "A governance alert";
    case "SECURITY_ALERT":
      return "A security alert";
    case "PREFERENCE_UPDATE":
      return "A preference update";
    default:
      return "A message";
  }
}

function humanizeCaseAssignmentRole(role: string): string {
  switch (role) {
    case "OWNER":
      return "owner";
    case "INVESTIGATOR":
      return "investigator";
    case "REVIEWER":
      return "reviewer";
    case "GOVERNANCE":
      return "governance";
    case "OBSERVER":
      return "observer";
    default:
      return readableCode(role).toLowerCase();
  }
}

/** B7A-F-006 — where the withdrawn-key notice lands (null = not one of ours). */
function signingKeyNoticeTarget(details: unknown): string | null {
  const d = details && typeof details === "object" ? (details as Record<string, unknown>) : {};
  if (typeof d.evidenceId === "string" && /^[0-9a-f-]{36}$/i.test(d.evidenceId)) {
    return `/evidence/${encodeURIComponent(d.evidenceId)}`;
  }
  if (typeof d.certificateId === "string") return "/governance/destruction";
  return null;
}

function humanizeSecurityEventType(eventType: string): string {
  switch (eventType) {
    case "signing_key_compromise_notice":
      return "A signing key used for your output was withdrawn";
    case "step_up_failed":
    case "step_up_required":
      return "Step-up verification required";
    case "mfa_recovery_requested":
      return "MFA recovery requested";
    case "session_quarantined":
      return "Session quarantined";
    case "session_revoked_self":
      return "Session revoked";
    case "device_revoked":
      return "Trusted device revoked";
    case "password_changed":
      return "Password changed";
    case "anomalous_login":
      return "Anomalous login detected";
    default:
      return eventType
        .toLowerCase()
        .replace(/_/g, " ")
        .replace(/^./, (c) => c.toUpperCase());
  }
}
