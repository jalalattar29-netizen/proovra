"use client"; import { ownedPresentationText, useOwnedPresentationCopy } from "../../../../lib/owned-presentation-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";

import { ChevronDown, Columns2 } from "lucide-react";
import { useId, useEffect, useState } from "react";
import { apiFetch } from "../../../../lib/api";
import type { EvidenceComparisonResponse } from "../lib/evidence-library-types";
import { StructuredSnapshot } from "./StructuredSnapshot";

/**
 * Phase EVIDENCE-COMPARISON-CLEANUP (FIX 4) — humanise the comparison
 * payload. Each card now renders a short summary line up front
 * (presence + size + integrity hint) and tucks the full raw
 * key/value grid behind a "Technical details" `<details>` block.
 *
 * The data is NOT removed — every field that previously rendered
 * still renders, just one click deeper. This keeps engineering
 * access to the raw structure while normal reviewers see only the
 * one-line summary by default.
 */
function summariseGroup(copy: ReturnType<typeof useOwnedPresentationCopy>, group: Record<string, unknown> | null | undefined): string {
  if (!group) return copy.text("Comparison not available");
  const sha256 =
    typeof group.sha256 === "string"
      ? group.sha256
      : typeof group.fileSha256 === "string"
        ? group.fileSha256
        : null;
  const sizeBytes =
    typeof group.sizeBytes === "number" || typeof group.sizeBytes === "string"
      ? group.sizeBytes
      : typeof group.bytes === "number" || typeof group.bytes === "string"
        ? group.bytes
        : null;
  const mimeType =
    typeof group.mimeType === "string"
      ? group.mimeType
      : typeof group.contentType === "string"
        ? group.contentType
        : null;
  const fragments: string[] = [];
  if (mimeType) fragments.push(mimeType);
  if (sizeBytes) fragments.push(`${sizeBytes} B`);
  if (sha256) fragments.push(`SHA-256 ${String(sha256).slice(0, 8)}…`);
  if (fragments.length === 0) {
    const keyCount = Object.keys(group).length;
    return keyCount > 0 ? copy.locale === "de" ? `${keyCount} erfasste${keyCount === 1 ? "s Feld" : " Felder"}` : `${keyCount} recorded field${keyCount === 1 ? "" : "s"}` : copy.text("Recorded");
  }
  return fragments.join(" · ");
}

function renderGroup(
  copy: ReturnType<typeof useOwnedPresentationCopy>, title: Parameters<typeof ownedPresentationText>[0],
  group: Record<string, unknown> | null | undefined,
  /**
   * The equivalent fields the other artifact recorded, when one exists. Only
   * the keys it carries are aligned and marked, so a field with no counterpart
   * is never reported as a difference.
   */
  compare?: { fields: Record<string, unknown>; label: string },
) {
  if (!group) {
    return (
      <div className="evidence-library-note-card is-disabled">
        <strong>{copy.text(title)}</strong>
        <p>{copy.text("Comparison not available.")}</p>
      </div>
    );
  }

  return (
    <div className="evidence-library-note-card" data-comparison-card={title}>
      <strong>{copy.text(title)}</strong>
      <p className="evd-muted evd-block--tight">
        {summariseGroup(copy, group)}
      </p>
      {/* FIX 4 — the full payload sits behind a collapsed `<details>` so the
          comparison card does not dump it into the default view. The data is
          preserved, just one click deeper.

          It is rendered by StructuredSnapshot: labelled facts, bounded
          sections for nested objects and lists for arrays. The previous
          `renderValue` ended in `JSON.stringify(value)`, which turned
          `trustDecisionSnapshot` into a single symbolic wall and anything
          nested inside it into `[object Object]`. */}
      <details data-comparison-technical-details>
        <summary className="evd-disclosure-summary">
          {copy.text("Technical details")}
        </summary>
        <div className="evd-block--tight">
          <StructuredSnapshot
            name={title}
            data={group}
            compareWith={compare?.fields}
            compareLabel={compare?.label === "the report artifact" ? copy.text("the report artifact") : compare?.label}
          />
        </div>
      </details>
    </div>
  );
}

/**
 * Phase EVIDENCE-MISMATCH-HIDE — the backend currently hardcodes
 * every `mismatchFlags.*` value to `null` (dead scaffolding for a
 * future forensic comparison feature). Showing a card titled
 * "Mismatch flags" with three blank `originalVsRecordedHash` /
 * `originalVsVerificationPackageManifest` / `previewVsOriginal`
 * rows leaks raw field names to normal users and signals broken
 * UI. Hide the card entirely while every flag is null/undefined;
 * when the backend actually populates them, the card will render
 * automatically.
 *
 * NOT a backend change — backend stays exactly as it is. We just
 * stop surfacing the scaffolding in the UI.
 */
/**
 * The report artifact's recorded trust decision, as the counterpart for the
 * verification package card.
 *
 * Both artifacts snapshot the decision as it stood when they were generated,
 * so a difference between them is a real finding about the record — not a
 * presentation artefact. Only fields the report actually carries are returned:
 * a package field with no counterpart must render unmarked rather than as a
 * difference we cannot support.
 */
function trustDecisionCounterpart(
  data: EvidenceComparisonResponse,
): { fields: Record<string, unknown>; label: string } | undefined {
  const report = data.reportArtifact as Record<string, unknown> | null | undefined;
  const snapshot = report?.trustDecisionSnapshot;
  if (snapshot === null || snapshot === undefined) return undefined;
  return { fields: { trustDecisionSnapshot: snapshot }, label: "the report artifact" };
}

function hasAnyMismatchFlag(group: Record<string, unknown> | null | undefined): boolean {
  if (!group) return false;
  for (const value of Object.values(group)) {
    if (value !== null && value !== undefined) return true;
  }
  return false;
}

export function ComparisonPanel({ evidenceId }: { evidenceId: string }) { const ownedCopy = useOwnedPresentationCopy();
  const expansionCopy = useExpansionCopy();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<EvidenceComparisonResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = (await apiFetch(
          `/v1/evidence/${evidenceId}/comparison`
        )) as EvidenceComparisonResponse;
        if (!cancelled) {
          setData(response);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(toSafeUserError(loadError, { message: "Comparison unavailable" }).message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [evidenceId, open]);

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-detail-tool" data-evidence-tool="comparison">
      <details open={open} onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}>
        <summary
          className="evidence-detail-tool__summary"
          aria-expanded={open}
          aria-controls={panelId}
        >
          <Columns2
            size={18}
            strokeWidth={2}
            aria-hidden="true"
            className="evidence-detail-tool__icon"
          />
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-tool__title">{expansionCopy.text("Comparison mode")}</span>
          <ChevronDown
            size={18}
            strokeWidth={2}
            aria-hidden="true"
            className="evidence-detail-tool__chevron"
          />
        </summary>
        <div
          id={panelId}
          role="region"
          aria-label={expansionCopy.text("Comparison mode")}
          className="evidence-detail-tool__panel"
        >
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("Comparison uses recorded metadata and export references only. It does not establish factual truth, authorship, or legal outcome.")}</p>

        {expansionCopy.text(loading ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("Loading comparison data...")}</p> : null)}
        {expansionCopy.text(error ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text(error)}</p> : null)}

        {expansionCopy.text(!loading && !error && data ? (
          <div className="evidence-library-note-grid">
            {expansionCopy.text(renderGroup(ownedCopy, "Original record", data.original as Record<string, unknown> | null))}
            {expansionCopy.text(renderGroup(ownedCopy,
              "Reviewer preview",
              data.previewRepresentation as Record<string, unknown> | null
            ))}
            {expansionCopy.text(renderGroup(ownedCopy, "Report artifact", data.reportArtifact as Record<string, unknown> | null))}
            {expansionCopy.text(renderGroup(ownedCopy,
              "Verification package",
              data.verificationPackage as Record<string, unknown> | null,
              // The report and the package each record the trust decision as
              // it stood when that artifact was generated. Aligning the two is
              // the comparison this surface exists for; the alignment is by
              // field, structurally, so a snapshot re-serialised with its keys
              // in a different order does not read as a difference.
              trustDecisionCounterpart(data)
            ))}
            {expansionCopy.text(hasAnyMismatchFlag(data.mismatchFlags as Record<string, unknown> | null)
              ? renderGroup(ownedCopy,
                  "Mismatch flags",
                  data.mismatchFlags as Record<string, unknown> | null,
                )
              : null)}
          </div>
        ) : null)}
        </div>
      </details>
    </section>
  );
}
