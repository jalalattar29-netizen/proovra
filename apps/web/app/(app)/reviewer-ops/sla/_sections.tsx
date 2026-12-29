"use client";
import { escalationStageDe, openEscalationDe, stageExplanationDe } from "../../../../lib/reviewer-workspace/german-policy-copy";
import { monitoringLabel } from "../../../../lib/monitoring-option-copy";
import {usePublicCompletionCopy as useExpansionCopy} from "../../../../lib/public-completion-copy/use-public-completion-copy";

/**
 * Monitoring sections (stage D, T-078) built from the Phase 25 SLA dashboard:
 * `DeadlinesSection`, `WorkloadSection` and `EscalationAnalytics`. The
 * Monitoring page (`page.tsx`) renders them under one segmented control.
 *
 * Phase 25 — SLA Operations Dashboard.
 *
 * Workspace-level SLA telemetry: backlog totals, breached counts,
 * reviewer workload snapshot, top reviewers by load, escalation
 * pressure. Operator-readable only — no per-reviewer private text.
 *
 * TEAM-SPEC §2 item 8 / §3 (2026-11-23) — no fabricated figures:
 *   - `slaComplianceRate` is null when no review completed in the range; it
 *     reads "No completed reviews with a deadline in range", never 100% or 0%.
 *   - a null mean resolution or capacity reads "No data", never 0 h.
 *   - the by-stage "escalated" row counts reviews whose stored stage is
 *     ESCALATED (a manual escalation decision). An "open escalation" is an
 *     escalation record that is open, acknowledged or reassigned — the
 *     Escalations page's "Active" filter — so the two numbers can differ.
 *   - a failed dashboard read renders an error with Retry, never an endless
 *     "Loading…".
 *
 * TEAM-UI-SPEC §1/§3 (round 3): cards are `app-panel`, figures are
 * `app-metric-card` with the semantic metric tone, tables are `.app-table`
 * inside a scrolling `.app-table-surface`, and "View workspace health" lives
 * here (moved from the My reviews header) through `useHealthDestination`.
 */

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "../../../../lib/api";
import {
  NoWorkloadSnapshotsEmptyState,
  RuntimeStatusBanner,
} from "../../../../components/operational";
import { formatCellDateTime } from "../../../../lib/date";
import { reviewerIdentityLabel } from "../../../../lib/reviewer-workspace/reviewer-identity";
import { useOptionalPlatformContext } from "../../../../lib/platform-context/PlatformContextProvider";
import { MonitoringCard } from "../../../../components/reviewer-experience/MonitoringCard";
import { MONITORING_CARD_IDENTITY as ID } from "../../../../lib/reviewer-workspace/monitoring-card-identity";
import { MultiStageReviewSummaryCard } from "../../../../components/reviewer-experience/MultiStageReviewSummaryCard";
import { ReviewerRoutingRecommendationsPane } from "../../../../components/hidden-feature-panels/HiddenFeaturePanels";
import "../../../../components/reviewer-experience/review-surfaces.css";
import { escalationReasonLabel } from "../../../../lib/labels/governanceReviewLabels";
import { useReviewDestination } from "../../../../components/reviewer-experience/reviewDestination";
import { ReviewDestinationLink } from "../../../../components/reviewer-experience/ReviewDestinationLink";
import {
  OPEN_ESCALATION_DEFINITION,
  complianceLabel,
  hoursOrNoData,
  splitStageCounts,
  stageRowLabel,
} from "../../../../components/reviewer-experience/monitoringDisplay";

type EscalationAnalytics = {
  range: { startUtc: string; endUtc: string };
  totalOpen: number;
  /** Closure 2026-11-29 (UX-09) — reconcile Active now with the reason rows. */
  activeRaisedBeforeRange?: number;
  activeOtherReasonInRange?: number;
  totalOpenedInRange: number;
  totalResolvedInRange: number;
  meanResolutionMs: number | null;
  byDay: Array<{
    dayBucket: string;
    opened: number;
    resolved: number;
    suppressed: number;
  }>;
  hotspots: Array<{
    reason: string;
    openCount: number;
    resolvedCount: number;
    meanResolutionMs: number | null;
  }>;
};

type ReviewerPerformance = {
  range: { startUtc: string; endUtc: string };
  rows: Array<{
    reviewerUserId: string;
    /** T-085 — projected by the API (display name / masked e-mail). */
    reviewerDisplayName?: string | null;
    reviewerMaskedEmail?: string | null;
    active: number;
    completedInRange: number;
    approvedInRange: number;
    rejectedInRange: number;
    overdue: number;
    escalated: number;
    meanResolutionMs: number | null;
    /** TEAM-SPEC §2 item 8 — null when no review completed in the range. */
    slaComplianceRate: number | null;
    capacityScore: number | null;
  }>;
};

type DashboardResponse = {
  counts: {
    byStage: Record<string, number>;
    /** T-057 — open reviews by stage, finished reviews by outcome. */
    openByStage?: Record<string, number>;
    closedByStage?: Record<string, number>;
    /** T-052 — open reviews that are escalated (unit: reviews). */
    escalatedReviews?: number;
    /** D-16 — open reviews whose badge reads Overdue now (the Overdue view's size). */
    overdue: number;
    /** D-16 — open reviews whose badge reads Due soon now (the Due soon view's size). */
    dueSoon: number;
    /** Present when the server classified only the first N deadline candidates: the two figures are lower bounds. */
    slaCountsCapped?: boolean;
    unassigned: number;
    assignedToMe: number;
  };
  openEscalations: number;
  criticalEscalationsOpen: number;
  workloadTop: Array<{
    reviewerUserId: string;
    reviewerDisplayName?: string | null;
    reviewerMaskedEmail?: string | null;
    activeReviewCount: number;
    overdueReviewCount: number;
    dueSoonReviewCount: number;
    escalatedReviewCount: number;
    needsInfoReviewCount: number;
    capacityScore: number;
    computedAtUtc: string;
  }>;
  suggestions: Array<{
    reviewerUserId: string;
    reviewerDisplayName?: string | null;
    reviewerMaskedEmail?: string | null;
    capacityScore: number;
    activeReviewCount: number;
    overdueReviewCount: number;
    rationale: string;
  }>;
};

type ReviewReminder = {
  id: string;
  kind: string;
  status: "SCHEDULED" | "DELIVERED" | "SUPPRESSED" | "FAILED";
  safeSummary: string;
  createdAt: string;
};

const REMINDER_STATUS_LABEL: Record<ReviewReminder["status"], string> = {
  SCHEDULED: "Waiting to send",
  DELIVERED: "Emailed",
  SUPPRESSED: "Shown here only",
  FAILED: "Could not send",
};

/** The dashboard read the Deadlines and Workload sections share. */
export function useMonitoringDashboard(teamId: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    setError(null);
    // Section K — never keep another workspace's figures on screen while this
    // one loads (they would be presented as this workspace's).
    setData(null);
    apiFetch(`/v1/reviewer-ops/dashboard?teamId=${encodeURIComponent(teamId)}`, { method: "GET" })
      .then((r: DashboardResponse) => {
        if (cancelled) return;
        setData(r);
        setError(null);
      })
      .catch((err: { message?: string }) => {
        if (!cancelled) setError(toSafeUserError(err, { message: "Could not load the monitoring figures." }).message);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, error, retry };
}

/**
 * D-16 — a deadline count the server could classify only in part is a lower
 * bound ("5000+"), never presented as the exact figure.
 */
function atLeast(n: number, capped: boolean | undefined): number | string {
  return capped ? `${n}+` : n;
}

function DashboardPending({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  const expansionCopy = useExpansionCopy();
  return error ? (
    <div className="app-alert app-alert--danger" role="alert" data-sla-dashboard-error>
      {expansionCopy.text(error)}{" "}
      <button type="button" className="app-secondary-action" data-sla-dashboard-retry onClick={onRetry}>{expansionCopy.text("Retry")}</button>
    </div>
  ) : (
    <p className="app-field-help" aria-live="polite">{expansionCopy.text("Loading monitoring figures…")}</p>
  );
}

/** Monitoring → Deadlines: deadline pressure, open reviews by stage, reminders. */
export function DeadlinesSection({ teamId }: { teamId: string }) {
  const expansionCopy = useExpansionCopy();
  const { data, error, retry } = useMonitoringDashboard(teamId);
  const policyDestination = useReviewDestination("review.settings", { label: monitoringLabel("Review settings", expansionCopy.locale) });
  // Closure 2026-11-29 (M-R1) — a failed reminders read is said, with Retry;
  // it is never presented as "no reminders".
  const [reminders, setReminders] = useState<ReviewReminder[] | null | "failed">(null);
  const [remindersAttempt, setRemindersAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    apiFetch(`/v1/reviewer-ops/reminders?teamId=${encodeURIComponent(teamId)}`, { method: "GET" })
      .then((r: { reminders: ReviewReminder[] }) => {
        if (!cancelled) setReminders(r.reminders);
      })
      .catch(() => {
        if (!cancelled) setReminders("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, remindersAttempt]);

  return (
    <div className="review-monitoring-section" data-monitoring-section-body="deadlines">
      {/* Review automation only: these figures come from the review
          automation pass, so a stale pass is said here, in one line. */}
      <RuntimeStatusBanner requires={["reviewAutomation"]} />
      <p className="app-field-help" data-sla-dashboard-intro style={{ margin: 0 }}>{expansionCopy.text("A read-only operations dashboard of current SLA pressure: open reviews, overdue reviews and active escalations. Review deadlines are set in")}{" "}
        {policyDestination ? <ReviewDestinationLink destination={policyDestination} /> : expansionCopy.text("the workspace's review settings")}{expansionCopy.text(".")}</p>
      {!data ? (
        <DashboardPending error={error} onRetry={retry} />
      ) : (
        <>
          <section className="app-panel app-panel__body review-panel-stack">
            <h2 className="app-panel__title">{expansionCopy.text("Workspace pressure")}</h2>
            <div className="review-metric-grid">
              <MonitoringCard identity={ID.unassigned} label={expansionCopy.text("Unassigned reviews")} value={data.counts.unassigned} meta={monitoringLabel("Open reviews without a reviewer", expansionCopy.locale)} />
              <MonitoringCard
                identity={ID.dueSoon}
                label={expansionCopy.text("Reviews due soon")}
                value={atLeast(data.counts.dueSoon, data.counts.slaCountsCapped)}
                state={data.counts.dueSoon > 0 ? "watch" : null}
                meta={monitoringLabel("Inside the due-soon window", expansionCopy.locale)}
              />
              <MonitoringCard
                identity={ID.overdue}
                label={expansionCopy.text("Overdue reviews")}
                value={atLeast(data.counts.overdue, data.counts.slaCountsCapped)}
                state={data.counts.overdue > 0 ? "attention" : null}
                meta={monitoringLabel("Past a review deadline", expansionCopy.locale)}
              />
              <MonitoringCard identity={ID.assignedToMe} label={expansionCopy.text("Assigned to me")} value={data.counts.assignedToMe} meta={monitoringLabel("Open reviews you hold", expansionCopy.locale)} />
              {typeof data.counts.escalatedReviews === "number" ? (
                <MonitoringCard
                  identity={ID.escalatedReviews}
                  label={expansionCopy.text("Escalated reviews")}
                  value={data.counts.escalatedReviews}
                  state={data.counts.escalatedReviews > 0 ? "watch" : null}
                  meta={monitoringLabel("Unit: reviews", expansionCopy.locale)}
                  title={expansionCopy.text("Open reviews with escalated status or at least one active escalation (unit: reviews).")}
                />
              ) : null}
              {/* T-052 (stage C) — an escalation count, labelled as escalations. */}
              <MonitoringCard
                identity={ID.activeEscalations}
                label={expansionCopy.text("Active escalations")}
                value={data.openEscalations}
                state={data.openEscalations > 0 ? "watch" : null}
                meta={monitoringLabel("Unit: escalations", expansionCopy.locale)}
                title={expansionCopy.locale === "de" ? openEscalationDe : OPEN_ESCALATION_DEFINITION}
              />
              <MonitoringCard
                identity={ID.criticalEscalations}
                label={expansionCopy.text("Critical active escalations")}
                value={data.criticalEscalationsOpen}
                state={data.criticalEscalationsOpen > 0 ? "attention" : null}
                meta={monitoringLabel("Severity critical, still active", expansionCopy.locale)}
              />
            </div>
          </section>

          <section className="app-panel app-panel__body review-panel-stack">
            <h2 className="app-panel__title">{expansionCopy.text("By stage")}</h2>
            <p className="app-field-help" data-sla-by-stage-definition>{expansionCopy.locale === "de" ? stageExplanationDe : <>{expansionCopy.text("Counts reviews by their recorded stage; open work and finished reviews are listed apart. “")}{expansionCopy.text(stageRowLabel("ESCALATED"))}{expansionCopy.text("” is a recorded status, set by an escalation, a first/second conflict or an unresolved adjudication. It is not the same as active escalations: ")}{expansionCopy.text(OPEN_ESCALATION_DEFINITION)}</>}
            </p>
            <div className="app-table-surface app-table-surface--scroll">
              <table className="app-table review-count-table" data-sla-stage-table>
                <thead>
                  <tr>
                    <th>{expansionCopy.text("Stage")}</th>
                    <th>{expansionCopy.text("Reviews")}</th>
                  </tr>
                </thead>
                {(() => {
                  const { open, closed } = splitStageCounts(data.counts);
                  const row = (group: "open" | "closed") => ([stage, count]: [string, number]) => (
                    <tr key={`${group}-${stage}`} data-sla-stage-group={group}>
                      <td data-sla-stage={stage} title={stage.toUpperCase() === "ESCALATED" ? (expansionCopy.locale === "de" ? openEscalationDe : OPEN_ESCALATION_DEFINITION) : undefined}>
                        {expansionCopy.locale === "de" && stage.toUpperCase() === "ESCALATED" ? escalationStageDe : expansionCopy.text(stageRowLabel(stage))}
                      </td>
                      <td>{count}</td>
                    </tr>
                  );
                  return (
                    <>
                      <tbody data-sla-stage-section="open">
                        <tr>
                          <th scope="rowgroup" colSpan={2}>{expansionCopy.text("Open reviews")}</th>
                        </tr>
                        {open.map(row("open"))}
                        {open.length === 0 ? (
                          <tr data-sla-stage-empty="open">
                            <td colSpan={2} className="app-table__muted">{expansionCopy.text("No open reviews.")}</td>
                          </tr>
                        ) : null}
                      </tbody>
                      <tbody data-sla-stage-section="closed">
                        <tr>
                          <th scope="rowgroup" colSpan={2}>{expansionCopy.text("Finished reviews")}</th>
                        </tr>
                        {closed.map(row("closed"))}
                        {closed.length === 0 ? (
                          <tr data-sla-stage-empty="closed">
                            <td colSpan={2} className="app-table__muted">{expansionCopy.text("No finished reviews yet.")}</td>
                          </tr>
                        ) : null}
                      </tbody>
                    </>
                  );
                })()}
              </table>
            </div>
          </section>
        </>
      )}

      {reminders === "failed" ? (
        <section className="app-panel app-panel__body" data-sla-reminders-failed>
          <h2 className="app-panel__title">{expansionCopy.text("Reminders")}</h2>
          <p role="alert" className="app-field-error" style={{ margin: 0 }}>{expansionCopy.text("Reminders could not be loaded. This is not the same as having none.")}{" "}
            <button type="button" className="app-secondary-action" onClick={() => setRemindersAttempt((n) => n + 1)}>{expansionCopy.text("Retry")}</button>
          </p>
        </section>
      ) : null}
      {Array.isArray(reminders) && reminders.length > 0 ? (
        <section className="app-panel app-panel__body review-panel-stack">
          <h2 className="app-panel__title">{expansionCopy.text("Reminders")}</h2>
          <div className="app-table-surface app-table-surface--scroll">
            <table className="app-table">
              <thead>
                <tr>
                  <th>{expansionCopy.text("When")}</th>
                  <th>{expansionCopy.text("Reminder")}</th>
                  <th>{expansionCopy.text("Delivery")}</th>
                </tr>
              </thead>
              <tbody>
                {reminders.map((r) => (
                  <tr key={r.id}>
                    <td>{formatCellDateTime(r.createdAt)}</td>
                    <td>{r.safeSummary}</td>
                    <td>{expansionCopy.text(REMINDER_STATUS_LABEL[r.status])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** One routing-recommendations probe: the pane shows only when there are any. */
function useHasRoutingRecommendations(teamId: string): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    setHas(false);
    let cancelled = false;
    apiFetch(`/v1/reviewer/routing-recommendations?teamId=${encodeURIComponent(teamId)}`)
      .then((res: { recommendations?: ReadonlyArray<unknown> }) => {
        if (!cancelled) setHas(Array.isArray(res?.recommendations) && res.recommendations.length > 0);
      })
      .catch(() => {
        if (!cancelled) setHas(false);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId]);
  return has;
}

/**
 * Monitoring → Workload: who holds what (T-085: names, never id fragments),
 * assignment suggestions, review stages, routing recommendations and reviewer
 * performance over a range.
 */
export function WorkloadSection({ teamId }: { teamId: string }) {
  const expansionCopy = useExpansionCopy();
  const { data, error, retry } = useMonitoringDashboard(teamId);
  const viewerUserId = useOptionalPlatformContext()?.envelope?.user?.id ?? null;
  const hasRouting = useHasRoutingRecommendations(teamId);
  const [rangeDays, setRangeDays] = useState<number>(14);
  const [reviewers, setReviewers] = useState<ReviewerPerformance | null>(null);
  const [reviewersFailed, setReviewersFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setReviewersFailed(false);
    // Section K — the previous range's rows never sit under the new range's label.
    setReviewers(null);
    apiFetch(
      `/v1/reviewer-ops/analytics/reviewers?teamId=${encodeURIComponent(teamId)}&rangeDays=${rangeDays}&limit=20`,
      { method: "GET" },
    )
      .then((r: ReviewerPerformance) => {
        if (!cancelled) setReviewers(r);
      })
      .catch(() => {
        if (cancelled) return;
        setReviewers(null);
        setReviewersFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, rangeDays, attempt]);
  const nameOf = (r: { reviewerUserId: string; reviewerDisplayName?: string | null; reviewerMaskedEmail?: string | null }) =>
    expansionCopy.locale === "de" && viewerUserId && r.reviewerUserId === viewerUserId ? "Sie" :
    expansionCopy.locale === "de" && !r.reviewerDisplayName?.trim() && !r.reviewerMaskedEmail?.trim() ? "Mitglied des Arbeitsbereichs" :
    reviewerIdentityLabel(
      { userId: r.reviewerUserId, displayName: r.reviewerDisplayName ?? null, maskedEmail: r.reviewerMaskedEmail ?? null },
      viewerUserId,
    );

  return (
    <div className="review-monitoring-section" data-monitoring-section-body="workload">
      <RuntimeStatusBanner requires={["reviewAutomation"]} />
      {!data ? (
        <DashboardPending error={error} onRetry={retry} />
      ) : (
        <>
          <section className="app-panel app-panel__body review-panel-stack">
            <h2 className="app-panel__title">{expansionCopy.text("Reviewer workload")}</h2>
            <p className="app-field-help" style={{ margin: 0 }}>{expansionCopy.text("Latest snapshot")}{" "}
              {data.workloadTop[0]?.computedAtUtc ? formatCellDateTime(data.workloadTop[0].computedAtUtc) : expansionCopy.text("not yet available")}{expansionCopy.text(". Snapshots refresh every few minutes; when review automation is delayed, read them as out of date, not as zero.")}</p>
            {data.workloadTop.length === 0 ? (
              <p className="app-field-help">{expansionCopy.text("No workload snapshot yet. It appears a few minutes after reviews are assigned.")}</p>
            ) : (
              <div className="app-table-surface app-table-surface--scroll">
                <table className="app-table review-count-table" data-monitoring-workload-table>
                  <thead>
                    <tr>
                      <th>{expansionCopy.text("Reviewer")}</th>
                      <th>{expansionCopy.text("Active")}</th>
                      <th>{expansionCopy.text("Due soon")}</th>
                      <th>{expansionCopy.text("Overdue")}</th>
                      <th>{expansionCopy.text("Escalated")}</th>
                      <th>{expansionCopy.text("Capacity")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.workloadTop.map((w) => (
                      <tr key={w.reviewerUserId}>
                        <td data-monitoring-reviewer>{nameOf(w)}</td>
                        <td>{w.activeReviewCount}</td>
                        <td>{w.dueSoonReviewCount}</td>
                        <td>{w.overdueReviewCount}</td>
                        <td>{w.escalatedReviewCount}</td>
                        <td>
                          <CapacityText score={w.capacityScore} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="app-panel app-panel__body review-panel-stack">
            <h2 className="app-panel__title">{expansionCopy.text("Assignment suggestions")}</h2>
            {data.suggestions.length === 0 ? (
              <p className="app-field-help">{expansionCopy.text("No suggestions yet. They appear once reviewer workload has been measured.")}</p>
            ) : (
              <ul className="review-tools">
                {data.suggestions.map((s) => (
                  <li key={s.reviewerUserId} className="review-tools__row">
                    <span className="app-status-text-row">
                      <strong data-monitoring-reviewer>{nameOf(s)}</strong>
                      <CapacityText score={s.capacityScore} />
                    </span>
                    <span className="app-field-help">{s.rationale}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="app-field-help">{expansionCopy.text("Suggestions are advisory. Nothing is assigned automatically; you decide.")}</p>
          </section>
        </>
      )}

      {hasRouting ? <ReviewerRoutingRecommendationsPane teamId={teamId} /> : null}
      <MultiStageReviewSummaryCard teamId={teamId} />

      <section className="app-panel app-panel__body review-panel-stack">
        <div className="app-panel__head-row">
          <h2 className="app-panel__title">{expansionCopy.text("Reviewer performance")}</h2>
          <AppListbox
            ariaLabel={expansionCopy.text("Reviewer performance range")}
            // Layout fix 10: a range picker sized to its options, not the card.
            style={{ inlineSize: 168, maxInlineSize: "100%", minInlineSize: 0, flex: "0 1 168px" }}
            value={String(rangeDays)}
            options={[
              { value: "7", label: expansionCopy.text("Last 7 days") },
              { value: "14", label: expansionCopy.text("Last 14 days") },
              { value: "30", label: expansionCopy.text("Last 30 days") },
              { value: "60", label: expansionCopy.text("Last 60 days") },
              { value: "90", label: expansionCopy.text("Last 90 days") },
            ]}
            onChange={(next) => setRangeDays(Number(next))}
          />
        </div>
        {reviewersFailed ? (
          <p className="app-field-help" role="alert" data-sla-reviewers-failed>{expansionCopy.text("Reviewer performance could not be loaded.")}{" "}
            <button type="button" className="app-secondary-action" onClick={() => setAttempt((n) => n + 1)}>{expansionCopy.text("Retry")}</button>
          </p>
        ) : !reviewers ? (
          <p className="app-field-help">{expansionCopy.text("Loading…")}</p>
        ) : reviewers.rows.length === 0 ? (
          <NoWorkloadSnapshotsEmptyState />
        ) : (
          <>
          <p className="app-field-help" style={{ margin: 0 }} data-monitoring-performance-definitions>{expansionCopy.text("Active and Overdue count open reviews now (Overdue: a deadline has passed, as the Inbox shows it). Completed, Approved, Rejected and Mean count reviews completed in the range. On time is the share of those completed reviews that had a deadline and met every one.")}</p>
          <div className="app-table-surface app-table-surface--scroll">
            <table className="app-table review-count-table" data-monitoring-performance-table>
              <thead>
                <tr>
                  <th>{expansionCopy.text("Reviewer")}</th>
                  <th>{expansionCopy.text("Active")}</th>
                  <th>{expansionCopy.text("Completed")}</th>
                  <th>{expansionCopy.text("Approved")}</th>
                  <th>{expansionCopy.text("Rejected")}</th>
                  <th>{expansionCopy.text("Overdue")}</th>
                  <th>{expansionCopy.text("Escalated")}</th>
                  <th>{expansionCopy.text("On time")}</th>
                  <th>{expansionCopy.text("Mean (h)")}</th>
                  <th>{expansionCopy.text("Capacity")}</th>
                </tr>
              </thead>
              <tbody>
                {reviewers.rows.map((r) => (
                  <tr key={r.reviewerUserId}>
                    <td data-monitoring-reviewer>{nameOf(r)}</td>
                    <td>{r.active}</td>
                    <td>{r.completedInRange}</td>
                    <td>{r.approvedInRange}</td>
                    <td>{r.rejectedInRange}</td>
                    <td>{r.overdue}</td>
                    <td>{r.escalated}</td>
                    <td data-sla-compliance={r.slaComplianceRate === null ? "none" : "value"}>{expansionCopy.locale === "de" && !Number.isFinite(r.slaComplianceRate) ? "Im Zeitraum wurden keine Prüfungen mit Frist abgeschlossen." : expansionCopy.text(complianceLabel(r.slaComplianceRate))}</td>
                    <td>{expansionCopy.text(hoursOrNoData(r.meanResolutionMs))}</td>
                    <td>{typeof r.capacityScore === "number" ? <CapacityText score={r.capacityScore} /> : expansionCopy.text("No data")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>
    </div>
  );
}

/** Monitoring → Metrics: escalation analytics over a range (beside reviewer metrics). */
export function EscalationAnalyticsPanel({ teamId }: { teamId: string }) {
  const expansionCopy = useExpansionCopy();
  const [rangeDays, setRangeDays] = useState<number>(14);
  const [analytics, setAnalytics] = useState<EscalationAnalytics | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    // Section K — the previous range's figures never sit under the new range's label.
    setAnalytics(null);
    apiFetch(`/v1/reviewer-ops/analytics/escalations?teamId=${encodeURIComponent(teamId)}&rangeDays=${rangeDays}`, {
      method: "GET",
    })
      .then((a: EscalationAnalytics) => {
        if (!cancelled) setAnalytics(a);
      })
      .catch(() => {
        if (cancelled) return;
        setAnalytics(null);
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, rangeDays, attempt]);
  const rangeLabel = `Last ${rangeDays} days`;
  // UX-09 — the reason rows count escalations RAISED in the range; Active now
  // counts every active escalation. The footer reconciles the two exactly
  // (hotspot active + other reasons + raised before the range = Active now).
  const reconcile =
    analytics && (analytics.activeRaisedBeforeRange ?? 0) + (analytics.activeOtherReasonInRange ?? 0) > 0
      ? { before: analytics.activeRaisedBeforeRange ?? 0, other: analytics.activeOtherReasonInRange ?? 0 }
      : analytics && analytics.hotspots.length > 0 && analytics.totalOpen > 0
        ? { before: 0, other: 0 }
        : null;
  return (
    <section className="app-panel app-panel__body review-panel-stack" data-monitoring-escalation-analytics>
      <div className="app-panel__head-row">
        <h2 className="app-panel__title">{expansionCopy.text("Escalation analytics")}</h2>
        <AppListbox
          ariaLabel={expansionCopy.text("Escalation analytics range")}
          value={String(rangeDays)}
          options={[
            { value: "7", label: expansionCopy.text("Last 7 days") },
            { value: "14", label: expansionCopy.text("Last 14 days") },
            { value: "30", label: expansionCopy.text("Last 30 days") },
            { value: "60", label: expansionCopy.text("Last 60 days") },
            { value: "90", label: expansionCopy.text("Last 90 days") },
          ]}
          onChange={(next) => setRangeDays(Number(next))}
        />
      </div>
      {failed ? (
        <p className="app-field-help" role="alert" data-sla-analytics-failed>{expansionCopy.text("Analytics could not be loaded.")}{" "}
          <button type="button" className="app-secondary-action" onClick={() => setAttempt((n) => n + 1)}>{expansionCopy.text("Retry")}</button>
        </p>
      ) : !analytics ? (
        <p className="app-field-help">{expansionCopy.text("Loading analytics…")}</p>
      ) : (
        <>
          <div className="review-metric-grid">
            <MonitoringCard
              identity={ID.activeNow}
              label={expansionCopy.text("Active now")}
              value={analytics.totalOpen}
              meta={monitoringLabel("Every active escalation, whenever it was raised", expansionCopy.locale)}
              title={expansionCopy.locale === "de" ? openEscalationDe : OPEN_ESCALATION_DEFINITION}
            />
            <MonitoringCard identity={ID.openedInRange} label={expansionCopy.text("Opened in range")} value={analytics.totalOpenedInRange} meta={rangeLabel} />
            <MonitoringCard identity={ID.resolvedInRange} label={expansionCopy.text("Resolved in range")} value={analytics.totalResolvedInRange} meta={rangeLabel} />
            <MonitoringCard
              identity={ID.meanResolution}
              label={expansionCopy.text("Mean resolution")}
              value={analytics.meanResolutionMs === null ? null : hoursOrNoData(analytics.meanResolutionMs)}
              meta={`Hours, over ${analytics.totalResolvedInRange} resolved in range`}
              emptyText="No escalation was resolved in this range."
            />
          </div>
          <h3 className="app-field-label">{expansionCopy.text("Trend (opened vs resolved)")}</h3>
          <p className="app-field-help" style={{ margin: 0 }} data-monitoring-trend-legend>
            <span aria-hidden="true" style={{ color: SPARK_OPENED }}>{expansionCopy.text("■")}</span>{expansionCopy.text(" Opened ·")}{" "}
            <span aria-hidden="true" style={{ color: SPARK_RESOLVED }}>{expansionCopy.text("■")}</span>{expansionCopy.text(" Resolved, per day")}</p>
          <SparkBars buckets={analytics.byDay} />
          <h3 className="app-field-label">{expansionCopy.text("Reason hotspots")}</h3>
          <p className="app-field-help" data-monitoring-hotspot-scope>{expansionCopy.text("Reasons count escalations raised in the selected range. Active now also counts escalations raised earlier that are still active, so the table closes with that difference.")}</p>
          {analytics.hotspots.length === 0 && !reconcile ? (
            <p className="app-field-help">{expansionCopy.text("No escalations in this range.")}</p>
          ) : (
            <div className="app-table-surface app-table-surface--scroll">
              <table className="app-table review-count-table" data-monitoring-hotspot-table>
                <thead>
                  <tr>
                    <th scope="col">{expansionCopy.text("Reason")}</th>
                    <th scope="col">{expansionCopy.text("Active (raised in range)")}</th>
                    <th scope="col">{expansionCopy.text("Resolved")}</th>
                    <th scope="col">{expansionCopy.text("Mean resolution (h)")}</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.hotspots.map((h) => (
                    <tr key={h.reason}>
                      <td>
                        <span className="app-table__muted">{expansionCopy.text(escalationReasonLabel(h.reason))}</span>
                      </td>
                      <td>{h.openCount}</td>
                      <td>{h.resolvedCount}</td>
                      <td>{expansionCopy.text(hoursOrNoData(h.meanResolutionMs))}</td>
                    </tr>
                  ))}
                </tbody>
                {reconcile ? (
                  <tfoot data-monitoring-hotspot-reconcile>
                    {reconcile.other > 0 ? (
                      <tr>
                        <th scope="row">{expansionCopy.text("Other reasons")}</th>
                        <td>{reconcile.other}</td>
                        <td colSpan={2} />
                      </tr>
                    ) : null}
                    {reconcile.before > 0 ? (
                      <tr>
                        <th scope="row">{expansionCopy.text("Raised before this range, still active")}</th>
                        <td>{reconcile.before}</td>
                        <td colSpan={2} />
                      </tr>
                    ) : null}
                    <tr>
                      <th scope="row">{expansionCopy.text("Active now (total)")}</th>
                      <td>{analytics.totalOpen}</td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Section K — the trend bars take the colours of their cards (MONITORING_CARD_
 * IDENTITY: "Opened in range" = info, "Resolved in range" = success), the
 * tokens `.app-metric-card[data-app-metric-tone]` uses. Opened used to be the
 * risk red, an alarm colour the card for the same figure does not carry.
 */
const SPARK_OPENED = "var(--info, #2563EB)";
const SPARK_RESOLVED = "var(--success-standard, #15803D)";

function SparkBars({
  buckets,
}: {
  buckets: Array<{ dayBucket: string; opened: number; resolved: number }>;
}) {
  const expansionCopy = useExpansionCopy();
  if (buckets.length === 0) return null;
  const max = Math.max(
    1,
    ...buckets.map((b) => Math.max(b.opened, b.resolved)),
  );
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-end",
        gap: 2,
        height: 60,
        marginTop: 4,
      }}
    >
      {buckets.map((b) => (
        <div
          key={b.dayBucket}
          title={expansionCopy.text(`${b.dayBucket}: ${b.opened} opened, ${b.resolved} resolved`)}
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column-reverse",
            gap: 1,
            minWidth: 4,
          }}
        >
          <div
            style={{
              height: `${(b.opened / max) * 50}%`,
              background: SPARK_OPENED,
              minHeight: b.opened > 0 ? 2 : 0,
            }}
          />
          <div
            style={{
              height: `${(b.resolved / max) * 50}%`,
              background: SPARK_RESOLVED,
              minHeight: b.resolved > 0 ? 2 : 0,
            }}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * A REVIEWER'S CAPACITY SCORE (0–100), stated as the number it is.
 *
 * Section K — the score is the shared `computeReviewerCapacityScore` (100 with
 * no open load; each active review −5, due soon −8, overdue −15, escalated −20,
 * waiting for information −2). The bands this cell used to add (below 25 "low"
 * in red, below 50 "limited" in amber, below 80 "available") were the web's own
 * thresholds: no product rule backs them, so the score carries no severity
 * colour and no band word.
 */
const CAPACITY_DEFINITION =
  "Capacity score: 100 means no open load. Each active review takes 5 points, due soon 8, overdue 15, escalated 20, waiting for information 2.";

function CapacityText({ score }: { score: number }) {
  const expansionCopy = useExpansionCopy();
  return (
    <span data-capacity-score={score} title={CAPACITY_DEFINITION}>
      {score}{expansionCopy.text(" / 100")}</span>
  );
}
