/**
 * Closure 2026-11-29 (UX-07) — the category colour of every Monitoring card,
 * in one place. It follows the Workload summary cards
 * (MultiStageReviewSummaryCard: first review = info, second review = warning,
 * conflict = danger, resolved = success): the colour names what a figure is
 * ABOUT and never changes with its value.
 *
 *   info     — queue volume and throughput (work in, work done)
 *   accent   — the viewer's own share and time measures
 *   warning  — deadlines approaching and escalations (things that interrupt)
 *   danger   — deadlines missed, critical escalations, QC failures
 *   success  — favourable outcomes (approved, resolved)
 *
 * Severity is NOT expressed here. A worded "Needs attention" / "Watch" badge is
 * added only where an objective rule exists (a deadline has passed, a due-soon
 * window is reached, a critical escalation is active). Rates (approval,
 * escalation, disagreement, QC failure) carry no severity: no approved product
 * thresholds exist for them, so the PR #14 thresholds (20/50 %, 10/30 %,
 * 5/20 %) were removed rather than kept as an unsupported classification.
 */
import type { MonitoringCardIdentity } from "../../components/reviewer-experience/MonitoringCard";

export const MONITORING_CARD_IDENTITY = {
  // Deadlines → Workspace pressure
  unassigned: "info",
  dueSoon: "warning",
  overdue: "danger",
  assignedToMe: "accent",
  escalatedReviews: "warning",
  activeEscalations: "warning",
  criticalEscalations: "danger",
  // Metrics (7 days)
  reviewsDecided: "info",
  approvalRate: "success",
  escalationRate: "warning",
  disagreementRate: "accent",
  qcFailureRate: "danger",
  avgDuration: "info",
  // Escalation analytics
  activeNow: "warning",
  openedInRange: "info",
  resolvedInRange: "success",
  meanResolution: "accent",
} as const satisfies Record<string, MonitoringCardIdentity>;
