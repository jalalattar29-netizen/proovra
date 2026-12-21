"use client";
import { useCasesCopy as useExpansionCopy } from "../../../lib/cases-copy/use-cases-copy";

/**
 * Phase 32.8D-frontend-closure-2 — Accessible modal primitive.
 *
 * Improvements over the closure-1 version:
 *
 *   - Focus is trapped within the dialog while it is open (Tab / Shift-Tab
 *     wrap between the first and last focusable elements).
 *   - Focus is restored to the opener element after close.
 *   - `aria-labelledby` + optional `aria-describedby` for assistive tech.
 *   - Escape closes (unless `dismissDisabled`).
 *   - Click on overlay closes only when `dismissDisabled` is false.
 *   - Background scroll prevented while open.
 *   - No animations / transitions — bounded behavior only.
 *
 * VISUAL AUTHORITY: the canonical `.app-dialog` anatomy in
 * `app-primitives.css` (overlay + head/title + body + footer), the same
 * anatomy the collaboration and assignment dialogs use. The previous
 * implementation described the whole dialog with inline hex styles, which
 * made Enterprise modals a second modal language.
 *
 * Intentionally no third-party dialog library: the shell already
 * uses bounded CSS classes, and the focus-trap implementation here
 * is small enough that auditing the surface area is easier than
 * importing a dependency.
 */

import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useSharedUiCopy } from "../../../lib/use-shared-ui-copy";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  testid,
  dismissDisabled = false,
  initialFocus,
}: {
  open: boolean;
  title: string;
  /**
   * Optional descriptive text rendered into a visually-hidden
   * element + linked to the dialog via `aria-describedby`. Use this
   * when the modal body is non-trivial (e.g. a confirmation about a
   * specific record).
   */
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  testid: string;
  dismissDisabled?: boolean;
  /**
   * OPT-IN initial focus (review remediation 2026-11-27): a selector for the
   * first meaningful field. When it matches nothing yet (the field is still
   * loading) the dialog box itself takes focus — never a footer "Cancel" —
   * and the host moves focus to the field once it renders. Omitted: the
   * first focusable control, as before.
   */
  initialFocus?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const sharedCopy = useSharedUiCopy();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  /**
   * The trap reads these through refs so it can be installed ONCE per opening.
   *
   * They used to be effect dependencies. `onClose` is an inline arrow at almost
   * every call site and `dismissDisabled` flips while a request commits, so the
   * effect re-ran on ordinary re-renders — and its first act is to focus the
   * first control in the dialog. A dialog that surfaced a validation error, or
   * simply re-rendered while open, yanked focus back to "Cancel" and the
   * message the operator needed to read was never reached.
   */
  const onCloseRef = useRef(onClose);
  const dismissDisabledRef = useRef(dismissDisabled);
  const initialFocusRef = useRef(initialFocus);
  useEffect(() => {
    onCloseRef.current = onClose;
    dismissDisabledRef.current = dismissDisabled;
    initialFocusRef.current = initialFocus;
  });

  // Focus trap + restore focus on close. Installed once per opening, never on
  // a re-render. Initial focus is its own effect below, keyed on the portal.
  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current =
      (typeof document !== "undefined"
        ? (document.activeElement as HTMLElement | null)
        : null) ?? null;

    /*
     * A control INSIDE the dialog may own a popup portaled OUTSIDE it (an
     * AppListbox list, an AppRowMenu menu). While focus is in that popup the
     * popup owns Escape (it closes itself and returns focus to its trigger),
     * so Escape there must not also close the whole dialog — review
     * remediation 2026-11-27: Escape on an open "Reason" list in Escalate
     * discarded the dialog.
     */
    const inForeignPopup = (node: EventTarget | null): boolean => {
      const dialog = dialogRef.current;
      if (!(node instanceof Element) || !dialog || dialog.contains(node)) return false;
      return Boolean(node.closest('[role="listbox"], [role="menu"]'));
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !dismissDisabledRef.current) {
        if (inForeignPopup(e.target)) return;
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab") {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusables = Array.from(
          dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) {
          e.preventDefault();
          dialog.focus();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement as HTMLElement | null;
        // Focus on the dialog box itself (its initial focus when it has no
        // field yet) or lost to <body>: the next Tab enters the dialog
        // instead of leaving it — Shift+Tab from the box used to land on the
        // page behind (review remediation 2026-11-27).
        const onBoxOrLost =
          active === dialog || active === null || active === document.body;
        if (e.shiftKey) {
          if (active === first || onBoxOrLost || (!dialog.contains(active) && !inForeignPopup(active))) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (active === last || onBoxOrLost) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    document.addEventListener("keydown", onKey, true);

    // Prevent body scroll while modal is open.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // BLOCKING-DIALOG FLAG (shared authority).
    //
    // Floating page furniture — today the privacy-preferences launcher, which
    // pins itself at z-index 2147483000 — otherwise paints straight through a
    // dialog and can sit on top of a footer action. Marking the body while a
    // blocking dialog is open lets that furniture stand down in ONE place
    // (app/globals.css) instead of each surface fighting it with its own
    // z-index. Counted, so nested dialogs do not clear the flag early.
    const openCount = Number(document.body.dataset.dialogOpenCount ?? "0") + 1;
    document.body.dataset.dialogOpenCount = String(openCount);
    document.body.dataset.dialogOpen = "true";

    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      const remaining = Number(document.body.dataset.dialogOpenCount ?? "1") - 1;
      if (remaining > 0) {
        document.body.dataset.dialogOpenCount = String(remaining);
      } else {
        delete document.body.dataset.dialogOpenCount;
        delete document.body.dataset.dialogOpen;
      }
      // Restore focus to the opener if it still exists in the DOM.
      const prev = previouslyFocusedRef.current;
      if (prev && document.body.contains(prev)) {
        try {
          prev.focus();
        } catch {
          // ignore
        }
      }
    };
  }, [open]);

  // PORTAL — a dialog must cover the VIEWPORT, never just its host.
  //
  // `.app-panel` (and any ancestor with backdrop-filter / filter / transform)
  // becomes the containing block for `position: fixed` descendants, so a dialog
  // opened from inside a panel had its overlay clipped to that panel: the rest
  // of the page stayed bright and interactive behind a supposedly blocking
  // modal. Rendering through document.body removes the whole class of bug for
  // every consumer instead of asking each surface to avoid panels.
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  // INITIAL FOCUS — once per opening, and only once the dialog EXISTS.
  //
  // This used to be scheduled from the trap effect above. A Modal that MOUNTS
  // already open (the Evidence Library's compact "Queue selection" sheet is
  // rendered as `<Modal open>` the moment a row is activated) renders nothing
  // on that first pass — the portal target is not known yet — so the deferred
  // focus could fire against a null `dialogRef` and do nothing. Focus stayed on
  // the row title behind an `aria-modal` dialog (AUD-0025). Keyed on the
  // portal target, this runs in the commit that put the dialog in the DOM.
  // It is NOT keyed on any prop that changes while open, so a re-render never
  // pulls focus back to the first control (see the ref note above).
  useEffect(() => {
    if (!open || !portalTarget) return;
    const focusFirst = () => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const wanted = initialFocusRef.current;
      if (wanted) {
        const target = dialog.querySelector<HTMLElement>(wanted);
        (target && !target.matches(":disabled") ? target : dialog).focus();
        return;
      }
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => !el.hasAttribute("data-matter-modal-close"));
      const first = focusables[0] ?? dialog;
      first.focus();
    };
    // Defer one paint so children render before we focus into them.
    const t = setTimeout(focusFirst, 0);
    return () => clearTimeout(t);
  }, [open, portalTarget]);

  if (!open || !portalTarget) return null;

  return createPortal(
    <div
      role="presentation"
      className="app-dialog-overlay"
      data-matter-modal-overlay={testid}
      onClick={(e) => {
        if (e.target === e.currentTarget && !dismissDisabled) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className="app-dialog"
        data-matter-modal={testid}
        ref={dialogRef}
        tabIndex={-1}
      >
        <header className="app-dialog__head">
          <h2 id={titleId} data-matter-modal-title className="app-dialog__title">
            {title}
          </h2>
          {expansionCopy.text(!dismissDisabled ? (
            <button
              type="button"
              className="app-ghost-action"
              data-matter-modal-close
              onClick={onClose}
              aria-label={sharedCopy.close}
            >
              <X size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null)}
        </header>
        {expansionCopy.text(description ? (
          <span
            id={descriptionId}
            data-matter-modal-description
            className="app-visually-hidden"
          >
            {description}
          </span>
        ) : null)}
        <div data-matter-modal-body className="app-dialog__body">
          {children}
        </div>
        {expansionCopy.text(footer ? (
          <footer data-matter-modal-footer className="app-dialog__footer">
            {footer}
          </footer>
        ) : null)}
      </div>
    </div>,
    portalTarget,
  );
}
