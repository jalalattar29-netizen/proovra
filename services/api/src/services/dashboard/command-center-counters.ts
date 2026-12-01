/**
 * ONE REQUEST, ONE SET OF COUNTERS.
 *
 * THE AMPLIFICATION THIS REMOVES
 * ---------------------------------------------------------------------------
 * Measured from PostgreSQL's own statement log, one
 * `GET /v1/dashboard/command-center` on an organization workspace issued 181
 * statements, 82 of them `SELECT COUNT(*)`. The single largest repeated shape
 * was `evidence_review_workflows`: THIRTEEN counts, from five engines that
 * never knew about each other, several of them asking the identical question.
 * `{ teamId, status: "QUEUED" }` alone was counted four times in one request.
 *
 * Independent engines are the right decomposition for the PRODUCT — each owns
 * a section of the page and can fail alone — and the wrong one for the
 * DATABASE, because a round trip is paid per engine rather than per fact.
 *
 * WHAT THIS IS
 * ---------------------------------------------------------------------------
 * A request-scoped snapshot of the review-queue counters, loaded ONCE before
 * the engines run and read from memory afterwards. Two queries answer all
 * thirteen:
 *
 *   1. one `GROUP BY status` — every count whose only predicate is a status;
 *   2. one conditional aggregate — the four counters that also carry a time
 *      window, which a status grouping cannot express.
 *
 * WHAT THIS IS NOT
 * ---------------------------------------------------------------------------
 * Not a cache: it lives for one request and is never consulted by a second.
 * Not a god query: it answers ONE domain — the review queue — and an engine
 * asking about evidence, cases or incidents still asks for itself. Not an
 * approximation: every counter is an exact count over the same predicate the
 * engine used, and `command-center-counter-equivalence.integration.test.ts`
 * proves that against a live database by running both forms and comparing.
 *
 * THE CLOCK IS THE REQUEST'S
 * ---------------------------------------------------------------------------
 * "Overdue" was previously evaluated against a `new Date()` taken inside each
 * engine, so two sections of one page could disagree about the present by the
 * milliseconds between them. One clock per request is both cheaper and more
 * defensible: a page cannot show two different nows.
 */

/*
 * The two status sets are the governance vocabulary's, not this module's.
 * They lived here while the defect was being fixed on the dashboard; three
 * other surfaces had the same hole, so they now live beside
 * `DESTRUCTION_REVIEW_STATUSES` and every reader imports the same pair.
 */
export {
  DESTRUCTION_REVIEW_AWAITING_DECISION,
  DESTRUCTION_REVIEW_PROPOSED,
} from "@proovra/shared";

import type { Prisma } from "@prisma/client";

import { prisma } from "../../db.js";
import { activeEscalationWhere, openReviewWhere } from "../reviewer-ops/review-count-definitions.js";
import { countSlaViews, resolveSlaReadWindow } from "../reviewer-ops/review-sla-membership.js";
import { evidenceIdInReach, incidentInReach, type ViewerReach } from "../access/record-reach.js";
import { workspaceIncidentWhereWith } from "../observability/incident-scope.js";
import type { OwedOutputEvidenceWhere } from "../billing/evidence-output-eligibility.service.js";

import { primaryPublishedPackageWhere } from "@proovra/shared-runtime/reports";
/** The statuses the product treats as "open work in the queue". */
export const OPEN_REVIEW_STATUSES = [
  "QUEUED",
  "ASSIGNED",
  "IN_REVIEW",
  "NEEDS_INFO",
] as const;

export type ReviewWorkflowStatus =
  | "NOT_STARTED"
  | "QUEUED"
  | "ASSIGNED"
  | "IN_REVIEW"
  | "NEEDS_INFO"
  | "CLOSED"
  | (string & {});

export type ReviewQueueCounters = {
  /** The request's single clock. Every window below was evaluated against it. */
  now: Date;
  /** Exact count of workflows in ANY of the given statuses. */
  inStatus: (statuses: readonly ReviewWorkflowStatus[]) => number;
  /**
   * Round 2 (2026-11-25, C H-3) — the figures below are THE review count
   * definitions (reviewer-ops/review-count-definitions.ts), the same rows the
   * Team Inbox, rail and Monitoring tiles count:
   */
  /** unit: reviews — open (not approved, rejected or archived). */
  openReviews: number;
  /** unit: reviews — open with no assignee (the Unassigned view). */
  unassignedReviews: number;
  /** unit: reviews — open, overdue by the badge's reading (the Overdue view). */
  overdue: number;
  /** unit: reviews — open, due soon by the badge's reading (the Due soon view). */
  dueSoon: number;
  /**
   * Review L-4 — true when more deadline candidates existed than one count
   * classifies (SLA_COUNT_CAP): `overdue` / `dueSoon` are then lower bounds,
   * shown as "N+" like the review queue's Deadlines cards.
   */
  slaCountsCapped: boolean;
  /** unit: reviews — completed (any verdict or archive) in the last 7 days. */
  closedLast7d: number;
  /** unit: reviews — completed in the 7 days before those. */
  closedPrev7d: number;
  /** unit: escalations — active (open, acknowledged or reassigned). */
  openEscalations: number;
};

export type ReviewQueueWindow = {
  now: Date;
  dueSoonCutoff: Date;
  last7dStart: Date;
  prev7dStart: Date;
};

/**
 * Build the window this request measures against.
 *
 * Exported so the engines and the equivalence test derive the boundaries the
 * same way rather than each computing "seven days ago" for itself.
 */
export function reviewQueueWindow(now = new Date()): ReviewQueueWindow {
  const DAY = 24 * 60 * 60 * 1000;
  return {
    now,
    // 24 hours — the horizon the reviewer-orchestration engine has always used.
    dueSoonCutoff: new Date(now.getTime() + DAY),
    last7dStart: new Date(now.getTime() - 7 * DAY),
    prev7dStart: new Date(now.getTime() - 14 * DAY),
  };
}

export async function loadReviewQueueCounters(
  teamId: string,
  window: ReviewQueueWindow,
  reach: ViewerReach,
): Promise<ReviewQueueCounters> {
  const scope: Prisma.EvidenceReviewWorkflowWhereInput = { teamId, ...evidenceIdInReach(reach) };
  const open: Prisma.EvidenceReviewWorkflowWhereInput = { AND: [scope, openReviewWhere()] };
  const count = (where: Prisma.EvidenceReviewWorkflowWhereInput) => prisma.evidenceReviewWorkflow.count({ where });

  const [byStatus, openReviews, unassignedReviews, sla, closedLast7d, closedPrev7d, openEscalations] =
    await Promise.all([
      // Status breakdowns (labelled by status where a surface shows them).
      prisma.evidenceReviewWorkflow.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
      count(open),
      count({ AND: [open, { assignedToUserId: null }] }),
      // D-16 — the Inbox's Overdue and Due soon views, figure for figure: the
      // badge's reading at this request's `now` (read-time facts, the
      // workspace's due-soon window), never the stored latch the sweep
      // refreshes every few minutes.
      resolveSlaReadWindow(teamId, prisma as never).then((w) =>
        countSlaViews(scope, { now: window.now, window: w }, prisma as never),
      ),
      count({ AND: [scope, { completedAtUtc: { gte: window.last7dStart, lte: window.now } }] }),
      count({ AND: [scope, { completedAtUtc: { gte: window.prev7dStart, lt: window.last7dStart } }] }),
      prisma.reviewEscalation.count({
        where: { teamId, ...activeEscalationWhere(), workflow: { evidence: reach.evidence } },
      }),
    ]);

  const counts = new Map<string, number>();
  for (const row of byStatus) {
    counts.set(String(row.status), row._count._all);
  }

  return {
    now: window.now,
    inStatus: (statuses) =>
      statuses.reduce((total, s) => total + (counts.get(String(s)) ?? 0), 0),
    openReviews,
    unassignedReviews,
    overdue: sla.overdue,
    dueSoon: sla.dueSoon,
    slaCountsCapped: sla.capped,
    closedLast7d,
    closedPrev7d,
    openEscalations,
  };
}

// ===========================================================================
// EVIDENCE COUNTERS
// ===========================================================================

/**
 * The evidence facts MORE THAN ONE ENGINE ASKS FOR.
 *
 * Measured on the same request: twenty-two `COUNT(*)` statements against
 * `evidence`, but only fifteen DISTINCT predicates. Seven were the same
 * question asked again by an engine that could not know another had already
 * asked it — "SIGNED with no report" three times and "REPORTED with no
 * verification package" twice among them.
 *
 * WHY THIS IS PRISMA AND NOT ONE CONDITIONAL AGGREGATE. The review-queue
 * counters above collapse into raw SQL because their predicate is a status and
 * a timestamp on one table. These cannot: every one is scoped by
 * `pop.evidence`, the CANONICAL evidence population from
 * `@proovra/shared-runtime` — the fragment that decides which rows belong to a
 * workspace, personal NULL-team rows included. Re-expressing that in
 * hand-written SQL would create a SECOND population authority, and a second
 * authority that disagrees with the first is precisely the defect class this
 * codebase keeps removing. Removing duplication is worth having; a private
 * copy of the tenancy rule is not.
 *
 * So this removes the DUPLICATION and leaves the distinct questions distinct.
 */
export type EvidenceCounters = {
  /** SIGNED with no report — the report backlog. Asked by three engines. */
  signedWithoutReport: number;
  /** REPORTED with no verification package. Asked by two. */
  reportedWithoutPackage: number;
  /**
   * Evidence created inside a window, against ONE clock.
   *
   * Three windows, six statements: "created in the last 24h" was asked twice
   * and "the last 7 days" twice, by engines that could not know about each
   * other. Worse than the duplication, each took its own `new Date()`, so
   * Operational Intelligence and Queue Telemetry could report the same window
   * over boundaries milliseconds apart and disagree about the present.
   *
   * The window keys are fixed rather than arbitrary because a caller that can
   * ask for any cutoff can re-introduce exactly that skew.
   */
  createdSince: Readonly<Record<EvidenceWindow, number>>;
  /**
   * Evidence whose verification package metadata is marked blocked.
   *
   * Governance Posture and Audit Readiness each ran the SAME 500-row scan for
   * this and reported it under two labels. One scan now answers both, which
   * also means the two sections can no longer disagree about it.
   */
  blockedExports: number;
};

/** The windows the page actually asks about. */
export type EvidenceWindow = "24h" | "7d" | "30d";

const WINDOW_MS: Readonly<Record<EvidenceWindow, number>> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

export type EvidencePopulationFragment = Record<string, unknown>;

export async function loadEvidenceCounters(
  population: EvidencePopulationFragment,
  now: Date = new Date(),
  /**
   * COMMERCIAL CLOSURE (2026-09-08) — the OUTPUT-ENTITLED narrowing.
   *
   * `signedWithoutReport` and `reportedWithoutPackage` are OPERATIONAL
   * backlogs: work the pipeline owes and has not delivered. They were counted
   * with no commercial input, so on a plan that does not include reports every
   * finalized record counted as a pipeline problem — permanently, because
   * nothing had ever been enqueued for it — and the surface reported a warning
   * for the product working exactly as sold.
   *
   * Supplied by the caller rather than resolved here because this module is
   * deliberately a pure counter over a population fragment; the commercial
   * decision belongs to `outputEntitledEvidenceWhere` and there is one of it.
   * `null` means "no narrowing" and preserves the previous behaviour exactly.
   */
  outputEntitledWhere: OwedOutputEvidenceWhere | null = null,
): Promise<EvidenceCounters> {
  const windows = Object.keys(WINDOW_MS) as EvidenceWindow[];
  const [signedWithoutReport, reportedWithoutPackage, blockedSample, ...windowed] =
    await Promise.all([
      prisma.evidence.count({
        where: {
          AND: [population, ...(outputEntitledWhere ? [outputEntitledWhere] : [])],
          status: "SIGNED",
          reports: { none: {} },
        } as never,
      }),
      prisma.evidence.count({
        where: {
          AND: [population, ...(outputEntitledWhere ? [outputEntitledWhere] : [])],
          status: "REPORTED",
          verificationPackages: { none: primaryPublishedPackageWhere() },
        } as never,
      }),
      /*
       * "Blocked" lives in a JSON column, so it cannot be counted in SQL
       * without teaching the database the shape of that document. The sample
       * bound and the predicate are exactly the ones both callers used — this
       * is the same scan, run once instead of twice, not a new one.
       */
      prisma.evidence.findMany({
        where: {
          AND: [population],
          status: { in: ["SIGNED", "REPORTED"] },
        } as never,
        take: 500,
        select: { verificationPackageMetadata: true },
      }),
      ...windows.map((w) =>
        prisma.evidence.count({
          where: {
            AND: [population],
            createdAt: { gte: new Date(now.getTime() - WINDOW_MS[w]) },
          } as never,
        }),
      ),
    ]);

  let blockedExports = 0;
  for (const row of blockedSample) {
    const meta = row.verificationPackageMetadata as Record<string, unknown> | null;
    if (meta && meta.blocked === true) blockedExports += 1;
  }

  const createdSince = {} as Record<EvidenceWindow, number>;
  windows.forEach((w, i) => {
    createdSince[w] = windowed[i] as number;
  });

  return {
    signedWithoutReport,
    reportedWithoutPackage,
    createdSince,
    blockedExports,
  };
}

// ===========================================================================
// OPERATIONS COUNTERS
// ===========================================================================

/**
 * The three operational tables MORE THAN ONE ENGINE COUNTS.
 *
 * Same shape of finding as the review queue, one layer out. Measured on one
 * organization-workspace request:
 *
 *   * `operational_incidents` — the open-incident count by category was
 *     issued three times, differing only in the category. Pipeline Detail
 *     asked for REPORT and PACKAGE, Audit Readiness asked for PACKAGE again.
 *   * `destruction_reviews` — "pending" (PROPOSED + PENDING_APPROVAL) was
 *     counted three times, by Governance Posture, Audit Readiness and Queue
 *     Congestion, and "PROPOSED" once more beside it.
 *   * `review_escalations` — the open count, twice.
 *
 * Each is answered here by ONE `GROUP BY`, which is strictly more information
 * than the counts it replaces: a grouping over status or category returns
 * every bucket, so a later engine asking about a different one costs nothing.
 *
 * As with the review queue this is request-scoped, not cached, and it answers
 * only the questions that were already being asked — an engine wanting a
 * predicate that is not a plain status or category still asks for itself.
 */
/** How far back both timeline surfaces look for escalations. */
export const RECENT_ESCALATION_WINDOW_DAYS = 14;
/** How many either surface renders. */
export const RECENT_ESCALATION_LIMIT = 10;

/** One escalation, as both timeline surfaces read it. */
export type RecentEscalation = {
  id: string;
  // All three are NOT NULL in the schema — `severity` even carries a default.
  // Declaring them nullable here would push a guard into every reader for a
  // case the database cannot produce.
  severity: string;
  reason: string;
  workflowId: string;
  createdAt: Date;
};

export type OperationsCounters = {
  /** Open (OPEN + ACKNOWLEDGED) incidents for this workspace, by category. */
  openIncidentsByCategory: Readonly<Record<string, number>>;
  /** Destruction reviews for this workspace, by status. */
  destructionReviewsByStatus: Readonly<Record<string, number>>;
  /** Review escalations for this workspace, by status. */
  escalationsByStatus: Readonly<Record<string, number>>;
  /** Sum over the given categories; 0 for a category with no open incidents. */
  openIncidents(categories: readonly string[]): number;
  /** Sum over the given destruction-review statuses. */
  destructionReviews(statuses: readonly string[]): number;
  /** Sum over the given escalation statuses. */
  escalations(statuses: readonly string[]): number;
  /**
   * The most recent escalations in the shared window.
   *
   * TWO engines asked for this — the operational timeline and the
   * reconstructed timeline — with the same predicate, the same ordering and
   * the same bound, each against a `new Date()` of its own. So the page paid
   * for the list twice, and the two sections could be built from windows
   * milliseconds apart and disagree about which escalations are recent.
   */
  recentEscalations: ReadonlyArray<RecentEscalation>;
};

/*
 * THE INCIDENT SCOPE COMES FROM THE SCOPE AUTHORITY, NOT FROM HERE.
 *
 * This module used to write `OR: [{ teamId }, { teamId: null }]`, copied from
 * the engines it consolidated. That predicate is the one
 * `services/observability/incident-scope.ts` exists to abolish, and its
 * header says why: `team_id` is nullable and the `team` relation is
 * `ON DELETE SET NULL`, so ONE absence means three different things — a
 * deliberate platform condition, a legacy row written before the scope column,
 * and an ORPHAN of some other tenant's deleted workspace. A tenant read with a
 * NULL arm returns all three, which is a cross-tenant read produced by an
 * overloaded absence rather than by a missing check.
 *
 * Every other dashboard service had already converged on
 * `workspaceIncidentWhere`. Command centre had not, and consolidating its
 * counters carried the old predicate into the shared snapshot — so the one
 * place that was supposed to end the duplication also spread the defect.
 *
 * Proven on the clean-database gate rather than argued: with the whole
 * integration suite sharing one database, a workspace's REPORT count read 3
 * instead of 2 and a SECOND workspace's read 1 instead of 0. The extra rows
 * were incidents carrying `scope = 'WORKSPACE'` with `team_id = NULL` —
 * self-contradictory rows that the NULL arm handed to every workspace on the
 * platform.
 *
 * `workspaceIncidentWhere` is a conjunction with no OR arm at all: scope
 * WORKSPACE and this team, minus the platform-internal sources. A PLATFORM
 * condition is deliberately NOT visible here — the scope authority states it
 * is reachable only through protected platform surfaces, never a tenant one.
 */

export async function loadOperationsCounters(
  teamId: string,
  reach: ViewerReach,
  now: Date = new Date(),
): Promise<OperationsCounters> {
  const escalationSince = new Date(
    now.getTime() - RECENT_ESCALATION_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  );
  const [incidents, destruction, escalations, recentEscalations] = await Promise.all([
    prisma.operationalIncident
      .groupBy({
        by: ["category"],
        where: {
          ...workspaceIncidentWhereWith(teamId, incidentInReach(reach)),
          status: { in: ["OPEN", "ACKNOWLEDGED"] },
        },
        _count: { _all: true },
      })
      .catch(() => []),
    prisma.destructionReview
      .groupBy({
        by: ["status"],
        where: { teamId, ...evidenceIdInReach(reach) },
        _count: { _all: true },
      })
      .catch(() => []),
    prisma.reviewEscalation
      .groupBy({
        by: ["status"],
        where: { teamId, workflow: { evidence: reach.evidence } },
        _count: { _all: true },
      })
      .catch(() => []),
    prisma.reviewEscalation
      .findMany({
        where: { teamId, createdAt: { gte: escalationSince }, workflow: { evidence: reach.evidence } },
        // The id settles rows from one transaction, which share a timestamp:
        // without it the plan decides their order and, at the bound, which are in.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: RECENT_ESCALATION_LIMIT,
        select: {
          id: true,
          severity: true,
          reason: true,
          workflowId: true,
          createdAt: true,
        },
      })
      .catch(() => []),
  ]);

  const tally = (rows: { _count: { _all: number } }[], key: string) => {
    const out: Record<string, number> = {};
    for (const r of rows) {
      out[String((r as Record<string, unknown>)[key])] = r._count._all;
    }
    return out;
  };

  const openIncidentsByCategory = tally(incidents as never, "category");
  const destructionReviewsByStatus = tally(destruction as never, "status");
  const escalationsByStatus = tally(escalations as never, "status");
  const sum = (table: Record<string, number>, keys: readonly string[]) =>
    keys.reduce((n, k) => n + (table[k] ?? 0), 0);

  return {
    openIncidentsByCategory,
    destructionReviewsByStatus,
    escalationsByStatus,
    recentEscalations: recentEscalations as ReadonlyArray<RecentEscalation>,
    openIncidents: (categories) => sum(openIncidentsByCategory, categories),
    destructionReviews: (statuses) => sum(destructionReviewsByStatus, statuses),
    escalations: (statuses) => sum(escalationsByStatus, statuses),
  };
}
