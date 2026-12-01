/**
 * Phase 25.5 — Reviewer-ops analytics.
 *
 * Two operator-readable analytics surfaces:
 *
 *   1. Escalation analytics — trend by day, hotspots by reason, mean
 *      resolution time, total open / resolved.
 *   2. Reviewer performance — per-reviewer rollups over a date range.
 *
 * Hard rules:
 *   - No private reviewer note text — only structured counts.
 *   - No legal-hold reason text. No raw evidence content.
 *   - Range is bounded (max 90 days). Routes pass the bounds; the
 *     service double-checks.
 *   - Operator-readable wording only; the catalog of allowed labels
 *     is `REVIEWER_OPS_ALLOWED_LABELS`.
 */

import { loadCurrentReviewDecisions } from "../evidence-review/review-outcome.service.js";
import type { PrismaClient } from "@prisma/client";
import {
  REVIEW_ESCALATION_ACTIVE_STATUSES,
  REVIEW_ESCALATION_REASONS,
  type EscalationAnalyticsBucket,
  type EscalationAnalyticsHotspot,
  type EscalationAnalyticsProjection,
  type ReviewEscalationReason,
  type ReviewerPerformanceProjection,
  type ReviewerPerformanceRow,
  computeReviewerOpsSlaSnapshot,
  presentReviewSlaDimensions,
  reviewSlaInputFromRow,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { evidenceVisibleThroughCasesWhere } from "../cases/case-visibility.js";
import { activeEscalationWhere } from "./review-count-definitions.js";
import { withReadTimeSlaFacts } from "./review-sla-read-facts.js";
import { SLA_FACT_SELECT, readTimeSlaStatus, resolvePolicyDueSoonHours } from "./review-sla-membership.js";
import { bump } from "../ops/metrics.service.js";

// -----------------------------------------------------------------------------
// Range helper
// -----------------------------------------------------------------------------

export const ANALYTICS_RANGE_MAX_DAYS = 90;
export const ANALYTICS_RANGE_DEFAULT_DAYS = 30;

function boundRange(days?: number): { startUtc: Date; endUtc: Date } {
  const range = Math.min(
    Math.max(Math.floor(days ?? ANALYTICS_RANGE_DEFAULT_DAYS), 1),
    ANALYTICS_RANGE_MAX_DAYS,
  );
  const endUtc = new Date();
  const startUtc = new Date(endUtc.getTime() - range * 86400_000);
  return { startUtc, endUtc };
}

function dayBucket(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// -----------------------------------------------------------------------------
// Escalation analytics
// -----------------------------------------------------------------------------

export async function getEscalationAnalytics(
  input: { teamId: string; rangeDays?: number; viewerUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<EscalationAnalyticsProjection> {
  const { startUtc, endUtc } = boundRange(input.rangeDays);
  const workflow = { evidence: evidenceVisibleThroughCasesWhere(input.viewerUserId) };

  const [openTotal, activeBeforeRange, inRangeRows, resolvedRows] = await Promise.all([
    client.reviewEscalation.count({
      where: {
        teamId: input.teamId,
        workflow,
        ...activeEscalationWhere(),
      },
    }),
    client.reviewEscalation.count({
      where: {
        teamId: input.teamId,
        workflow,
        ...activeEscalationWhere(),
        createdAt: { lt: startUtc },
      },
    }),
    client.reviewEscalation.findMany({
      where: {
        teamId: input.teamId,
        workflow,
        createdAt: { gte: startUtc, lte: endUtc },
      },
      select: {
        id: true,
        reason: true,
        status: true,
        createdAt: true,
        resolvedAtUtc: true,
        suppressedAtUtc: true,
      },
    }),
    client.reviewEscalation.findMany({
      where: {
        teamId: input.teamId,
        workflow,
        resolvedAtUtc: { gte: startUtc, lte: endUtc, not: null },
      },
      select: {
        createdAt: true,
        resolvedAtUtc: true,
        reason: true,
      },
    }),
  ]);

  // ---------- Daily buckets ----------
  const buckets = new Map<string, EscalationAnalyticsBucket>();
  // Seed buckets so the UI gets a contiguous range with zeros.
  for (
    let d = new Date(startUtc);
    d <= endUtc;
    d = new Date(d.getTime() + 86400_000)
  ) {
    const key = dayBucket(d);
    buckets.set(key, {
      dayBucket: key,
      opened: 0,
      resolved: 0,
      suppressed: 0,
    });
  }
  for (const row of inRangeRows) {
    const openedKey = dayBucket(row.createdAt);
    const ob = buckets.get(openedKey);
    if (ob) ob.opened += 1;
    if (row.resolvedAtUtc) {
      const rb = buckets.get(dayBucket(row.resolvedAtUtc));
      if (rb) rb.resolved += 1;
    }
    if (row.suppressedAtUtc) {
      const sb = buckets.get(dayBucket(row.suppressedAtUtc));
      if (sb) sb.suppressed += 1;
    }
  }
  const byDay = Array.from(buckets.values()).sort((a, b) =>
    a.dayBucket < b.dayBucket ? -1 : 1,
  );

  // ---------- Mean resolution time ----------
  let totalMs = 0;
  let resolvedCount = 0;
  for (const r of resolvedRows) {
    if (r.resolvedAtUtc) {
      totalMs += r.resolvedAtUtc.getTime() - r.createdAt.getTime();
      resolvedCount += 1;
    }
  }
  const meanResolutionMs =
    resolvedCount > 0 ? Math.round(totalMs / resolvedCount) : null;

  // ---------- Hotspots by reason ----------
  const hotspotMap = new Map<
    ReviewEscalationReason,
    { open: number; resolved: number; totalMs: number; resolvedCount: number }
  >();
  for (const reason of REVIEW_ESCALATION_REASONS) {
    hotspotMap.set(reason, {
      open: 0,
      resolved: 0,
      totalMs: 0,
      resolvedCount: 0,
    });
  }
  let otherReasonActive = 0;
  for (const row of inRangeRows) {
    const r = row.reason as ReviewEscalationReason;
    const slot = hotspotMap.get(r);
    const active = (REVIEW_ESCALATION_ACTIVE_STATUSES as readonly string[]).includes(row.status);
    if (!slot) {
      if (active) otherReasonActive += 1;
      continue;
    }
    if (active) {
      slot.open += 1;
    }
    if (row.resolvedAtUtc) {
      slot.resolved += 1;
      slot.totalMs += row.resolvedAtUtc.getTime() - row.createdAt.getTime();
      slot.resolvedCount += 1;
    }
  }
  const hotspots: EscalationAnalyticsHotspot[] = Array.from(
    hotspotMap.entries(),
  )
    .map(([reason, slot]) => ({
      reason,
      openCount: slot.open,
      resolvedCount: slot.resolved,
      meanResolutionMs:
        slot.resolvedCount > 0
          ? Math.round(slot.totalMs / slot.resolvedCount)
          : null,
    }))
    .filter((h) => h.openCount > 0 || h.resolvedCount > 0)
    .sort((a, b) => b.openCount - a.openCount);

  bump("reviewer_analytics_viewed_total");

  return {
    range: {
      startUtc: startUtc.toISOString(),
      endUtc: endUtc.toISOString(),
    },
    totalOpen: openTotal,
    activeRaisedBeforeRange: activeBeforeRange,
    activeOtherReasonInRange: otherReasonActive,
    totalOpenedInRange: inRangeRows.length,
    totalResolvedInRange: resolvedRows.length,
    meanResolutionMs,
    byDay,
    hotspots,
  };
}

// -----------------------------------------------------------------------------
// Reviewer performance
// -----------------------------------------------------------------------------

/**
 * TEAM-SPEC §2.8 (2026-11-23) — a reviewer row says "no data" instead of a
 * fabricated value: `slaComplianceRate` is null with no completed review in
 * range, `meanResolutionMs` null with no assignment time, `capacityScore` null
 * with no workload snapshot. The shared ReviewerPerformanceRow type carries
 * the nullable fields.
 */

const COMPLETED_REVIEW_STATUSES = ["APPROVED_INTERNAL", "REJECTED_INSUFFICIENT", "CLOSED"] as const;

export async function getReviewerPerformance(
  input: { teamId: string; rangeDays?: number; limit?: number; viewerUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<ReviewerPerformanceProjection> {
  const { startUtc, endUtc } = boundRange(input.rangeDays);
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);

  // TEAM-SPEC §2.8 — bounded in the DATABASE to the work the projection is
  // about: assigned reviews still active, plus reviews completed inside the
  // range. It used to load every assigned workflow the workspace ever had
  // (and resolve each one's decision), so the cost grew with history rather
  // than with the window asked for.
  const rows = await client.evidenceReviewWorkflow.findMany({
    where: {
      teamId: input.teamId,
      assignedToUserId: { not: null },
      evidence: evidenceVisibleThroughCasesWhere(input.viewerUserId),
      OR: [
        { status: { notIn: [...COMPLETED_REVIEW_STATUSES] as never } },
        { completedAtUtc: { gte: startUtc, lte: endUtc } },
      ],
    },
    select: {
      // D-16 / Monitoring — the deadline columns, read as the badge reads them.
      ...SLA_FACT_SELECT,
      assignedToUserId: true,
      status: true,
      escalationLevel: true,
      // T-050 (stage C) — escalated by query, not by the pointer.
      escalations: { where: activeEscalationWhere(), select: { id: true }, take: 1 },
      completedAtUtc: true,
      assignedAtUtc: true,
      lastReviewedAt: true,
      reopenCount: true,
      // The current-round decision is read from these (2026-10-24).
      id: true,
      teamId: true,
      evidenceId: true,
      decisionRound: true,
    },
  });

  type Agg = {
    active: number;
    completedInRange: number;
    approvedInRange: number;
    rejectedInRange: number;
    overdue: number;
    escalated: number;
    totalResolutionMs: number;
    resolvedCount: number;
    slaCompliantCompleted: number;
    completedTotal: number;
  };
  const agg = new Map<string, Agg>();
  function slot(userId: string): Agg {
    let s = agg.get(userId);
    if (s) return s;
    s = {
      active: 0,
      completedInRange: 0,
      approvedInRange: 0,
      rejectedInRange: 0,
      overdue: 0,
      escalated: 0,
      totalResolutionMs: 0,
      resolvedCount: 0,
      slaCompliantCompleted: 0,
      completedTotal: 0,
    };
    agg.set(userId, s);
    return s;
  }

  const completedInRange = (r: (typeof rows)[number]): boolean =>
    r.completedAtUtc !== null && r.completedAtUtc >= startUtc && r.completedAtUtc <= endUtc;

  // Verdicts come from the CURRENT round's decision, not the stored status
  // (2026-10-24: an approved review that was then closed counted as neither).
  // Only the rows that count a verdict (completed in range) are resolved, so
  // the per-workflow second-review lookup inside the decision loader runs for
  // the window's completions only, never for active work.
  const decisions = await loadCurrentReviewDecisions(
    rows
      .filter(completedInRange)
      .map((r) => ({ id: r.id, teamId: r.teamId ?? null, evidenceId: r.evidenceId, status: String(r.status), decisionRound: r.decisionRound })),
    client,
  );
  // Monitoring consistency (section K) — "Overdue" is ACTIVE work whose badge
  // reads Overdue now (the Deadlines card's and the Overdue view's reading); it
  // used to read the stored latch, which also counted reviews completed in the
  // range that had once been swept BREACHED. "On time" is computed from the
  // review's own deadlines and facts: completed reviews that had a deadline,
  // on time when no presented deadline was met late. A review completed
  // between its deadline and the next sweep used to count as on time, and one
  // with no deadline at all counted as compliant.
  const now = new Date();
  const factRows = await withReadTimeSlaFacts(rows, client);
  const policyDueSoonHours = factRows.some((r) => r.slaDueSoonHours == null)
    ? await resolvePolicyDueSoonHours(input.teamId, client)
    : undefined;
  for (const r of factRows) {
    if (!r.assignedToUserId) continue;
    const s = slot(r.assignedToUserId);
    const isCompleted = (COMPLETED_REVIEW_STATUSES as readonly string[]).includes(String(r.status));
    if (!isCompleted) s.active += 1;
    if (!isCompleted && readTimeSlaStatus(r, now, policyDueSoonHours ?? 6) === "BREACHED") {
      s.overdue += 1;
    }
    // The shared "escalated review": open, with status ESCALATED or an active escalation.
    if (!isCompleted && (r.status === "ESCALATED" || r.escalations.length > 0)) {
      s.escalated += 1;
    }
    if (r.completedAtUtc && completedInRange(r)) {
      s.completedInRange += 1;
      if (decisions.get(r.id) === "APPROVED") s.approvedInRange += 1;
      if (decisions.get(r.id) === "NOT_ACCEPTED") s.rejectedInRange += 1;
      if (r.assignedAtUtc) {
        s.totalResolutionMs +=
          r.completedAtUtc.getTime() - r.assignedAtUtc.getTime();
        s.resolvedCount += 1;
      }
      const deadlines = presentReviewSlaDimensions(
        computeReviewerOpsSlaSnapshot(reviewSlaInputFromRow(r, { nowUtc: now, dueSoonHours: policyDueSoonHours })),
      );
      if (deadlines.length > 0) {
        s.completedTotal += 1;
        if (deadlines.every((d) => d.metOnTime !== false)) s.slaCompliantCompleted += 1;
      }
    }
  }

  // Capacity score per reviewer is the most-recent snapshot — asked only for
  // the reviewers in this projection, one latest row each.
  const reviewerIds = [...agg.keys()];
  const recent =
    reviewerIds.length === 0
      ? []
      : await client.reviewerWorkloadSnapshot.findMany({
          where: { teamId: input.teamId, reviewerUserId: { in: reviewerIds } },
          orderBy: { computedAtUtc: "desc" },
          distinct: ["reviewerUserId"],
          select: {
            reviewerUserId: true,
            capacityScore: true,
            computedAtUtc: true,
          },
        });
  const latestCapacity = new Map<string, number>();
  for (const r of recent) {
    if (!latestCapacity.has(r.reviewerUserId)) {
      latestCapacity.set(r.reviewerUserId, r.capacityScore);
    }
  }

  const projectedRows: ReviewerPerformanceRow[] = Array.from(agg.entries())
    .map(([reviewerUserId, s]) => {
      const meanResolutionMs =
        s.resolvedCount > 0
          ? Math.round(s.totalResolutionMs / s.resolvedCount)
          : null;
      const slaComplianceRate =
        s.completedTotal > 0
          ? s.slaCompliantCompleted / s.completedTotal
          : null;
      return {
        reviewerUserId,
        active: s.active,
        completedInRange: s.completedInRange,
        approvedInRange: s.approvedInRange,
        rejectedInRange: s.rejectedInRange,
        overdue: s.overdue,
        escalated: s.escalated,
        meanResolutionMs,
        slaComplianceRate,
        capacityScore: latestCapacity.get(reviewerUserId) ?? null,
      };
    })
    .sort((a, b) => {
      // Heavy load first — overdue + escalated dominate.
      const aScore = a.overdue * 4 + a.escalated * 3 + a.active;
      const bScore = b.overdue * 4 + b.escalated * 3 + b.active;
      return bScore - aScore;
    })
    .slice(0, limit);

  bump("reviewer_analytics_viewed_total");

  return {
    range: {
      startUtc: startUtc.toISOString(),
      endUtc: endUtc.toISOString(),
    },
    rows: projectedRows,
  };
}
