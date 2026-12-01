/**
 * Team review closure (D-16) — THE read-time SLA membership.
 *
 * The Inbox's Overdue / Due soon views, the Monitoring deadline counts and the
 * reviewer workload counts used to filter on the stored `slaStatus`, which only
 * the sweep refreshes. The row badge is computed against the clock. Between two
 * sweeps the two disagreed: a deadline that had just passed read "Overdue" on
 * the badge while the review was absent from the Overdue view and count, and a
 * review assigned after missing its assignment deadline read "On track" while it
 * still sat in Overdue.
 *
 * Every reader now classifies with the badge's own function and facts:
 * `storedReviewSlaStatus` over the read-time facts (`withReadTimeSlaFacts`),
 * the current time, and the workspace's due-soon window (a row's stamped
 * window wins, exactly as the sweep reads it). The stored column remains the
 * sweep's transition latch — it decides when the breach event, the overdue
 * e-mail and the automatic escalation fire, once — and no read writes it.
 *
 * Efficiency: SQL narrows to a SUPERSET (open, not paused, an own deadline at
 * or before the horizon whose fact is not recorded) using the deadline columns;
 * only those candidates are classified in memory. The read-time facts can only
 * REMOVE a candidate (a first decision filled from the log, a deadline stamped
 * after its fact), never add one, so the superset is exact enough to page with
 * a bounded over-fetch.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import {
  REVIEW_FINISHED_DB_STATUSES,
  REVIEWER_OPS_DEFAULT_SLA_POLICY,
  storedReviewSlaStatus,
  type ReviewSlaRowFacts,
} from "@proovra/shared";

import { resolveEffectiveSlaPolicy } from "./sla-policy.service.js";
import { withReadTimeSlaFacts } from "./review-sla-read-facts.js";

export type SlaView = "OVERDUE" | "DUE_SOON";

export type SlaReadWindow = {
  /** The workspace's due-soon window (hours): the fallback for unstamped rows. */
  policyDueSoonHours: number;
  /** The widest window any open row of the workspace can be read with. */
  maxDueSoonHours: number;
};

/** The workspace's due-soon window, resolved as the sweep resolves it. */
export async function resolvePolicyDueSoonHours(teamId: string, client: PrismaClient): Promise<number> {
  const { policy } = await resolveEffectiveSlaPolicy({ teamId }, client);
  return policy.dueSoonHours;
}

export async function resolveSlaReadWindow(teamId: string, client: PrismaClient): Promise<SlaReadWindow> {
  const [policyDueSoonHours, widest] = await Promise.all([
    resolvePolicyDueSoonHours(teamId, client),
    client.evidenceReviewWorkflow.aggregate({
      where: { teamId, status: { notIn: [...REVIEW_FINISHED_DB_STATUSES] as never }, slaDueSoonHours: { not: null } },
      _max: { slaDueSoonHours: true },
    }),
  ]);
  return {
    policyDueSoonHours,
    maxDueSoonHours: Math.max(policyDueSoonHours, widest._max.slaDueSoonHours ?? 0),
  };
}

/** The columns the classification reads (plus `id` for the read-time facts). */
export const SLA_FACT_SELECT = {
  id: true,
  slaPausedAtUtc: true,
  assignmentDueAtUtc: true,
  assignedAtUtc: true,
  firstResponseDueAtUtc: true,
  lastReviewedAt: true,
  firstDecidedAtUtc: true,
  dueAt: true,
  completionDueAtUtc: true,
  completedAtUtc: true,
  closedAt: true,
  escalationDueAtUtc: true,
  escalatedAtUtc: true,
  slaDueSoonHours: true,
} as const satisfies Prisma.EvidenceReviewWorkflowSelect;

/** An own deadline at or before `horizon` whose fact is not on the row. */
function deadlineByWhere(horizon: Date): Prisma.EvidenceReviewWorkflowWhereInput[] {
  return [
    { assignmentDueAtUtc: { lte: horizon }, assignedAtUtc: null },
    { firstResponseDueAtUtc: { lte: horizon }, firstDecidedAtUtc: null },
    { dueAt: { lte: horizon } },
    { dueAt: null, completionDueAtUtc: { lte: horizon } },
  ];
}

/**
 * A breach no read-time fact can undo: the review has not finished, and an
 * assignment deadline passed unassigned, a first-review deadline passed with no
 * decision on the log, or the completion deadline passed.
 */
function certainlyBreachedWhere(now: Date): Prisma.EvidenceReviewWorkflowWhereInput {
  // Every comparison is guarded with `not: null`: this predicate is NEGATED,
  // and `NOT (NULL <= now)` is NULL in SQL, which would drop every row with a
  // missing deadline column from the Due soon candidates.
  return {
    completedAtUtc: null,
    closedAt: null,
    OR: [
      { assignmentDueAtUtc: { not: null, lte: now }, assignedAtUtc: null },
      {
        firstResponseDueAtUtc: { not: null, lte: now },
        firstDecidedAtUtc: null,
        reviewDecisions: { none: {} },
      },
      { dueAt: { not: null, lte: now } },
      { dueAt: null, completionDueAtUtc: { not: null, lte: now } },
    ],
  };
}

/**
 * The SQL candidate set for a view: open, not paused (a paused review is in
 * neither view), and an own deadline inside the view's horizon. Due soon also
 * leaves out the reviews that are certainly overdue, so a large overdue backlog
 * is never scanned to fill a Due soon page.
 */
export function slaViewCandidateWhere(view: SlaView, now: Date, window: SlaReadWindow): Prisma.EvidenceReviewWorkflowWhereInput {
  const horizon = view === "OVERDUE" ? now : new Date(now.getTime() + window.maxDueSoonHours * 3_600_000);
  return {
    status: { notIn: [...REVIEW_FINISHED_DB_STATUSES] as never },
    slaPausedAtUtc: null,
    OR: deadlineByWhere(horizon),
    ...(view === "DUE_SOON" ? { NOT: certainlyBreachedWhere(now) } : {}),
  };
}

/** The badge's reading of one row (read-time facts already applied). */
export function readTimeSlaStatus(row: ReviewSlaRowFacts, now: Date, policyDueSoonHours: number) {
  return storedReviewSlaStatus(row, { nowUtc: now, dueSoonHours: policyDueSoonHours });
}

export function isInSlaView(view: SlaView, row: ReviewSlaRowFacts, now: Date, policyDueSoonHours: number): boolean {
  const status = readTimeSlaStatus(row, now, policyDueSoonHours);
  return view === "OVERDUE" ? status === "BREACHED" : status === "DUE_SOON";
}

/**
 * Keeps the rows of `rows` that belong to `view` under the badge's reading.
 * Applies the read-time facts itself; returns the ORIGINAL row objects.
 */
export async function filterSlaView<T extends ReviewSlaRowFacts & { id: string }>(
  view: SlaView,
  rows: ReadonlyArray<T>,
  ctx: { now: Date; policyDueSoonHours: number },
  client: PrismaClient,
): Promise<T[]> {
  if (rows.length === 0) return [];
  const facts = new Map((await withReadTimeSlaFacts(rows, client)).map((r) => [r.id, r]));
  return rows.filter((r) => isInSlaView(view, facts.get(r.id) ?? r, ctx.now, ctx.policyDueSoonHours));
}

/** Upper bound on candidates one count classifies. */
export const SLA_COUNT_CAP = 5000;

export type SlaViewCounts = {
  overdue: number;
  dueSoon: number;
  /** True when more candidates existed than one count classifies: the figures are lower bounds. */
  capped: boolean;
};

/**
 * Overdue and Due soon counts under `scope` (team + reach + any narrowing, e.g.
 * the assignee), by the same classification the views use. One candidate read
 * (deadline columns only), one batched read-time fact pass.
 */
export async function countSlaViews(
  scope: Prisma.EvidenceReviewWorkflowWhereInput,
  ctx: { now: Date; window: SlaReadWindow },
  client: PrismaClient,
): Promise<SlaViewCounts> {
  const horizon = new Date(ctx.now.getTime() + ctx.window.maxDueSoonHours * 3_600_000);
  const candidates = await client.evidenceReviewWorkflow.findMany({
    where: {
      AND: [
        scope,
        { status: { notIn: [...REVIEW_FINISHED_DB_STATUSES] as never }, slaPausedAtUtc: null, OR: deadlineByWhere(horizon) },
      ],
    },
    select: SLA_FACT_SELECT,
    orderBy: { id: "asc" },
    take: SLA_COUNT_CAP + 1,
  });
  const capped = candidates.length > SLA_COUNT_CAP;
  if (capped) candidates.pop();
  const facts = await withReadTimeSlaFacts(candidates, client);
  let overdue = 0;
  let dueSoon = 0;
  for (const r of facts) {
    const status = readTimeSlaStatus(r, ctx.now, ctx.window.policyDueSoonHours);
    if (status === "BREACHED") overdue += 1;
    else if (status === "DUE_SOON") dueSoon += 1;
  }
  return { overdue, dueSoon, capped };
}

/**
 * Review follow-up (D-16) — the SLA status a surface shows for each review
 * row: the badge's reading NOW for an open review (read-time facts, the
 * workspace's due-soon window), the stored value for a finished one (its
 * record). Never writes the stored column. Rows need `SLA_FACT_SELECT` plus
 * `teamId`, `status` and `slaStatus`. One fact pass; one policy read per
 * workspace, only when an open row has no stamped window.
 */
export async function readTimeSlaStatusById<
  T extends ReviewSlaRowFacts & { id: string; teamId: string | null; status: unknown; slaStatus: unknown },
>(rows: ReadonlyArray<T>, client: PrismaClient, now: Date = new Date()): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const finished = new Set<string>(REVIEW_FINISHED_DB_STATUSES);
  const open = rows.filter((r) => !finished.has(String(r.status)));
  for (const r of rows) if (finished.has(String(r.status))) out.set(r.id, r.slaStatus ? String(r.slaStatus) : null);
  if (open.length === 0) return out;
  const policyByTeam = new Map<string, number>();
  for (const teamId of new Set(open.filter((r) => r.slaDueSoonHours == null).map((r) => r.teamId))) {
    if (teamId) policyByTeam.set(teamId, await resolvePolicyDueSoonHours(teamId, client));
  }
  const facts = await withReadTimeSlaFacts(open, client);
  for (const r of facts) {
    // A stamped row reads its own window; the policy value is then unused.
    const policy = (r.teamId ? policyByTeam.get(r.teamId) : undefined) ?? REVIEWER_OPS_DEFAULT_SLA_POLICY.dueSoonHours;
    out.set(r.id, readTimeSlaStatus(r, now, policy));
  }
  return out;
}

/**
 * `countSlaViews` split by assignee, in ONE candidate read (review follow-up:
 * the Command Center's per-reviewer chips and the workload board read the
 * badge, not the stored latch). Reviews with no assignee are not counted.
 * `capped` as in `countSlaViews`: the figures are then lower bounds.
 */
export async function countSlaViewsByAssignee(
  scope: Prisma.EvidenceReviewWorkflowWhereInput,
  ctx: { now: Date; window: SlaReadWindow },
  client: PrismaClient,
): Promise<{ byAssignee: Map<string, { overdue: number; dueSoon: number }>; capped: boolean }> {
  const horizon = new Date(ctx.now.getTime() + ctx.window.maxDueSoonHours * 3_600_000);
  const candidates = await client.evidenceReviewWorkflow.findMany({
    where: {
      AND: [
        scope,
        { assignedToUserId: { not: null } },
        { status: { notIn: [...REVIEW_FINISHED_DB_STATUSES] as never }, slaPausedAtUtc: null, OR: deadlineByWhere(horizon) },
      ],
    },
    select: { ...SLA_FACT_SELECT, assignedToUserId: true },
    orderBy: { id: "asc" },
    take: SLA_COUNT_CAP + 1,
  });
  const capped = candidates.length > SLA_COUNT_CAP;
  if (capped) candidates.pop();
  const facts = await withReadTimeSlaFacts(candidates, client);
  const byAssignee = new Map<string, { overdue: number; dueSoon: number }>();
  for (const r of facts) {
    const who = (r as { assignedToUserId?: string | null }).assignedToUserId;
    if (!who) continue;
    const status = readTimeSlaStatus(r, ctx.now, ctx.window.policyDueSoonHours);
    if (status !== "BREACHED" && status !== "DUE_SOON") continue;
    const entry = byAssignee.get(who) ?? { overdue: 0, dueSoon: 0 };
    if (status === "BREACHED") entry.overdue += 1;
    else entry.dueSoon += 1;
    byAssignee.set(who, entry);
  }
  return { byAssignee, capped };
}
