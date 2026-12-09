/**
 * PROOVRA Platform Admin (item J) — Global PLATFORM Timeline service.
 *
 * READ-ONLY chronological aggregation over EXISTING platform-operational
 * models. This service adds NO writers and mutates NO state. It merges a
 * bounded, recency-ordered feed from five platform-operational sources into a
 * single normalised shape:
 *
 *   - AdminAuditLog          — privileged admin actions (role/token/key changes)
 *   - OrganizationAuditEvent — org-level lifecycle events (cross-tenant)
 *   - SecurityEvent          — suspicious logins / MFA / SSO / SCIM failures
 *   - OperationalIncident    — platform incidents (open/ack/resolved)
 *   - AnalyticsEvent         — a SELECTED, bounded set of billing/team event
 *                              types only (billing_payment_failed,
 *                              team_plan_activated, ...). NOT a general
 *                              analytics firehose.
 *
 * SEPARATION CONTRACT (the reason this file exists):
 *   This is the PLATFORM operational timeline. It is DELIBERATELY separate
 *   from evidence custody chains. It does NOT read Evidence, custody events,
 *   verification chains, or any per-item custody ledger. Do not add such a
 *   source here — custody timelines live in the evidence surfaces.
 *
 * HONESTY / SAFETY CONTRACT (mirrors admin-security.routes.ts):
 *   - NO secrets, NO raw tokens, NO raw IP addresses, NO hashed IPs.
 *     SecurityEvent.ipAddressHash / userAgent / details are NOT selected.
 *     AdminAuditLog.ipAddress / userAgent / metadata / hash are NOT selected.
 *   - Only bounded, operator-safe columns are surfaced. Every row is a REAL
 *     row; nothing is fabricated.
 */

import type { Prisma } from "@prisma/client";

import { prisma } from "../../db.js";
import { decodeSignInTimelineCursor, encodeSignInTimelineCursor } from "./sign-in-timeline-cursor.js";
import { interactiveSignInSessionWhere } from "../identity/sign-in-activity.js";
import {
  nonSystemSecurityEventWhere,
  presentSecurityEventActor,
  systemSecurityEventWhere,
} from "../security/security-event-attribution.js";
import { resolveAccountIdentities } from "./account-identity.js";

// The four operator-facing severity buckets. Mirrors the vocabulary used by
// admin-security.routes.ts so the platform surfaces agree.
export type TimelineSeverity = "critical" | "high" | "medium" | "low";

export type TimelineSource =
  | "admin_audit"
  | "organization_audit"
  | "security_event"
  | "operational_incident"
  | "analytics_event"
  // PRA-A-10 / PRA-D-08 — customer sign-ins, from the session inventory.
  | "sign_in";

export const TIMELINE_SOURCES: readonly TimelineSource[] = [
  "admin_audit",
  "organization_audit",
  "security_event",
  "operational_incident",
  "analytics_event",
  "sign_in",
];

export type TimelineEntry = {
  /** Stable source-row identity for continuation and client deduplication. */
  id?: string;
  /** ISO-8601 UTC timestamp of the event. */
  at: string;
  source: TimelineSource;
  /** Best-effort actor id (user id / org id). May be null. No email/PII. */
  actor: string | null;
  /**
   * PHASE 5 §6 — WHAT THE ACTOR ID COULD NOT SAY.
   *
   * The timeline rendered `actor` alone, which is a UUID for a human action
   * and null for everything else — so an operator scanning a feed of five
   * merged sources could not tell a person from a job, and had nothing to
   * read where a name belongs.
   *
   * `actorType` and `actorDisplay` come from the audit row's own identity
   * columns where the source has them. Where a source genuinely has no actor
   * — an operational incident is raised by the system, not by a person — they
   * are null and the client renders the honest fallback rather than a
   * plausible-looking guess.
   */
  actorType: string | null;
  actorDisplay: string | null;
  /** The canonical outcome, so a refusal never reads like a success. */
  outcome: string | null;
  /** The transition, where the source records one. */
  previousState: string | null;
  resultingState: string | null;
  /** Canonical event-type / action string. */
  eventType: string;
  severity: TimelineSeverity;
  organizationId: string | null;
  /** Short operator-safe label describing the target. May be null. */
  targetLabel: string | null;
  /** In-app deep link for the operator, when one is derivable. */
  href: string | null;
  /**
   * PRA-A-09 — the account the event is ABOUT, kept apart from the actor
   * (an administrator revoking someone else's session has two people). Its
   * address is shown only for a live registered account.
   */
  subject?: { userId: string; email: string | null; href: string | null } | null;
  /** PRA-A-09 — written by a system process (a sweep, a heartbeat, a job). */
  system?: boolean;
};

// Selected billing/team AnalyticsEvent types that belong on the platform
// operational timeline. This is an ALLOW-LIST — no other analytics event
// type is surfaced, so the timeline never becomes a product-analytics dump.
export const TIMELINE_ANALYTICS_EVENT_TYPES = [
  "billing_payment_failed",
  "billing_payment_succeeded",
  "team_plan_activated",
  "team_plan_downgraded",
  "subscription_canceled",
  "subscription_past_due",
] as const;

const ANALYTICS_TYPES: readonly string[] = TIMELINE_ANALYTICS_EVENT_TYPES;

function normaliseSeverity(
  raw: string | null | undefined,
): TimelineSeverity {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "critical") return "critical";
  if (v === "high") return "high";
  if (v === "medium" || v === "warning" || v === "warn") return "medium";
  return "low";
}

export type TimelineFilters = {
  source?: TimelineSource | null;
  severity?: TimelineSeverity | null;
  organizationId?: string | null;
  limit?: number | null;
  /** Sign-ins use timestamp + session ID; other sources accept legacy ISO cursors. */
  cursor?: string | null;
  /**
   * PRA-D-08 — include security events written by system processes
   * (heartbeats, sweeps). Default false: they are hidden, COUNTED and offered
   * back; nothing is deleted.
   */
  includeSystem?: boolean | null;
};

export type TimelineResult = {
  items: TimelineEntry[];
  /** Cursor for the next (older) page, or null when the page is the tail. */
  nextCursor: string | null;
  filters: {
    source: TimelineSource | null;
    severity: TimelineSeverity | null;
    organizationId: string | null;
    includeSystem: boolean;
  };
  /**
   * PRA-D-08 — system-written security events left out of THIS page: the
   * ones recorded in the span the page covers (from the cursor, or now, back
   * to its oldest entry; to the beginning on the last page). Null when they
   * were included, or the security-event source is not in view.
   */
  hiddenSystemEvents: number | null;
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * Build the merged, bounded, recency-ordered PLATFORM timeline.
 *
 * We over-fetch each source by `limit` (bounded), normalise, merge, sort by
 * `at` DESC, then slice to `limit`. Each source reads one lookahead row.
 * Sign-ins continue by (issuedAtUtc, id), both descending; legacy cursors
 * for other sources continue by timestamp.
 */
export async function buildPlatformTimeline(
  filters: TimelineFilters = {},
): Promise<TimelineResult> {
  const limit = Math.min(
    Math.max(filters.limit ?? DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  );
  const source = filters.source ?? null;
  const severity = filters.severity ?? null;
  const organizationId = filters.organizationId ?? null;

  const signInCursor = filters.cursor ? decodeSignInTimelineCursor(filters.cursor) : null;
  let cursorDate: Date | null = null;
  if (filters.cursor) {
    const d = new Date(signInCursor?.at ?? filters.cursor);
    if (!Number.isNaN(d.getTime())) cursorDate = d;
  }
  const beforeClause = cursorDate ? { lt: cursorDate } : undefined;

  const wants = (s: TimelineSource) => source === null || source === s;

  const entries: TimelineEntry[] = [];

  // ---------------------------------------------------------------------------
  // AdminAuditLog — privileged admin actions.
  // NOTE: ipAddress / userAgent / metadata / hash are DELIBERATELY not selected.
  // ---------------------------------------------------------------------------
  const adminAuditRows =
    wants("admin_audit") && organizationId === null
      ? await prisma.adminAuditLog.findMany({
          where: {
            ...(beforeClause ? { createdAt: beforeClause } : {}),
          },
          orderBy: [{ createdAt: "desc" }],
          take: limit + 1,
          select: {
            id: true,
            action: true,
            category: true,
            severity: true,
            outcome: true,
            source: true,
            resourceType: true,
            resourceId: true,
            userId: true,
            createdAt: true,
            // PHASE 5 — the identity contract the audit row already carries.
            actorType: true,
            actorDisplay: true,
            targetDisplay: true,
            previousState: true,
            resultingState: true,
          },
        })
      : [];

  for (const r of adminAuditRows) {
    entries.push({
      id: r.id,
      at: r.createdAt.toISOString(),
      source: "admin_audit",
      actor: r.userId ?? null,
      // A pre-contract row stores NULL; the reader presents that as
      // UNKNOWN_LEGACY rather than guessing who acted.
      actorType: r.actorType ?? "UNKNOWN_LEGACY",
      actorDisplay: r.actorDisplay ?? null,
      outcome: r.outcome ?? null,
      previousState: r.previousState ?? null,
      resultingState: r.resultingState ?? null,
      eventType: r.action,
      severity: normaliseSeverity(r.severity),
      organizationId: null,
      targetLabel:
        r.targetDisplay ??
        (r.resourceType
          ? `${r.resourceType}${r.resourceId ? ` · ${r.resourceId}` : ""}`
          : r.category ?? null),
      href: "/admin/audit",
    });
  }

  // ---------------------------------------------------------------------------
  // OrganizationAuditEvent — org-level lifecycle (cross-tenant).
  // ---------------------------------------------------------------------------
  const orgAuditRows = wants("organization_audit")
    ? await prisma.organizationAuditEvent.findMany({
        where: {
          ...(organizationId ? { organizationId } : {}),
          ...(beforeClause ? { createdAt: beforeClause } : {}),
        },
        orderBy: [{ createdAt: "desc" }],
        take: limit + 1,
        select: {
          id: true,
          organizationId: true,
          actorUserId: true,
          eventType: true,
          targetType: true,
          targetId: true,
          createdAt: true,
          // NOTE: metadata is DELIBERATELY not selected (free-form JSON).
        },
      })
    : [];

  for (const r of orgAuditRows) {
    entries.push({
      id: r.id,
      at: r.createdAt.toISOString(),
      source: "organization_audit",
      // An organization audit row records a human actor and no transition.
      actorType: r.actorUserId ? "HUMAN" : "UNKNOWN_LEGACY",
      actorDisplay: null,
      outcome: null,
      previousState: null,
      resultingState: null,
      actor: r.actorUserId ?? null,
      eventType: r.eventType,
      // Org lifecycle events have no severity column; treat as low by default.
      severity: "low",
      organizationId: r.organizationId,
      targetLabel: r.targetType
        ? `${r.targetType}${r.targetId ? ` · ${r.targetId}` : ""}`
        : null,
      /*
       * PHASE 5 §7 — THIS LINK POINTED AT A ROUTE THAT DOES NOT EXIST.
       *
       * `/admin/organizations/:id` has never been a page in this app. The
       * customer detail surface is `/admin/customers/:id`, and every
       * organization-audit row on the platform timeline offered an operator a
       * link that could only 404 — on the feed they open during an incident,
       * following a lead.
       *
       * Pinned by `phase5-deep-links.test.ts`, which resolves every href this
       * service can emit against the real route tree, so a link cannot be
       * added again without a page behind it.
       */
      href: `/admin/customers/${encodeURIComponent(r.organizationId)}`,
    });
  }

  // ---------------------------------------------------------------------------
  // SecurityEvent — suspicious logins / MFA / SSO / SCIM failures.
  // NOTE: ipAddressHash / userAgent / details are DELIBERATELY not selected.
  // SecurityEvent has no organizationId column (workspace-scoped via teamId),
  // so when an organizationId filter is active it is excluded.
  // ---------------------------------------------------------------------------
  const includeSystem = filters.includeSystem === true;
  const securityInView = wants("security_event") && organizationId === null;
  const securityRows = securityInView
    ? await prisma.securityEvent.findMany({
        where: {
          AND: [
            ...(beforeClause ? [{ createdAt: beforeClause }] : []),
            // PRA-D-08 — system heartbeats and sweeps are hidden by default.
            ...(includeSystem ? [] : [nonSystemSecurityEventWhere()]),
          ],
        },
        orderBy: [{ createdAt: "desc" }],
        take: limit + 1,
        select: {
          id: true,
          eventType: true,
          severity: true,
          teamId: true,
          createdAt: true,
          // PRA-A-09 — attribution as recorded; never the legacy userId
          // (one worker stores a digest RECIPIENT there).
          actorKind: true,
          actorUserId: true,
          subjectUserId: true,
          producer: true,
        },
      })
    : [];

  // Sign-ins (PRA-A-10): interactive session-inventory rows only. Extension
  // and adopted-legacy sessions are not sign-ins (sign-in-activity.ts).
  const signInRows =
    wants("sign_in") && organizationId === null
      ? await prisma.authenticatedSession.findMany({
          where: {
            AND: [
              interactiveSignInSessionWhere(),
              ...(signInCursor ? [{ OR: [
                { issuedAtUtc: { lt: new Date(signInCursor.at) } },
                { issuedAtUtc: new Date(signInCursor.at), id: { lt: signInCursor.id } },
              ] }] : beforeClause ? [{ issuedAtUtc: beforeClause }] : []),
            ],
          },
          orderBy: [{ issuedAtUtc: "desc" }, { id: "desc" }],
          take: limit + 1,
          select: { id: true, userId: true, issuedAtUtc: true, authMethod: true, countryCode: true },
        })
      : [];

  // One batched read for every person on the page (no per-row lookup).
  const identities = await resolveAccountIdentities([
    ...securityRows.flatMap((r) => [r.actorUserId, r.subjectUserId]),
    ...signInRows.map((r) => r.userId),
  ]);
  const subjectOf = (id: string | null) => {
    if (!id) return null;
    const who = identities.get(id);
    return { userId: id, email: who?.email ?? null, href: who?.href ?? null };
  };

  for (const r of signInRows) {
    const who = identities.get(r.userId);
    entries.push({
      id: r.id,
      at: r.issuedAtUtc.toISOString(),
      source: "sign_in",
      actorType: "HUMAN",
      actorDisplay: who?.email ?? (who?.kind === "GUEST" ? "Guest identity (not an account)" : null),
      outcome: "success",
      previousState: null,
      resultingState: null,
      actor: r.userId,
      eventType: "interactive_sign_in",
      severity: "low",
      organizationId: null,
      targetLabel: `Method: ${r.authMethod ? signInMethodLabel(r.authMethod) : "not recorded"}${r.countryCode ? ` · ${r.countryCode}` : ""}`,
      href: who?.href ?? null,
      subject: subjectOf(r.userId),
      system: false,
    });
  }

  for (const r of securityRows) {
    const presented = presentSecurityEventActor(r);
    const actorWho = presented.actorUserId ? identities.get(presented.actorUserId) : undefined;
    entries.push({
      id: r.id,
      at: r.createdAt.toISOString(),
      source: "security_event",
      // PRA-A-09 — a person only when the request's verified principal wrote
      // it; "System (producer)" for a sweep or job; "Unknown (not recorded)"
      // for a row written before attribution was recorded.
      actorType: presented.actorType,
      actorDisplay: presented.actorDisplay ?? actorWho?.email ?? null,
      outcome: null,
      previousState: null,
      resultingState: null,
      actor: presented.actorUserId,
      subject: subjectOf(r.subjectUserId),
      system: presented.isSystem,
      eventType: r.eventType,
      severity: normaliseSeverity(r.severity),
      organizationId: null,
      targetLabel: r.teamId ? `workspace · ${r.teamId}` : null,
      // The platform's security-event feed; /admin/security was one
      // workspace's page and has moved to that workspace's Security Center.
      href: "/admin/operations",
    });
  }

  // ---------------------------------------------------------------------------
  // OperationalIncident — platform incidents.
  // ---------------------------------------------------------------------------
  /**
   * THE ORGANIZATION FILTER APPLIES HERE TOO.
   *
   * This branch read `organizationId` not at all. Every other source either
   * filters by it (organization_audit) or withdraws from the feed when it is
   * set (admin_audit, security_event, analytics_event, all of which have no
   * organization attribution). Incidents did neither: they stayed in the
   * result unfiltered while the response echoed `filters.organizationId`, so
   * a nonexistent organization returned the same incident population as no
   * filter at all — and looked like it had worked.
   *
   * Incidents have no organization column, but they do have a real relation:
   * `OperationalIncident.teamId -> Team.organizationId`, non-nullable on the
   * team side. So the filter is expressible as a relation predicate.
   *
   * PLATFORM-SCOPE ROWS ARE EXCLUDED, NOT MATCHED. An incident with
   * `teamId IS NULL` describes the platform itself and belongs to no
   * organization by construction. Under an organization filter it is not a
   * miss, it is out of scope — and `{ team: { organizationId } }` excludes it
   * for free, because the relation cannot be satisfied by a null team.
   */
  const incidentRows = wants("operational_incident")
    ? await prisma.operationalIncident.findMany({
        where: {
          ...(beforeClause ? { createdAt: beforeClause } : {}),
          ...(organizationId ? { team: { organizationId } } : {}),
        },
        orderBy: [{ createdAt: "desc" }],
        take: limit + 1,
        select: {
          id: true,
          category: true,
          severity: true,
          status: true,
          title: true,
          teamId: true,
          createdAt: true,
          team: { select: { organizationId: true } },
        },
      })
    : [];

  for (const r of incidentRows) {
    entries.push({
      id: r.id,
      at: r.createdAt.toISOString(),
      source: "operational_incident",
      // PHASE 5 §3 (family E) — an incident is RAISED BY THE EVALUATOR, not by
      // a person. Typing it SYSTEM is what keeps an automated detection from
      // reading as an operator decision in a merged feed.
      actorType: "SYSTEM",
      actorDisplay: "Incident evaluator",
      outcome: null,
      previousState: null,
      resultingState: null,
      actor: null,
      eventType: `incident_${String(r.status).toLowerCase()}`,
      severity: normaliseSeverity(r.severity),
      // Known when the incident belongs to a workspace; genuinely null for a
      // platform-scope incident, which owns no organization.
      organizationId: r.team?.organizationId ?? null,
      targetLabel: r.title,
      // The alerts service already links incidents to the surface that can act
      // on them; /admin/security cannot select one.
      href: `/admin/operations?incident=${encodeURIComponent(r.id)}`,
    });
  }

  // ---------------------------------------------------------------------------
  // AnalyticsEvent — SELECTED billing/team event types only (allow-list).
  // ---------------------------------------------------------------------------
  const analyticsRows =
    wants("analytics_event") && organizationId === null
      ? await prisma.analyticsEvent.findMany({
          where: {
            eventType: { in: ANALYTICS_TYPES as string[] },
            ...(beforeClause ? { createdAt: beforeClause } : {}),
          },
          orderBy: [{ createdAt: "desc" }],
          take: limit + 1,
          select: {
            id: true,
            eventType: true,
            userId: true,
            severity: true,
            displayLabel: true,
            entityType: true,
            createdAt: true,
            // NOTE: metadata / path / referrer / geo columns NOT selected.
          },
        })
      : [];

  for (const r of analyticsRows) {
    entries.push({
      id: r.id,
      at: r.createdAt.toISOString(),
      source: "analytics_event",
      // A product/billing event: the subject is a user, but nobody "acted".
      actorType: r.userId ? "HUMAN" : "SYSTEM",
      actorDisplay: null,
      outcome: null,
      previousState: null,
      resultingState: null,
      actor: r.userId ?? null,
      eventType: r.eventType,
      severity: normaliseSeverity(r.severity ?? "low"),
      organizationId: null,
      targetLabel: r.displayLabel ?? r.entityType ?? null,
      href: "/admin/billing",
    });
  }

  // Merge + sort by recency (DESC).
  entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  // In-process severity filter (each source normalises differently, so the
  // filter is applied uniformly here rather than per-source at the DB level).
  const filtered = severity
    ? entries.filter((e) => e.severity === severity)
    : entries;

  const items = filtered.slice(0, limit);
  const nextCursor =
    filtered.length > limit && items.length > 0
      ? source === "sign_in" && items[items.length - 1].id
        ? encodeSignInTimelineCursor({ at: items[items.length - 1].at, id: items[items.length - 1].id! })
        : items[items.length - 1].at
      : null;

  // PRA-D-08 — how many system-written security events this page left out,
  // over exactly the span it covers. Counted, never deleted.
  let hiddenSystemEvents: number | null = null;
  if (securityInView && !includeSystem) {
    const oldest = nextCursor && items.length > 0 ? new Date(items[items.length - 1].at) : null;
    const span: Prisma.SecurityEventWhereInput[] = [
      ...(cursorDate ? [{ createdAt: { lt: cursorDate } }] : []),
      ...(oldest ? [{ createdAt: { gte: oldest } }] : []),
      ...(severity ? [{ severity: { in: SEVERITY_SOURCE_VALUES[severity] } }] : []),
    ];
    hiddenSystemEvents = await prisma.securityEvent.count({
      where: { AND: [systemSecurityEventWhere(), ...span] },
    });
  }

  return {
    items,
    nextCursor,
    filters: { source, severity, organizationId, includeSystem },
    hiddenSystemEvents,
  };
}

/** The stored severity strings each timeline bucket is normalised from. */
const SEVERITY_SOURCE_VALUES: Record<TimelineSeverity, string[]> = {
  critical: ["CRITICAL", "critical"],
  high: ["HIGH", "high"],
  medium: ["MEDIUM", "medium", "WARNING", "warning", "WARN", "warn"],
  low: ["INFO", "info", "LOW", "low"],
};

function signInMethodLabel(method: string): string {
  switch (method) {
    case "PASSWORD":
      return "Password";
    case "MAGIC_LINK":
      return "Email verification link";
    case "SOCIAL_OAUTH":
      return "Google or Apple";
    case "SAML":
      return "SAML single sign-on";
    case "OIDC":
      return "OIDC single sign-on";
    default:
      return method;
  }
}
