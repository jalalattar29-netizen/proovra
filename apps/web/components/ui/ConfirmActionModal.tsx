"use client";

/**
 * D-3 closure — Canonical enterprise confirmation modal.
 *
 * Replaces every `window.confirm(...)` and `confirm(...)` call in the
 * web app. Provides:
 *
 *   - Accessible dialog (role=dialog, aria-modal, aria-labelledby,
 *     aria-describedby, scroll lock, focus trap, focus restore).
 *   - Keyboard support — Escape cancels, Enter submits (when not
 *     focused on a textarea / non-button element), Tab cycles
 *     focusables within the dialog.
 *   - Async `onConfirm` with bounded loading state (button shows
 *     "Working…", overlay non-dismissable while busy).
 *   - Three visual tones — neutral, warning, danger — with explicit
 *     danger styling for destructive actions.
 *   - Optional typed-confirm phrase (`requireConfirmText`) for
 *     irreversible operations (mirrors GitHub-style deletion guard).
 *   - Imperative `useConfirmAction()` hook for parity with
 *     `window.confirm` ergonomics:
 *
 *       const ok = await confirm({
 *         title: "Revoke API key?",
 *         description: "The key will stop accepting requests immediately.",
 *         confirmLabel: "Revoke",
 *         tone: "danger",
 *       });
 *       if (!ok) return;
 *
 * Mount `<ConfirmActionProvider>` once at the root layer (see
 * `app/providers.tsx`). Any descendant can call `useConfirmAction()`.
 *
 * The contract test `phase-final-d3-no-window-confirm.test.ts` asserts
 * that no source file under `apps/web` contains a raw `window.confirm(`
 * or bare `confirm(` outside this file.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { DIALOG_FOCUSABLE_SELECTOR, trapTabWithin } from "../../lib/ui/dialogFocus";
import { useSharedUiCopy } from "../../lib/use-shared-ui-copy";

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export type ConfirmActionTone = "neutral" | "warning" | "danger";

export interface ConfirmActionOptions {
  /** Heading rendered at the top of the dialog. */
  title: string;
  /** Plain text or React node rendered as the body. */
  description?: React.ReactNode;
  /** Label for the confirm button. Defaults to "Confirm". */
  confirmLabel?: string;
  /** Label for the cancel button. Defaults to "Cancel". */
  cancelLabel?: string;
  /** Visual tone. Defaults to "neutral". */
  tone?: ConfirmActionTone;
  /**
   * Optional typed-confirm phrase. When set, the confirm button is
   * disabled until the user types this string exactly (case-sensitive).
   * Use for irreversible operations.
   */
  requireConfirmText?: string;
  /**
   * Optional stable test id. Defaults to a stable suffix so contract
   * tests can find the modal.
   */
  testId?: string;
  /**
   * NOTICE MODE — the dialog reports something rather than asking a question.
   *
   * A confirmation dialog offers two answers because the caller needs one. A
   * notice has no question to answer: the work has already happened (or been
   * refused) and the only thing left is to read it and carry on. Rendering a
   * "Cancel" beside a "Confirm" there invites the reader to believe one of the
   * buttons undoes something, which is the exact confusion a refusal notice
   * must not create.
   *
   * So notice mode collapses the footer to ONE action and adds a close icon in
   * the header. It is opt-in and additive: every existing caller keeps two
   * buttons and no icon, unchanged.
   *
   * The resolved promise is `false` in every case, because nothing was
   * confirmed. Callers in this mode should ignore the result.
   */
  noticeOnly?: boolean;
  /**
   * REASON MODE — the replacement for `window.prompt`. The dialog carries a
   * required text field and the confirm button stays disabled until it holds
   * something other than whitespace. Set by `askReason`.
   */
  reasonField?: {
    label: string;
    placeholder?: string;
    maxLength?: number;
    /** An empty answer is a real answer (an optional note). */
    optional?: boolean;
    initial?: string;
    /** A date and time instead of free text. */
    input?: "text" | "datetime-local";
  };
}

export interface AskReasonOptions extends Omit<ConfirmActionOptions, "reasonField" | "noticeOnly" | "requireConfirmText"> {
  reasonLabel: string;
  reasonPlaceholder?: string;
  reasonMaxLength?: number;
  /** Confirming with nothing typed resolves "" rather than staying disabled. */
  reasonOptional?: boolean;
  reasonInitial?: string;
  reasonInput?: "text" | "datetime-local";
}

interface ConfirmActionRequest extends ConfirmActionOptions {
  resolve: (value: boolean, reason?: string) => void;
}

interface ConfirmActionContextValue {
  confirm: (options: ConfirmActionOptions) => Promise<boolean>;
  /** Resolves with the trimmed reason, or null when the person cancels. */
  askReason: (options: AskReasonOptions) => Promise<string | null>;
}

// -----------------------------------------------------------------------------
// Focus trap helpers (kept inline so the modal has no runtime dependency)
// -----------------------------------------------------------------------------

// F-P1-07 — the selector and the Tab trap now live in lib/ui/dialogFocus.ts,
// shared with every other modal dialog.
const FOCUSABLE_SELECTOR = DIALOG_FOCUSABLE_SELECTOR;

function focusFirstIn(dialog: HTMLElement | null) {
  if (!dialog) return;
  const focusables = Array.from(
    dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  );
  // Prefer the cancel button on initial open for destructive flows
  // (matches macOS / browser confirm() ergonomics).
  const cancel = focusables.find(
    (el) => el.getAttribute("data-confirm-action-cancel") === "true",
  );
  (cancel ?? focusables[0] ?? dialog).focus();
}

// -----------------------------------------------------------------------------
// Internal modal component (rendered by the provider)
// -----------------------------------------------------------------------------

// §9/§10 — light-theme accents. The confirm button on a neutral dialog is
// the app primary indigo; danger is the app rose. Warning is a refined
// enterprise amber for workflow confirmations (NOT destructive, NOT the old
// pale brown #A86612): base #B86B16 with hover #9F5910 / active #874A0C via
// the shared `[data-confirm-action-tone="warning"]` rules in
// app-primitives.css.
function toneAccent(tone: ConfirmActionTone): {
  color: string;
  bg: string;
  border: string;
  shadow?: string;
} {
  switch (tone) {
    case "danger":
      return { color: "#fff", bg: "#C9363E", border: "#C9363E" };
    case "warning":
      // THE CANONICAL AMBER, not a hand-mixed one.
      //
      // This was #B86B16 over rgba(135,74,12,…), with #9F5910 / #874A0C for
      // hover and active in app-primitives. Those are umber: dark enough that
      // the confirmation before "Sign out other sessions" read as brown rather
      // than as caution, which is the one thing a warning tone has to do. The
      // block above it even says "NOT pale brown/mustard/gold" — the values
      // simply drifted from the words.
      //
      // It then went to `--orange-ink` (#C2410C), which was still the burnt
      // end of the range. The product's declared authority for this hue is the
      // Notifications card "High / Important, not urgent.", which paints
      // `--orange-500` (#EA580C) — so that is what a warning confirmation says
      // now, in the same voice as every other high/warning surface.
      return {
        color: "#FFFFFF",
        bg: "var(--orange-500, #EA580C)",
        border: "var(--orange-500, #EA580C)",
        shadow: "0 4px 12px rgba(234, 88, 12, 0.18)",
      };
    case "neutral":
    default:
      return { color: "#fff", bg: "#7C3AED", border: "#6D28D9" };
  }
}

function ConfirmActionModal({
  request,
  onClose,
}: {
  request: ConfirmActionRequest;
  onClose: (result: boolean, reason?: string) => void;
}) {
  const sharedCopy = useSharedUiCopy();
  const {
    title,
    description,
    confirmLabel = sharedCopy.confirm,
    cancelLabel = sharedCopy.cancel,
    tone = "neutral",
    requireConfirmText,
    testId,
    noticeOnly = false,
    reasonField,
  } = request;

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState(request.reasonField?.initial ?? "");
  const reasonRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);

  const accent = toneAccent(tone);
  const dataTestId = testId ?? "confirm-action-modal";
  const confirmGated =
    (Boolean(requireConfirmText) && typed !== requireConfirmText) ||
    (Boolean(reasonField) && !reasonField?.optional && reason.trim().length === 0);
  const confirmDisabled = busy || confirmGated;

  const close = useCallback(
    (result: boolean) => {
      if (busy) return;
      onClose(result);
    },
    [busy, onClose],
  );

  const handleConfirm = useCallback(async () => {
    if (confirmDisabled) return;
    setBusy(true);
    onClose(true, reasonField ? reason.trim() : undefined);
  }, [confirmDisabled, onClose, reasonField, reason]);

  // Focus trap, scroll lock, escape, restore focus.
  useEffect(() => {
    previouslyFocusedRef.current =
      (typeof document !== "undefined"
        ? (document.activeElement as HTMLElement | null)
        : null) ?? null;

    const focusTimer = setTimeout(() => {
      if (reasonRef.current) reasonRef.current.focus();
      else focusFirstIn(dialogRef.current);
    }, 0);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(false);
        return;
      }
      if (e.key === "Enter") {
        // PRO-PW-03 — an auto-repeating Enter (the key that activated the
        // trigger, still held) never confirms: the dialog stays open.
        if (e.repeat) {
          e.preventDefault();
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        const tag = (active?.tagName ?? "").toLowerCase();
        // Don't auto-submit if the user is typing into the gated
        // confirmation text field or a textarea.
        if (tag === "textarea" || tag === "input") return;
        // PRO-PW-03 — Enter on a focused control activates THAT control
        // (Cancel, the close button, a link) natively; it is a confirm
        // accelerator only on the confirm button or when focus is on no
        // control at all.
        const onControl =
          tag === "button" || tag === "a" || tag === "select" || active?.getAttribute("role") === "button";
        if (onControl && active?.getAttribute("data-confirm-action-submit") !== "true") return;
        if (confirmDisabled) return;
        e.preventDefault();
        void handleConfirm();
        return;
      }
      if (e.key === "Tab") {
        const dialog = dialogRef.current;
        if (!dialog) return;
        trapTabWithin(dialog, e);
      }
    };
    document.addEventListener("keydown", onKey, true);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      const prev = previouslyFocusedRef.current;
      if (prev && document.body.contains(prev)) {
        try {
          prev.focus();
        } catch {
          // ignore
        }
      }
    };
  }, [close, confirmDisabled, handleConfirm]);

  return (
    <div
      role="presentation"
      data-confirm-action-overlay={dataTestId}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "rgba(15,23,42,0.45)",
        backdropFilter: "blur(6px)",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        data-confirm-action-modal={dataTestId}
        data-confirm-action-tone={tone}
        ref={dialogRef}
        tabIndex={-1}
        style={{
          maxWidth: 480,
          width: "100%",
          // §5/§9/§10 — Home glass language: light translucent surface,
          // blur, hairline slate border, soft elevation.
          background: "rgba(255,255,255,0.96)",
          backdropFilter: "blur(18px)",
          WebkitBackdropFilter: "blur(18px)",
          border: "1px solid rgba(15,23,42,0.08)",
          borderRadius: 16,
          boxShadow: "0 24px 60px rgba(15,23,42,0.22)",
          display: "flex",
          flexDirection: "column",
          color: "#172033",
          outline: "none",
        }}
      >
        <header
          style={{
            padding: "14px 18px",
            borderBottom: "1px solid rgba(15,23,42,0.07)",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          {tone === "danger" || tone === "warning" ? (
            <span
              aria-hidden="true"
              data-confirm-action-tone-icon={tone}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 34,
                height: 34,
                borderRadius: 10,
                flexShrink: 0,
                // Danger keeps the rose treatment. WARNING no longer mixes its
                // own container: #FFF4E5 / #F4D3A4 / #A85F12 were hand-picked,
                // and #A85F12 is brown — the icon said "caution" in exactly the
                // colour the tone is not allowed to be. It now takes the
                // canonical orange family, the same one the outline action and
                // the Notifications High card read from.
                background:
                  tone === "danger"
                    ? "rgba(201,54,62,0.09)"
                    : "var(--orange-050, #FFF7ED)",
                border:
                  tone === "danger"
                    ? "1px solid rgba(201,54,62,0.18)"
                    : "1px solid var(--orange-200, #FED7AA)",
                color:
                  tone === "danger" ? "#C9363E" : "var(--orange-500, #EA580C)",
              }}
            >
              {tone === "danger" ? (
                // Trash / remove semantic (destructive)
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M3 6h18" />
                  <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                  <path d="M6 6v14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6" />
                  <path d="M10 11v6M14 11v6" />
                </svg>
              ) : (
                // Alert triangle (caution)
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M10.29 3.86 1.82 18a1 1 0 0 0 .86 1.5h18.64a1 1 0 0 0 .86-1.5L13.71 3.86a1 1 0 0 0-1.72 0Z" />
                  <path d="M12 9v4M12 17h.01" />
                </svg>
              )}
            </span>
          ) : null}
          <h2
            id={titleId}
            data-confirm-action-title
            style={{ margin: 0, fontSize: 16, fontWeight: 700, flex: 1 }}
          >
            {title}
          </h2>
          {noticeOnly ? (
            // A NAMED close control, not a bare glyph. Screen-reader users get
            // "Close" and nothing else to interpret; the ✕ is decorative and
            // hidden from the accessibility tree so it is not read as "times".
            <button
              type="button"
              data-confirm-action-close="true"
              aria-label={sharedCopy.close}
              onClick={() => close(false)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 30,
                height: 30,
                marginInlineStart: 4,
                marginInlineEnd: -6,
                flexShrink: 0,
                borderRadius: 8,
                border: "1px solid transparent",
                background: "transparent",
                color: "#667085",
                cursor: "pointer",
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          ) : null}
        </header>

        <div
          data-confirm-action-body
          style={{ padding: "16px 18px", fontSize: 14, lineHeight: 1.5 }}
        >
          {description ? (
            <div id={descriptionId} data-confirm-action-description>
              {description}
            </div>
          ) : null}

          {requireConfirmText ? (
            <label
              data-confirm-action-typed-label
              style={{
                display: "block",
                marginTop: 14,
                fontSize: 12,
                color: "#5F6B7D",
              }}
            >
              {sharedCopy.typePrefix}{" "}
              <code
                style={{
                  padding: "1px 5px",
                  borderRadius: 4,
                  background: "rgba(15,23,42,0.05)",
                  border: "1px solid rgba(15,23,42,0.10)",
                  fontSize: 12,
                }}
              >
                {requireConfirmText}
              </code>{" "}
              {sharedCopy.typeSuffix}
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                data-confirm-action-typed-input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                disabled={busy}
                style={{
                  display: "block",
                  marginTop: 6,
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid rgba(15,23,42,0.14)",
                  background: "rgba(255,255,255,0.9)",
                  color: "#172033",
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontSize: 13,
                }}
              />
            </label>
          ) : null}

          {reasonField ? (
            <label
              data-confirm-action-reason-label
              style={{ display: "block", marginTop: 14, fontSize: 12, color: "#5F6B7D" }}
            >
              {reasonField.label}
              {reasonField.input === "datetime-local" ? (
                <input
                  ref={(el) => {
                    reasonRef.current = el;
                  }}
                  type="datetime-local"
                  data-confirm-action-reason-input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  disabled={busy}
                  style={{
                    display: "block",
                    marginTop: 6,
                    width: "100%",
                    padding: "8px 10px",
                    borderRadius: 8,
                    border: "1px solid rgba(15,23,42,0.14)",
                    background: "rgba(255,255,255,0.9)",
                    color: "#172033",
                    fontSize: 13,
                  }}
                />
              ) : (
              <textarea
                ref={(el) => {
                  reasonRef.current = el;
                }}
                data-confirm-action-reason-input
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={reasonField.placeholder}
                maxLength={reasonField.maxLength}
                disabled={busy}
                style={{
                  display: "block",
                  marginTop: 6,
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid rgba(15,23,42,0.14)",
                  background: "rgba(255,255,255,0.9)",
                  color: "#172033",
                  fontSize: 13,
                  resize: "vertical",
                }}
              />
              )}
            </label>
          ) : null}
        </div>

        <footer
          data-confirm-action-footer
          style={{
            padding: "12px 18px",
            borderTop: "1px solid rgba(15,23,42,0.07)",
            display: "flex",
            justifyContent: "flex-end",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          {noticeOnly ? null : (
          <button
            type="button"
            data-confirm-action-cancel="true"
            onClick={() => close(false)}
            disabled={busy}
            style={{
              padding: "8px 14px",
              maxWidth: "100%",
              whiteSpace: "normal",
              overflowWrap: "anywhere",
              borderRadius: 999,
              border: "1px solid rgba(15,23,42,0.14)",
              background: "#FFFFFF",
              color: "#172033",
              cursor: busy ? "not-allowed" : "pointer",
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {cancelLabel}
          </button>
          )}
          <button
            type="button"
            data-confirm-action-submit="true"
            data-confirm-action-tone={tone}
            onClick={() => (noticeOnly ? close(false) : void handleConfirm())}
            disabled={noticeOnly ? false : confirmDisabled}
            aria-disabled={noticeOnly ? false : confirmDisabled}
            style={{
              padding: "8px 14px",
              maxWidth: "100%",
              whiteSpace: "normal",
              overflowWrap: "anywhere",
              borderRadius: 999,
              border: `1px solid ${accent.border}`,
              background: accent.bg,
              color: accent.color,
              boxShadow: accent.shadow,
              cursor: !noticeOnly && confirmDisabled ? "not-allowed" : "pointer",
              opacity: !noticeOnly && confirmDisabled ? 0.55 : 1,
              fontSize: 13,
              fontWeight: 700,
            }}
          >
            {!noticeOnly && busy ? sharedCopy.working : confirmLabel}
          </button>
        </footer>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Context + provider + hook
// -----------------------------------------------------------------------------

const ConfirmActionContext = createContext<ConfirmActionContextValue | null>(null);

export function ConfirmActionProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = useState<ConfirmActionRequest | null>(null);

  const value = useMemo<ConfirmActionContextValue>(
    () => ({
      confirm: (options) =>
        new Promise<boolean>((resolve) => {
          setRequest({ ...options, resolve });
        }),
      askReason: ({ reasonLabel, reasonPlaceholder, reasonMaxLength, reasonOptional, reasonInitial, reasonInput, ...options }) =>
        new Promise<string | null>((resolve) => {
          setRequest({
            ...options,
            reasonField: {
              label: reasonLabel,
              placeholder: reasonPlaceholder,
              maxLength: reasonMaxLength,
              optional: reasonOptional,
              initial: reasonInitial,
              input: reasonInput,
            },
            resolve: (ok, reason) => resolve(ok ? (reason ?? null) : null),
          });
        }),
    }),
    [],
  );

  const onClose = useCallback(
    (result: boolean, reason?: string) => {
      setRequest((current) => {
        if (current) current.resolve(result, reason);
        return null;
      });
    },
    [],
  );

  return (
    <ConfirmActionContext.Provider value={value}>
      {children}
      {request ? <ConfirmActionModal request={request} onClose={onClose} /> : null}
    </ConfirmActionContext.Provider>
  );
}

/**
 * Imperative replacement for `window.confirm`. Returns a Promise that
 * resolves with `true` on confirm or `false` on cancel / escape /
 * overlay click.
 *
 * Throws if used outside `<ConfirmActionProvider>` — the provider is
 * mounted globally in `app/providers.tsx` so every (app)-tree page has
 * access to it.
 */
export function useConfirmAction(): ConfirmActionContextValue {
  const ctx = useContext(ConfirmActionContext);
  if (!ctx) {
    throw new Error(
      "useConfirmAction must be used within a ConfirmActionProvider " +
        "(mounted by app/providers.tsx).",
    );
  }
  return ctx;
}
