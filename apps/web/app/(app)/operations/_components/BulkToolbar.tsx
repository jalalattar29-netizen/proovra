"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Operations workbench — the bulk toolbar.
 *
 * ---------------------------------------------------------------------------
 * IT APPEARS ONLY AFTER A SELECTION
 * ---------------------------------------------------------------------------
 * A permanently-visible bulk bar is a row of controls that do nothing most of
 * the time, and on a surface where the controls close shared work that is
 * worse than clutter. It mounts when the operator has marked something and
 * unmounts when they clear the selection.
 *
 * ---------------------------------------------------------------------------
 * IT IS NOT A PERMISSION BYPASS
 * ---------------------------------------------------------------------------
 * `POST /v1/ops/bulk-actions` selects its permission from the action type, out
 * of the SAME table the single-item routes use, and fans out into the same
 * lifecycle service per target. Acknowledge appears here exactly when the
 * single-row Acknowledge appears, and suppression likewise. There is no
 * "may run bulk actions" capability, because one would be a hole through every
 * individual gate.
 *
 * The actions offered are the ones the bulk runner supports for INCIDENTS
 * (`BULK_ACKNOWLEDGE_INCIDENTS`, `BULK_SUPPRESS_INCIDENTS`,
 * `BULK_ASSIGN_INCIDENTS`). Its other action types operate on operational
 * WORKFLOWS, which are a different authority with a different lifecycle and
 * are not what this queue lists — offering them here would send workflow verbs
 * at incident ids.
 *
 * ---------------------------------------------------------------------------
 * WHAT A SWEEP REPORTS
 * ---------------------------------------------------------------------------
 * The runner answers PER TARGET, and this bar preserves that: a sweep where
 * some conditions moved and some did not says so. Collapsing a partial result
 * into one success banner would tell the operator that work is owned when some
 * of it still is not, and collapsing it into one failure banner would send
 * them to re-do work that already landed.
 */

import * as React from "react";

import { fillOperationsCopy, useOpsCopy, useOpsNumber } from "../_lib/copy";

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import type { AssignableOperator, OperationsCapabilities } from "../_lib/types";

export function BulkToolbar({
  count,
  capabilities,
  busy,
  onAcknowledge,
  onSuppress,
  onClear,
  showOwnership,
  operators,
  selfUserId,
  onAssign,
  outcome,
}: {
  count: number;
  capabilities: OperationsCapabilities;
  busy: boolean;
  onAcknowledge: () => void;
  /** OPS-030 — a bulk "Stop notifying" carries the operator's reason. */
  onSuppress: (reason: string) => void;
  onClear: () => void;
  /**
   * Whether ownership is a real axis in this workspace, server-projected from
   * the count of eligible operators. A solo workspace gets no assignment
   * control, because there is nobody to assign to.
   */
  showOwnership: boolean;
  operators: ReadonlyArray<AssignableOperator>;
  selfUserId: string | null;
  onAssign: (assigneeUserId: string) => void;
  /** The PER-TARGET result of the last sweep, or null. */
  outcome: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const [assignee, setAssignee] = React.useState("");
  const copy = useOpsCopy();
  const fmt = useOpsNumber();
  const reasonHintId = React.useId();
  // OPS-030 — the reason a bulk suppression needs, asked before it is sent.
  const [suppressOpen, setSuppressOpen] = React.useState(false);
  const [suppressReason, setSuppressReason] = React.useState("");
  React.useEffect(() => {
    setSuppressOpen(false);
    setSuppressReason("");
  }, [count]);
  // A selection change invalidates the previous sweep's answer: leaving it on
  // screen would attach a count to a set of conditions it never described.
  React.useEffect(() => setAssignee(""), [count]);

  const canAssign = showOwnership && capabilities.canAssign && operators.length > 0;

  // A run that moved every selected condition leaves nothing selected — which
  // is exactly when its answer matters. Unmounting here took the outcome with
  // it, so a sighted operator saw no result at all. The line stays; it is not
  // a live region, because the page's own live region already announced it.
  if (count === 0) {
    return outcome ? (
      <p className="opsw-bulk__outcome" data-ops-bulk-outcome>
        {outcome}
      </p>
    ) : null;
  }
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="opsw-bulk"
      role="region"
      aria-label={copy.bulkRegionLabel}
      data-ops-bulk-toolbar
      data-ops-bulk-count={count}
    >
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-bulk__count" role="status">
        {expansionCopy.text(count === 1
          ? copy.bulkSelectedOne
          : fillOperationsCopy(copy.bulkSelectedMany, { n: fmt(count) }))}
      </p>
      <div className="opsw-bulk__actions">
        {expansionCopy.text(capabilities.canAcknowledge ? (
          <button
            type="button"
            className="app-secondary-action"
            disabled={busy}
            onClick={onAcknowledge}
            data-ops-bulk-action="acknowledge"
          >
            {copy.acknowledge}
          </button>
        ) : null)}
        {expansionCopy.text(capabilities.canSuppress ? (
          <button
            type="button"
            className="app-secondary-action app-secondary-action--danger"
            disabled={busy}
            aria-expanded={suppressOpen}
            onClick={() => setSuppressOpen((v) => !v)}
            data-ops-bulk-action="suppress"
          >
            {copy.stopNotifying}
          </button>
        ) : null)}
        {canAssign ? (
          // The hook sits on the WRAPPER: AppListbox does not forward
          // arbitrary data-* props, and a contract attribute that silently
          // never renders is a test that passes by finding nothing.
          <div className="opsw-bulk__assign" data-ops-bulk-assign>
            <AppListbox
              value={assignee}
              onChange={(next) => {
                setAssignee(next);
                // Assigning is not destructive and is trivially reversible by
                // assigning again, so it commits on choice rather than behind
                // a second "Apply" the operator has to find.
                if (next) onAssign(next);
              }}
              disabled={busy}
              ariaLabel={copy.bulkAssignTo}
              options={[
                { value: "", label: copy.bulkAssignPlaceholder },
                ...(selfUserId
                  ? [{ value: selfUserId, label: copy.bulkMe }]
                  : []),
                ...operators
                  .filter((o) => o.userId !== selfUserId)
                  .map((o) => ({
                    value: o.userId,
                    label:
                      o.displayName?.trim() ||
                      o.email?.trim() ||
                      o.userId.slice(0, 8),
                  })),
              ]} wrapValue={expansionCopy.locale === "de"}
            />
          </div>
        ) : null}
        <button
          type="button"
          className="app-ghost-action"
          onClick={onClear}
          data-ops-bulk-clear
        >
          {copy.bulkClear}
        </button>
      </div>
      {expansionCopy.text(capabilities.canSuppress && suppressOpen ? (
        <div className="opsw-bulk__reason" data-ops-bulk-suppress-reason-field>
          <label className="opsw-remediation__reason">
            <span className="opsw-muted">{copy.bulkSuppressReasonLabel}</span>
            <textarea
              className="app-form-input"
              rows={2}
              maxLength={400}
              value={suppressReason}
              onChange={(e) => setSuppressReason(e.target.value)}
              data-ops-bulk-suppress-reason
            />
          </label>
          <button
            type="button"
            className="app-secondary-action app-secondary-action--danger"
            disabled={busy || suppressReason.trim().length < 3}
            // A disabled control says WHY (a11y): the reason is required.
            aria-describedby={suppressReason.trim().length < 3 ? reasonHintId : undefined}
            title={expansionCopy.text(suppressReason.trim().length < 3 ? copy.bulkReasonTooShort : undefined)}
            onClick={() => onSuppress(suppressReason.trim())}
            data-ops-bulk-action="suppress-confirm"
          >
            {copy.stopNotifying}
          </button>
          {expansionCopy.text(suppressReason.trim().length < 3 ? (
            <span id={reasonHintId} className="opsw-muted" data-ops-disabled-reason>
              {copy.bulkReasonTooShort}
            </span>
          ) : null)}
        </div>
      ) : null)}
      {expansionCopy.text(outcome ? (
        <p
          className="opsw-bulk__outcome"
          role="status"
          aria-live="polite"
          data-ops-bulk-outcome
        >
          {outcome}
        </p>
      ) : null)}
    </div>
  );
}

export default BulkToolbar;
