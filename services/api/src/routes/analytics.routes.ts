import type { FastifyInstance, FastifyRequest } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";

import { getSecret } from "../config/runtime-secrets.js";
import {
  ANALYTICS_EVENT_NAMES,
  ANALYTICS_LIMITS,
  type AnalyticsRejectionReason,
} from "@proovra/shared";
import { prisma } from "../db.js";
import { requirePlatformAdmin } from "../middleware/require-platform-admin.js";
import { trustedClientIpKey } from "../middleware/client-ip.js";
import { verifyJwt } from "../services/jwt.js";
import { sessionCookieOf } from "../middleware/auth.js";
import {
  cleanDisplayCity,
  normalizeCity,
  normalizeCountryCode,
  writeAnalyticsEvent,
} from "../services/analytics-event.service.js";
import { classifyRouteType } from "../lib/route-classification.js";
import { emitPlatformAudit } from "../services/audit/tenant-audit.service.js";
import { getPlanCapabilities } from "../services/plan-catalog.service.js";
import {
  NO_CONTRACT_LIMITS,
  resolveEffectiveContractSeats,
} from "../services/billing/enterprise-contract-limits.js";
import { acquireLease, enforceRateLimit } from "../services/rate-limit.js";
import { bump } from "../services/ops/metrics.service.js";
import { safeEmitSecurityEvent } from "../services/security/security-event.service.js";
import {
  liveWorkspaceWhere,
  seatConsumingMemberCountArgs,
  workspaceEvidenceWhereMany,
} from "@proovra/shared-runtime";

import { publishedPackageWhere } from "@proovra/shared-runtime/reports";
import { liveEvidenceWith } from "@proovra/shared-runtime";
import {
  readAccountActivity,
  type AccountActivityFigures,
} from "../services/admin/account-activity.service.js";
import {
  closedAccountWhere,
  guestIdentityWhere,
  registeredAccountWhere,
  unverifiedAccountWhere,
} from "../services/admin/people-population.js";
import { resolveAccountIdentities } from "../services/admin/account-identity.js";
type TrendBucket = {
  date: string;
  pageViews: number;
  sessions: number;
  eventType?: string | null;
};

type FunnelStep = {
  key: string;
  label: string;
  /** Null when the stage is not instrumented — never 0 for an absent emitter. */
  count: number | null;
  /** False when no code path emits this stage's event. */
  measured: boolean;
  notMeasuredReason: string | null;
  /** Null unless BOTH this stage and the previous one were measured. */
  conversionFromPrevious: number | null;
  dropOffFromPrevious: number | null;
};

type AdminDateRangeKey = "24h" | "7d" | "30d";

type AdminEventFilter =
  | "all"
  | "page_view"
  | "login_completed"
  | "evidence_created"
  | "report_generated"
  | "billing_payment_succeeded"
  | "billing_payment_failed"
  | "billing_subscription_created"
  | "billing_subscription_canceled"
  | "team_plan_activated"
  | "workspace_storage_limit_reached"
  | "team_seat_limit_reached";

type RouteType = "public" | "app" | "admin" | "auth" | "api" | "unknown";

type AdminAnalyticsQuery = {
  start: Date;
  end: Date;
  dateRangeKey: AdminDateRangeKey;
  eventType: AdminEventFilter;
  routeType: RouteType | "all";
  path: string | null;
  countryCode: string | null;
  cityNormalized: string | null;
};

type SummaryTotals = {
  /**
   * OA-05 — `totalUsers` is the number of ACCOUNTS: non-closed registered
   * accounts, the same population People lists by default and Overview calls
   * "accounts". It used to be registered + guest identities, which is a count
   * of rows, not of people. Guest identities and closed accounts are reported
   * beside it, never inside it.
   */
  totalUsers: number;
  registeredUsers: number;
  /** Of the registered accounts, those that never verified their address. */
  unverifiedUsers: number;
  /** Historical guest identities (not accounts). */
  guestUsers: number;
  /** Closed accounts (kept for attribution; not accounts any more). */
  closedUsers: number;
  /**
   * OA-03 — ACTIVE REGISTERED ACCOUNTS IN THE SELECTED WINDOW. It used to be
   * every account that had ever written an analytics event, registration
   * included, so it did not move with the window. `activity` carries the
   * definition, its parts, new registrations and the coverage of the records.
   */
  activeUsers: number;
  activity: AccountActivityFigures;
  /**
   * OA-43 — which figures in this summary follow the selected window and
   * which are all-time, so the page can label each one.
   */
  scope: {
    window: { key: AdminDateRangeKey; startUtc: string; endUtc: string };
    windowed: string[];
    allTime: string[];
  };
  /** OA-43 — the windowed twins of the two all-time volume totals below. */
  windowed: {
    /** Live evidence created in the window (the Overview predicate). */
    evidenceCreated: number;
    /** Reports generated in the window, by `generated_at_utc`. */
    reportsGenerated: number;
  };
  usersWithEvidence: number;
  totalEvidence: number;
  reportsGenerated: number;
  /**
   * ADM-009 — ACCOUNT tiers. An `Entitlement` row is keyed by `userId`, so
   * every number here counts USERS holding an active entitlement on that plan.
   *
   * Renamed from `subscriptionBreakdown` because it counts neither
   * subscriptions nor workspaces, and the dashboard rendered its `team` field
   * under the heading "Team-Plan Workspaces" — a label that was wrong twice
   * over. The word "accounts" in the field name is the point: it makes the
   * population visible at every call site.
   */
  accountTierBreakdown: {
    free: number;
    payg: number;
    pro: number;
    team: number;
  };
  evidenceByType: {
    photos: number;
    videos: number;
    documents: number;
    other: number;
  };
  billing: {
    activeSubscriptions: number;
    trialingSubscriptions: number;
    pastDueSubscriptions: number;
    canceledSubscriptions: number;
    successfulPayments: number;
    failedPayments: number;
    refundedPayments: number;
    /**
     * ADM-012 — SUCCEEDED payment totals, ONE ENTRY PER CURRENCY.
     *
     * This was a single `grossRevenueCents` accumulated with `+=` across every
     * currency group, which produces a number that is not money in any
     * currency. No FX conversion is performed — there is no rate authority in
     * this codebase, and inventing one to keep a single headline figure would
     * be a fabrication.
     */
    grossRevenueByCurrency: Array<{
      currency: string;
      amountCents: number;
      payments: number;
    }>;
  };
  /**
   * ADM-004 / ADM-033 — LIVE workspaces only, and named for what they are.
   * Closure writes no billing state, so a closed workspace on a paid plan used
   * to land in `active` here and in the tile above it.
   */
  workspaces: {
    total: number;
    active: number;
    pastDue: number;
    canceled: number;
    inactive: number;
    overSeatLimit: number;
  };
  workspaceHealth: {
    storageNearLimitTeams: number;
    storageLimitReachedTeams: number;
    seatNearLimitTeams: number;
    seatLimitReachedTeams: number;
  };
};

const ADMIN_PRE = { preHandler: requirePlatformAdmin };

function readUserAgent(req: FastifyRequest): string | null {
  const ua = req.headers["user-agent"];
  return Array.isArray(ua) ? ua[0] ?? null : ua ?? null;
}

function auditAdminAnalyticsAction(
  req: FastifyRequest,
  params: {
    action: string;
    outcome?: "success" | "failure" | "blocked";
    severity?: "info" | "warning" | "critical";
    metadata?: Record<string, unknown>;
  }
): void {
  const outcome =
    params.outcome === "failure" ? "error" : params.outcome === "blocked" ? "denied" : "success";
  void emitPlatformAudit({
    action: params.action,
    outcome,
    denialReason: outcome === "denied" ? params.action : null,
    sourceApp: "API",
    actorUserId: req.user?.sub ?? null,
    resourceType: "analytics_dashboard",
    resourceId: null,
    correlationId: req.id,
    metadata: {
      ...(params.metadata ?? {}),
      severity: params.severity ?? "info",
      ipAddress: req.ip,
      userAgent: readUserAgent(req),
    },
  }).catch(() => null);
}

function formatDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The user an intake event is attributed to: the subject of a VERIFIED bearer
 * token, or nobody.
 *
 * PRO-082 (PLATFORM-05) — this used to fall back to the body's `userId` when
 * there was no bearer or the bearer failed verification, so an anonymous
 * caller could attribute events and sessions to any user and move the staff
 * dashboard's active-user counts. Identity comes from authentication only; the
 * body field is still accepted by the schema (older clients may send it) and
 * is ignored.
 */
function resolveTrackUserId(request: FastifyRequest): string | null {
  // Phase P2.0 — prefer AWS Secrets Manager; env fallback preserved.
  const secret = getSecret("AUTH_JWT_SECRET");

  if (secret) {
    const auth = request.headers.authorization ?? "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";

    if (bearer) {
      try {
        return verifyJwt(bearer, secret).sub;
      } catch {
        // anonymous / invalid token
      }
    }
    // OA-03 — the web app signs in with the session cookie and does not
    // always hold a bearer token, so its page views were stored without an
    // account and a signed-in person read as inactive. Attribution only: the
    // event is counted for the account whose own session cookie sent it.
    const cookie = sessionCookieOf(request);
    if (cookie) {
      try {
        return verifyJwt(cookie, secret).sub;
      } catch {
        // anonymous / invalid cookie
      }
    }
  }

  return null;
}

function parseDateRangeKey(raw: string | undefined): AdminDateRangeKey {
  if (raw === "24h" || raw === "7d" || raw === "30d") return raw;
  return "7d";
}

function rangeWindowMs(key: AdminDateRangeKey): number {
  if (key === "24h") return 24 * 60 * 60 * 1000;
  if (key === "7d") return 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

function parseAdminEventFilter(raw: string | undefined): AdminEventFilter {
  const allowed: AdminEventFilter[] = [
    "all",
    "page_view",
    "login_completed",
    "evidence_created",
    "report_generated",
    "billing_payment_succeeded",
    "billing_payment_failed",
    "billing_subscription_created",
    "billing_subscription_canceled",
    "team_plan_activated",
    "workspace_storage_limit_reached",
    "team_seat_limit_reached",
  ];

  if (raw && allowed.includes(raw as AdminEventFilter)) {
    return raw as AdminEventFilter;
  }

  return "all";
}

function parseRouteType(raw: string | undefined): RouteType | "all" {
  const allowed: Array<RouteType | "all"> = [
    "all",
    "public",
    "app",
    "admin",
    "auth",
    "api",
    "unknown",
  ];

  if (raw && allowed.includes(raw as RouteType | "all")) {
    return raw as RouteType | "all";
  }

  return "all";
}

function safeTrim(value: string | undefined): string | null {
  if (!value) return null;

  const t = value.trim();
  return t ? t : null;
}

function readAdminAnalyticsQuery(request: FastifyRequest): AdminAnalyticsQuery {
  const q = request.query as Record<string, string | undefined>;
  const dateRangeKey = parseDateRangeKey(q.dateRange);
  const eventType = parseAdminEventFilter(q.eventType);
  const end = new Date();
  const start = new Date(end.getTime() - rangeWindowMs(dateRangeKey));

  return {
    start,
    end,
    dateRangeKey,
    eventType,
    routeType: parseRouteType(q.routeType),
    path: safeTrim(q.path),
    countryCode: normalizeCountryCode(q.countryCode ?? null),
    cityNormalized: normalizeCity(safeTrim(q.city)),
  };
}

function buildAnalyticsWhere(
  query: AdminAnalyticsQuery,
  overrides?: Prisma.AnalyticsEventWhereInput
): Prisma.AnalyticsEventWhereInput {
  const base: Prisma.AnalyticsEventWhereInput = {
    createdAt: { gte: query.start, lte: query.end },
    ...(query.eventType === "all" ? {} : { eventType: query.eventType }),
    ...(query.routeType === "all" ? {} : { routeType: query.routeType }),
    ...(query.path ? { path: query.path } : {}),
    ...(query.countryCode ? { countryCode: query.countryCode } : {}),
    ...(query.cityNormalized ? { cityNormalized: query.cityNormalized } : {}),
  };

  return {
    ...base,
    ...(overrides ?? {}),
  };
}

async function countDistinctSessions(
  where: Prisma.AnalyticsEventWhereInput
): Promise<number> {
  const rows = await prisma.analyticsEvent.findMany({
    where,
    select: { sessionId: true },
    distinct: ["sessionId"],
  });

  return rows.length;
}

function isTeamBillingActive(status: string | null | undefined): boolean {
  return status === "ACTIVE" || status === "PAST_DUE";
}

/**
 * Workspace population + capacity health for the platform analytics dashboard.
 *
 * ADM-004 / ADM-008 (2026-08-27) — this function produced the number the
 * dashboard renders as "Workspaces", and it was `prisma.team.findMany()` with
 * NO predicate at all. It therefore counted closed workspaces as live —
 * `executeWorkspaceClosure` writes no lifecycle state a reader could see, and
 * touches neither `billingPlan` nor `billingStatus`, so a closed workspace on a
 * paid plan also landed in the `active` billing bucket underneath the tile.
 *
 * Seat capacity had the matching defect: `_count.members` counted SUSPENDED and
 * REVOKED members, so a workspace could report "seat limit reached" while every
 * seat over the line belonged to somebody already denied access.
 */
async function computeTeamWorkspaceHealth() {
  const teams = await prisma.team.findMany({
    where: liveWorkspaceWhere(),
    select: {
      id: true,
      billingPlan: true,
      billingStatus: true,
      includedSeats: true,
      overSeatLimit: true,
      storageBytesOverride: true,
      _count: {
        select: {
          // ADM-008 — the canonical seat rule: an ACTIVE member consumes a
          // seat; SUSPENDED and REVOKED members are denied access and do not.
          members: seatConsumingMemberCountArgs(),
        },
      },
    },
  });

  if (teams.length === 0) {
    return {
      workspaces: {
        total: 0,
        active: 0,
        pastDue: 0,
        canceled: 0,
        inactive: 0,
        overSeatLimit: 0,
      },
      workspaceHealth: {
        storageNearLimitTeams: 0,
        storageLimitReachedTeams: 0,
        seatNearLimitTeams: 0,
        seatLimitReachedTeams: 0,
      },
    };
  }

  const teamIds = teams.map((team) => team.id);

  const [evidenceAgg, reportAgg, verificationAgg] = await Promise.all([
    prisma.evidence.groupBy({
      by: ["teamId"],
      where: {
        teamId: { in: teamIds },
        deletedAt: null,
      },
      _sum: {
        sizeBytes: true,
      },
    }),
    prisma.report.groupBy({
      by: ["evidenceId"],
      where: {
        evidence: {
          teamId: { in: teamIds },
          deletedAt: null,
        },
      },
      _sum: {
        sizeBytes: true,
      },
    }),
    prisma.verificationPackage.groupBy({
      by: ["evidenceId"],
      where: publishedPackageWhere({
        evidence: {
          teamId: { in: teamIds },
          deletedAt: null,
        },
      }),
      _sum: {
        sizeBytes: true,
      },
    }),
  ]);

  // WORKSPACE-SCOPE CONVERGENCE — the canonical population across every
  // workspace in the rollup. `teamId: { in: teamIds }` omitted the legacy
  // NULL-team Evidence of every PERSONAL workspace in the list, so a rollup
  // that included personal workspaces under-reported them.
  //
  // Built as a union of per-workspace scopes, so each personal arm stays bound
  // to ITS OWN owner: a single flattened `ownerUserId: { in: owners }` would
  // admit a row owned by someone in the list whose workspace is not.
  const rollupEvidenceScope = await workspaceEvidenceWhereMany(teamIds, prisma);

  const evidenceRows = await prisma.evidence.findMany({
    where: {
      AND: [rollupEvidenceScope],
      deletedAt: null,
    },
    select: {
      id: true,
      teamId: true,
    },
  });

  const evidenceToTeamId = new Map<string, string>();
  for (const row of evidenceRows) {
    if (row.teamId) {
      evidenceToTeamId.set(row.id, row.teamId);
    }
  }

  const evidenceBytesByTeam = new Map<string, bigint>();
  for (const row of evidenceAgg) {
    const teamId = row.teamId;
    if (!teamId) continue;
    evidenceBytesByTeam.set(teamId, BigInt(row._sum.sizeBytes ?? 0));
  }

  const reportBytesByTeam = new Map<string, bigint>();
  for (const row of reportAgg) {
    const teamId = evidenceToTeamId.get(row.evidenceId);
    if (!teamId) continue;
    const current = reportBytesByTeam.get(teamId) ?? 0n;
    reportBytesByTeam.set(teamId, current + BigInt(row._sum.sizeBytes ?? 0));
  }

  const verificationBytesByTeam = new Map<string, bigint>();
  for (const row of verificationAgg) {
    const teamId = evidenceToTeamId.get(row.evidenceId);
    if (!teamId) continue;
    const current = verificationBytesByTeam.get(teamId) ?? 0n;
    verificationBytesByTeam.set(teamId, current + BigInt(row._sum.sizeBytes ?? 0));
  }

  let active = 0;
  let pastDue = 0;
  let canceled = 0;
  let inactive = 0;
  let overSeatLimit = 0;
  let storageNearLimitTeams = 0;
  let storageLimitReachedTeams = 0;
  let seatNearLimitTeams = 0;
  let seatLimitReachedTeams = 0;

  for (const team of teams) {
    if (team.billingStatus === "ACTIVE") active += 1;
    else if (team.billingStatus === "PAST_DUE") pastDue += 1;
    else if (team.billingStatus === "CANCELED") canceled += 1;
    else inactive += 1;

    if (team.overSeatLimit) overSeatLimit += 1;

    /*
     * ===================================================================
     * A REPORTING BASELINE. NOT THE EFFECTIVE PLAN, AND NOT NAMED LIKE IT.
     * ===================================================================
     * This was called `effectivePlan`, which is the name of the canonical
     * commercial answer (`resolveCommercialContext(...).plan`) and is NOT what
     * this line computes. The two can legitimately differ: the canonical
     * resolver is contract-first for Enterprise, applies the grandfather
     * record-cap override, and resolves a PERSONAL subject from the owner's
     * entitlement rather than from `Team.billingPlan` — a column that means
     * nothing on a Personal Workspace.
     *
     * The name is the whole risk here. A future reader looking for "where the
     * effective plan is decided" would find this, and a duplicate authority is
     * usually born exactly that way: not by someone deciding to write a second
     * resolver, but by someone reusing a variable that appeared to be the
     * first one.
     *
     * WHY THE DUPLICATE DERIVATION IS TOLERATED AT ALL. This sweep spans every
     * live workspace on the platform for ONE internal admin tile. Resolving
     * each workspace's canonical envelope would mean per-workspace usage
     * rollups, lifecycle verdicts and Enterprise contract loads across the
     * entire estate to produce four counters that nobody is billed by. The
     * tolerance is bounded by what the value may touch, and
     * `analytics-is-telemetry-only.test.ts` holds that bound: this number
     * reaches storage/seat COUNTERS on the platform admin dashboard and
     * nothing else. It grants nothing, refuses nothing, and is never returned
     * to a customer surface.
     */
    const reportingPlanBaseline = isTeamBillingActive(team.billingStatus)
      ? team.billingPlan
      : "FREE";

    const caps = getPlanCapabilities(reportingPlanBaseline);
    const storageLimit =
      team.storageBytesOverride && team.storageBytesOverride > 0n
        ? team.storageBytesOverride
        : caps.includedStorageBytes;

    const usedStorage =
      (evidenceBytesByTeam.get(team.id) ?? 0n) +
      (reportBytesByTeam.get(team.id) ?? 0n) +
      (verificationBytesByTeam.get(team.id) ?? 0n);

    const storageRatio =
      storageLimit > 0n ? Number(usedStorage) / Number(storageLimit) : 0;

    if (storageLimit > 0n && usedStorage >= storageLimit) {
      storageLimitReachedTeams += 1;
    } else if (storageRatio >= 0.8) {
      storageNearLimitTeams += 1;
    }

    /*
     * PLATFORM COMMERCIAL AUTHORITY CLOSURE (2026-09-07) — the seat ceiling
     * comes from THE canonical seat rule, not from a max() written here.
     *
     * `max(caps.includedSeats, team.includedSeats)` was a third seat number:
     * `includedSeats` is 0 on every plan below TEAM, and the column is 0 on a
     * self-serve workspace, so `seatLimit` was 0 and the two counters below
     * skipped every workspace that was not Enterprise — a platform health
     * report that could not see a full PRO workspace.
     *
     * `resolveEffectiveContractSeats` is the same pure rule
     * `resolveWorkspaceSeatState` applies. This sweep spans every live
     * workspace on the platform, so it resolves at the catalog-and-persisted
     * baseline rather than loading each workspace's Enterprise contract:
     * a documented tolerance on a REPORT, not a second answer — the rule is
     * one function and this is one of its callers.
     */
    // `null` = no workspace-wide ceiling (members audit ENT-04): a self-serve
    // workspace's capacity is per Collaboration Team, so it is never "at its
    // seat limit" here.
    const seatLimit = resolveEffectiveContractSeats({
      plan: reportingPlanBaseline,
      contract: NO_CONTRACT_LIMITS,
    });
    const memberCount = team._count.members;

    if (seatLimit !== null && seatLimit > 0 && memberCount >= seatLimit) {
      seatLimitReachedTeams += 1;
    } else if (seatLimit !== null && seatLimit > 0 && memberCount / seatLimit >= 0.8) {
      seatNearLimitTeams += 1;
    }
  }

  return {
    workspaces: {
      total: teams.length,
      active,
      pastDue,
      canceled,
      inactive,
      overSeatLimit,
    },
    workspaceHealth: {
      storageNearLimitTeams,
      storageLimitReachedTeams,
      seatNearLimitTeams,
      seatLimitReachedTeams,
    },
  };
}

/**
 * IMPORTANT:
 * Summary is intentionally GLOBAL and does NOT apply dashboard filters.
 * This avoids mixed semantics in the overview cards.
 *
 * User metrics are split explicitly so guest identities do not inflate
 * the meaning of "real" registered users.
 */
async function getSummary(query: AdminAnalyticsQuery): Promise<SummaryTotals> {
  const windowRange = { gte: query.start, lt: query.end };
  const [
    registeredUsers,
    guestUsers,
    unverifiedUsers,
    closedUsers,
    usersWithEvidenceRows,
    reportsGenerated,
    activity,
    evidenceCreatedInWindow,
    reportsGeneratedInWindow,
    entitlements,
    typeGroups,
    subscriptionsGrouped,
    paymentsGrouped,
    teamHealth,
  ] = await Promise.all([
    // OA-05 — the ONE population definition (people-population.ts): the same
    // predicates People and Overview count with.
    prisma.user.count({ where: registeredAccountWhere() }),
    prisma.user.count({ where: guestIdentityWhere() }),
    prisma.user.count({ where: unverifiedAccountWhere() }),
    prisma.user.count({ where: closedAccountWhere() }),

    prisma.evidence.findMany({
      where: {
        deletedAt: null,
      },
      select: {
        ownerUserId: true,
      },
      distinct: ["ownerUserId"],
    }),

    prisma.report.count(),

    // OA-03 — windowed, distinct, and by the owner's definition of active.
    readAccountActivity({ start: query.start, end: query.end }, prisma),
    prisma.evidence.count({ where: liveEvidenceWith({ createdAt: windowRange }) }),
    prisma.report.count({ where: { generatedAtUtc: windowRange } }),

    prisma.entitlement.groupBy({
      by: ["plan"],
      // OA-05 — accounts only (see overview.service.ts): the same population
      // as the People list each tier links to.
      where: { active: true, user: registeredAccountWhere() },
      _count: { plan: true },
    }),

    prisma.evidence.groupBy({
      by: ["type"],
      where: { deletedAt: null },
      _count: { type: true },
    }),

    prisma.subscription.groupBy({
      by: ["status"],
      _count: { status: true },
    }),

    // ADM-012 — grouped by (status, currency) so revenue never crosses
    // denominations. The status counts fold over the currency dimension; the
    // money totals do not.
    prisma.payment.groupBy({
      by: ["status", "currency"],
      _count: { _all: true },
      _sum: { amountCents: true },
    }),

    computeTeamWorkspaceHealth(),
  ]);

  const activeRegisteredUsers = activity.activeRegisteredAccounts;

  const accountTierBreakdown = {
    free: 0,
    payg: 0,
    pro: 0,
    team: 0,
  };

  for (const row of entitlements) {
    if (row.plan === "FREE") accountTierBreakdown.free = row._count.plan;
    if (row.plan === "PAYG") accountTierBreakdown.payg = row._count.plan;
    if (row.plan === "PRO") accountTierBreakdown.pro = row._count.plan;
    if (row.plan === "TEAM") accountTierBreakdown.team = row._count.plan;
  }

  const evidenceByType = {
    photos: 0,
    videos: 0,
    documents: 0,
    other: 0,
  };

  for (const row of typeGroups) {
    const c = row._count.type;

    if (row.type === "PHOTO") evidenceByType.photos += c;
    else if (row.type === "VIDEO") evidenceByType.videos += c;
    else if (row.type === "DOCUMENT") evidenceByType.documents += c;
    else evidenceByType.other += c;
  }

  const revenueByCurrency = new Map<
    string,
    { currency: string; amountCents: number; payments: number }
  >();
  const billing = {
    activeSubscriptions: 0,
    trialingSubscriptions: 0,
    pastDueSubscriptions: 0,
    canceledSubscriptions: 0,
    successfulPayments: 0,
    failedPayments: 0,
    refundedPayments: 0,
    grossRevenueByCurrency: [] as Array<{
      currency: string;
      amountCents: number;
      payments: number;
    }>,
  };

  for (const row of subscriptionsGrouped) {
    if (row.status === "ACTIVE") billing.activeSubscriptions = row._count.status;
    if (row.status === "TRIALING") billing.trialingSubscriptions = row._count.status;
    if (row.status === "PAST_DUE") billing.pastDueSubscriptions = row._count.status;
    if (row.status === "CANCELED") billing.canceledSubscriptions = row._count.status;
  }

  // Payment rows are now grouped by (status, currency). COUNTS fold across the
  // currency dimension because a count of payments is currency-free; MONEY does
  // not fold, and is accumulated per currency instead (ADM-012).
  for (const row of paymentsGrouped) {
    const count = row._count._all;
    if (row.status === "SUCCEEDED") {
      billing.successfulPayments += count;
      const currency = (row.currency ?? "").toUpperCase() || "UNKNOWN";
      const bucket = revenueByCurrency.get(currency) ?? {
        currency,
        amountCents: 0,
        payments: 0,
      };
      bucket.amountCents += row._sum.amountCents ?? 0;
      bucket.payments += count;
      revenueByCurrency.set(currency, bucket);
    }
    if (row.status === "FAILED") billing.failedPayments += count;
    if (row.status === "REFUNDED") billing.refundedPayments += count;
  }
  billing.grossRevenueByCurrency = Array.from(revenueByCurrency.values()).sort(
    (a, b) => b.amountCents - a.amountCents,
  );

  const usersWithEvidence = usersWithEvidenceRows.length;
  // OA-05 — accounts, not rows: guest identities and closed accounts are
  // reported beside this figure and are not part of it.
  const totalUsers = registeredUsers;

  return {
    totalUsers,
    registeredUsers,
    unverifiedUsers,
    guestUsers,
    closedUsers,
    activeUsers: activeRegisteredUsers,
    activity,
    scope: {
      window: {
        key: query.dateRangeKey,
        startUtc: query.start.toISOString(),
        endUtc: query.end.toISOString(),
      },
      windowed: [
        "activeUsers",
        "activity",
        "windowed.evidenceCreated",
        "windowed.reportsGenerated",
      ],
      allTime: [
        "totalUsers",
        "registeredUsers",
        "unverifiedUsers",
        "guestUsers",
        "closedUsers",
        "usersWithEvidence",
        "totalEvidence",
        "reportsGenerated",
        "accountTierBreakdown",
        "evidenceByType",
        "billing",
        "workspaces",
        "workspaceHealth",
      ],
    },
    windowed: {
      evidenceCreated: evidenceCreatedInWindow,
      reportsGenerated: reportsGeneratedInWindow,
    },
    usersWithEvidence,
    totalEvidence:
      evidenceByType.photos +
      evidenceByType.videos +
      evidenceByType.documents +
      evidenceByType.other,
    reportsGenerated,
    accountTierBreakdown,
    evidenceByType,
    billing,
    workspaces: teamHealth.workspaces,
    workspaceHealth: teamHealth.workspaceHealth,
  };
}

async function getGeography(query: AdminAnalyticsQuery) {
  const geoWhere = buildAnalyticsWhere(query);
  const totalGeoEvents = await prisma.analyticsEvent.count({ where: geoWhere });

  const countryRows = await prisma.analyticsEvent.findMany({
    where: {
      ...geoWhere,
      countryCode: { not: null },
    },
    select: {
      countryCode: true,
      country: true,
    },
  });

  const cityRows = await prisma.analyticsEvent.findMany({
    where: {
      ...geoWhere,
      cityNormalized: { not: null },
    },
    select: {
      city: true,
      cityNormalized: true,
    },
  });

  const countryMap = new Map<string, { count: number; display: string | null }>();

  for (const row of countryRows) {
    const key = row.countryCode ?? null;
    if (!key) continue;

    const existing = countryMap.get(key) ?? {
      count: 0,
      display: row.countryCode ?? row.country ?? null,
    };

    existing.count += 1;

    if (!existing.display) {
      existing.display = row.countryCode ?? row.country ?? null;
    }

    countryMap.set(key, existing);
  }

  const cityMap = new Map<string, { count: number; display: string | null }>();

  for (const row of cityRows) {
    const key = row.cityNormalized ?? null;
    if (!key) continue;

    const display = cleanDisplayCity(row.city) ?? row.cityNormalized;
    const existing = cityMap.get(key) ?? { count: 0, display };

    existing.count += 1;

    if (!existing.display && display) {
      existing.display = display;
    }

    cityMap.set(key, existing);
  }

  const countries = [...countryMap.entries()]
    .map(([countryCode, value]) => ({
      name: value.display,
      countryCode,
      count: value.count,
      share:
        totalGeoEvents > 0
          ? Number(((value.count / totalGeoEvents) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const cities = [...cityMap.entries()]
    .map(([normalized, value]) => ({
      name: value.display,
      normalized,
      count: value.count,
      share:
        totalGeoEvents > 0
          ? Number(((value.count / totalGeoEvents) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return {
    total: totalGeoEvents,
    countries,
    cities,
  };
}

async function getPages(query: AdminAnalyticsQuery) {
  const pageRows = await prisma.analyticsEvent.findMany({
    where: buildAnalyticsWhere(query, {
      eventType: "page_view",
      path: { not: null },
    }),
    select: {
      path: true,
      routeType: true,
    },
  });

  const totalPageViews = pageRows.length;
  const pageMap = new Map<string, { views: number; routeType: string }>();

  for (const row of pageRows) {
    const path = row.path ?? null;
    if (!path) continue;

    const effectiveRouteType = row.routeType ?? classifyRouteType(path);
    const existing = pageMap.get(path) ?? {
      views: 0,
      routeType: effectiveRouteType,
    };

    existing.views += 1;

    if (existing.routeType === "unknown" && effectiveRouteType !== "unknown") {
      existing.routeType = effectiveRouteType;
    }

    pageMap.set(path, existing);
  }

  return [...pageMap.entries()]
    .map(([path, value]) => ({
      path,
      routeType: value.routeType,
      views: value.views,
      share:
        totalPageViews > 0
          ? Number(((value.views / totalPageViews) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => b.views - a.views)
    .slice(0, 10);
}

async function getRecent(query: AdminAnalyticsQuery) {
  const events = await prisma.analyticsEvent.findMany({
    where: buildAnalyticsWhere(query),
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      eventType: true,
      displayLabel: true,
      eventClass: true,
      routeType: true,
      severity: true,
      path: true,
      country: true,
      countryCode: true,
      city: true,
      cityNormalized: true,
      userId: true,
      sessionId: true,
      createdAt: true,
    },
  });

  // PRA-A-08 — whose event it was: every account id on the page resolved in
  // ONE query (no per-row lookup). Null = no account (guest or anonymous).
  const identities = await resolveAccountIdentities(events.map((e) => e.userId));

  return events.map((e) => ({
    eventType: e.eventType,
    label: e.displayLabel ?? e.eventType,
    eventClass: e.eventClass,
    routeType: e.routeType ?? classifyRouteType(e.path),
    severity: e.severity,
    path: e.path,
    country: e.countryCode ?? e.country,
    countryCode: e.countryCode,
    city: cleanDisplayCity(e.city),
    cityNormalized: e.cityNormalized,
    userId: e.userId,
    account: e.userId ? (identities.get(e.userId) ?? null) : null,
    sessionId: e.sessionId,
    createdAt: e.createdAt.toISOString(),
  }));
}

async function getTrends(query: AdminAnalyticsQuery) {
  const bucketCount =
    query.dateRangeKey === "24h" ? 1 : query.dateRangeKey === "7d" ? 7 : 30;

  const windowMs = query.end.getTime() - query.start.getTime();
  const bucketWidth = windowMs / bucketCount;
  const pageEvent = query.eventType === "all" ? "page_view" : query.eventType;

  const buckets: TrendBucket[] = [];

  for (let i = 0; i < bucketCount; i++) {
    const bStart = new Date(query.start.getTime() + i * bucketWidth);
    const bEnd = new Date(query.start.getTime() + (i + 1) * bucketWidth);

    const pageWhere: Prisma.AnalyticsEventWhereInput = {
      ...buildAnalyticsWhere(query),
      createdAt: { gte: bStart, lt: bEnd },
      eventType: pageEvent,
    };

    const sessionWhere: Prisma.AnalyticsEventWhereInput = {
      ...buildAnalyticsWhere(query),
      createdAt: { gte: bStart, lt: bEnd },
      ...(query.eventType === "all" ? {} : { eventType: query.eventType }),
    };

    const [pageViews, sessions] = await Promise.all([
      prisma.analyticsEvent.count({ where: pageWhere }),
      countDistinctSessions(sessionWhere),
    ]);

    buckets.push({
      date: formatDayKey(bStart),
      pageViews,
      sessions,
      ...(query.eventType === "all" ? {} : { eventType: query.eventType }),
    });
  }

  return buckets;
}

function pct(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

/**
 * INSTRUMENTED STAGES ONLY GET A CONVERSION.
 *
 * `evidence_created` has no emitter. Not a broken one — none: no code path in
 * the api, the worker or the web app has ever written an AnalyticsEvent with
 * that type, and the browser ingest allowlist explicitly refuses to let a
 * client claim it. The stage was therefore permanently 0, and because a
 * conversion was computed against it anyway the funnel rendered
 * "0% conversion · 100% drop-off" — reporting a total product collapse where
 * the real condition was a measurement that does not exist.
 *
 * A stage is marked here as instrumented or not. An uninstrumented stage
 * reports NOT_MEASURED and no conversion is calculated ACROSS it in either
 * direction: not into it (its zero is not a denominator's numerator) and not
 * out of it (its zero is not the next stage's denominator). Adding an emitter
 * to satisfy the chart would be worse than the chart being honest — the event
 * has to mean something at the domain point that emits it.
 */
async function getFunnel(query: AdminAnalyticsQuery) {
  const stepsConfig: Array<{
    key: string;
    label: string;
    eventType: string;
    instrumented: boolean;
    notMeasuredReason?: string;
  }> = [
    {
      key: "page_view",
      label: "Page Views",
      eventType: "page_view",
      instrumented: true,
    },
    {
      key: "login_completed",
      label: "Logins",
      eventType: "login_completed",
      instrumented: true,
    },
    {
      key: "evidence_created",
      label: "Evidence Created",
      eventType: "evidence_created",
      instrumented: false,
      notMeasuredReason:
        "No evidence_created analytics event is emitted anywhere in the platform, so this stage is not instrumented. Its absence is not a drop-off.",
    },
    {
      key: "report_generated",
      label: "Reports Generated",
      eventType: "report_generated",
      instrumented: true,
    },
  ];

  const counts = await Promise.all(
    stepsConfig.map((step) =>
      step.instrumented
        ? prisma.analyticsEvent.count({
            where: buildAnalyticsWhere(query, {
              eventType: step.eventType,
            }),
          })
        : // Not queried at all: a count of an event nobody emits is a fact
          // about the schema, not about the product.
          Promise.resolve(null),
    ),
  );

  const steps: FunnelStep[] = stepsConfig.map((step, index) => {
    const count = counts[index];
    const prevStep = index > 0 ? stepsConfig[index - 1] : null;
    const prevCount = index > 0 ? counts[index - 1] : null;

    // A conversion needs BOTH ends measured. If either this stage or the one
    // before it is uninstrumented, there is no ratio to report — and reporting
    // one would be inventing the denominator or the numerator.
    const comparable =
      index > 0 &&
      step.instrumented &&
      (prevStep?.instrumented ?? false) &&
      typeof count === "number" &&
      typeof prevCount === "number";

    const conversion = comparable ? pct(count as number, prevCount as number) : null;
    const dropOff =
      conversion === null ? null : Number((100 - conversion).toFixed(1));

    return {
      key: step.key,
      label: step.label,
      count,
      measured: step.instrumented,
      notMeasuredReason: step.instrumented ? null : (step.notMeasuredReason ?? null),
      /** Null when either end of the comparison was not measured. */
      conversionFromPrevious: conversion,
      dropOffFromPrevious: dropOff,
    };
  });

  return steps;
}

// =============================================================================
// Phase A3 — Hardened analytics intake helpers.
// =============================================================================

/**
 * Bounded schema for `POST /v1/analytics/track`. The intake surface
 * accepts ONLY shapes the platform actually uses; arbitrary
 * eventType strings and free-form metadata are rejected.
 */
const AnalyticsMetadataValueSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string().max(ANALYTICS_LIMITS.MAX_STRING),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z
      .array(z.union([z.string().max(ANALYTICS_LIMITS.MAX_STRING), z.number().finite(), z.boolean(), z.null()]))
      .max(16),
    z
      .record(
        z.string().max(80),
        z.union([
          z.string().max(ANALYTICS_LIMITS.MAX_STRING),
          z.number().finite(),
          z.boolean(),
          z.null(),
        ]),
      )
      .refine(
        (r) => Object.keys(r).length <= ANALYTICS_LIMITS.MAX_METADATA_KEYS,
        { message: "metadata_too_large" },
      ),
  ]),
);

export const AnalyticsTrackSchema = z
  .object({
    eventType: z.enum(ANALYTICS_EVENT_NAMES),
    userId: z
      .string()
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    sessionId: z.string().trim().min(1).max(120),
    visitorId: z.string().trim().min(1).max(120),
    path: z
      .string()
      .trim()
      .max(ANALYTICS_LIMITS.MAX_STRING)
      .nullish()
      .transform((v) => v ?? null),
    referrer: z
      .string()
      .trim()
      .max(ANALYTICS_LIMITS.MAX_STRING)
      .nullish()
      .transform((v) => v ?? null),
    entityType: z
      .string()
      .trim()
      .max(80)
      .nullish()
      .transform((v) => v ?? null),
    entityId: z
      .string()
      .trim()
      .max(ANALYTICS_LIMITS.MAX_STRING)
      .nullish()
      .transform((v) => v ?? null),
    // metadata is intentionally narrow — top-level keys ≤8, depth ≤2,
    // string values ≤256 chars.
    metadata: AnalyticsMetadataValueSchema.nullish().transform(
      (v) => v ?? null,
    ),
  })
  .strict();

function classifyAnalyticsValidationFailure(
  err: z.ZodError,
): AnalyticsRejectionReason {
  // First issue wins — operators get a single bounded reason per
  // rejection, never the raw Zod tree (which can include user input).
  const first = err.issues[0];
  if (!first) return "schema_invalid";
  const path = first.path.join(".");
  if (path === "eventType") return "invalid_event_name";
  if (path.startsWith("metadata")) {
    if (first.message?.includes("metadata_too_large")) {
      return "metadata_too_large";
    }
    return "metadata_too_deep";
  }
  return "schema_invalid";
}

async function bumpAnalyticsMetric(
  name:
    | "analytics_rejected_total"
    | "analytics_rate_limited_total"
    | "analytics_invalid_payload_total",
): Promise<void> {
  try {
    const mod = await import("@proovra/shared-runtime/ops");
    mod.bump(name);
  } catch {
    /* metrics are best-effort */
  }
}

/** PRO-N1-11 — one rejection SecurityEvent per client and reason per window. */
const ANALYTICS_REJECTION_EVENT_WINDOW_MS = 60_000;

async function emitAnalyticsRejection(
  request: FastifyRequest,
  reason: AnalyticsRejectionReason,
): Promise<void> {
  // PRO-N1-11 — the metric above is the flood signal; the SecurityEvent ROW is
  // written at most once per (client, reason) per window. Every request past
  // the limiter used to insert one row, so an unauthenticated flood became
  // unbounded security_events growth.
  let first = true;
  try {
    const lease = await acquireLease(
      `analytics-reject:${reason}:${trustedClientIpKey(request).slice(0, 200)}`,
      ANALYTICS_REJECTION_EVENT_WINDOW_MS,
    );
    first = lease.acquired;
  } catch {
    first = true;
  }
  if (!first) {
    bump("analytics_rejection_security_event_suppressed_total");
    return;
  }
  // Bounded SecurityEvent — never the raw payload.
  safeEmitSecurityEvent({
    teamId: null,
    eventType: "analytics_request_rejected",
    severity: "INFO",
    details: {
      reason,
      // Truncated client identifiers; never the payload itself.
      ipPrefix: request.ip ? request.ip.split(".").slice(0, 3).join(".") + ".x" : null,
      path: request.url.split("?")[0]?.slice(0, 80) ?? null,
    },
  });
}

export default async function analyticsRoutes(app: FastifyInstance) {
  // Phase A3 — Hardened analytics intake.
  //
  // The endpoint accepts ONLY the bounded
  // `ANALYTICS_EVENT_NAMES` allowlist. Every other request shape
  // is rejected with 422 and emits a structured security signal so
  // operators can detect floods, replay spam, and accidental
  // frontend loops. The handler:
  //
  //   1. enforces a per-IP and per-visitorId rate limit BEFORE
  //      Zod parses the body — cheap requests should bounce
  //      cheaply,
  //   2. validates body shape against `AnalyticsTrackSchema` — the
  //      schema is intentionally narrow,
  //   3. bumps an operationally meaningful counter on rejection so
  //      a flood is visible via metrics, not via log spam,
  //   4. caps body size via `bodyLimit` so a giant payload is
  //      rejected by Fastify before reaching our handler.
  app.post(
    "/v1/analytics/track",
    {
      // Body limit ahead of Zod so giant payloads bounce in Fastify.
      bodyLimit: ANALYTICS_LIMITS.MAX_BODY_BYTES,
    },
    async (request, reply) => {
      // Rate-limit layer 1: per-IP.
      // PHASE 13 §1 (NEW-022) — SECURITY_BOUND: canonical resolved client, not
      // raw `request.ip`, so forwarded headers cannot mint fresh buckets.
      const ipKey = `ratelimit:analytics:ip:${trustedClientIpKey(request)}`;
      const ipRate = await enforceRateLimit({
        key: ipKey,
        max: ANALYTICS_LIMITS.RATE_LIMIT_IP_PER_MIN,
        windowSec: 60,
      });
      if (!ipRate.allowed) {
        await bumpAnalyticsMetric("analytics_rate_limited_total");
        await emitAnalyticsRejection(request, "rate_limited_ip");
        const retryAfter = Math.max(
          1,
          Math.ceil((ipRate.resetAtMs - Date.now()) / 1000),
        );
        reply.header("Retry-After", String(retryAfter));
        return reply
          .code(429)
          .send({ success: false, error: "Rate limit exceeded" });
      }

      // Validate body shape. Unknown event names, oversized
      // metadata, deep nesting, oversized strings all get rejected
      // with 422 + bounded reason.
      const parsed = AnalyticsTrackSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        const reason = classifyAnalyticsValidationFailure(parsed.error);
        await bumpAnalyticsMetric("analytics_invalid_payload_total");
        await emitAnalyticsRejection(request, reason);
        return reply
          .code(422)
          .send({ success: false, error: "Invalid analytics payload" });
      }

      const body = parsed.data;

      // Rate-limit layer 2: per-visitorId. A single IP behind a
      // CGNAT may legitimately host many visitors; the visitor
      // bucket protects per-browser spam without false positives.
      const visitorKey = `ratelimit:analytics:visitor:${body.visitorId}`;
      const visitorRate = await enforceRateLimit({
        key: visitorKey,
        max: ANALYTICS_LIMITS.RATE_LIMIT_VISITOR_PER_MIN,
        windowSec: 60,
      });
      if (!visitorRate.allowed) {
        await bumpAnalyticsMetric("analytics_rate_limited_total");
        await emitAnalyticsRejection(request, "rate_limited_visitor");
        const retryAfter = Math.max(
          1,
          Math.ceil((visitorRate.resetAtMs - Date.now()) / 1000),
        );
        reply.header("Retry-After", String(retryAfter));
        return reply
          .code(429)
          .send({ success: false, error: "Rate limit exceeded" });
      }

      const resolvedUserId = resolveTrackUserId(request);

      try {
        await writeAnalyticsEvent({
          eventType: body.eventType,
          userId: resolvedUserId,
          sessionId: body.sessionId,
          visitorId: body.visitorId,
          path: body.path ?? null,
          referrer: body.referrer ?? null,
          entityType: body.entityType ?? null,
          entityId: body.entityId ?? null,
          metadata:
            body.metadata != null
              ? (body.metadata as Prisma.InputJsonValue)
              : null,
          req: request,
        });
      } catch (err: unknown) {
        await bumpAnalyticsMetric("analytics_rejected_total");
        // Bounded log: never log the raw payload, only the failure
        // shape. Analytics is best-effort; we return 200 to the
        // client so a transient DB hiccup does not cascade into
        // frontend retry storms.
        request.log.warn(
          {
            err: err instanceof Error ? err.message.slice(0, 200) : "unknown",
            code:
              err instanceof Error && "code" in err
                ? (err as { code?: string }).code ?? null
                : null,
          },
          "analytics.track.write_failed",
        );
      }

      return reply.code(200).send({ success: true });
    },
  );

  app.get(
    "/v1/admin/analytics/dashboard",
    ADMIN_PRE,
    async (request, reply) => {
      try {
        const query = readAdminAnalyticsQuery(request);

        const [summary, geography, pages, recent, trends, funnel] =
          await Promise.all([
            getSummary(query),
            getGeography(query),
            getPages(query),
            getRecent(query),
            getTrends(query),
            getFunnel(query),
          ]);

        auditAdminAnalyticsAction(request, {
          action: "admin.analytics.dashboard_view",
          outcome: "success",
          metadata: {
            dateRange: query.dateRangeKey,
            eventType: query.eventType,
            routeType: query.routeType,
            path: query.path,
            countryCode: query.countryCode,
            cityNormalized: query.cityNormalized,
          },
        });

        return reply.send({
          summary,
          geography,
          pages,
          recent,
          trends,
          funnel,
        });
      } catch (err: unknown) {
        auditAdminAnalyticsAction(request, {
          action: "admin.analytics.dashboard_view",
          outcome: "failure",
          severity: "warning",
          metadata: {
            reason: err instanceof Error ? err.message : "unknown_error",
          },
        });

        app.log.error({ err }, "admin.analytics.dashboard.failed");

        return reply.code(500).send({
          error: "Failed to load admin analytics dashboard",
        });
      }
    }
  );

  // PHASE 12 — FULL_PARITY_REMOVE: the six granular admin-analytics public
  // routes (summary / geography / pages / recent / trends / funnel) were
  // DELETED here. GET /v1/admin/analytics/dashboard is the ONE public product
  // authority: it awaits exactly the same six producers and returns them under
  // those keys, so parity is literal rather than argued. The admin dashboard
  // page consumes only the composite, and a repo-wide search (web, mobile,
  // worker, e2e, tests) found ZERO callers of the granular paths before
  // removal. getSummary/getGeography/getPages/getRecent/getTrends/getFunnel are
  // retained as INTERNAL composition for the composite — the capability is
  // preserved, only the duplicate public surface is gone.
}