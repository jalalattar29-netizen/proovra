"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

import { useState } from "react";

import {
  groupReviewHistoryByRound,
  presentReviewOutcome,
  reviewAssigneeLabel,
  reviewPriorityLabel,
  summarizeReviewWorkflowEvents,
  type ReviewDecision,
  type ReviewHistoryRound,
  type ReviewWorkflowHistoryEntry,
} from "@proovra/shared";

import { formatUserDateTimeCompact } from "../../../../../lib/date";
import { getWorkflowStatusTone } from "../_tabs/_lib";

type WorkflowActor = {
  id: string;
  email: string | null;
  displayName: string | null;
};

type WorkflowSummary = {
  available: boolean;
  status: string | null;
  /** The current round's decision, from the server (2026-10-24). */
  decision?: ReviewDecision | null;
  /** The current decision round, from the server: anchors the bounded history window. */
  decisionRound?: number | null;
  priority: string | null;
  assignedTo: WorkflowActor | null;
  assignedBy?: WorkflowActor | null;
  dueAt: string | null;
  lastReviewedAt: string | null;
  note: string | null;
  viewerUserId?: string | null;
};

type WorkflowEvent = {
  id: string;
  eventType: string;
  note: string | null;
  previousValue: unknown;
  nextValue: unknown;
  createdAt: string;
  actor: WorkflowActor | null;
};

/** Entries shown per round before "Show all". */
const ROUND_PREVIEW = 5;

/**
 * THE REVIEWER WORKFLOW CARD (2026-10-24) — compact, and never mixing the
 * workflow state with the decision.
 *
 * It used to be five tall summary tiles under a generic "Status" that read
 * "Not accepted" for a closed review, the boundary sentence three times, and
 * every stored event expanded with its full time zone. Now: a state badge and
 * one boundary line; Workflow · Decision · Reviewer · Priority · Last activity
 * in one compact list; and the history grouped by decision round — newest
 * round open, older rounds collapsed, five entries a round until "Show all".
 * The stored events are presented, never rewritten.
 *
 * 2026-10-30 — built from the Review tab's own anatomy, like the sections
 * around it: the review head (title, the state badge in the hero's tone, and
 * actions with room between them), the one boundary line, the facts grid of
 * fact cards, and History as its own labelled sub-group whose rows share the
 * "Workspace review activity" anatomy and drop the date under the entry on a
 * phone instead of squeezing it.
 */
export function ReviewerWorkflowCard({
  workflow,
  events,
  eventsLoading,
  actionBusy,
  onRefreshEvents,
  onOpenEditor,
  formatDateTime,
}: {
  workflow: WorkflowSummary;
  events: WorkflowEvent[];
  eventsLoading: boolean;
  actionBusy: boolean;
  onRefreshEvents: () => void;
  /** PRO-E2-01 — absent when the plan has no reviewer operations (TEAM+). */
  onOpenEditor?: () => void;
  /** The exact viewer-timezone timestamp, for each row's accessible detail. */
  formatDateTime: (value: string | null | undefined) => string;
}) {
  const expansionCopy = useExpansionCopy();
  const viewerUserId = workflow.viewerUserId ?? null;
  const outcome = presentReviewOutcome({ dbStatus: workflow.status, decision: workflow.decision ?? null });
  const history = summarizeReviewWorkflowEvents(events, viewerUserId, { currentRound: workflow.decisionRound ?? null });
  const rounds = groupReviewHistoryByRound(history);
  const lastActivity = history[0]?.createdAt ?? null;
  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      id="workflow"
      className="evidence-detail-review-section evidence-detail-review-workflow"
      data-evidence-review-card
    >
      <div className="evidence-detail-review-head">
        <div className="evidence-detail-review-workflow__heading">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-head__title">{expansionCopy.text("Reviewer workflow")}</h2>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            className="app-status-badge"
            data-tone={getWorkflowStatusTone(workflow.status)}
            data-evidence-review-state={outcome.workflowState}
          >
            {expansionCopy.text(outcome.workflowStateLabel)}
          </span>
        </div>
        <div className="evidence-detail-review-head__actions">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-ghost-action" onClick={onRefreshEvents}>{expansionCopy.text("Refresh")}</button>
          {expansionCopy.text(onOpenEditor ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action app-secondary-action--filled"
              onClick={onOpenEditor}
              disabled={actionBusy}
            >
              {expansionCopy.text(workflow.available ? "Update workflow" : "Create workflow")}
            </button>
          ) : null)}
        </div>
      </div>

      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-note" data-evidence-reviewer-disclaimer="true">{expansionCopy.text("Internal review only. It never changes the evidence, its integrity, its verification, reports or packages.")}</p>

      <dl className="evidence-detail-facts-grid evidence-detail-review-facts" data-evidence-review-facts>
        <div className="evidence-detail-fact" data-evidence-review-fact="workflow">
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Workflow")}</dt>
          <dd className="evidence-detail-fact__value">{expansionCopy.text(outcome.workflowStateLabel)}</dd>
        </div>
        <div className="evidence-detail-fact" data-evidence-review-fact="decision" data-evidence-review-decision={outcome.decision}>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Decision")}</dt>
          <dd className="evidence-detail-fact__value">{expansionCopy.text(outcome.decisionLabel)}</dd>
        </div>
        <div className="evidence-detail-fact" data-evidence-reviewer-assignee>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Reviewer")}</dt>
          <dd className="evidence-detail-fact__value">{expansionCopy.text(reviewAssigneeLabel(workflow.assignedTo, viewerUserId))}</dd>
        </div>
        <div className="evidence-detail-fact">
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Priority")}</dt>
          <dd className="evidence-detail-fact__value">{expansionCopy.text(reviewPriorityLabel(workflow.priority))}</dd>
        </div>
        {/* Optional facts are stated only when they exist. */}
        {expansionCopy.text(workflow.dueAt ? (
          <div className="evidence-detail-fact">
            <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Due")}</dt>
            <dd className="evidence-detail-fact__value">
              <Stamp iso={workflow.dueAt} exact={formatDateTime} />
            </dd>
          </div>
        ) : null)}
        {expansionCopy.text(lastActivity ? (
          <div className="evidence-detail-fact">
            <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Last activity")}</dt>
            <dd className="evidence-detail-fact__value">
              <Stamp iso={lastActivity} exact={formatDateTime} />
            </dd>
          </div>
        ) : null)}
      </dl>

      {expansionCopy.text(workflow.note ? (
        <div className="evidence-detail-boundary-note">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-boundary-note__title">{expansionCopy.text("Workflow note")}</span>
          <p className="evidence-detail-boundary-note__body">{workflow.note}</p>
        </div>
      ) : null)}

      <div className="evidence-detail-review-workflow__history" aria-busy={eventsLoading}>
        <div className="evidence-detail-review-head evidence-detail-review-head--sub">
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-head__title">{expansionCopy.text("History")}</h3>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-head__count" data-evidence-review-history-count>
            {expansionCopy.text(history.length === 1 ? "1 entry" : `${history.length} entries`)}
            {expansionCopy.text(rounds.length > 1 ? ` · ${rounds.length} rounds` : "")}
          </span>
        </div>
        {expansionCopy.text(eventsLoading ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-note">{expansionCopy.text("Loading history…")}</p>
        ) : history.length === 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-note">{expansionCopy.text("No history recorded yet.")}</p>
        ) : (
          rounds.map((round) =>
            round.current ? (
              <RoundEntries key={round.round} round={round} showHeading={rounds.length > 1} exact={formatDateTime} />
            ) : (
              <details key={round.round} className="evidence-detail-raw-disclosure" data-evidence-review-round-disclosure={round.round}>
                <summary className="evidence-detail-raw-summary">
                  {expansionCopy.text(round.label)}{expansionCopy.text(" · ")}{expansionCopy.text(round.entries.length === 1 ? "1 entry" : `${round.entries.length} entries`)}
                </summary>
                <RoundEntries round={round} showHeading={false} exact={formatDateTime} />
              </details>
            ),
          )
        ))}
      </div>
    </section>
  );
}

/** A concise row date; the exact instant and zone in the accessible detail. */
function Stamp({ iso, exact }: { iso: string; exact: (value: string | null | undefined) => string }) {
  const expansionCopy = useExpansionCopy();
  const full = exact(iso);
  return (
    <time data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} dateTime={iso} title={full} aria-label={full}>
      {formatUserDateTimeCompact(iso)}
    </time>
  );
}

function RoundEntries({
  round,
  showHeading,
  exact,
}: {
  round: ReviewHistoryRound;
  showHeading: boolean;
  exact: (value: string | null | undefined) => string;
}) {
  const expansionCopy = useExpansionCopy();
  const [all, setAll] = useState(false);
  const shown = all ? round.entries : round.entries.slice(0, ROUND_PREVIEW);
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-evidence-review-round={round.round} data-evidence-review-round-current={round.current ? "true" : "false"}>
      {expansionCopy.text(showHeading ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-workflow__round">{expansionCopy.text(round.label)}{expansionCopy.text(" (current)")}</p> : null)}
      <ol className="evidence-detail-audit-list evidence-detail-review-workflow__entries">
        {expansionCopy.text(shown.map((entry) => (
          <HistoryEntry key={entry.eventIds.join(":")} entry={entry} exact={exact} />
        )))}
      </ol>
      {expansionCopy.text(round.entries.length > ROUND_PREVIEW ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-ghost-action"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          data-evidence-review-show-all
        >
          {expansionCopy.text(all ? "Show less" : `Show all ${round.entries.length} entries`)}
        </button>
      ) : null)}
    </div>
  );
}

function HistoryEntry({ entry, exact }: { entry: ReviewWorkflowHistoryEntry; exact: (value: string | null | undefined) => string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <li data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="evidence-detail-audit-row evidence-detail-review-workflow__entry"
      data-evidence-workflow-entry={entry.origin}
      data-evidence-workflow-code={entry.code}
      data-evidence-workflow-event-count={entry.eventIds.length}
    >
      <span className="evidence-detail-audit-row__marker" aria-hidden="true" />
      <span className="evidence-detail-review-workflow__entry-body">
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-workflow__entry-label">{expansionCopy.text(entry.label)}</strong>
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-audit-row__actor">
          {expansionCopy.text(entry.origin === "SYSTEM" ? "Automatic · PROOVRA" : entry.actorLabel)}
          {entry.note ? ` — ${entry.note}` : ""}
        </span>
      </span>
      <span className="evidence-detail-audit-row__time">
        <Stamp iso={entry.createdAt} exact={exact} />
      </span>
    </li>
  );
}
