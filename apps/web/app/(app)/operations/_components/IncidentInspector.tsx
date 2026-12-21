"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Operations workbench — the incident inspector.
 *
 * ---------------------------------------------------------------------------
 * WHY A PANEL AND NOT AN EXPANDED ROW
 * ---------------------------------------------------------------------------
 * Everything an operator needs to DECIDE about a condition — its history, who
 * has touched it, which record it is about, what actually failed — is more
 * than a table row can hold. Expanding rows in place would reflow the queue
 * under the operator's cursor every time they looked at something, which is
 * why the geometry of the list is deliberately unchanged when this opens.
 *
 * ---------------------------------------------------------------------------
 * THE TIME COMMITMENT
 * ---------------------------------------------------------------------------
 * The commitment shown here is the workspace's OWN, resolved by the server
 * from the canonical SLA policy it publishes at `/governance/policy`, and
 * measured from instants that were actually recorded. It is rendered verbatim:
 * the browser holds no threshold of its own, because a second threshold here
 * would be a second SLA authority and the two would disagree the first time a
 * workspace edited its policy.
 *
 * `OperationalIncident` still carries NO due, breach or escalation column and
 * this adds none. The deadline is DERIVED from `firstSeenAtUtc` and the
 * current policy, so historical conditions read against the policy in force
 * now rather than against one invented for them by a backfill. A workspace
 * whose policy cannot be resolved gets no envelope and this section does not
 * render — an absent commitment is stated by absence, never by a default.
 *
 * There is also no runbook link. `runbookSlug` points into `docs/runbooks/*`,
 * which is not a tenant-reachable destination, and a link a tenant cannot open
 * is the defect this redesign removed from the page header.
 */

import * as React from "react";

import Link from "next/link";

import { AppStatusBadge } from "../../../../components/app-primitives/AppStatusBadge";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { useDialogFocusTrap } from "../../../../components/ui/useDialogFocusTrap";
import { fillOperationsCopy, useOpsCopy, useOpsLocale, useOpsNumber, useOpsTime } from "../_lib/copy";
import { conditionTechnicalReferenceLabel, localizeProjectedRemediation } from "@proovra/shared/i18n";
import { formatUserDateTime } from "../../../../lib/date";
import type {
  AssignableOperator,
  IncidentDetail,
  ProjectedRemediation,
  RemediationOutcome,
  OperationsCapabilities,
  SourceState,
} from "../_lib/types";
import type { OperationsRowModel } from "../_lib/rowModel";
import { timelineEventLabel } from "../_lib/vocabulary";
import { AssignmentControl } from "./AssignmentControl";
import { IconClose, IconExternal, IconSpinner } from "./icons";

/**
 * The resolution note's bound — the SERVER's, mirrored: the resolve route
 * validates `resolutionNote` as z.string().min(1).max(400), and the column
 * that stores it is VARCHAR(400). A longer client bound would be a note the
 * server refuses; a shorter one would refuse notes the server accepts.
 */
export const RESOLUTION_NOTE_MAX = 400;
/** The counter appears this close to the bound, not before. */
const RESOLUTION_NOTE_WARN_WITHIN = 80;

/** A bounded, LTR-isolated, copyable identifier. */
function Identifier({ label, value }: { label: string; value: string }) {
  const expansionCopy = useExpansionCopy();
  const [copied, setCopied] = React.useState(false);
  const copy = useOpsCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="opsw-ident">
      <span className="opsw-ident__label">{label}</span>
      {/* `dir="ltr"` and the isolation class keep a hex id from being
          re-ordered inside an Arabic sentence, where a bidi-neutral run
          otherwise reads back-to-front and is copied wrong. */}
      <code className="opsw-ident__value opsw-ltr" dir="ltr">
        {value}
      </code>
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        className="app-ghost-action opsw-ident__copy"
        aria-label={expansionCopy.text(fillOperationsCopy(copy.drawer.copyIdentifier, { label }))}
        onClick={() => {
          try {
            void navigator.clipboard?.writeText(value);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          } catch {
            /* clipboard blocked — the value is still visible to read */
          }
        }}
      >
        {expansionCopy.text(copied ? copy.drawer.copied : copy.drawer.copy)}
      </button>
    </div>
  );
}

const REVIEW_ESCALATION_STATUS_LABEL: Readonly<Record<string, string>> = {
  OPEN: "open",
  ACKNOWLEDGED: "acknowledged",
  REASSIGNED: "reassigned",
  RESOLVED: "resolved",
  SUPPRESSED: "suppressed",
};
const ACTIVE_REVIEW_ESCALATION: ReadonlySet<string> = new Set(["OPEN", "ACKNOWLEDGED", "REASSIGNED"]);

function Fact({
  term,
  children,
}: {
  term: string;
  children: React.ReactNode;
}) {
  return (
    <div className="opsw-fact">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function IncidentInspector({
  row,
  detail,
  capabilities,
  showOwnership,
  operators,
  selfUserId,
  onClose,
  onAcknowledge,
  onResolve,
  onSuppress,
  onUnsuppress,
  onAssign,
  pending,
  remediation: projectedRemediation,
  remediationBusy,
  remediationOutcome,
  onRemediate,
  onRetryRemediation,
}: {
  /** The row model for the condition, already in the list. */
  row: OperationsRowModel;
  /** Its history, loaded separately. */
  detail: SourceState<IncidentDetail>;
  capabilities: OperationsCapabilities;
  /**
   * Whether ownership is a real axis in this workspace.
   *
   * Server-projected from the count of eligible operators — NOT from the
   * caller's own assign capability, and NOT from whether this particular
   * condition happens to have an owner. Both of those hide "Unassigned" from
   * the reader who most needs it.
   */
  showOwnership: boolean;
  operators: ReadonlyArray<AssignableOperator>;
  selfUserId: string | null;
  onClose: () => void;
  onAcknowledge: () => void;
  /**
   * OPS-029 — carries the note when the source requires one. May return the
   * outcome (true = the server accepted it): an accepted note is cleared, a
   * refused one is kept so the operator does not have to write it again.
   */
  onResolve: (resolutionNote?: string) => void | Promise<boolean | void>;
  /** OPS-030 — always carries the operator's reason. */
  onSuppress: (reason: string) => void;
  /** OPS-030 — "Resume notifications" for a SUPPRESSED condition. */
  onUnsuppress?: () => void;
  onAssign: (assigneeUserId: string | null) => void;
  pending: boolean;
  /**
   * What the SERVER says this caller may do about this condition.
   *
   * `null` while the detail read is in flight or after it failed. There is no
   * local fallback: a component that guesses at an action when the projection
   * is missing is a second authority, and the whole point of projecting this
   * is that there is only one.
   */
  remediation: ProjectedRemediation | null;
  /** The action id currently in flight, if any. */
  remediationBusy: string | null;
  /** The answer to the last REQUEST — never a claim about the work. */
  remediationOutcome: RemediationOutcome | null;
  /** `reason` is sent only for an action whose projection `requiresReason`. */
  onRemediate: (actionId: string, reason?: string) => void;
  /**
   * Present ONLY when the last remediation answer was retryable (a 502/503
   * the server marked `retryable: true`). A refusal or an ineligible record
   * gets no "Try again" — pressing it would change nothing (D6).
   */
  onRetryRemediation?: (() => void) | null;
}) {
  const expansionCopy = useExpansionCopy();
  const { confirm: confirmAction } = useConfirmAction();
  const copy = useOpsCopy();
  const fmt = useOpsNumber();
  const time = useOpsTime();
  const locale = useOpsLocale();
  // The server's projection in the reader's language — only the words change.
  const remediation = React.useMemo(
    () => (projectedRemediation ? localizeProjectedRemediation(locale, projectedRemediation) : null),
    [projectedRemediation, locale],
  );
  // ADVANCED DIAGNOSTICS (2026-10-14): only what the SERVER authorized and
  // sent. Workspace routes never send them — Owner and Admin included — so
  // this renders only for a projection the platform authority produced. There
  // is no client-side fallback to raw fields.
  const diagnostics = React.useMemo(() => {
    if (detail.kind !== "ready") return [];
    return (detail.data.technicalReferences ?? []).map((r) => ({
      key: r.key,
      value: r.value,
      label: conditionTechnicalReferenceLabel(locale, r.key),
    }));
  }, [detail, locale]);
  const supportReference = detail.kind === "ready" ? (detail.data.supportReference ?? null) : null;
  // The operator's stated reason, per action that requires one. It is
  // recorded in the audit trail and on the condition's timeline.
  const [reasons, setReasons] = React.useState<Record<string, string>>({});
  // OPS-029 / OPS-030 — the note a Resolve needs, and the reason a
  // suppression needs. Both are recorded in the condition's history.
  const [resolutionNote, setResolutionNote] = React.useState("");
  /**
   * A Resolve is in flight from THIS drawer. Set synchronously (the ref) so a
   * double click cannot send two requests before `pending` re-renders.
   */
  const [resolveSubmitting, setResolveSubmitting] = React.useState(false);
  const resolveSubmittingRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [suppressOpen, setSuppressOpen] = React.useState(false);
  const [suppressReason, setSuppressReason] = React.useState("");
  const panelRef = React.useRef<HTMLElement | null>(null);
  const titleId = React.useId();
  const resolveHintId = React.useId();
  const resolveHelperId = React.useId();
  const resolveCounterId = React.useId();
  const suppressHintId = React.useId();

  // OPS-020 — focus moves INTO the drawer, Tab stays inside it, Escape closes
  // it, and focus returns to the control that opened it. The opener is
  // captured once: this used to re-capture whenever `onClose` changed
  // identity (every render), so Escape returned focus to a row checkbox.
  useDialogFocusTrap(panelRef, onClose);

  // THE NOTE'S BOUNDS — the server's own: `ResolveBody.resolutionNote` is
  // z.string().min(1).max(400) and the column is VARCHAR(400). The note is
  // TRIMMED before it is judged or sent, so whitespace alone is not a note.
  const noteTrimmed = resolutionNote.trim();
  const noteEmpty = noteTrimmed.length === 0;
  const noteTooLong = noteTrimmed.length > RESOLUTION_NOTE_MAX;
  const noteNearLimit =
    resolutionNote.length >= RESOLUTION_NOTE_MAX - RESOLUTION_NOTE_WARN_WITHIN;
  const noteInvalid = row.requiresResolutionNote && (noteEmpty || noteTooLong);
  const noteDescribedBy = [resolveHelperId, noteNearLimit || noteTooLong ? resolveCounterId : null]
    .filter(Boolean)
    .join(" ");

  const submitResolve = () => {
    if (resolveSubmittingRef.current || pending || noteInvalid) return;
    resolveSubmittingRef.current = true;
    setResolveSubmitting(true);
    void Promise.resolve(onResolve(row.requiresResolutionNote ? noteTrimmed : undefined))
      .then((accepted) => {
        if (accepted === true && mountedRef.current) setResolutionNote("");
      })
      .finally(() => {
        resolveSubmittingRef.current = false;
        if (mountedRef.current) setResolveSubmitting(false);
      });
  };

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="opsw-drawer-overlay"
      onClick={onClose}
      data-ops-inspector-overlay
    >
      <aside
        ref={panelRef}
        className="opsw-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        data-ops-inspector={row.id}
      >
        <header className="opsw-drawer__head">
          <div className="opsw-drawer__heading">
            <div className="opsw-drawer__chips">
              <AppStatusBadge
                tone={row.severityTone}
                fill="solid"
                data-ops-severity={row.severityValue}
              >
                {row.severityLabel}
              </AppStatusBadge>
              <AppStatusBadge tone={row.statusTone} data-ops-status={row.statusValue}>
                {row.statusLabel}
              </AppStatusBadge>
            </div>
            <h2 className="app-dialog__title" id={titleId}>
              {row.title}
            </h2>
            <p className="app-dialog__subtitle">{row.statusExplanation}</p>
          </div>
          <button
            type="button"
            className="app-ghost-action"
            onClick={onClose}
            aria-label={copy.closeCondition}
            data-dialog-initial-focus
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className="opsw-drawer__body">
          {/* ---------------------------------------------------------- */}
          {/* What happened                                               */}
          {/* ---------------------------------------------------------- */}
          <section className="opsw-drawer__section">
            <h3 className="opsw-drawer__section-title">{copy.whatHappened}</h3>
            <p className="opsw-summary-text">{row.summary}</p>
            <dl className="opsw-facts">
              <Fact term={copy.drawer.factSource}>{row.categoryLabel}</Fact>
              <Fact term={copy.drawer.factSeverity}>
                {row.severityLabel}{expansionCopy.text(" — ")}{row.severityExplanation}
              </Fact>
              {expansionCopy.text(row.affectedLabel ? (
                <Fact term={copy.drawer.factAffectedRecord}>
                  {expansionCopy.text(row.affectedHref ? (
                    <Link
                      className="app-secondary-action opsw-affected-link"
                      href={row.affectedHref}
                      data-ops-affected-link
                    >
                      <span>{row.affectedLabel}</span>
                      <IconExternal size={14} />
                    </Link>
                  ) : (
                    row.affectedLabel
                  ))}
                </Fact>
              ) : null)}
            </dl>
          </section>

          {/* ---------------------------------------------------------- */}
          {/* When                                                        */}
          {/* ---------------------------------------------------------- */}
          {/* ---------------------------------------------------------- */}
          {/* HOW MUCH — the EXACT current value, and what it is measured  */}
          {/* against.                                                     */}
          {/*                                                              */}
          {/* The queue row bounds this for display (a five-figure          */}
          {/* Enterprise backlog renders as a floor); the inspector shows   */}
          {/* the authorized exact figure, because this is where somebody   */}
          {/* has stopped to look at one condition.                         */}
          {/*                                                              */}
          {/* Deliberately a SEPARATE section from "When", whose "Times     */}
          {/* seen" is a different number entirely. Twenty-six affected     */}
          {/* records and four observations are both true about one row.    */}
          {/* ---------------------------------------------------------- */}
          {expansionCopy.text(row.metric ? (
            <section className="opsw-drawer__section" data-ops-metric-section>
              <h3 className="opsw-drawer__section-title">{copy.howMuch}</h3>
              <dl className="opsw-facts">
                <Fact term={copy.drawer.factAffectedNow}>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-ops-metric-exact={row.metric.currentValue}>
                    {fmt(row.metric.currentValue)}{expansionCopy.text(" ")}
                    {expansionCopy.text((copy.group.unitWord as Record<string, string | undefined>)[row.metric.unit] ??
                      row.metric.unit)}
                  </span>
                  {expansionCopy.text(row.metric.truncated ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted">
                      {expansionCopy.text(" ")}
                      {copy.drawer.atLeastBounded}
                    </span>
                  ) : null)}
                </Fact>
                <Fact term={copy.drawer.factThreshold}>
                  {fmt(row.metric.thresholdValue)}
                  {expansionCopy.text(row.metric.criticalThresholdValue != null ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted">
                      {expansionCopy.text(" ")}
                      {expansionCopy.text(fillOperationsCopy(copy.drawer.criticalAt, {
                        n: fmt(row.metric.criticalThresholdValue),
                      }))}
                    </span>
                  ) : null)}
                </Fact>
                {expansionCopy.text(row.metric.previousValue != null ? (
                  <Fact term={copy.drawer.factPrevious}>
                    {fmt(row.metric.previousValue)}
                    {expansionCopy.text(row.metric.delta != null ? (
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted">
                        {expansionCopy.text(" ")}{expansionCopy.text("(")}{expansionCopy.text(row.metric.delta >= 0 ? "+" : "")}
                        {fmt(row.metric.delta)}{expansionCopy.text(")")}</span>
                    ) : null)}
                  </Fact>
                ) : null)}
                <Fact term={copy.drawer.factObserved}>
                  {formatUserDateTime(row.metric.observedAtUtc)}{expansionCopy.text(" ")}
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted">{expansionCopy.text("(")}{expansionCopy.text(time.ago(row.metric.observedAtUtc))}{expansionCopy.text(")")}</span>
                  {/* A value whose last observation FAILED says so. Silence
                      here would present the last successful read as current,
                      which is the one thing a health surface must never do. */}
                  {expansionCopy.text(row.metric.stale ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted" data-ops-metric-stale="true">
                      {expansionCopy.text(" ")}
                      {copy.drawer.metricStaleNote}
                    </span>
                  ) : null)}
                </Fact>
              </dl>
            </section>
          ) : null)}

          <section className="opsw-drawer__section">
            <h3 className="opsw-drawer__section-title">{copy.when}</h3>
            <dl className="opsw-facts">
              <Fact term={copy.drawer.factFirstSeen}>
                {formatUserDateTime(row.firstSeenAtUtc)}{expansionCopy.text(" ")}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted">{expansionCopy.text("(")}{expansionCopy.text(time.ago(row.firstSeenAtUtc))}{expansionCopy.text(")")}</span>
              </Fact>
              <Fact term={copy.drawer.factLatestOccurrence}>
                {formatUserDateTime(row.lastSeenAtUtc)}{expansionCopy.text(" ")}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted">{expansionCopy.text("(")}{expansionCopy.text(time.ago(row.lastSeenAtUtc))}{expansionCopy.text(")")}</span>
              </Fact>
              {/*
                THE SAME WORDS THE QUEUE ROW USES. "Times seen" here and
                "26 occurrences" there were two names for one number on two
                halves of one screen.
              */}
              <Fact term={copy.drawer.factSourceObservations}>
                {expansionCopy.text(fillOperationsCopy(copy.observedInChecks, { n: fmt(row.occurrenceCount) }))}
              </Fact>
              {/* The commitment, beside the instants it is measured from —
                  so the reader sees the promise and the verdict together
                  rather than a bare word like "Overdue". */}
              {expansionCopy.text(row.sla ? (
                <Fact term={copy.drawer.factTimeCommitment}>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-ops-sla-fact={row.sla.posture}>
                    {row.sla.label}
                    {expansionCopy.text(row.sla.dueAtUtc ? (
                      <>
                        {expansionCopy.text(" — ")}
                        {expansionCopy.text(fillOperationsCopy(
                          row.sla.posture === "RESOLVED" ? copy.drawer.wasDue : copy.drawer.due,
                          { when: formatUserDateTime(row.sla.dueAtUtc) },
                        ))}
                      </>
                    ) : null)}
                  </span>
                  <span className="opsw-muted opsw-sla-hint">
                    {row.sla.explanation}
                  </span>
                  {/* The LATCHED record, when the posture no longer shows it.
                      A resolved condition can still have missed its promise,
                      and a suppressed one carries a breach that nobody should
                      be able to erase by silencing it. */}
                  {expansionCopy.text(row.sla.breachRecord ? (
                    <span
                      className="opsw-muted opsw-sla-hint"
                      data-ops-sla-breach-record
                    >
                      {row.sla.breachRecord}
                    </span>
                  ) : null)}
                </Fact>
              ) : null)}
            </dl>
          </section>

          {/* ---------------------------------------------------------- */}
          {/* When it closes — the EXACT resolution condition, from the    */}
          {/* source contract the server projected, stated before the     */}
          {/* action so the reader knows what the action has to achieve.  */}
          {/* ---------------------------------------------------------- */}
          {expansionCopy.text(row.resolutionNote ? (
            <section className="opsw-drawer__section" data-ops-resolution-condition>
              <h3 className="opsw-drawer__section-title">{copy.closesWhen}</h3>
              <p className="opsw-drawer__note" data-ops-resolution-note>
                {row.resolutionNote}
              </p>
            </section>
          ) : null)}

          {/* ---------------------------------------------------------- */}
          {/* 2026-12-01 — the review escalation this condition stands   */}
          {/* for, with ITS OWN status. The escalation is handled in      */}
          {/* Monitoring; this condition follows it (closes when it is    */}
          {/* resolved or suppressed there) and cannot be closed here     */}
          {/* while it is active. Closing either never decides a review.  */}
          {/* ---------------------------------------------------------- */}
          {expansionCopy.text(detail.kind === "ready" && (detail.data.reviewEscalations?.length ?? 0) > 0 ? (
            <section className="opsw-drawer__section" data-ops-review-escalation>
              <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-drawer__section-title">{expansionCopy.text("Review escalation")}</h3>
              <ul className="opsw-drawer__note" style={{ margin: 0, paddingInlineStart: 18 }}>
                {expansionCopy.text(detail.data.reviewEscalations!.map((esc) => (
                  <li key={esc.id} data-ops-review-escalation-status={esc.status}>{expansionCopy.text("Escalation ")}{expansionCopy.text(REVIEW_ESCALATION_STATUS_LABEL[esc.status] ?? "status unknown")}
                    {expansionCopy.text(" · ")}
                    <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      href={`/reviewer-ops/sla?section=escalations&escalationId=${encodeURIComponent(esc.id)}`}
                      className="app-inline-link"
                      data-ops-review-escalation-link
                    >{expansionCopy.text("Open in Monitoring")}</Link>
                  </li>
                )))}
              </ul>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted" style={{ margin: "6px 0 0" }}>
                {expansionCopy.text(detail.data.reviewEscalations!.some((esc) => ACTIVE_REVIEW_ESCALATION.has(esc.status))
                  ? "This condition follows the review escalation. While the escalation is active it cannot be resolved or suppressed here: resolve or suppress the escalation in Monitoring, and this condition closes with it."
                  : "This condition follows the review escalation, which is closed; the condition closes with it.")}{expansionCopy.text(" ")}{expansionCopy.text("Neither record decides the review or approves evidence.")}</p>
            </section>
          ) : null)}

          {/* ---------------------------------------------------------- */}
          {/* What you can do                                             */}
          {/*                                                             */}
          {/* Rendered ONLY from the server projection. Every branch below */}
          {/* is a different honest answer, and the section is omitted     */}
          {/* entirely when there is nothing true to say — an empty        */}
          {/* "What you can do" heading reads as a missing feature.        */}
          {/* ---------------------------------------------------------- */}
          {expansionCopy.text(remediation &&
          (remediation.actions.length > 0 ||
            remediation.deepLink ||
            remediation.guidance ||
            remediation.unsafeReason) ? (
            <section
              className="opsw-drawer__section"
              data-ops-remediation={remediation.disposition}
            >
              <h3 className="opsw-drawer__section-title">{copy.whatYouCanDo}</h3>

              {expansionCopy.text(remediation.guidance ? (
                <p className="opsw-summary-text">{remediation.guidance}</p>
              ) : null)}

              {/* Why no action exists. Stated plainly, because "no button"
                  with no explanation reads as a product gap rather than a
                  deliberate refusal to assert something untrue. */}
              {expansionCopy.text(remediation.unsafeReason ? (
                <p
                  className="opsw-muted opsw-remediation__unsafe"
                  data-ops-remediation-unsafe
                >
                  {remediation.unsafeReason}
                </p>
              ) : null)}

              {expansionCopy.text(remediation.actions.length > 0 ? (
                <div className="opsw-remediation__actions">
                  {expansionCopy.text(remediation.actions.map((action) => (
                    <div key={action.actionId} className="opsw-remediation__action">
                      {expansionCopy.text(action.requiresReason ? (
                        <label className="opsw-remediation__reason">
                          <span className="opsw-muted">{copy.drawer.reasonLabel}</span>
                          <textarea
                            className="app-form-input"
                            rows={2}
                            maxLength={500}
                            value={reasons[action.actionId] ?? ""}
                            onChange={(e) => {
                              const value = e.target.value;
                              setReasons((prev) => ({
                                ...prev,
                                [action.actionId]: value,
                              }));
                            }}
                            data-ops-remediate-reason={action.actionId}
                          />
                        </label>
                      ) : null)}
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        className="app-primary-action"
                        // Busy is per-ACTION, so a second action stays usable
                        // while one is in flight and the operator can see
                        // exactly which request they started. An action that
                        // requires a reason waits for one.
                        disabled={
                          remediationBusy !== null ||
                          pending ||
                          (action.requiresReason === true &&
                            !(reasons[action.actionId] ?? "").trim())
                        }
                        aria-busy={remediationBusy === action.actionId}
                        data-ops-remediate={action.actionId}
                        onClick={() => {
                          // The CANONICAL confirmation surface, not the
                          // browser's. It is focus-managed, themed and
                          // announced; a native dialog is none of those and
                          // is banned app-wide for exactly that reason.
                          const reason = action.requiresReason
                            ? (reasons[action.actionId] ?? "").trim()
                            : undefined;
                          if (!action.confirm) {
                            onRemediate(action.actionId, reason);
                            return;
                          }
                          void confirmAction({
                            title: action.label + "?",
                            description: action.description,
                            confirmLabel: action.label,
                            // Neutral, not danger: these actions RESUME work
                            // the record was already supposed to complete.
                            // Dressing them as destructive would misdescribe
                            // them and blunt the tone where it is real.
                            tone: "neutral",
                            testId: "ops-remediate-confirm",
                          }).then((ok) => {
                            if (ok) onRemediate(action.actionId, reason);
                          });
                        }}
                      >
                        {expansionCopy.text(remediationBusy === action.actionId ? (
                          <>
                            <IconSpinner size={14} /> {copy.drawer.starting}
                          </>
                        ) : (
                          action.label
                        ))}
                      </button>
                      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-muted opsw-remediation__hint">
                        {action.description}
                        {expansionCopy.text(action.async ? (
                          <>
                            {expansionCopy.text(" ")}
                            {copy.drawer.runsInBackground}
                          </>
                        ) : null)}
                      </p>
                    </div>
                  )))}
                </div>
              ) : null)}

              {/* The answer to the REQUEST. Deliberately not phrased as a
                  completion: nothing here observed the work finish. */}
              {expansionCopy.text(remediationOutcome ? (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  className="opsw-remediation__outcome"
                  role="status"
                  aria-live="polite"
                  data-ops-remediation-result={remediationOutcome.result}
                >
                  {remediationOutcome.message}
                  {expansionCopy.text(onRetryRemediation ? (
                    <>
                      {expansionCopy.text(" ")}
                      <button
                        type="button"
                        className="app-secondary-action"
                        onClick={onRetryRemediation}
                        disabled={remediationBusy !== null || pending}
                        data-ops-remediation-retry
                      >
                        {copy.retry}
                      </button>
                    </>
                  ) : null)}
                </p>
              ) : null)}

              {expansionCopy.text(remediation.deepLink ? (
                <Link
                  className="app-secondary-action opsw-affected-link"
                  href={remediation.deepLink.href}
                  data-ops-remediation-link
                >
                  <span>{remediation.deepLink.label}</span>
                  <IconExternal size={14} />
                </Link>
              ) : null)}
            </section>
          ) : null)}

          {/* ---------------------------------------------------------- */}
          {/* Ownership                                                   */}
          {/* ---------------------------------------------------------- */}
          {expansionCopy.text(showOwnership ? (
            <section className="opsw-drawer__section">
              <h3 className="opsw-drawer__section-title">{copy.ownership}</h3>
              <AssignmentControl
                incidentId={row.id}
                assignedOperatorUserId={row.assignedOperatorUserId}
                ownerDisplay={row.owner}
                canAssign={capabilities.canAssign}
                operators={operators}
                selfUserId={selfUserId}
                busy={pending}
                onAssign={onAssign}
              />
            </section>
          ) : null)}

          {/* ---------------------------------------------------------- */}
          {/* History                                                     */}
          {/* ---------------------------------------------------------- */}
          <section className="opsw-drawer__section">
            <h3 className="opsw-drawer__section-title">{copy.history}</h3>
            {detail.kind === "loading" ? (
              <p className="opsw-muted" role="status">
                <IconSpinner size={14} /> {copy.drawer.loadingHistory}
              </p>
            ) : detail.kind === "error" ? (
              // A history that failed to load is NOT an empty history, and
              // this says so rather than rendering an empty list that reads
              // as "nothing has ever happened to this".
              <p className="opsw-muted" role="alert" data-ops-timeline-error>
                {detail.message} {copy.drawer.historyFailed}
              </p>
            ) : detail.data.timeline.length === 0 ? (
              <p className="opsw-muted">{copy.drawer.historyEmpty}</p>
            ) : (
              <>
                <ol className="opsw-timeline" data-ops-timeline>
                  {detail.data.timeline.map((entry) => (
                    <li key={entry.id} className="opsw-timeline__item">
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-timeline__type">
                        {expansionCopy.text(timelineEventLabel(entry.eventType, copy))}
                      </span>
                      <span className="opsw-timeline__message">
                        {entry.safeMessage}
                      </span>
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        className="opsw-timeline__when"
                        title={formatUserDateTime(entry.occurredAtUtc)}
                      >
                        {expansionCopy.text(time.ago(entry.occurredAtUtc))}
                      </span>
                    </li>
                  ))}
                </ol>
                {expansionCopy.text(!detail.data.timelineComplete ? (
                  <p className="opsw-muted" data-ops-timeline-truncated="true">
                    {copy.drawer.historyTruncated}
                  </p>
                ) : null)}
              </>
            )}
          </section>

          {/* ---------------------------------------------------------- */}
          {/* SUPPORT REFERENCE — the one safe identifier every reader     */}
          {/* gets, to quote to support.                                   */}
          {/* ---------------------------------------------------------- */}
          {supportReference ? (
            <section className="opsw-drawer__section" data-ops-support-reference>
              <h3 className="opsw-drawer__section-title">{copy.drawer.supportReference}</h3>
              <p className="opsw-muted">{copy.drawer.supportReferenceHint}</p>
              <Identifier label={copy.drawer.supportReference} value={supportReference} />
            </section>
          ) : null}
          {/* ADVANCED DIAGNOSTICS — rendered only when the server sent them. */}
          {expansionCopy.text(diagnostics.length > 0 ? (
            <section className="opsw-drawer__section" data-ops-technical-references>
              <h3 className="opsw-drawer__section-title">{copy.drawer.advancedDiagnostics}</h3>
              <p className="opsw-muted">{copy.drawer.technicalHint}</p>
              {expansionCopy.text(diagnostics.map((ref) => (
                <Identifier key={`${ref.key}:${ref.value}`} label={ref.label} value={ref.value} />
              )))}
            </section>
          ) : null)}
        </div>

        {/* OPS-029 — the note a Resolve needs, asked for before the
            control is offered rather than refused after it is pressed. */}
        {expansionCopy.text(row.canResolve && row.requiresResolutionNote ? (
          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-remediation__reason opsw-drawer__form" data-ops-resolution-note-field>
            <span className="opsw-muted">{copy.resolutionNoteLabel}</span>
            <textarea
              className="app-form-input"
              rows={2}
              maxLength={RESOLUTION_NOTE_MAX}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              aria-describedby={noteDescribedBy}
              aria-invalid={noteTooLong ? true : undefined}
              required
              readOnly={resolveSubmitting}
              data-ops-resolution-note-input
            />
            {/* What the note is FOR — always shown. It asks for a
                conclusion; it never supplies one. */}
            <span id={resolveHelperId} className="opsw-muted" data-ops-resolution-note-helper>
              {copy.resolveNoteHelper}
            </span>
            {expansionCopy.text(noteNearLimit || noteTooLong ? (
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                id={resolveCounterId}
                className="opsw-muted"
                aria-live="polite"
                data-ops-resolution-note-counter
                data-ops-resolution-note-too-long={noteTooLong ? "true" : undefined}
              >
                {expansionCopy.text(noteTooLong
                  ? fillOperationsCopy(copy.resolveNoteTooLong, { max: fmt(RESOLUTION_NOTE_MAX) })
                  : fillOperationsCopy(copy.resolveNoteCounter, {
                      n: fmt(resolutionNote.length),
                      max: fmt(RESOLUTION_NOTE_MAX),
                    }))}
              </span>
            ) : null)}
            {expansionCopy.text(noteEmpty ? (
              <span id={resolveHintId} className="opsw-muted" data-ops-disabled-reason>
                {copy.resolveNoteRequiredHint}
              </span>
            ) : null)}
          </label>
        ) : null)}

        {/* OPS-030 — "Stop notifying" silences a live condition. It asks
            why, records the answer in the history, and confirms. */}
        {expansionCopy.text(row.canSuppress && suppressOpen ? (
          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="opsw-remediation__reason opsw-drawer__form" data-ops-suppress-reason-field>
            <span className="opsw-muted">{copy.suppressReasonLabel}</span>
            <textarea
              className="app-form-input"
              rows={2}
              maxLength={400}
              value={suppressReason}
              onChange={(e) => setSuppressReason(e.target.value)}
              data-ops-suppress-reason-input
            />
            {expansionCopy.text(suppressReason.trim().length < 3 ? (
              <span id={suppressHintId} className="opsw-muted" data-ops-disabled-reason>
                {copy.suppressReasonTooShort}
              </span>
            ) : null)}
          </label>
        ) : null)}

        {/* ------------------------------------------------------------ */}
        {/* Actions                                                       */}
        {/* ------------------------------------------------------------ */}
        {expansionCopy.text(row.canAcknowledge || row.canResolve || row.canSuppress || row.canUnsuppress ? (
          <footer className="opsw-drawer__foot" data-ops-inspector-actions>
            {expansionCopy.text(row.canUnsuppress && onUnsuppress ? (
              <button
                type="button"
                className="app-secondary-action"
                disabled={pending}
                onClick={onUnsuppress}
                data-ops-action="unsuppress"
              >
                {copy.resumeNotifications}
              </button>
            ) : null)}
            {expansionCopy.text(row.canAcknowledge ? (
              <button
                type="button"
                className="app-secondary-action"
                disabled={pending}
                onClick={onAcknowledge}
                data-ops-action="acknowledge"
              >
                {copy.acknowledge}
              </button>
            ) : null)}
            {expansionCopy.text(row.canResolve ? (
              <button
                type="button"
                className="app-primary-action"
                // Disabled ONLY while the note is invalid (empty, whitespace
                // or over the bound) or a request is in flight (`pending`).
                // A second press inside the same frame — before `pending`
                // has rendered — is stopped by the synchronous ref in
                // `submitResolve`, so a double click is one request.
                disabled={pending || noteInvalid}
                aria-busy={resolveSubmitting || undefined}
                // A disabled control says WHY: the note is required first.
                aria-describedby={
                  row.requiresResolutionNote && noteEmpty
                    ? resolveHintId
                    : row.requiresResolutionNote && noteTooLong
                      ? resolveCounterId
                      : undefined
                }
                title={
                  expansionCopy.text(row.requiresResolutionNote && noteEmpty
                    ? copy.resolveNoteRequiredHint
                    : undefined)
                }
                onClick={submitResolve}
                data-ops-action="resolve"
              >
                {copy.resolve}
              </button>
            ) : null)}
            {expansionCopy.text(row.canSuppress ? (
              suppressOpen ? (
                <>
                  <button
                    type="button"
                    className="app-secondary-action app-secondary-action--danger"
                    disabled={pending || suppressReason.trim().length < 3}
                    aria-describedby={suppressReason.trim().length < 3 ? suppressHintId : undefined}
                    title={expansionCopy.text(suppressReason.trim().length < 3 ? copy.suppressReasonTooShort : undefined)}
                    onClick={() => {
                      const reason = suppressReason.trim();
                      void confirmAction({
                        title: copy.suppressConfirmTitle,
                        description: copy.suppressConfirmBody,
                        confirmLabel: copy.stopNotifying,
                        cancelLabel: copy.cancel,
                        tone: "warning",
                        testId: "ops-suppress-confirm",
                      }).then((ok) => {
                        if (ok) onSuppress(reason);
                      });
                    }}
                    data-ops-action="suppress-confirm"
                  >
                    {copy.stopNotifying}
                  </button>
                  <button
                    type="button"
                    className="app-ghost-action"
                    disabled={pending}
                    onClick={() => {
                      setSuppressOpen(false);
                      setSuppressReason("");
                    }}
                    data-ops-action="suppress-cancel"
                  >
                    {copy.cancel}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="app-secondary-action app-secondary-action--danger"
                  disabled={pending}
                  onClick={() => setSuppressOpen(true)}
                  data-ops-action="suppress"
                >
                  {copy.stopNotifying}
                </button>
              )
            ) : null)}
          </footer>
        ) : null)}
      </aside>
    </div>
  );
}

export default IncidentInspector;
