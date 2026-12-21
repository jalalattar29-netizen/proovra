"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Operations workbench — the boundary states.
 *
 * ---------------------------------------------------------------------------
 * SIX DIFFERENT STATEMENTS, SIX DIFFERENT PANELS
 * ---------------------------------------------------------------------------
 * The production console had ONE empty state — "No incidents match the
 * filters" — and rendered it whether the workspace was genuinely clear, the
 * filters excluded everything, the read had failed, or the caller was not
 * allowed to see anything. Four very different facts collapsed into one
 * reassuring sentence, and the most dangerous of them (a failed read) looked
 * exactly like the best one.
 *
 * The rule these panels enforce: NOTHING here may say "clear" unless the
 * source said `complete` AND `mayAssertAllClear`. An operations surface that
 * reports an all-clear over a partial read is worse than one that reports
 * nothing at all, because the operator stops looking.
 *
 * D10 (2026-10-12) — every sentence below comes from the shared Operations
 * dictionary, so a German or Arabic reader gets these states in their own
 * language rather than an English panel inside a translated page.
 */

import * as React from "react";

import Link from "next/link";

/*
 * The `formatTimestampForDashboard` import was REMOVED with
 * `ReconciliationStaleNotice` (2026-09-10) — that banner was its only consumer
 * in this file. The timestamp-policy contract still forbids direct formatting
 * outside that one layer; this file simply no longer formats a timestamp.
 */
import { ProovraSupportReference } from "../../../../components/feedback/ProovraSupportReference";
import type { SafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useOpsCopy } from "../_lib/copy";
import { IconOperations, IconSpinner } from "./icons";

// ---------------------------------------------------------------------------

export function LoadingState() {
  const copy = useOpsCopy();
  return (
    <div className="app-empty" data-ops-loading="true" role="status">
      <span className="app-empty__icon">
        <IconSpinner size={24} />
      </span>
      <strong>{copy.loadingConditions}</strong>
    </div>
  );
}

/**
 * STATE A — the workspace holds NO conditions at all (2026-10-14).
 *
 * The page renders this ONLY when the authoritative, unfiltered retained total
 * (the summary's unresolved count plus its all-time resolved count) is zero
 * and the server licensed "clear". A workspace with resolved history is NOT
 * empty: it gets its history on screen and at most one quiet line, never this
 * panel and never its navigation links.
 *
 * The two destinations offered are the ones a tenant can actually open. The
 * previous surface offered "Open observability" and "Open runbooks", both of
 * which are platform-admin consoles that refuse a tenant invisibly — a
 * shortcut to a refusal is not a next step.
 */
export function ClearState() {
  const copy = useOpsCopy();
  return (
    <div className="app-empty" data-ops-empty="clear" data-tone="ok">
      <span className="app-empty__icon">
        <IconOperations size={24} />
      </span>
      <strong>{copy.clearTitle}</strong>
      <p>{copy.clearBody}</p>
      <div className="app-empty__actions">
        <Link className="app-secondary-action" href="/evidence">
          {copy.clearEvidenceLink}
        </Link>
        <Link className="app-secondary-action" href="/home">
          {copy.clearOverviewLink}
        </Link>
      </div>
    </div>
  );
}

/**
 * STATE D — the filters excluded everything. Not the same statement as
 * "clear", and never an onboarding card: no icon, no navigation links, one
 * sentence and the one action that answers it — "Reset filters", back to the
 * page defaults (every lifecycle state, the flat list).
 */
export function NoMatchState({ onReset }: { onReset: () => void }) {
  const copy = useOpsCopy();
  return (
    <div className="app-empty" data-ops-empty="filtered" role="status">
      <strong>{copy.noMatchTitle}</strong>
      <p>{copy.noMatchBody}</p>
      <div className="app-empty__actions">
        <button
          type="button"
          className="app-primary-action"
          onClick={onReset}
          data-ops-reset-filters
        >
          {copy.resetFilters}
        </button>
      </div>
    </div>
  );
}

/**
 * D4 (2026-10-12) — the list came back empty, but the SUMMARY could not be
 * read, so nothing is known about whether this workspace has been examined.
 *
 * Neither "clear" (unlicensed), nor "Preparing" (an unreadable summary reports
 * `readiness: NEVER_RUN` as its honest floor, and claiming a first check is
 * running would be invented), nor "no match" (no filter is narrowing).
 */
export function UnconfirmedEmptyState({
  onRetry,
  reason = "summary",
  busy = false,
  showAction = true,
}: {
  onRetry: () => void;
  /** False when a state notice above already offers the re-check. */
  showAction?: boolean;
  /** A re-check or re-read is in flight: the button shows it and refuses a second press. */
  busy?: boolean;
  /**
   * WHY "clear" is not licensed: the summary could not be read, or it was read
   * but the last check (partial, stale, a resolved count that could not be
   * read) did not confirm the workspace. Either way, never an all-clear.
   */
  reason?: "summary" | "check";
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  // A CHECK that did not license "clear" (partial, stale, a check that failed)
  // is ONE compact line, never a panel: the state itself is stated by the
  // notice above the queue, and any history the workspace has stays the
  // primary content. Only an UNREADABLE summary — nothing is known at all —
  // keeps the panel.
  if (reason === "check") {
    return (
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        className="opsw-muted opsw-not-confirmed"
        data-ops-empty="unconfirmed"
        data-ops-unconfirmed-reason="check"
        role="status"
      >
        <span>{copy.notConfirmedLine}</span>
        {expansionCopy.text(showAction ? " " : null)}
        {expansionCopy.text(showAction ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-ghost-action"
          onClick={onRetry}
          disabled={busy}
          aria-busy={busy}
          data-ops-check-now
        >
          {expansionCopy.text(busy ? copy.refreshing : copy.checkAgain)}
        </button>
        ) : null)}
      </p>
    );
  }
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-empty"
      data-ops-empty="unconfirmed"
      data-ops-unconfirmed-reason={reason}
      role="status"
    >
      <strong>{copy.unconfirmedTitle}</strong>
      <p>{copy.unconfirmedBody}</p>
      <div className="app-empty__actions">
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-primary-action"
          onClick={onRetry}
          disabled={busy}
          aria-busy={busy}
        >
          {expansionCopy.text(busy ? copy.refreshing : copy.refresh)}
        </button>
      </div>
    </div>
  );
}

/**
 * The caller may not see operational conditions here.
 *
 * Rendered WITHOUT having made any request. The orchestrator refuses to fetch
 * when the capability is absent, so a restricted visit produces zero calls to
 * the Operations API rather than a 403 the panel then explains.
 */
export type RestrictedReason =
  | "not_included"
  | "no_envelope"
  | "no_workspace"
  | "context_mismatch"
  | "account_not_active";

export function RestrictedState({ reason }: { reason: RestrictedReason }) {
  // context_mismatch: the envelope disagrees with itself about which
  // workspace is active, so the permissions it carries may describe a
  // different one. Reading anything here would be authorised by the wrong
  // evidence, which is worse than showing nothing.
  const copy = useOpsCopy();
  const sentence = copy.restricted[reason] ?? copy.restricted.no_envelope;
  return (
    <div
      className="app-empty"
      data-tone="restricted"
      data-ops-restricted={reason}
      role="status"
    >
      <strong>{copy.restrictedTitle}</strong>
      <p>{sentence}</p>
    </div>
  );
}

/**
 * A source failed. The queue may be showing part of the picture.
 *
 * `role="alert"` rather than `role="status"`: this changes what the numbers
 * above it MEAN, and a screen-reader user who is told politely and later is
 * the one most likely to act on a count that is a floor.
 */
export function DegradedNotice({
  what,
  message,
  requestId,
  onRetry,
}: {
  /** Which source, in the operator's words. */
  what: string;
  message: string;
  requestId?: string;
  onRetry?: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-alert app-alert--warn" data-ops-degraded={what} role="alert">
      <div>
        <strong>{what}</strong>{expansionCopy.text(" ")}
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
          {expansionCopy.text(message)} {copy.degradedBody}
        </span>
        <ProovraSupportReference reference={requestId} compact />
      </div>
      {expansionCopy.text(onRetry ? (
        <button type="button" className="app-secondary-action" onClick={onRetry}>
          {copy.retry}
        </button>
      ) : null)}
    </div>
  );
}

/** The incident read itself failed. There is no queue to render at all. */
export function UnavailableState({
  message,
  requestId,
  onRetry,
}: {
  message: string;
  requestId?: string;
  onRetry: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-empty" data-tone="error" data-ops-unavailable="true" role="alert">
      <strong>{copy.unavailableTitle}</strong>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(message)}</p>
      <ProovraSupportReference reference={requestId} />
      <div className="app-empty__actions">
        <button type="button" className="app-primary-action" onClick={onRetry}>
          {copy.retry}
        </button>
      </div>
    </div>
  );
}

/**
 * A mutation failed.
 *
 * Inline and dismissible, above the queue: an operator who just pressed
 * Resolve needs the failure next to the thing they pressed, not in a toast
 * that is gone before they look up.
 */
export function InlineMutationError({
  error,
  onDismiss,
  onRetry,
}: {
  error: SafeUserError;
  onDismiss: () => void;
  /**
   * Offered ONLY when the failure is retryable (D6). A "Try again" beside a
   * permission refusal or a deployment mismatch teaches the operator that the
   * button does nothing.
   */
  onRetry?: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className={
        error.severity === "warning"
          ? "app-alert app-alert--warn"
          : "app-alert app-alert--danger"
      }
      role="alert"
      data-ops-mutation-error
      data-ops-mutation-retryable={onRetry ? "true" : "false"}
    >
      <div>
        <span>{error.message}</span>
        <ProovraSupportReference reference={error.supportReference} compact />
      </div>
      <div className="opsw-alert-actions">
        {expansionCopy.text(onRetry ? (
          <button
            type="button"
            className="app-secondary-action"
            onClick={onRetry}
            data-ops-mutation-retry
          >
            {copy.retry}
          </button>
        ) : null)}
        <button type="button" className="app-ghost-action" onClick={onDismiss}>
          {copy.dismiss}
        </button>
      </div>
    </div>
  );
}

/** A refresh is in flight over content that is already on screen. */
export function RefreshingNotice() {
  const copy = useOpsCopy();
  return (
    <p className="opsw-refreshing" role="status" data-ops-refreshing="true">
      <IconSpinner size={14} /> <span>{copy.refreshingNotice}</span>
    </p>
  );
}

// ---------------------------------------------------------------------------
// WORKSPACE-SCOPE CONVERGENCE (§16) — the RECONCILIATION states.
//
// Discovery used to run as a side effect of somebody opening Home, so there
// was no such thing as "this workspace has not been scanned yet" — every visit
// scanned it on the way in. Now that discovery is a scheduled run, four new
// facts are possible and each of them USED to render as "clear":
//
//   never run   — nothing has ever looked here
//   running     — something is looking right now
//   partial     — it looked, and could not see everything
//   stalled     — something started looking and died holding the lock
//
// Every panel below exists because collapsing one of those into the all-clear
// is how an operator stops looking at a workspace that has real, unexamined
// failures in it.
// ---------------------------------------------------------------------------

/**
 * Nothing has scanned this workspace yet.
 *
 * DELIBERATELY not an empty state and deliberately not reassuring. The count
 * of conditions is zero and that number means nothing at all until the first
 * run completes. Rendered ONLY when the summary was actually read and said
 * NEVER_RUN — never for an unreadable summary (see UnconfirmedEmptyState).
 */
export function PreparingState() {
  const copy = useOpsCopy();
  return (
    <div className="app-empty" data-ops-empty="preparing" role="status">
      <span className="app-empty__icon">
        <IconSpinner size={24} />
      </span>
      <strong>{copy.preparingTitle}</strong>
      <p>{copy.preparingBody}</p>
    </div>
  );
}

/** A discovery run holds the lock right now. */
export function ReconcilingNotice() {
  const copy = useOpsCopy();
  return (
    <p className="opsw-refreshing" role="status" data-ops-reconciling="true">
      <IconSpinner size={14} /> <span>{copy.reconcilingNotice}</span>
    </p>
  );
}

/**
 * The run finished without seeing everything.
 *
 * `role="alert"`, because this changes what every count on the page MEANS:
 * they become a floor rather than a total, and a reader who is told politely
 * and later is the one most likely to act on the smaller number.
 */
export function PartialCoverageNotice({
  failedCount,
  truncatedCount,
  onRetry,
  retryable = true,
  sourceNames = [],
  busy = false,
}: {
  failedCount: number;
  truncatedCount: number;
  onRetry?: () => void;
  /** The user-facing names of the sources the last check could not see. */
  sourceNames?: ReadonlyArray<string>;
  busy?: boolean;
  /**
   * Could running the same check again plausibly succeed?
   *
   * SERVER-COMPUTED, from the bounded failure category on the run row. A
   * deployment/schema disagreement fails identically every time until
   * something is deployed, so offering a re-check for one is an instruction
   * to waste an operator's time during an incident.
   */
  retryable?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  const what =
    truncatedCount > 0 && failedCount > 0
      ? copy.reconcile.partialBoth
      : truncatedCount > 0
        ? copy.reconcile.partialTruncated
        : copy.reconcile.partialFailed;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-alert app-alert--warn"
      data-ops-partial="true"
      role="alert"
    >
      <div>
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{what}{expansionCopy.text(".")}</strong> <span>{copy.reconcile.partialBody}</span>
        {expansionCopy.text(sourceNames.length > 0 ? (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-ops-partial-sources>
            {expansionCopy.text(" ")}
            {expansionCopy.text(copy.partialSourcesList.replace("{sources}", sourceNames.join(", ")))}
          </span>
        ) : null)}
        {expansionCopy.text(!retryable ? (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-ops-partial-nonretryable="true">
            {expansionCopy.text(" ")}
            {copy.reconcile.partialNonRetryable}
          </span>
        ) : null)}
      </div>
      {expansionCopy.text(onRetry && retryable ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action"
          onClick={onRetry}
          disabled={busy}
          aria-busy={busy}
        >
          {expansionCopy.text(busy ? copy.refreshing : copy.checkAgain)}
        </button>
      ) : null)}
    </div>
  );
}

/**
 * THE LAST CHECK IS OLDER THAN THE FRESHNESS WINDOW (2026-10-14).
 *
 * A compact notice, never a panel: it states that the status may be out of
 * date, when the last complete check was (or that the last check did not see
 * everything), and offers a real re-check. It never says "clear", and the
 * conditions and resolved history on the page stay where they are.
 */
export function StaleStatusNotice({
  lastCompleteCheckLabel,
  lastCheckLabel,
  onCheck,
  busy = false,
}: {
  /** Formatted time of the last complete check, or null when it was not complete. */
  lastCompleteCheckLabel: string | null;
  /** Formatted time the last check finished. */
  lastCheckLabel: string | null;
  onCheck: () => void;
  busy?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  const detail = lastCompleteCheckLabel
    ? copy.statusStaleBody.replace("{time}", lastCompleteCheckLabel)
    : lastCheckLabel
      ? copy.statusStaleIncompleteBody.replace("{time}", lastCheckLabel)
      : null;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-alert app-alert--warn" data-ops-stale="true" role="status">
      <div>
        <strong>{copy.statusStaleTitle}</strong>
        {expansionCopy.text(detail ? <span data-ops-stale-detail> {detail}</span> : null)}
      </div>
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        className="app-secondary-action"
        onClick={onCheck}
        disabled={busy}
        aria-busy={busy}
        data-ops-check-now
      >
        {expansionCopy.text(busy ? copy.refreshing : copy.checkAgain)}
      </button>
    </div>
  );
}

/**
 * A run claimed the workspace and never finished.
 *
 * The most misleading state of all before this existed: an abandoned run looks
 * exactly like a busy one, and nobody investigates busy.
 */
export function ReconciliationStalledNotice({ onRetry, busy = false }: { onRetry?: () => void; busy?: boolean }) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-alert app-alert--warn"
      data-ops-stalled="true"
      role="alert"
    >
      <div>
        <strong>{copy.reconcile.stalledTitle}</strong>{expansionCopy.text(" ")}
        <span>{copy.reconcile.stalledBody}</span>
      </div>
      {expansionCopy.text(onRetry ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onRetry} disabled={busy} aria-busy={busy}>
          {expansionCopy.text(busy ? copy.refreshing : copy.checkAgain)}
        </button>
      ) : null)}
    </div>
  );
}

/**
 * The last run failed outright.
 *
 * The category is a BOUNDED server-side classification, never a provider
 * message, a stack or a SQL fragment — the run row stores an exception message
 * and it is reduced at the API boundary precisely so nothing like that can
 * reach here.
 */
export function ReconciliationFailedNotice({
  category,
  onRetry,
  busy = false,
}: {
  category: string | null;
  onRetry?: () => void;
  busy?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  // `schema_mismatch` and `permission_denied` describe a deployment, not a
  // transient. Retrying cannot change either, and the copy has to say so
  // instead of implying the operator simply caught a bad moment.
  const retryable =
    category !== "schema_mismatch" && category !== "permission_denied";
  const explanation =
    category === "database_unavailable"
      ? copy.reconcile.failedDatabase
      : category === "timeout"
        ? copy.reconcile.failedTimeout
        : category === "schema_mismatch"
          ? copy.reconcile.failedSchema
          : category === "permission_denied"
            ? copy.reconcile.failedPermission
            : copy.reconcile.failedGeneric;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-alert app-alert--danger"
      data-ops-reconcile-failed={category ?? "unexpected_error"}
      data-ops-reconcile-retryable={retryable ? "true" : "false"}
      role="alert"
    >
      <div>
        <strong>{copy.reconcile.failedTitle}</strong>{expansionCopy.text(" ")}
        <span>
          {explanation} {copy.reconcile.failedEarlier}
        </span>
      </div>
      {expansionCopy.text(onRetry && retryable ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onRetry} disabled={busy} aria-busy={busy}>
          {expansionCopy.text(busy ? copy.refreshing : copy.retry)}
        </button>
      ) : null)}
    </div>
  );
}

/*
 * =============================================================================
 * `ReconciliationStaleNotice` WAS DELETED HERE (2026-09-10).
 * =============================================================================
 * It rendered "These conditions may be out of date. … A new one is being
 * scheduled." with a "Check again" button on every read whose last complete
 * run had aged past the freshness window. The data under the banner was
 * correct, and the scheduled check it announced had already been started on
 * the same read. Removed as PRESENTATION, not as semantics: `readiness:
 * "STALE"` is untouched on the wire, and `mayAssertOperationsClear` still
 * refuses the all-clear for it.
 */
