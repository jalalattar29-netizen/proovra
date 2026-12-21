/**
 * FullExifAccordion — expandable "View full EXIF" (Section 3).
 *
 * Shows the representative full EXIF for the primary media item. Full
 * per-file EXIF for every part is preserved in the Verification Package
 * (technical-metadata/exif-details.json) — noted here so reviewers know
 * where the exhaustive per-file record lives.
 */

"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../../lib/evidence-copy/use-evidence-copy";

import { MetadataRows } from "./MetadataRow";
import { TechnicalDisclosure } from "./TechnicalDisclosure";
import type { AppendixRow } from "./types";

export function FullExifAccordion({
  rows,
  multipart,
}: {
  rows: AppendixRow[];
  multipart: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  if (rows.length === 0) return null;
  return (
    <TechnicalDisclosure title={expansionCopy.text("View full EXIF")} data-testid="ta-full-exif">
      <MetadataRows rows={rows} empty="No EXIF metadata recorded." />
      {expansionCopy.text(multipart ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-advisory">{expansionCopy.text("Representative EXIF is shown for the primary media item. Full per-file EXIF for every part is included in the Verification Package.")}</p>
      ) : null)}
    </TechnicalDisclosure>
  );
}
