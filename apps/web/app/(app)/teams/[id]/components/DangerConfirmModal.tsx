"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../../lib/business-copy/use-business-copy";

/**
 * Phase 2.6B — Reusable destructive confirmation modal.
 *
 * Replaces remaining raw `window.confirm("...")` calls in
 * /teams/[id]/page.tsx with a structured dialog that:
 *
 *   - Shows the consequence in plain language, not just a yes/no.
 *   - Uses the existing Modal primitive so focus-trap + Escape +
 *     scroll-lock behavior matches every other dialog in the app.
 *   - Renders explicit Cancel + Confirm buttons; never relies on the
 *     browser's confirm() native chrome.
 *   - Surfaces loading state during the underlying mutation.
 *   - Optionally surfaces an inline error if onConfirm throws.
 *
 * Hard rules:
 *   - This component is INTENTIONALLY generic. It does not know what
 *     the destructive action is — the caller supplies the labels,
 *     consequence text, and `onConfirm` async handler. Each call site
 *     owns the wording so the consequences match the action.
 *   - The Confirm button is disabled while `pending` is true. Escape
 *     and outside-click are blocked while pending so a user can't
 *     dismiss the dialog mid-mutation.
 *   - This is NOT a Phase 2.2 MemberRemovalDialog replacement. Member
 *     removal has its own dialog that fetches a removal-impact
 *     envelope before showing the form. This modal is for SIMPLE
 *     destructive operations (revoke an invite, unlink a case) where
 *     there's no pre-flight read to perform.
 */

import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { useCallback, useState } from "react";
import { Modal } from "../../../../../components/cases-experience/matter-modals/Modal";

export type DangerConfirmModalProps = {
  open: boolean;
  title: string;
  /**
   * Plain-language explanation of what happens when the user
   * confirms. Should describe the SAFEST honest consequence — e.g.
   * "Invited member will lose the email link" rather than just
   * "Are you sure?".
   */
  description: string;
  /**
   * Optional sub-text rendered below the description in a muted
   * tone. Used for "no rollback available" type warnings.
   */
  caveat?: string;
  /** Label for the destructive confirm button. */
  confirmLabel: string;
  /** Optional override for the cancel button label. */
  cancelLabel?: string;
  /**
   * Test id passed down to the Modal primitive. Defaults to
   * `team-danger-confirm` if not provided.
   */
  testid?: string;
  onCancel: () => void;
  /**
   * Returns a Promise; the modal stays open until the promise
   * settles. If the handler rejects, the error message is surfaced
   * inline and the modal remains open so the user can retry.
   */
  onConfirm: () => Promise<void>;
};

export function DangerConfirmModal({
  open,
  title,
  description,
  caveat,
  confirmLabel,
  cancelLabel = "Cancel",
  testid = "team-danger-confirm",
  onCancel,
  onConfirm,
}: DangerConfirmModalProps) {
  const expansionCopy = useExpansionCopy();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      const msg =
        toSafeUserError(err, { message: "Could not complete the action. Try again." }).message;
      setError(msg);
    } finally {
      setPending(false);
    }
  }, [onConfirm]);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!pending) onCancel();
      }}
      title={title}
      description={expansionCopy.text(description)}
      testid={testid}
      dismissDisabled={pending}
      footer={
        <>
          {/*
            THE CANONICAL ACTION PAIR FOR AN IRREVERSIBLE DIALOG (§9).

            Cancel is the canonical white secondary: white surface, dark
            neutral label, subtle border — the safe way out, and the one a
            reader should be able to hit without reading twice.

            Confirm is `.app-danger-action`: RED FILLED, white text. Two
            earlier treatments were wrong in the same way, from opposite ends.
            The legacy `Button` rendered a silver/green confirm that looked
            like a save. Replacing it with the purple primary was no better:
            purple is the colour of every ordinary affirmative action in the
            product, so the button that destroys a workspace looked exactly
            like the button that creates one.

            The dialog's copy and its typed confirmation carry the argument;
            the button carries the CONSEQUENCE, and at the final irreversible
            step the consequence has a colour. A white-with-red-text button is
            the right treatment for the TRIGGER out on the page — where the
            reader has not yet committed — and the wrong one here, where they
            are one click from the deletion.
          */}
          <button
            type="button"
            className="app-secondary-action"
            onClick={onCancel}
            disabled={pending}
            data-danger-confirm-cancel
          >
            {cancelLabel}
          </button>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-danger-action"
            onClick={() => void handleConfirm()}
            disabled={pending}
            data-danger-confirm-submit
          >
            {expansionCopy.text(pending ? "Working…" : confirmLabel)}
          </button>
        </>
      }
    >
      <div data-danger-confirm-body>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            margin: 0,
            fontSize: 14,
            lineHeight: 1.5,
          }}
          data-danger-confirm-description
        >
          {expansionCopy.text(description)}
        </p>
        {expansionCopy.text(caveat ? (
          <p
            style={{
              margin: "10px 0 0",
              fontSize: 12.5,
              lineHeight: 1.5,
              opacity: 0.75,
            }}
            data-danger-confirm-caveat
          >
            {caveat}
          </p>
        ) : null)}
        {expansionCopy.text(error ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            data-danger-confirm-error
            style={{
              margin: "12px 0 0",
              padding: "8px 10px",
              background: "rgba(220, 70, 70, 0.10)",
              border: "1px solid rgba(220, 70, 70, 0.30)",
              borderRadius: 8,
              fontSize: 13,
            }}
          >
            {expansionCopy.text(error)}
          </p>
        ) : null)}
      </div>
    </Modal>
  );
}
