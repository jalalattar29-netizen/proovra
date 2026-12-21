"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Operations workbench — the incident surface.
 *
 * TWO renderers, ONE model. `buildRowModel` decides every label, tone,
 * relative age and action-eligibility once; the wide table and the narrow
 * cards read the result. Exactly one of them is in the layout AND in the
 * accessibility tree at any width, because the other is `display: none`.
 *
 * ---------------------------------------------------------------------------
 * WHY A TABLE AND NOT A LIST OF PANELS
 * ---------------------------------------------------------------------------
 * The production console rendered each condition as a full-width block of
 * prose: title, then the safe summary, then a run-on line of "first … last …
 * runbook … req 4f2a…". Nothing lined up between rows, so comparing severity
 * or age across a queue meant reading every block. A queue is scanned down
 * columns, not read across paragraphs.
 *
 * ---------------------------------------------------------------------------
 * SELECTION IS TWO DIFFERENT GESTURES
 * ---------------------------------------------------------------------------
 * Clicking a row OPENS it in the inspector. The checkbox marks it for a bulk
 * action. Conflating them — as a single "selected" state — means an operator
 * who wanted to read one condition has silently armed a bulk toolbar over it.
 */

import * as React from "react";

import { AppStatusBadge } from "../../../../components/app-primitives/AppStatusBadge";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import { formatUserDateTime } from "../../../../lib/date";
import type { OperationsRowModel } from "../_lib/rowModel";
import {
  AppRowMenu,
  type AppRowAction,
} from "../../../../components/app-primitives/AppRowMenu";
import { IconDots, IconSpinner } from "./icons";
import {
  fillOperationsCopy,
  useOpsCopy,
  useOpsNumber,
  useOpsTime,
  type OperationsCopy,
} from "../_lib/copy";

export type SurfaceHandlers = {
  onOpen: (incidentId: string) => void;
  onAcknowledge: (incidentId: string) => void;
  onResolve: (incidentId: string) => void;
  onSuppress: (incidentId: string) => void;
  onAssign: (incidentId: string) => void;
  onToggleMark: (incidentId: string) => void;
  /** The condition whose mutation is in flight, if any. */
  pendingId: string | null;
};

function buildActions(
  row: OperationsRowModel,
  handlers: SurfaceHandlers,
  copy: OperationsCopy,
): ReadonlyArray<AppRowAction> {
  const pending = handlers.pendingId === row.id;

  // ==========================================================================
  // A MENU IS FOR THINGS THE TITLE CANNOT DO.
  //
  // "Open details" is a convenience INSIDE the menu, never a reason for the
  // menu to exist: the condition title is already a button that opens the
  // inspector. A read-only viewer, whose only available action is opening
  // something they can open by clicking it, therefore gets no menu at all —
  // rather than a trigger that reveals one item duplicating the affordance
  // beside it.
  //
  // So the mutations are collected FIRST, and the open item is prepended only
  // if any of them survived the capability and state checks.
  // ==========================================================================
  const actions: AppRowAction[] = [];
  if (row.canAssign) {
    actions.push({
      key: "assign",
      label: copy.changeOwner,
      pending,
      onSelect: () => handlers.onAssign(row.id),
    });
  }
  if (row.canAcknowledge) {
    actions.push({
      key: "acknowledge",
      label: copy.acknowledge,
      pending,
      onSelect: () => handlers.onAcknowledge(row.id),
    });
  }
  if (row.canResolve) {
    actions.push({
      key: "resolve",
      label: copy.resolve,
      pending,
      onSelect: () => handlers.onResolve(row.id),
    });
  }
  if (row.canSuppress) {
    actions.push({
      key: "suppress",
      label: copy.stopNotifyingAbout,
      danger: true,
      separated: true,
      pending,
      onSelect: () => handlers.onSuppress(row.id),
    });
  }
  if (actions.length === 0) return actions;
  return [
    {
      key: "open",
      label: copy.openDetails,
      onSelect: () => handlers.onOpen(row.id),
    },
    ...actions,
  ];
}

// ---------------------------------------------------------------------------
// Shared cell fragments — rendered identically by the table and the cards.
// ---------------------------------------------------------------------------

function SeverityBadge({ row }: { row: OperationsRowModel }) {
  return (
    <AppStatusBadge
      tone={row.severityTone}
      fill="solid"
      title={row.severityExplanation}
      data-ops-severity={row.severityValue}
    >
      {row.severityLabel}
    </AppStatusBadge>
  );
}

/**
 * Lifecycle status, as TEXT on the row — no capsule.
 *
 * `AppStatusText` is the canonical no-capsule sibling of `AppStatusBadge`, so
 * this drops the pill without inventing a second status style. Severity above
 * keeps its filled badge deliberately: with both columns capsuled, a row read
 * as two competing chips and the eye had nothing to land on. Colour still
 * carries the same meaning it did, and the label still carries it without
 * colour.
 */
function StatusBadge({ row }: { row: OperationsRowModel }) {
  return (
    <AppStatusText
      tone={row.statusTone}
      title={row.statusExplanation}
      data-ops-status={row.statusValue}
    >
      {row.statusLabel}
    </AppStatusText>
  );
}

/**
 * The owner cell.
 *
 * "Unassigned" is a WORD, not an empty cell. A blank there reads as missing
 * data on a surface where the whole point of the column is to distinguish work
 * somebody has from work nobody has.
 */
function Owner({ row }: { row: OperationsRowModel }) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  return (
    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="opsw-owner"
      data-ops-owner={row.owner.kind}
      data-ops-owner-assigned={row.owner.kind === "unassigned" ? "false" : "true"}
    >
      {expansionCopy.text(row.owner.kind === "unassigned" ? copy.ownerUnassigned : row.owner.label)}
    </span>
  );
}

function Activity({ row }: { row: OperationsRowModel }) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  const fmt = useOpsNumber();
  const time = useOpsTime();
  return (
    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="opsw-activity">
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-activity__last" title={formatUserDateTime(row.lastSeenAtUtc)}>
        {expansionCopy.text(time.ago(row.lastSeenAtUtc))}
      </span>
      {/*
        WHAT THE NUMBER IS.

        This read "26 occurrences", which names nothing: an occurrence of what,
        counted how? It is how many times the reconciliation sweep looked at
        this condition's source and found the condition still true — and the
        page carries two other numbers ("26 affected records", "26 conditions")
        that are also 26-shaped and mean entirely different things.

        "Observed in N checks" says which of the three this is, in the same
        words the Inspector uses.
      */}
      {expansionCopy.text(row.occurrenceCount > 1 ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-activity__count" data-ops-occurrences={row.occurrenceCount}>
          {expansionCopy.text(fillOperationsCopy(copy.observedInChecks, { n: fmt(row.occurrenceCount) }))}
        </span>
      ) : null)}
    </span>
  );
}

/**
 * HOW LONG THIS HAS BEEN OPEN, AND WHETHER THAT IS LATE.
 *
 * TWO different facts, and only one of them is a verdict.
 *
 * The elapsed time is an OBSERVATION and is always shown: it is how long the
 * condition has existed, and nothing judges it. The SLA badge is a VERDICT
 * against the promise the workspace recorded for this specific condition,
 * and it comes from the server.
 *
 * There is no longer a second "overdue" badge derived from a fixed age
 * threshold. That was a competing authority on lateness — a row could read
 * BREACHED against a four-hour promise while the same page's counter called
 * it fine — and two answers to "is this late?" on one screen is worse than
 * either answer alone, because the operator cannot tell which to act on.
 *
 * Only postures the SERVER classed as needing attention are badged. A
 * condition that is on time, owned, resolved or has no recorded promise gets
 * its elapsed time and nothing else: badging every row would make the badge
 * mean "this is a row" rather than "look at this".
 */
function Age({ row }: { row: OperationsRowModel }) {
  const expansionCopy = useExpansionCopy();
  const sla = row.sla;
  const time = useOpsTime();
  return (
    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="opsw-age" data-ops-sla={sla?.posture ?? "none"}>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} title={formatUserDateTime(row.firstSeenAtUtc)}>
        {expansionCopy.text(time.ago(row.firstSeenAtUtc))}
      </span>
      {/* Lateness is a WORD as well as a colour, because an operator who
          cannot distinguish the two reds still has to be able to triage. */}
      {expansionCopy.text(sla?.needsAttention ? (
        <AppStatusBadge
          tone={sla.tone}
          title={sla.explanation}
          data-ops-sla-badge={sla.posture}
        >
          {sla.label}
        </AppStatusBadge>
      ) : null)}
    </span>
  );
}

/**
 * The condition itself: what happened, to what, from where, and HOW MUCH.
 *
 * The title is stable and count-free. It used to carry the number — "Report
 * backlog above threshold (26)" — and the writer never refreshed it, so 26 was
 * true once and then simply sat there for the life of the condition.
 *
 * The number now comes from the metric the server refreshes on every
 * observation, and it is labelled "affected" so it cannot be read as the
 * occurrence count beside it or as a group's member count. A metric whose last
 * observation FAILED says so rather than presenting stale values as current.
 */
function Condition({ row }: { row: OperationsRowModel }) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  const time = useOpsTime();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="opsw-condition">
      <span className="app-table__primary opsw-condition__title">{row.title}</span>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-condition__meta">
        <span className="opsw-condition__source">{row.categoryLabel}</span>
        {expansionCopy.text(row.metric ? (
          <>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden="true">{expansionCopy.text("·")}</span>
            <span
              className="opsw-condition__metric"
              data-ops-metric-value={row.metric.currentValue}
              data-ops-metric-unit={row.metric.unit}
              data-ops-metric-stale={row.metric.stale ? "true" : "false"}
              title={expansionCopy.text(`${copy.drawer.factObserved}: ${formatUserDateTime(row.metric.observedAtUtc)}`)}
            >
              {row.metric.label}
            </span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden="true">{expansionCopy.text("·")}</span>
            <span className="opsw-condition__threshold">
              {row.metric.thresholdLabel}
            </span>
            {expansionCopy.text(row.metric.stale ? (
              <>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden="true">{expansionCopy.text("·")}</span>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-condition__metric-stale">
                  {expansionCopy.text(fillOperationsCopy(copy.group.lastConfirmed, { when: time.ago(row.metric.observedAtUtc) }))}
                </span>
              </>
            ) : null)}
          </>
        ) : null)}
        {expansionCopy.text(row.affectedLabel ? (
          <>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden="true">{expansionCopy.text("·")}</span>
            <span className="opsw-condition__affected">{row.affectedLabel}</span>
          </>
        ) : null)}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function IncidentSurface({
  rows,
  handlers,
  openId,
  markedIds,
  showOwnerColumn,
  showSelection,
}: {
  rows: ReadonlyArray<OperationsRowModel>;
  handlers: SurfaceHandlers;
  /** The condition currently in the inspector, highlighted in the list. */
  openId: string | null;
  markedIds: ReadonlySet<string>;
  showOwnerColumn: boolean;
  showSelection: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  return (
    <>
      {/* ---------------------------------------------------------------- */}
      {/* WIDE — the table                                                  */}
      {/* ---------------------------------------------------------------- */}
      <div className="app-table-surface opsw-table-surface" data-ops-table-surface>
        <table className="app-table opsw-table">
          <caption className="app-visually-hidden">{copy.tableCaption}</caption>
          <thead>
            <tr>
              {expansionCopy.text(showSelection ? (
                <th scope="col" className="opsw-col-select">
                  <span className="app-visually-hidden">{copy.colSelect}</span>
                </th>
              ) : null)}
              <th scope="col" className="opsw-col-severity">
                {copy.colSeverity}
              </th>
              <th scope="col">{copy.colCondition}</th>
              {expansionCopy.text(showOwnerColumn ? (
                <th scope="col" className="opsw-col-owner">
                  {copy.colOwner}
                </th>
              ) : null)}
              <th scope="col" className="opsw-col-age">
                {copy.colFirstSeen}
              </th>
              <th scope="col" className="opsw-col-activity">
                {copy.colLatestActivity}
              </th>
              {/*
                STATUS SITS AT THE RIGHT EDGE.

                It was the fourth column, wedged between Condition and Owner,
                so the lifecycle word ran directly into the end of whatever
                the incident happened to be called — and because Condition is
                the only elastic column, the status started at a different x
                on every row. Reading "which of these has someone on it"
                meant scanning a ragged edge in the middle of the table.

                It is the last column before the row menu now: one fixed
                track, right-aligned, so the answer reads straight down.
              */}
              <th scope="col" className="opsw-col-status">
                {copy.colStatus}
              </th>
              <th scope="col" className="opsw-col-actions">
                <span className="app-visually-hidden">{copy.colActions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const actions = buildActions(row, handlers, copy);
              return (
                <tr
                  key={row.id}
                  data-ops-row={row.id}
                  data-ops-row-open={openId === row.id ? "true" : "false"}
                  data-ops-row-marked={markedIds.has(row.id) ? "true" : "false"}
                  className="opsw-row"
                >
                  {showSelection ? (
                    <td className="opsw-col-select">
                      <input
                        type="checkbox"
                        className="app-checkbox"
                        checked={markedIds.has(row.id)}
                        onChange={() => handlers.onToggleMark(row.id)}
                        aria-label={fillOperationsCopy(copy.selectForBulk, { title: row.title })}
                        data-ops-row-mark={row.id}
                      />
                    </td>
                  ) : null}
                  <td className="opsw-col-severity">
                    <SeverityBadge row={row} />
                  </td>
                  <td>
                    {/* The title is the control that opens the inspector.
                        A whole-row click handler would swallow the checkbox
                        and the menu, and would give a keyboard user nothing
                        to tab to. */}
                    <button
                      type="button"
                      className="opsw-open"
                      onClick={() => handlers.onOpen(row.id)}
                      data-ops-open={row.id}
                    >
                      <Condition row={row} />
                    </button>
                  </td>
                  {expansionCopy.text(showOwnerColumn ? (
                    <td className="opsw-col-owner">
                      <Owner row={row} />
                    </td>
                  ) : null)}
                  <td className="opsw-col-age">
                    <Age row={row} />
                  </td>
                  <td className="opsw-col-activity">
                    <Activity row={row} />
                  </td>
                  <td className="opsw-col-status">
                    <StatusBadge row={row} />
                  </td>
                  <td className="opsw-col-actions">
                    <AppRowMenu
                      actions={actions}
                      label={fillOperationsCopy(copy.rowActionsFor, { title: row.title })}
                      dataPrefix="ops"
                      testId={`ops-row-menu-${row.id}`}
                      triggerLabel={copy.colActions}
                      triggerLabelClassName="opsw-when-wide"
                      icon={<IconDots size={16} />}
                      pendingIcon={<IconSpinner size={14} />}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* ---------------------------------------------------------------- */}
      {/* NARROW — the cards                                                */}
      {/* ---------------------------------------------------------------- */}
      <ul className="opsw-cards" data-ops-cards>
        {rows.map((row) => {
          const actions = buildActions(row, handlers, copy);
          return (
            <li
              key={row.id}
              className="opsw-card"
              data-ops-card={row.id}
              data-ops-card-open={openId === row.id ? "true" : "false"}
            >
              <div className="opsw-card__head">
                {showSelection ? (
                  <input
                    type="checkbox"
                    className="app-checkbox"
                    checked={markedIds.has(row.id)}
                    onChange={() => handlers.onToggleMark(row.id)}
                    aria-label={fillOperationsCopy(copy.selectForBulk, { title: row.title })}
                    data-ops-row-mark={row.id}
                  />
                ) : null}
                <SeverityBadge row={row} />
                {/* Pushed to the trailing edge by `.opsw-card__status`, so the
                    narrow rendering answers the same question in the same
                    place the table does. */}
                <span className="opsw-card__status">
                  <StatusBadge row={row} />
                </span>
              </div>

              <button
                type="button"
                className="opsw-open opsw-card__open"
                onClick={() => handlers.onOpen(row.id)}
                data-ops-open={row.id}
              >
                <Condition row={row} />
              </button>

              <dl className="opsw-card__facts">
                {expansionCopy.text(showOwnerColumn ? (
                  <div className="opsw-card__fact">
                    <dt>{copy.colOwner}</dt>
                    <dd>
                      <Owner row={row} />
                    </dd>
                  </div>
                ) : null)}
                <div className="opsw-card__fact">
                  <dt>{copy.colFirstSeen}</dt>
                  <dd>
                    <Age row={row} />
                  </dd>
                </div>
                <div className="opsw-card__fact">
                  <dt>{copy.colLatestActivity}</dt>
                  <dd>
                    <Activity row={row} />
                  </dd>
                </div>
              </dl>

              <div className="opsw-card__foot">
                <AppRowMenu
                  actions={actions}
                  label={fillOperationsCopy(copy.rowActionsFor, { title: row.title })}
                  dataPrefix="ops"
                  testId={`ops-card-menu-${row.id}`}
                  icon={<IconDots size={16} />}
                  pendingIcon={<IconSpinner size={14} />}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export default IncidentSurface;
