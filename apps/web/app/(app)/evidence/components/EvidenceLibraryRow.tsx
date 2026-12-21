"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";
import type { EvidenceListItem } from "../lib/evidence-library-types";
import {
  getDisplayTitle,
  getRecordStatusLabel,
  getStatusBadgeTone,
} from "../lib/evidence-library-status";
import { formatUtcDateTime, shortId } from "../lib/evidence-library-formatters";

/**
 * Evidence queue row.
 *
 * FIGMA (decoded, "Row Item (Default)"): a card carrying the checkbox, the
 * filename as Heading 4, the truncated record id, the item count, the reported
 * status and UTC timestamp, then the status badge and the operational badge.
 *
 * Selected state = purple border + checked purple box on the SAME white card,
 * with no size change, so selecting a row causes no layout shift.
 *
 * ACCESSIBILITY: the row is NOT a button wrapping other buttons (the previous
 * build nested `<button>` inside `<button>` and `<button>` inside `<a>`). The
 * checkbox owns selection, the filename is the single control that opens the
 * record, and the trailing actions are ordinary buttons.
 */
export function EvidenceLibraryRow({
  item,
  caseName,
  selected,
  checked,
  onSelect,
  onToggleChecked,
}: {
  item: EvidenceListItem;
  caseName: string | null;
  selected: boolean;
  checked: boolean;
  onSelect: (id: string) => void;
  onToggleChecked: (id: string, checked: boolean) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const title = getDisplayTitle(item);

  return (
    <li data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-panel evidence-library-row"
      data-selected={selected ? "true" : undefined}
      data-evidence-row={item.id}
    >
      <span className="evidence-library-row__check">
        <input
          id={`evidence-select-${item.id}`}
          className="app-checkbox"
          type="checkbox"
          checked={checked}
          onChange={(event) => onToggleChecked(item.id, event.target.checked)}
        />
        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} htmlFor={`evidence-select-${item.id}`} className="app-visually-hidden">{expansionCopy.text("Select evidence record ")}{title}
        </label>
      </span>

      <span className="evidence-library-row__identity">
        <button
          type="button"
          className="evidence-library-row__title"
          onClick={() => onSelect(item.id)}
          aria-pressed={selected}
          title={title}
          data-evidence-row-title={item.id}
        >
          {title}
        </button>
        {/* Record id and Case live TOGETHER in the identity zone. The Case is a
            labelled relationship ("Case: <name>"), as TEXT — a neutral "Case:"
            key and the name in the canonical blue. No capsule; a case is a fact
            the record carries, not a state to scan. Absent when unlinked — an
            unfiled record is a normal state, never a placeholder or warning. */}
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-row__identity-meta">
          <span className="evidence-library-row__id" dir="ltr">
            {shortId(item.id)}
          </span>
          {expansionCopy.text(caseName ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              className="evidence-library-row__case"
              title={expansionCopy.text(`Case: ${caseName}`)}
              data-evidence-row-case
            >
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-row__case-label">{expansionCopy.text("Case:")}</span>{expansionCopy.text(" ")}
              <span className="evidence-library-row__case-name">{caseName}</span>
            </span>
          ) : null)}
        </span>
      </span>

      <span className="evidence-library-row__activity">
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-row__activity-line">
          {item.itemCount}{expansionCopy.text(" ")}{expansionCopy.plural("item", item.itemCount === 1)}
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden>{expansionCopy.text(" • ")}</span>
          {expansionCopy.text(getRecordStatusLabel(item.status))}
          {/* UC-0 — how the record entered PROOVRA, as neutral text, only
              when it is not the ordinary signed-in upload (kept quiet so the
              common case adds no clutter). Never a success tone. */}
          {expansionCopy.text(item.acquisition && item.acquisition.category !== "UPLOAD" ? (
            <>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} aria-hidden>{expansionCopy.text(" • ")}</span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-row-acquisition={item.acquisition.mode}>
                {expansionCopy.text(item.acquisition.label)}
              </span>
            </>
          ) : null)}
        </span>
        <time
          className="evidence-library-row__timestamp"
          dateTime={item.createdAt}
          dir="ltr"
        >
          {formatUtcDateTime(item.createdAt)}
        </time>
      </span>

      {/* THE RECORD'S LIFECYCLE STATE, as text. The generic review-state bucket
          that used to sit beside it was a second, vague summary and has been
          removed — the canonical review-priority resolver it read is retained
          for the Priority sort (see page.tsx), just no longer surfaced here. */}
      <span className="evidence-library-row__badges">
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-status-text" data-size="md" data-tone={getStatusBadgeTone(item)}>
          {expansionCopy.text(getRecordStatusLabel(item.status))}
        </span>
      </span>

    </li>
  );
}
