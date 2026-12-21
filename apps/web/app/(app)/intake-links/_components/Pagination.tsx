"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * Intake links — pagination footer.
 *
 * Rendered whenever more rows match than fit on one page. The page-size control
 * is an `AppListbox`, not a native `<select>`, and the pager arrows are mirrored
 * in RTL because they mean previous/next, not left/right.
 */

import * as React from "react";

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { PAGE_SIZES } from "../_lib/filters";
import { IconChevronNext, IconChevronPrev } from "./icons";

export function Pagination({
  page,
  pageCount,
  pageSize,
  onPage,
  onPageSize,
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const labelId = React.useId();
  return (
    <nav data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ilk-pagination" aria-label={expansionCopy.text("Pagination")} data-intake-links-pagination>
      <div className="ilk-pagination__group">
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-pagination__status" id={labelId}>{expansionCopy.text("Rows per page")}</span>
        <div className="ilk-pagination__size">
          <AppListbox
            value={String(pageSize)}
            options={PAGE_SIZES.map((s) => ({
              value: String(s),
              label: String(s),
            }))}
            ariaLabelledby={labelId}
            onChange={(v) => onPageSize(Number(v))}
          />
        </div>
      </div>
      <div className="ilk-pagination__group">
        <button
          type="button"
          className="app-secondary-action"
          onClick={() => onPage(Math.max(1, page - 1))}
          disabled={page <= 1}
          data-intake-links-prev-page
        >
          <IconChevronPrev size={16} className="ilk-pager-icon" />
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Previous")}</span>
        </button>
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-pagination__status" aria-live="polite">{expansionCopy.text("Page ")}{page}{expansionCopy.text(" of ")}{pageCount}
        </span>
        <button
          type="button"
          className="app-secondary-action"
          onClick={() => onPage(Math.min(pageCount, page + 1))}
          disabled={page >= pageCount}
          data-intake-links-next-page
        >
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Next")}</span>
          <IconChevronNext size={16} className="ilk-pager-icon" />
        </button>
      </div>
    </nav>
  );
}

export default Pagination;
