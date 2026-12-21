"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../lib/evidence-copy/use-evidence-copy";

/**
 * GENERATE REPORT vN — the updated-report confirmation (RGA-02 / RGA-03).
 *
 * WHAT IT CONFIRMS IS WHAT THE SERVER SIGNED. On open it re-reads
 * `/artifacts/status` and holds the signed offer revision it was given. Confirm
 * sends THAT revision; the server re-derives every bound fact (versions, TSA,
 * OTS, the decisions, the active request, permission, eligibility, credit and
 * storage effect) immediately before it creates the durable request and refuses
 * a confirmation that no longer describes the record. The dialog then updates in
 * place: it says what changed, keeps the reason, re-reads the current offer and
 * asks for a NEW confirmation. Nothing about staleness is decided here.
 *
 * IDEMPOTENCY. A client key is minted per confirmation and reused only while
 * that request is unanswered, so a lost response is answered with the first
 * request (REPLAYED) instead of a second version. A new confirmation after a
 * stale refusal is a new key.
 *
 * ACCESSIBILITY. role=dialog + aria-modal, labelled and described; initial focus
 * on the required reason field; Tab is trapped; Escape cancels (not while
 * submitting); focus returns to the control that opened it. Errors are inline
 * (aria-invalid + aria-describedby) and announced (role=alert). The submitting
 * state is aria-busy and the control cannot be activated twice.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  NEW_VERSION_ACTION,
  NEW_VERSION_REASON_MAX,
  formatEstimatedBytes,
  makeClientRequestKey,
  newVersionReasonError,
  normalizeNewVersionReason,
  outputOperationError,
  outputOperationErrorForReason,
  reportFreshnessChangeCopy,
  type ReportFreshnessExplanation,
  validateNewVersionReason,
  type OutputOfferEnvelope,
  type ReportFreshness,
} from "@proovra/shared";

import {
  NO_MATERIAL_CHANGE_COPY,
  NO_MATERIAL_CHANGE_TITLE,
  isNoMaterialChange,
} from "../../lib/evidence/new-version-reason";
import type {
  ArtifactOutputsExtras,
  NewVersionDecision,
  NewVersionSubmitResult,
} from "./artifact-status-types";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

type Snapshot = {
  newVersion: NewVersionDecision | null;
  offer: OutputOfferEnvelope | null;
  freshness: (ReportFreshness & { explanation?: ReportFreshnessExplanation | null }) | null;
};

export type UpdatedReportDialogProps = {
  open: boolean;
  onClose: () => void;
  /** The page's current view, shown while the authoritative offer is re-read. */
  initial: Snapshot;
  /** Re-read the authoritative status (`/artifacts/status`). */
  loadStatus: () => Promise<{ outputs?: ArtifactOutputsExtras | null } | null>;
  submit: (input: {
    clientRequestKey: string;
    reason: string;
    offerRevision: string | null;
  }) => Promise<NewVersionSubmitResult>;
  onAccepted: (requestId: string | null, message: string) => void;
};

export function UpdatedReportDialog(props: UpdatedReportDialogProps) {
  if (!props.open || typeof document === "undefined") return null;
  return createPortal(<DialogBody {...props} />, document.body);
}

function DialogBody({ onClose, initial, loadStatus, submit, onAccepted }: UpdatedReportDialogProps) {
  const expansionCopy = useExpansionCopy();
  const titleId = useId();
  const descId = useId();
  const reasonId = useId();
  const reasonHintId = useId();
  const reasonErrorId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const pendingKey = useRef<string | null>(null);

  const [snap, setSnap] = useState<Snapshot>(initial);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reasonRaw, setReasonRaw] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState<string[] | null>(null);
  const [error, setError] = useState<{ title: string; description: string } | null>(null);

  const refresh = useCallback(async (): Promise<Snapshot | null> => {
    setLoading(true);
    try {
      const r = await loadStatus();
      const o = r?.outputs ?? null;
      if (!o) throw new Error("no outputs");
      const next: Snapshot = {
        newVersion: o.newVersion ?? null,
        offer: o.offer ?? null,
        freshness: o.freshness ?? null,
      };
      setSnap(next);
      setLoadFailed(false);
      return next;
    } catch {
      setLoadFailed(true);
      return null;
    } finally {
      setLoading(false);
    }
  }, [loadStatus]);

  // Open: remember the opener, load the CURRENT offer, focus the reason.
  useEffect(() => {
    openerRef.current = (document.activeElement as HTMLElement | null) ?? null;
    void refresh();
    const t = setTimeout(() => reasonRef.current?.focus(), 0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      clearTimeout(t);
      document.body.style.overflow = prevOverflow;
      const opener = openerRef.current;
      if (opener && document.body.contains(opener)) {
        try {
          opener.focus();
        } catch {
          /* focus restoration is best-effort */
        }
      }
    };
    // Mount-only: the dialog loads once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = useCallback(() => {
    if (busy) return;
    onClose();
  }, [busy, onClose]);

  // Escape + focus trap.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || !dialog.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [close]);

  const nv = snap.newVersion;
  const offered = nv?.action === NEW_VERSION_ACTION;
  const current = nv?.currentVersion ?? null;
  const target = snap.offer?.operation === "NEW_VERSION" ? snap.offer.targetVersion : (nv?.nextVersion ?? null);
  const check = validateNewVersionReason(reasonRaw);
  const count = normalizeNewVersionReason(reasonRaw).length;
  const showReasonError = touched && !check.ok;
  const confirmDisabled = busy || loading || !offered || !check.ok || !snap.offer;

  const submitConfirmation = async () => {
    setTouched(true);
    if (confirmDisabled || !check.ok) return;
    setBusy(true);
    setError(null);
    pendingKey.current ??= makeClientRequestKey();
    try {
      const result = await submit({
        clientRequestKey: pendingKey.current,
        reason: check.value,
        offerRevision: snap.offer?.revision ?? null,
      });
      if (result.kind === "accepted") {
        pendingKey.current = null;
        onAccepted(result.requestId, result.message);
        onClose();
        return;
      }
      if (result.kind === "stale") {
        // A NEW confirmation follows: new key, re-read offer, reason kept.
        pendingKey.current = null;
        setChanges(result.changeMessages.length ? result.changeMessages : [outputOperationError("OFFER_STALE").description]);
        await refresh();
        return;
      }
      if (result.answered) pendingKey.current = null;
      setError({ title: result.title, description: result.description });
    } finally {
      setBusy(false);
    }
  };

  const withdrawn = !loading && !loadFailed && nv != null && !offered;
  const withdrawnCopy = withdrawn
    ? isNoMaterialChange(nv)
      ? // B5B-F-101 — nothing new to document: say so, not "the offer changed".
        { title: NO_MATERIAL_CHANGE_TITLE, description: NO_MATERIAL_CHANGE_COPY }
      : (outputOperationErrorForReason(nv?.reason) ?? outputOperationError("OFFER_STALE"))
    : null;
  const used = formatEstimatedBytes(snap.offer?.storageEffect.storageBytesUsed ?? nv?.estimate?.storageBytesUsed ?? null);
  const limit = formatEstimatedBytes(snap.offer?.storageEffect.storageBytesLimit ?? nv?.estimate?.storageBytesLimit ?? null);
  const estimate = formatEstimatedBytes(snap.offer?.storageEffect.estimatedBytes ?? nv?.estimate?.estimatedBytes ?? null);
  const freshness = snap.freshness;

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="rga-dialog-overlay"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        className="rga-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        aria-busy={busy || loading || undefined}
        tabIndex={-1}
        data-testid="updated-report-dialog"
      >
        <header className="rga-dialog__head">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id={titleId} className="rga-dialog__title">
            {expansionCopy.text(target != null ? `Generate report v${target}` : "Generate an updated report")}
          </h2>
          <button
            type="button"
            className="rga-dialog__close"
            onClick={close}
            disabled={busy}
            aria-label={expansionCopy.text("Close")}
          >
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden="true">{expansionCopy.text("×")}</span>
          </button>
        </header>

        <div className="rga-dialog__body">
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id={descId} className="rga-dialog__lede">{expansionCopy.text("An updated report documents this record's current verification facts as a new, separate version. It does not replace or alter any earlier version.")}</p>

          {expansionCopy.text(changes ? (
            <div className="rga-dialog__notice" role="alert" data-testid="updated-report-stale">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("This record changed while this window was open")}</strong>
              <ul>
                {expansionCopy.text(changes.map((c) => (
                  <li key={c}>{expansionCopy.text(c)}</li>
                )))}
              </ul>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Review the current details below and confirm again. Your reason has been kept.")}</p>
            </div>
          ) : null)}

          {expansionCopy.text(loading ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-dialog__loading" role="status" aria-live="polite">{expansionCopy.text("Loading the current details…")}</p>
          ) : null)}
          {expansionCopy.text(loadFailed ? (
            <div className="rga-dialog__notice rga-dialog__notice--error" role="alert">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(outputOperationError("OFFER_LOAD_FAILED").title)}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(outputOperationError("OFFER_LOAD_FAILED").description)}</p>
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => void refresh()}>{expansionCopy.text("Refresh details")}</button>
            </div>
          ) : null)}

          {expansionCopy.text(withdrawnCopy ? (
            <div className="rga-dialog__notice" role="alert" data-testid="updated-report-withdrawn">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(withdrawnCopy.title)}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(withdrawnCopy.description)}</p>
            </div>
          ) : null)}

          <dl className="rga-dialog__facts">
            <div>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Current report")}</dt>
              <dd data-testid="updated-report-current">{expansionCopy.text(current != null ? `v${current}` : "—")}</dd>
            </div>
            <div>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("New version")}</dt>
              <dd data-testid="updated-report-target">{expansionCopy.text(target != null ? `v${target}` : "—")}</dd>
            </div>
          </dl>

          <section className="rga-dialog__section" aria-labelledby={`${titleId}-changes`}>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id={`${titleId}-changes`} className="rga-dialog__subtitle">{expansionCopy.text("What changed since ")}{expansionCopy.text(current != null ? `v${current}` : "the latest report")}
            </h3>
            {freshness?.hasNewerFacts ? (
              <ul className="rga-dialog__list" data-testid="updated-report-changes">
                {(freshness.explanation?.reasons ??
                freshness.changes.map((c, i) => ({ key: `${c.code}:${i}`, code: c.code, label: reportFreshnessChangeCopy(c, freshness.reportVersion) }))).map((r) => (
                  <li key={r.key}>{expansionCopy.text(r.label)}</li>
                ))}
              </ul>
            ) : (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-dialog__muted">
                {expansionCopy.text(freshness
                  ? "No newer verification facts were recorded. The new version documents the record as it is now."
                  : "The record's newer facts could not be listed here.")}
              </p>
            )}
          </section>

          <div className="rga-dialog__field">
            <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} htmlFor={reasonId} className="rga-dialog__label">{expansionCopy.text("Reason for the updated report ")}<span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-dialog__required">{expansionCopy.text("(required)")}</span>
            </label>
            <textarea
              id={reasonId}
              ref={reasonRef}
              className="rga-dialog__textarea"
              rows={3}
              maxLength={NEW_VERSION_REASON_MAX * 2}
              value={reasonRaw}
              onChange={(e) => setReasonRaw(e.target.value)}
              onBlur={() => setTouched(true)}
              aria-required="true"
              aria-invalid={showReasonError || undefined}
              aria-describedby={`${reasonHintId}${showReasonError ? ` ${reasonErrorId}` : ""}`}
              placeholder={expansionCopy.text("For example: document the timestamp validated after the first report")}
              data-testid="updated-report-reason"
            />
            <div className="rga-dialog__field-foot">
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id={reasonHintId} className="rga-dialog__hint">{expansionCopy.text("Recorded on the new report and in its custody history.")}{expansionCopy.text(" ")}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-live="polite" data-testid="updated-report-count">
                  {count}{expansionCopy.text("/")}{NEW_VERSION_REASON_MAX}
                </span>
              </span>
            </div>
            {expansionCopy.text(showReasonError && !check.ok ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id={reasonErrorId} className="rga-dialog__field-error" role="alert">
                {expansionCopy.text(newVersionReasonError(check.reason))}
              </p>
            ) : null)}
          </div>

          <section className="rga-dialog__section" aria-label={expansionCopy.text("What this will do")}>
            <ul className="rga-dialog__list rga-dialog__list--effects" data-testid="updated-report-effects">
              <li data-testid="updated-report-credit">
                {expansionCopy.text(snap.offer?.creditEffect.kind === "NONE" || !snap.offer
                  ? "No evidence credit is used."
                  : "This uses an evidence credit.")}
              </li>
              <li data-testid="updated-report-storage">
                {expansionCopy.text(estimate
                  ? `Adds about ${estimate} to workspace storage (an estimate based on the previous report and package).`
                  : "Adds a new report and verification package to workspace storage.")}
                {expansionCopy.text(used && limit ? ` Workspace storage now: ${used} of ${limit} used.` : "")}
              </li>
              <li>
                {expansionCopy.text(current != null
                  ? `Report v${current} and its verification package stay exactly as they are and remain downloadable.`
                  : "Earlier versions stay exactly as they are and remain downloadable.")}
              </li>
              <li>
                {expansionCopy.text(target != null
                  ? `A matching verification package v${target} will certify report v${target}.`
                  : "A matching verification package will certify the new report.")}
              </li>
              <li>{expansionCopy.text("The original evidence and its recorded timestamps are not modified.")}</li>
            </ul>
          </section>

          {expansionCopy.text(error ? (
            <div className="rga-dialog__notice rga-dialog__notice--error" role="alert" data-testid="updated-report-error">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(error.title)}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(error.description)}</p>
            </div>
          ) : null)}
        </div>

        <footer className="rga-dialog__foot">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={close} disabled={busy}>
            {expansionCopy.text(withdrawn ? "Close" : "Cancel")}
          </button>
          {expansionCopy.text(withdrawn ? null : (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-primary-action"
              onClick={() => void submitConfirmation()}
              disabled={confirmDisabled}
              aria-disabled={confirmDisabled || undefined}
              aria-busy={busy || undefined}
              data-testid="updated-report-confirm"
            >
              {expansionCopy.text(busy
                ? "Submitting…"
                : changes
                  ? target != null
                    ? `Confirm report v${target}`
                    : "Confirm again"
                  : target != null
                    ? `Generate report v${target}`
                    : "Generate updated report")}
            </button>
          ))}
        </footer>
      </div>
    </div>
  );
}
