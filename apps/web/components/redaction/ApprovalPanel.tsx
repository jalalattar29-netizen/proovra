"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../lib/evidence-copy/use-evidence-copy";

/**
 * PROOVRA Phase 3A — Approval Panel.
 *
 * Bounded approver surface on a single version. Drives the
 * version state machine:
 *
 *   DRAFT → IN_REVIEW         (operator submits)
 *   IN_REVIEW → APPROVED      (approver verdict APPROVE)
 *   IN_REVIEW → REJECTED      (approver verdict REJECT)
 *   IN_REVIEW → DRAFT         (approver verdict REQUEST_CHANGES)
 *   APPROVED → PUBLISHED      (operator publishes; requires READY derivative)
 *
 * Macro-Wave A1 — the panel also carries the redacted-copy (derivative)
 * journey: request/retry, honest QUEUED/RENDERING/FAILED/READY states,
 * and READY-only preview + download via the short-lived signed-URL
 * endpoint (never a raw storage key).
 *
 * Hard rules:
 *   * The same panel renders the approval history below the
 *     action buttons. Every approval row is preserved — they're
 *     append-only.
 *   * Buttons disable themselves based on the current state so the
 *     UI never solicits an action the server will refuse — including
 *     never offering a redacted copy for VIDEO/AUDIO (server denies
 *     with UNSUPPORTED_REDACTION_MEDIA; the UI must not solicit it).
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { identifierLabel } from "@proovra/shared";

import { apiFetch } from "../../lib/api";
import { ARTIFACT_WINDOW_BLOCKED_MESSAGE, openPendingArtifactWindow } from "../../lib/evidence/artifact-window";
import { formatUserDateTime } from "../../lib/date";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { Button } from "../ui/Button";

/**
 * Batch J — result of an administrator quarantine, decided by the page that
 * owns the confirmation, the POST and the authoritative project reread.
 */
export type QuarantineOutcome =
  | { kind: "done"; message: string }
  | { kind: "error"; message: string }
  | { kind: "cancelled" };

const QUARANTINE_REASON_MAX = 120;

type ApprovalRow = {
  id: string;
  verdict: string;
  approverUserId: string;
  decidedAtUtc: string;
  rationale: string | null;
};

type VersionLike = {
  id: string;
  versionOrdinal: number;
  state: string;
  /** Who opened the version (projection field; absent on older APIs). */
  authoredByUserId?: string | null;
  approvals: ReadonlyArray<ApprovalRow>;
  derivative: {
    id: string;
    state: string;
    failureReason?: string | null;
  } | null;
};

/** Artifact kinds whose derivative render actually ships end-to-end. */
const DERIVATIVE_SUPPORTED_KINDS: ReadonlyArray<string> = ["IMAGE", "PDF"];

export function ApprovalPanel({
  version,
  artifactKind,
  onTransition,
  onQuarantine,
  viewerUserId,
  readOnly = false,
}: {
  version: VersionLike;
  /**
   * PRO-R3-06 / DEC-10 — the redaction entitlement lapsed: the version is
   * readable, its redacted copy can be previewed, downloaded and quarantined,
   * and nothing that advances the work (submit, approve, publish, render) is
   * offered.
   */
  readOnly?: boolean;
  /** PRO-R3-05 — the signed-in user, to say why the author cannot approve. */
  viewerUserId?: string | null;
  artifactKind: "IMAGE" | "PDF" | "VIDEO" | "AUDIO";
  onTransition: (
    versionId: string,
    action: "submit" | "approve" | "publish" | "derivative",
    verdict?: "APPROVE" | "REJECT" | "REQUEST_CHANGES",
    rationale?: string,
  ) => Promise<void | boolean>;
  /**
   * POST /v1/redaction/derivatives/:id/quarantine, owned by the page. When
   * omitted the quarantine control is not offered.
   */
  onQuarantine?: (derivativeId: string, reason: string) => Promise<QuarantineOutcome>;
}) {
  const expansionCopy = useExpansionCopy();
  const [rationale, setRationale] = useState<string>("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [derivativeError, setDerivativeError] = useState<string | null>(null);
  const canSubmit = version.state === "DRAFT";
  // PRO-R3-05 / DEC-16 — two-person rule: the author of the version cannot
  // approve it. Said on the control, not discovered as "not permitted".
  const viewerIsAuthor =
    !!viewerUserId && !!version.authoredByUserId && version.authoredByUserId === viewerUserId;
  const canApprove = version.state === "IN_REVIEW" && !viewerIsAuthor;
  const canPublish =
    version.state === "APPROVED" && version.derivative?.state === "READY";

  const derivative = version.derivative;
  const derivativeSupported = DERIVATIVE_SUPPORTED_KINDS.includes(artifactKind);
  const derivativeInFlight =
    derivative?.state === "QUEUED" || derivative?.state === "RENDERING";
  // The server accepts a derivative request only for APPROVED/PUBLISHED
  // versions, and only for shipping media kinds.
  const canRequestDerivative =
    derivativeSupported &&
    (version.state === "APPROVED" || version.state === "PUBLISHED") &&
    (!derivative || derivative.state === "FAILED");

  const fetchDownloadUrl = useCallback(async (): Promise<string | null> => {
    if (!derivative || derivative.state !== "READY") return null;
    setDerivativeError(null);
    try {
      const res = await apiFetch(
        `/v1/redaction/derivatives/${derivative.id}/download-url`,
        { method: "GET" },
      );
      const url = res?.downloadUrl as string | undefined;
      if (!url) throw new Error("missing downloadUrl");
      return url;
    } catch (err) {
      setDerivativeError(
        toSafeUserError(err, {
          message: "We couldn't prepare the redacted copy download.",
        }).message,
      );
      return null;
    }
  }, [derivative]);

  // B5B-F-203 — one request per click (the first copy races on a unique key).
  const requestInFlight = useRef(false);
  const [requesting, setRequesting] = useState(false);
  const onClickRequestDerivative = useCallback(async () => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setRequesting(true);
    setDerivativeError(null);
    setPreviewUrl(null);
    try {
      await onTransition(version.id, "derivative");
    } finally {
      requestInFlight.current = false;
      setRequesting(false);
    }
  }, [onTransition, version.id]);

  // F-P1-04 — a new tab opens IN the click, before the await, and is pointed
  // at the signed URL once minted; a blocked tab is said (artifact-window.ts).
  const onClickDownload = useCallback(async () => {
    const pending = openPendingArtifactWindow();
    const url = await fetchDownloadUrl();
    if (!url) {
      pending.close();
      return;
    }
    if (pending.assign(url) === "blocked") setDerivativeError(ARTIFACT_WINDOW_BLOCKED_MESSAGE);
  }, [fetchDownloadUrl]);

  const onClickPreview = useCallback(async () => {
    // PDF preview = the signed URL in a new tab (no in-app viewer); an IMAGE
    // previews inline, so no tab is opened for it.
    const pending = artifactKind === "IMAGE" ? null : openPendingArtifactWindow();
    const url = await fetchDownloadUrl();
    if (!url) {
      pending?.close();
      return;
    }
    if (artifactKind === "IMAGE") {
      // Inline bounded image preview from the same short-lived URL.
      setPreviewUrl(url);
    } else if (pending?.assign(url) === "blocked") {
      setDerivativeError(ARTIFACT_WINDOW_BLOCKED_MESSAGE);
    }
  }, [artifactKind, fetchDownloadUrl]);

  // PRO-R3-14 — the typed rationale is cleared only when the action
  // succeeded; a refusal keeps it for the retry.
  const onClickSubmit = useCallback(async () => {
    const ok = await onTransition(version.id, "submit", undefined, rationale || undefined);
    if (ok !== false) setRationale("");
  }, [onTransition, rationale, version.id]);

  const onClickApprove = useCallback(
    async (verdict: "APPROVE" | "REJECT" | "REQUEST_CHANGES") => {
      const ok = await onTransition(version.id, "approve", verdict, rationale || undefined);
      if (ok !== false) setRationale("");
    },
    [onTransition, rationale, version.id],
  );

  const onClickPublish = useCallback(async () => {
    const ok = await onTransition(
      version.id,
      "publish",
      undefined,
      rationale || undefined,
    );
    if (ok !== false) setRationale("");
  }, [onTransition, rationale, version.id]);

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-approval-panel
      data-redaction-approval-version={version.id}
      data-redaction-version-state={version.state}
      style={{
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 10,
        padding: 10,
      }}
    >
      <header
        style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 8 }}
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13 }}>{expansionCopy.text("Approval")}</strong>
        <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 11 }}>{expansionCopy.text("Current state · ")}{expansionCopy.text(identifierLabel(version.state))}
        </small>
      </header>

      {expansionCopy.text(readOnly ? null : (
      <>
      <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 11, color: "#475569" }}>{expansionCopy.text("Rationale (bounded ≤ 600 chars — required to reject or request changes)")}<textarea
          data-redaction-approval-rationale
          rows={2}
          value={rationale}
          onChange={(e) => setRationale(e.target.value.slice(0, 600))}
          style={{
            display: "block",
            width: "100%",
            marginTop: 4,
            marginBottom: 8,
            padding: 6,
            border: "1px solid #cbd5e1",
            borderRadius: 6,
            fontSize: 12,
            boxSizing: "border-box",
          }}
        />
      </label>

      {expansionCopy.text(version.state === "IN_REVIEW" && viewerIsAuthor ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-redaction-approval-author-note style={{ fontSize: 12, color: "#475569", margin: "0 0 8px" }}>{expansionCopy.text("You authored this version, so you cannot approve it. Another owner or administrator of this workspace must approve it; if you are the only one, add a second administrator.")}</p>
      ) : null)}
      <div
        data-redaction-approval-actions
        style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
      >
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          data-redaction-approval-submit
          onClick={onClickSubmit}
          disabled={!canSubmit}
          style={{
            ...primaryButton,
            background: canSubmit ? "#0f172a" : "#94a3b8",
            cursor: canSubmit ? "pointer" : "not-allowed",
          }}
        >{expansionCopy.text("Submit for approval")}</button>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          data-redaction-approval-approve
          onClick={() => onClickApprove("APPROVE")}
          disabled={!canApprove}
          style={{
            ...successButton,
            background: canApprove ? "#16a34a" : "#86efac",
            cursor: canApprove ? "pointer" : "not-allowed",
          }}
        >{expansionCopy.text("Approve")}</button>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          data-redaction-approval-changes
          onClick={() => onClickApprove("REQUEST_CHANGES")}
          disabled={!canApprove}
          style={{
            ...subtleButton,
            cursor: canApprove ? "pointer" : "not-allowed",
          }}
        >{expansionCopy.text("Request changes")}</button>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          data-redaction-approval-reject
          onClick={() => onClickApprove("REJECT")}
          disabled={!canApprove}
          style={{
            ...dangerButton,
            cursor: canApprove ? "pointer" : "not-allowed",
          }}
        >{expansionCopy.text("Reject")}</button>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          data-redaction-approval-publish
          onClick={onClickPublish}
          disabled={!canPublish}
          style={{
            ...primaryButton,
            background: canPublish ? "#1e3a8a" : "#94a3b8",
            border: "1px solid #1e3a8a",
            cursor: canPublish ? "pointer" : "not-allowed",
          }}
          title={
            expansionCopy.text(!canPublish && version.state === "APPROVED"
              ? "Publishing requires a READY derivative"
              : undefined)
          }
        >{expansionCopy.text("Publish")}</button>
      </div>
      </>
      ))}

      <section
        data-redaction-derivative-panel
        data-redaction-derivative-state={derivative?.state ?? "NONE"}
        style={{
          marginTop: 10,
          padding: 8,
          border: "1px solid #e2e8f0",
          borderRadius: 8,
        }}
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 12 }}>{expansionCopy.text("Redacted copy")}</strong>

        {expansionCopy.text(!derivativeSupported ? (
          // VIDEO/AUDIO — the server refuses with UNSUPPORTED_REDACTION_MEDIA,
          // so the UI never offers the affordance.
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            data-redaction-derivative-unsupported
            style={{ color: "#475569", fontSize: 11, margin: "4px 0 0" }}
          >{expansionCopy.text("Redacted-copy rendering isn't available for")}{expansionCopy.text(" ")}
            <code>{artifactKind}</code>{expansionCopy.text(" yet.")}</p>
        ) : (
          <>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 11, margin: "4px 0 6px" }}>
              {expansionCopy.text(derivative == null
                ? "No redacted copy has been requested for this version."
                : derivativeInFlight
                ? "Rendering… this usually takes under a minute."
                : derivative.state === "READY"
                ? "The redacted copy is ready."
                : derivative.state === "FAILED"
                ? "Rendering failed."
                : derivative.state === "QUARANTINED"
                ? "This redacted copy was quarantined by an administrator."
                : `Redacted copy state: ${identifierLabel(derivative.state)}.`)}
            </p>

            {expansionCopy.text(derivative?.state === "FAILED" && derivative.failureReason ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                data-redaction-derivative-failure-reason
                style={{ color: "#7f1d1d", fontSize: 11, margin: "0 0 6px" }}
              >{expansionCopy.text("Reason: ")}<code>{expansionCopy.text(derivative.failureReason.slice(0, 120))}</code>
              </p>
            ) : null)}

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {expansionCopy.text(readOnly ? null : (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                data-redaction-derivative-request
                onClick={onClickRequestDerivative}
                disabled={!canRequestDerivative || requesting}
                style={{
                  ...subtleButton,
                  cursor: canRequestDerivative ? "pointer" : "not-allowed",
                  color: canRequestDerivative ? "#0f172a" : "#94a3b8",
                }}
                title={
                  expansionCopy.text(derivative?.state === "QUARANTINED"
                    ? "A quarantined copy cannot be re-rendered."
                    : !canRequestDerivative &&
                        version.state !== "APPROVED" &&
                        version.state !== "PUBLISHED"
                      ? "The version must be approved before a redacted copy can be rendered"
                      : undefined)
                }
              >
                {expansionCopy.text(derivative?.state === "FAILED"
                  ? "Retry redacted copy"
                  : derivativeInFlight
                  ? "Rendering…"
                  : "Request redacted copy")}
              </button>
              ))}

              {expansionCopy.text(derivative?.state === "READY" ? (
                <>
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    data-redaction-derivative-preview
                    onClick={onClickPreview}
                    style={subtleButton}
                  >
                    {expansionCopy.text(artifactKind === "IMAGE" ? "Preview" : "Open preview")}
                  </button>
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    data-redaction-derivative-download
                    onClick={onClickDownload}
                    style={{
                      ...primaryButton,
                      background: "#0f172a",
                    }}
                  >{expansionCopy.text("Download redacted copy")}</button>
                </>
              ) : null)}
            </div>

            {expansionCopy.text(derivative && onQuarantine ? (
              <DerivativeQuarantineControl
                derivativeId={derivative.id}
                quarantined={derivative.state === "QUARANTINED"}
                onQuarantine={onQuarantine}
              />
            ) : null)}

            {expansionCopy.text(derivativeError ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                data-redaction-derivative-error
                style={{ color: "#7f1d1d", fontSize: 11, margin: "6px 0 0" }}
              >
                {expansionCopy.text(derivativeError)}
              </p>
            ) : null)}

            {expansionCopy.text(previewUrl && artifactKind === "IMAGE" ? (
              // A plain <img> is deliberate here: `previewUrl` is a short-lived
              // signed URL for a redacted derivative, which next/image would
              // proxy and cache. Every other image in this app is a plain <img>
              // for the same reason, and apps/web/.eslintrc.cjs does not
              // register the @next/next plugin — so the disable directive that
              // used to sit on this line referenced a rule that does not exist
              // and failed the build with "Definition for rule ... was not
              // found". Removed rather than suppressed.
              <img
                data-redaction-derivative-preview-image
                src={previewUrl}
                alt={expansionCopy.text("Redacted copy preview")}
                style={{
                  display: "block",
                  marginTop: 8,
                  maxWidth: "100%",
                  maxHeight: 360,
                  borderRadius: 6,
                  border: "1px solid #e2e8f0",
                }}
              />
            ) : null)}
          </>
        ))}
      </section>

      <section
        data-redaction-approval-history
        style={{ marginTop: 10 }}
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 12 }}>{expansionCopy.text("Approval history")}</strong>
        {expansionCopy.text(version.approvals.length === 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 11, marginTop: 4 }}>{expansionCopy.text("No approvals recorded yet.")}</p>
        ) : (
          <ul
            data-redaction-approval-rows
            style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 11 }}
          >
            {expansionCopy.text(version.approvals.map((a) => (
              <li
                key={a.id}
                data-redaction-approval-row={a.verdict}
              >
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(identifierLabel(a.verdict))}</span>{expansionCopy.text(" ")}{expansionCopy.text("· ")}{formatUserDateTime(a.decidedAtUtc)}{expansionCopy.text(" ")}{expansionCopy.text("· approver ")}<code>{expansionCopy.text(a.approverUserId.slice(0, 8))}{expansionCopy.text("…")}</code>
                {expansionCopy.text(a.rationale ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569" }}>{expansionCopy.text(" — ")}{expansionCopy.text(a.rationale.slice(0, 80))}</span>
                ) : null)}
              </li>
            )))}
          </ul>
        ))}
      </section>
    </section>
  );
}

const primaryButton = {
  padding: "6px 12px",
  border: "1px solid var(--btn-primary-border)",
  background: "var(--btn-primary-bg)",
  color: "#fafafa",
  fontWeight: 600,
  fontSize: 12,
  borderRadius: 8,
  cursor: "pointer",
} as const;

const successButton = {
  padding: "6px 12px",
  border: "1px solid #16a34a",
  background: "#16a34a",
  color: "#fff",
  fontWeight: 600,
  fontSize: 12,
  borderRadius: 8,
  cursor: "pointer",
} as const;

const dangerButton = {
  padding: "6px 12px",
  border: "1px solid #dc2626",
  background: "#fff",
  color: "#dc2626",
  fontWeight: 600,
  fontSize: 12,
  borderRadius: 8,
  cursor: "pointer",
} as const;

const subtleButton = {
  padding: "6px 12px",
  border: "1px solid #cbd5e1",
  background: "#fff",
  color: "#0f172a",
  fontWeight: 600,
  fontSize: 12,
  borderRadius: 8,
  cursor: "pointer",
} as const;

/**
 * Batch J — "Quarantine redacted copy" disclosure. Administrator-only on the
 * server (redaction.administer). This component cannot know the caller's
 * redaction tier, so it says so up front and renders the server's refusal.
 */
function DerivativeQuarantineControl({
  derivativeId,
  quarantined,
  onQuarantine,
}: {
  derivativeId: string;
  quarantined: boolean;
  onQuarantine: (derivativeId: string, reason: string) => Promise<QuarantineOutcome>;
}) {
  const expansionCopy = useExpansionCopy();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<QuarantineOutcome | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) reasonRef.current?.focus();
  }, [open]);

  const trimmed = reason.trim();
  const submitDisabledReason = busy
    ? undefined
    : trimmed.length === 0
      ? "Enter the reason for quarantining this copy."
      : trimmed.length > QUARANTINE_REASON_MAX
        ? `Keep the reason to ${QUARANTINE_REASON_MAX} characters or fewer.`
        : undefined;

  function close() {
    setOpen(false);
    setReason("");
    toggleRef.current?.focus();
  }

  async function submit() {
    if (busy || submitDisabledReason) return;
    setBusy(true);
    setResult(null);
    const outcome = await onQuarantine(derivativeId, trimmed);
    if (!alive.current) return;
    setBusy(false);
    if (outcome.kind === "cancelled") return;
    setResult(outcome);
    if (outcome.kind === "done") {
      setOpen(false);
      setReason("");
    }
  }

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-redaction-derivative-quarantine style={{ marginTop: 8, minWidth: 0 }}>
      {expansionCopy.text(quarantined ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 11, margin: 0 }}>{expansionCopy.text("This copy is quarantined. It cannot be downloaded, published or re-rendered.")}</p>
      ) : (
        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          ref={toggleRef}
          size="sm"
          variant="destructive"
          aria-expanded={open}
          aria-controls={formId}
          disabled={busy}
          onClick={() => (open ? close() : setOpen(true))}
          data-redaction-derivative-quarantine-toggle
        >{expansionCopy.text("Quarantine redacted copy")}</Button>
      ))}
      {expansionCopy.text(open && !quarantined ? (
        <form
          id={formId}
          aria-busy={busy}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          style={{ display: "grid", gap: 6, marginTop: 6, minWidth: 0 }}
        >
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 11, margin: 0 }}>{expansionCopy.text("Only redaction administrators can quarantine a copy. Use it when the copy's integrity cannot be trusted; retry a failed render instead.")}</p>
          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} htmlFor={`${formId}-reason`} style={{ fontSize: 11 }}>{expansionCopy.text("Reason for quarantine (")}{trimmed.length}{expansionCopy.text("/")}{QUARANTINE_REASON_MAX}{expansionCopy.text(")")}</label>
          <textarea
            id={`${formId}-reason`}
            ref={reasonRef}
            rows={2}
            value={reason}
            disabled={busy}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
            }}
            data-redaction-derivative-quarantine-reason
            style={{ width: "100%", boxSizing: "border-box", fontSize: 12 }}
          />
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="submit"
              size="sm"
              variant="destructive"
              loading={busy}
              disabled={Boolean(submitDisabledReason)}
              disabledReason={submitDisabledReason}
              data-redaction-derivative-quarantine-submit
            >{expansionCopy.text("Quarantine copy")}</Button>
            <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              size="sm"
              onClick={close}
              disabled={busy}
              data-redaction-derivative-quarantine-cancel
            >{expansionCopy.text("Cancel")}</Button>
          </div>
        </form>
      ) : null)}
      {expansionCopy.text(result?.kind === "done" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" data-redaction-derivative-quarantine-result="done" style={{ fontSize: 11 }}>
          {expansionCopy.text(result.message)}
        </p>
      ) : null)}
      {expansionCopy.text(result?.kind === "error" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" data-redaction-derivative-quarantine-result="error" style={{ fontSize: 11 }}>
          {expansionCopy.text(result.message)}
        </p>
      ) : null)}
    </div>
  );
}
