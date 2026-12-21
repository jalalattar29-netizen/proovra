"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Operations workbench — saved views.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT IS FOR
 * ---------------------------------------------------------------------------
 * An operator who watches one slice of the queue — "unassigned CRITICALs",
 * "everything on evidence integrity" — otherwise rebuilds it from four
 * controls every morning. A saved view is the name for that slice.
 *
 * ---------------------------------------------------------------------------
 * A VIEW IS A QUESTION, NOT AN ANSWER
 * ---------------------------------------------------------------------------
 * Nothing here shows a count beside a view's name. A count would be true when
 * it was written and stale immediately afterwards, and a stale count on an
 * operations surface is exactly the false-clear the rest of this page is
 * built to avoid. Applying a view re-reads the queue.
 *
 * ---------------------------------------------------------------------------
 * SHARING SHOWS, IT DOES NOT GRANT
 * ---------------------------------------------------------------------------
 * A shared view is visible to the workspace and carries no authority: opening
 * one issues the ordinary queue read under the reader's own permissions, so a
 * view shared by an administrator shows a viewer exactly what that viewer
 * could have filtered to by hand. A shared view is renamed or deleted only by
 * a holder of operations.saved_views.manage (the server rule in
 * saved-views.service.ts) — its author included only while they hold it —
 * so sharing results never hands every reader the ability to remove them.
 */

import * as React from "react";

import { AppRowMenu } from "../../../../components/app-primitives/AppRowMenu";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import type { OperationsSavedView } from "../_lib/types";
import { IconDots, IconSpinner } from "./icons";
import { useOpsCopy } from "../_lib/copy";

export function SavedViews({
  views,
  loading,
  busy,
  canSave,
  onApply,
  onSave,
  onRename,
  onDelete,
  canManageShared,
}: {
  views: ReadonlyArray<OperationsSavedView>;
  loading: boolean;
  busy: boolean;
  /** False while the queue has no filters worth naming. */
  canSave: boolean;
  onApply: (view: OperationsSavedView) => void;
  onSave: (input: { name: string; visibility: "PRIVATE" | "TEAM" }) => void;
  onRename: (view: OperationsSavedView, name: string) => void;
  onDelete: (view: OperationsSavedView) => void;
  /**
   * Server-projected: may this caller create and manage SHARED views?
   *
   * Withholding a control is not authorization — the server refuses these
   * mutations independently — but a surface that OFFERS an action it knows
   * will be refused teaches an operator to distrust it. And a DISABLED shared
   * control would leak the shape of somebody else's authority, so the choice
   * is simply absent.
   */
  canManageShared: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const copy = useOpsCopy();
  const { confirm: confirmAction } = useConfirmAction();
  const [naming, setNaming] = React.useState(false);
  /** The view being renamed, or null when the form is creating a new one. */
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [shared, setShared] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (naming) inputRef.current?.focus();
  }, [naming]);

  const close = React.useCallback(() => {
    setNaming(false);
    setRenaming(null);
    setName("");
    setShared(false);
  }, []);

  // Nothing to show and nothing to save: the whole strip is omitted rather
  // than rendered as an empty shell that reads like a broken feature.
  if (!loading && views.length === 0 && !canSave && !naming) return null;

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="opsw-views" data-ops-saved-views>
      <span className="opsw-views__label">{copy.savedViewsLabel}</span>

      {expansionCopy.text(loading ? (
        <span className="opsw-muted" role="status">
          <IconSpinner size={14} /> {copy.loading}
        </span>
      ) : null)}

      <ul className="opsw-views__list">
        {expansionCopy.text(views.map((view) => (
          <li key={view.id} className="opsw-views__item">
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-chip"
              onClick={() => onApply(view)}
              disabled={busy}
              data-ops-saved-view={view.id}
              data-ops-saved-view-visibility={view.visibility}
              title={expansionCopy.text(view.description ?? undefined)}
            >
              {view.name}
              {/* Said in a WORD, not only by an icon: whether a colleague can
                  see this is the one property worth being sure about before
                  naming a view after the person you are chasing. */}
              {expansionCopy.text(view.visibility === "TEAM" ? (
                <span className="opsw-views__scope">{copy.views.shared}</span>
              ) : null)}
            </button>
            {expansionCopy.text((view.visibility === "TEAM" ? canManageShared : view.ownedByViewer) ? (
              <AppRowMenu
                label={expansionCopy.text(copy.views.actionsFor.replace("{name}", view.name))}
                dataPrefix="ops-view"
                testId={`ops-view-menu-${view.id}`}
                icon={<IconDots size={16} />}
                actions={[
                  {
                    key: "rename",
                    label: copy.views.rename,
                    onSelect: () => {
                      // `window.prompt` is not used here for the same reason
                      // `window.confirm` is banned: it is unstyled, not
                      // focus-managed and not announced. The name field the
                      // save flow already owns is reused instead.
                      setRenaming(view.id);
                      setName(view.name);
                      setNaming(true);
                    },
                  },
                  {
                    key: "delete",
                    label: copy.views.remove,
                    danger: true,
                    onSelect: () => {
                      void confirmAction({
                        title: copy.views.deleteTitle.replace("{name}", view.name),
                        description:
                          view.visibility === "TEAM"
                          ? copy.views.deleteSharedBody
                          : copy.views.deleteBody,
                        confirmLabel: copy.views.remove,
                        cancelLabel: copy.cancel,
                        tone: "danger",
                        testId: "ops-view-delete-confirm",
                      }).then((ok) => {
                        if (ok) onDelete(view);
                      });
                    },
                  },
                ]}
              />
            ) : null)}
          </li>
        )))}
      </ul>

      {expansionCopy.text(naming ? (
        <form
          className="opsw-views__save"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = name.trim();
            if (!trimmed) return;
            const target = renaming
              ? views.find((v) => v.id === renaming)
              : null;
            if (target) onRename(target, trimmed);
            else onSave({ name: trimmed, visibility: shared ? "TEAM" : "PRIVATE" });
            close();
          }}
        >
          <input
            ref={inputRef}
            className="app-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            placeholder={expansionCopy.text(renaming ? copy.views.renamePlaceholder : copy.views.namePlaceholder)}
            aria-label={
              expansionCopy.text(renaming ? copy.views.renameLabel : copy.views.nameLabel)
            }
            data-ops-view-name
            onKeyDown={(e) => {
              // Escape abandons the naming without saving. Without it the
              // only way out of the form is to name something you did not
              // want to keep.
              if (e.key === "Escape") {
                e.stopPropagation();
                close();
              }
            }}
          />
          {expansionCopy.text(renaming || !canManageShared ? null : (
          <label className="opsw-views__share">
            <input
              type="checkbox"
              checked={shared}
              onChange={(e) => setShared(e.target.checked)}
              data-ops-view-share
            />
            <span>{copy.views.share}</span>
          </label>
          ))}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="submit"
            className="app-primary-action"
            disabled={busy || name.trim().length === 0}
            data-ops-view-save
          >
            {expansionCopy.text(renaming ? copy.views.renameButton : copy.views.saveButton)}
          </button>
          <button type="button" className="app-ghost-action" onClick={close}>
            {copy.cancel}
          </button>
        </form>
      ) : canSave ? (
        <button
          type="button"
          className="app-secondary-action"
          onClick={() => setNaming(true)}
          disabled={busy}
          data-ops-view-start-save
        >
          {copy.saveView}
        </button>
      ) : null)}
    </div>
  );
}

export default SavedViews;
