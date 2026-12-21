"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * The guidance column: what you searched before, what you saved, and what this
 * console can actually find.
 *
 * It stands in for the Inspector while nothing is selected, so the right-hand
 * region is never an empty white gutter. Every list is REAL: recent searches
 * come from the console's own tenant-scoped store and saved views from the
 * saved-views API. When either is empty it says so in upright operational
 * text — no italics, no invented persistence.
 */

import { Filter, Lightbulb, MessageSquare, Type } from "lucide-react";

export type SavedSearchEntry = {
  id: string;
  name: string;
  /**
   * Who else can see this view, already in product words.
   *
   * A workspace-scoped view is visible to everyone in the workspace, and that
   * is a fact about the operator's own saved query — so the list says it
   * rather than making every entry look private. The LABEL is resolved by the
   * console, not derived here: a presentational list has no business branching
   * on a wire enum.
   */
  visibilityLabel?: string;
};

export function SearchGuidancePanel({
  recent,
  onApplyRecent,
  onClearRecent,
  saved,
  savedFailed = false,
  onApplySaved,
  supportHref,
}: {
  recent: readonly string[];
  onApplyRecent: (query: string) => void;
  /** Forget this device's search history for this workspace. */
  onClearRecent: () => void;
  /** `null` when this workspace has no saved-search authority at all. */
  saved: readonly SavedSearchEntry[] | null;
  /** T-148 — the saved-search read failed; said instead of "No saved searches yet". */
  savedFailed?: boolean;
  onApplySaved: (id: string) => void;
  supportHref: string;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel search-guidance" data-search-guidance>
      <section
        className="search-guidance__section"
        aria-labelledby="search-recent-label"
        data-search-guidance-recent
      >
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="search-guidance__label" id="search-recent-label">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Recent searches")}</span>
          {/* Recents are this device's own history, so the operator can drop
              them here — the control only exists when there is something to
              drop. */}
          {expansionCopy.text(recent.length > 0 ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="search-guidance__clear"
              onClick={onClearRecent}
              data-search-guidance-clear-recent
            >{expansionCopy.text("Clear")}</button>
          ) : null)}
        </h2>
        {expansionCopy.text(recent.length === 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="search-guidance__empty" data-search-guidance-recent-empty>{expansionCopy.text("Your recent searches will appear here.")}</p>
        ) : (
          <ul className="search-guidance__list">
            {expansionCopy.text(recent.map((query) => (
              <li key={query}>
                <button
                  type="button"
                  className="search-guidance__item"
                  onClick={() => onApplyRecent(query)}
                  data-search-recent-item
                >
                  {query}
                </button>
              </li>
            )))}
          </ul>
        ))}
      </section>

      <section
        className="search-guidance__section"
        aria-labelledby="search-saved-label"
        data-search-guidance-saved
      >
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="search-guidance__label" id="search-saved-label">{expansionCopy.text("Saved searches")}</h2>
        {expansionCopy.text(savedFailed ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="search-guidance__empty" role="alert" data-search-guidance-saved-error>{expansionCopy.text("Saved searches could not be loaded. Reload the page to try again.")}</p>
        ) : saved === null || saved.length === 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="search-guidance__empty" data-search-guidance-saved-empty>{expansionCopy.text("No saved searches yet.")}</p>
        ) : (
          <ul className="search-guidance__list">
            {expansionCopy.text(saved.map((view) => (
              <li key={view.id}>
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  className="search-guidance__item"
                  onClick={() => onApplySaved(view.id)}
                  data-search-saved-item={view.id}
                >
                  <span>{view.name}</span>
                  {expansionCopy.text(view.visibilityLabel ? (
                    <span className="search-guidance__visibility">
                      {view.visibilityLabel}
                    </span>
                  ) : null)}
                </button>
              </li>
            )))}
          </ul>
        ))}
      </section>

      <section
        className="search-guidance__section"
        aria-labelledby="search-tips-label"
        data-search-guidance-tips
      >
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="search-guidance__label" id="search-tips-label">{expansionCopy.text("Search tips")}</h2>
        {/* Each tip describes something this console really does. OCR and
            transcript text is qualified with "when available" because it
            depends on what a record carries. */}
        <p className="search-tip">
          <span className="search-tip__icon" aria-hidden="true">
            <Lightbulb size={15} strokeWidth={2} />
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Search by filename, case name, report title, package, note, or record ID.")}</span>
        </p>
        <p className="search-tip">
          <span className="search-tip__icon" aria-hidden="true">
            <Type size={15} strokeWidth={2} />
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("OCR and transcript text appear in results when available.")}</span>
        </p>
        <p className="search-tip">
          <span className="search-tip__icon" aria-hidden="true">
            <Filter size={15} strokeWidth={2} />
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Use the filters on the left to narrow by type, status, case, or date.")}</span>
        </p>
      </section>

      <div className="search-support" data-search-support-card>
        <span className="search-support__icon" aria-hidden="true">
          <MessageSquare size={18} strokeWidth={2} />
        </span>
        <span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="search-support__title">{expansionCopy.text("Need help?")}</span>
          <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="search-support__action" href={supportHref}>{expansionCopy.text("Contact system admin")}</a>
        </span>
      </div>
    </div>
  );
}
