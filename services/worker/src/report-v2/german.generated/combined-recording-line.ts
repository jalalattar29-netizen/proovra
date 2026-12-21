// GENERATED: source-bound German display literals; original record expressions stay unchanged.
/**
 * COMBINE (2026-10-29) — the one sentence every report surface prints for the
 * DERIVED combined review video. Pure (no storage, no database).
 */
import type { ReportCombinedRecording } from "../types.js";
/** The one line every report surface prints for it (clearly derived). */
export function combinedRecordingReportLine(c: ReportCombinedRecording, formatUtc: (iso: string) => string): string {
    const gapSeconds = Math.round(c.gapTotalMs / 1000);
    const gaps = c.gapCount === 0
        ? "keine L\u00FCcken" : `L\u00FCcken ${c.gapCount} (insgesamt ${gapSeconds} s${c.gapDurationUnknown ? " zuz\u00FCglich L\u00FCcken unbekannter Dauer" : ""})`;
    return [
        `Kombiniertes Pr\u00FCfvideo (abgeleitet, kein Original): SHA-256 ${c.derivedSha256 ?? "nicht aufgezeichnet"}`,
        `${c.sourceSegmentCount} Quellsegment${c.sourceSegmentCount === 1 ? "" : "s"}`,
        c.completeness,
        gaps,
        c.generatedAtUtc ? `erstellt ${formatUtc(c.generatedAtUtc)}` : null,
    ]
        .filter(Boolean)
        .join(", ");
}
