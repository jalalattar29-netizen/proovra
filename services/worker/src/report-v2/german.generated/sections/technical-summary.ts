// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {englishReportControlText,ownedReportText} from "../../owned-german-copy.js";
/**
 * "Capture Device & Camera Metadata" — a narrow ENRICHMENT appendix.
 *
 * This is NOT a generic media-metadata section. It deliberately does NOT
 * repeat anything already in the report: no evidence type / item count /
 * structure, no "Mixed", no files-analysed, no metadata-complete/partial,
 * no global resolution, no hashes, no EXIF GPS / location (the Executive Summary
 * owns location), and no network/IP.
 *
 * It shows only the genuinely-enriching device facts:
 *   * Capture Device — "Captured with" (device from EXIF), OS, device
 *     class, submission method, and (for non-camera/desktop uploads) a
 *     little browser/timezone context.
 *   * Camera Metadata — only when the file carried real EXIF: camera,
 *     original capture time, ISO, aperture, shutter/exposure, white
 *     balance, orientation.
 *
 * Smart-rendered: only meaningful rows; the whole block hides when empty;
 * desktop uploads (no EXIF) never show camera rows. Raw firmware build ids
 * are kept out of the PDF (they live in the verification package).
 * BYTE-NEUTRAL when vm.technicalSummary is null.
 */
import { ReportViewModel } from "../../types.js";
import { renderFieldGrid, renderPageSection } from "../ui.js";
import { formatDeviceTime } from "@proovra/shared";
import { captureMethodDisplayLabel, metadataRows } from "@proovra/shared-runtime/technical-metadata";
/** EXIF Original Capture Time is DEVICE time — never a server UTC timestamp.
 *  Formatted with offset when present, else marked "time zone unavailable"
 *  (never converted, never given an invented Z). */
function exifCaptureTimeRow(originalCaptureTime: string | null): {
    label: string;
    value: string | null;
} {
    const dt = formatDeviceTime(originalCaptureTime);
    if (!dt)
        return { label: "Urspr\u00FCngliche EXIF-Aufnahmezeit", value: originalCaptureTime };
    return {
        label: dt.note
            ? `Urspr\u00FCngliche EXIF-Aufnahmezeit \u2013 ${dt.note}` : "Urspr\u00FCngliche EXIF-Aufnahmezeit",
        value: dt.formatted,
    };
}
function orientationLabel(o: number | null): string | null {
    if (o == null)
        return null;
    // EXIF orientation 1..8 → portrait/landscape (reviewer-friendly).
    return o >= 5 ? "Hochformat" : "Querformat";
}
/** Orientation is only worth showing in the PDF when it is NOT the normal
 *  landscape default — i.e. when it carries information (portrait/rotated).
 *  The raw orientation value still lives in the verification package. */
function meaningfulOrientation(o: number | null): string | null {
    return englishReportControlText(orientationLabel(o)) === "Portrait" ? "Hochformat" : null;
}
/** White balance is only worth showing when it is NOT the camera default
 *  "Auto". The raw value still lives in the verification package. */
function meaningfulWhiteBalance(wb: string | null): string | null {
    if (!wb)
        return null;
    return wb.trim().toLowerCase() === "auto" ? null : wb;
}
const MOBILE_DEVICE_CLASSES = new Set(["MOBILE", "PHONE", "TABLET"]);
function isMobileClass(deviceClass: string | null | undefined): boolean {
    return (deviceClass != null && MOBILE_DEVICE_CLASSES.has(deviceClass.toUpperCase()));
}
type TechnicalSummaryBlocks = {
    /** Stacked titled field-card grids, or "" when there is no content. */
    groupsHtml: string;
    /** True only when a real capture-environment device group is present. */
    hasDeviceRows: boolean;
    /** True when any group (device/camera/exposure) rendered. */
    hasContent: boolean;
    /** Total media items analysed — drives the "representative EXIF" note. */
    mediaFilesTotal: number;
};
/** Build the Technical Summary field-card grids once, so BOTH the standalone
 *  page and the compact Technical-Appendix fallback share identical content
 *  and there is no duplicate markup. */
function buildTechnicalSummaryBlocks(vm: ReportViewModel): TechnicalSummaryBlocks {
    const empty: TechnicalSummaryBlocks = {
        groupsHtml: "",
        hasDeviceRows: false,
        hasContent: false,
        mediaFilesTotal: 1,
    };
    const ts = vm.technicalSummary;
    if (!ts)
        return empty;
    const ce = ts.captureEnvironment;
    const exif = ts.exif;
    const hasExif = Boolean(exif && exif.exifPresent);
    const camera = hasExif ? exif!.camera : null;
    // No camera EXIF → byte-neutral (device-only context lives as a compact
    // Capture Device mini in the Executive Summary for non-intake).
    if (!hasExif)
        return empty;
    // Show Browser when there is no EXIF camera (desktop) OR the upload came
    // from a mobile device-class (mobile browser / intake link) where the
    // browser is genuinely informative even alongside a camera.
    const showBrowser = ce ? !camera || isMobileClass(ce.deviceClass) : false;
    // ---- Capture Device ----
    // "Capture Device" prefers the EXIF camera (the physical capture device);
    // for desktop uploads with no EXIF it is omitted and the row set falls
    // back to the browser/OS context.
    // UC-PROV-005 — the OS / device / browser rows come from the UPLOADING
    // browser's User-Agent header and the timezone from the request body: they
    // describe the SUBMISSION environment, not the device that captured the
    // file. The EXIF camera is the file's own metadata and lives under its own
    // heading below.
    const deviceRows = ce
        ? metadataRows([
            {
                label: "Betriebssystem",
                value: ce.osName,
                display: [ce.osName, ce.osVersion].filter(Boolean).join(" ") || undefined,
            },
            { label: "Ger\u00E4t", value: ce.deviceClass, display: ce.deviceClass ? titleCase(ce.deviceClass) : undefined },
            // UC-0 — one acquisition row from the acquisition authority; the
            // environment's own uploadSource/captureMethod labels are legacy and
            // were inverted for the mobile and citizen routes.
            {
                label: "Eingereicht \u00FCber",
                value: ownedReportText(captureMethodDisplayLabel({ acquisitionMode: ce.acquisitionMode ?? null })),
            },
            ...(showBrowser
                ? [
                    {
                        label: "Browser",
                        value: ce.browserName,
                        display: [ce.browserName, ce.browserVersion].filter(Boolean).join(" ") || undefined,
                    },
                ]
                : []),
            { label: "Zeitzone (vom Upload-Browser gemeldet)", value: ce.timezone },
        ])
        : [];
    const deviceBlock = renderGroup("Einreichungsumgebung (hochladender Browser laut dessen User-Agent)", deviceRows);
    // ---- Camera + Exposure (only when the file carried real EXIF) ----
    let cameraBlock = "";
    let exposureBlock = "";
    if (hasExif) {
        // Split make/model ONLY when both are reliably available; otherwise the
        // combined "Camera" label is the single reliable device name.
        const make = exif!.cameraMake;
        const model = exif!.cameraModel;
        const cameraRows = make && model
            ? [
                { label: "Kamerahersteller", value: make },
                { label: "Kameramodell", value: model },
            ]
            : [{ label: "Kamera", value: exif!.camera }];
        cameraBlock = renderGroup("Kamera", metadataRows([
            ...cameraRows,
            { label: "Objektiv", value: exif!.lensModel },
            exifCaptureTimeRow(exif!.originalCaptureTime),
            { label: "Ausrichtung", value: meaningfulOrientation(exif!.orientation) },
        ]));
        exposureBlock = renderGroup("Offenlegung", metadataRows([
            { label: "ISO", value: exif!.iso },
            { label: "Blende", value: exif!.aperture },
            { label: "Verschluss / Belichtung", value: exif!.shutterSpeed ?? exif!.exposureTime },
            { label: "Wei\u00DFabgleich", value: meaningfulWhiteBalance(exif!.whiteBalance) },
        ]));
    }
    const groups = [deviceBlock, cameraBlock, exposureBlock].filter(Boolean);
    if (groups.length === 0)
        return empty;
    // Stacked titled field-card grids (each group is itself a two-column
    // field-card grid — same enterprise style as the Executive Summary). Cards
    // are break-inside:avoid and the grids flow cleanly across a page break,
    // so there is no clipped row, no half-split table, and no footer overlap.
    const grid = `<div class="technical-summary-groups">${groups.join("")}</div>`;
    return {
        groupsHtml: grid,
        hasDeviceRows: deviceRows.length > 0,
        hasContent: true,
        mediaFilesTotal: ts.mediaFilesTotal ?? 1,
    };
}
/**
 * Standalone Technical Summary page — rendered ONLY when there is genuine
 * capture-environment device context (web / mobile capture). Camera-only
 * content (e.g. intake with EXIF but no recorded capture environment) would be
 * a mostly-empty page, so it is deferred to a compact subsection inside the
 * Technical Appendix (renderTechnicalSummaryAppendixInner) instead — no
 * standalone whitespace page.
 */
/**
 * EXIF reviewer notes. INTAKE reports use the SHORTENED, enterprise-safe lines
 * rendered as a single compact note; Web/Mobile capture keep the original
 * (longer) muted paragraphs UNCHANGED. Meaning is preserved in both: the
 * "representative EXIF" transparency (multi-file only) + the submission/
 * preservation timestamp separation.
 */
function buildExifNotesHtml(mediaFilesTotal: number, isIntake: boolean): string {
    if (isIntake) {
        const lines = [
            mediaFilesTotal > 1
                ? "Repr\u00E4sentative EXIF-Daten dargestellt. Vollst\u00E4ndige EXIF-Daten pro Datei sind im Verifizierungspaket verf\u00FCgbar." : "",
            "EXIF-Zeitstempel stammen aus der Mediendatei und sind unabh\u00E4ngig von PROOVRAs Einreichungs- und Aufbewahrungszeitpunkten.",
        ].filter(Boolean);
        return `<div class="technical-summary-exif-note">${lines
            .map((l) => `<span>${l}</span>`)
            .join("")}</div>`;
    }
    const representativeNote = mediaFilesTotal > 1
        ? `<p class="muted-note">Repr\u00E4sentative EXIF-Daten dargestellt (prim\u00E4res Medienelement). EXIF-Daten pro Datei f\u00FCr alle ${mediaFilesTotal} Medienelemente stehen im Verifizierungspaket (technical-metadata/exif-details.json).</p>` : "";
    const captureTimeNote = "<p class=\"muted-note\">Kamerametadaten werden vom Erfassungsger\u00E4t in die Datei eingebettet. Die urspr\u00FCngliche EXIF-Aufnahmezeit wird aus der Datei gelesen und unterscheidet sich von PROOVRAs Einreichungs- und Aufbewahrungszeitpunkten.</p>";
    return `${representativeNote}${captureTimeNote}`;
}
export function renderTechnicalSummarySection(vm: ReportViewModel): string {
    const b = buildTechnicalSummaryBlocks(vm);
    if (!b.hasContent || !b.hasDeviceRows)
        return "";
    const isIntake = vm.meta?.acquisition?.isIntake === true;
    return renderPageSection("Technische \u00DCbersicht", `
      <p class="section-intro">Ger\u00E4te- und Kamerakontext des erfassten Materials. Erg\u00E4nzende Informationen f\u00FCr Pr\u00FCfende; sie \u00E4ndern das Integrit\u00E4tsergebnis nicht. Ein erfasster Standort wird in der Zusammenfassung gezeigt.</p>
      ${buildExifNotesHtml(b.mediaFilesTotal, isIntake)}
      ${b.groupsHtml}
    `, { className: "technical-summary-section" });
}
/**
 * Compact camera/EXIF block for the Technical Appendix — returns "" unless
 * there is camera content that did NOT justify a standalone page (no device
 * context; the intake camera-only case). The EXIF note sits directly above the
 * Camera/Exposure cards (kept close, visually subtle). Returns just the inner
 * HTML; the appendix wraps it in a section.
 */
export function renderTechnicalSummaryAppendixInner(vm: ReportViewModel): string {
    const b = buildTechnicalSummaryBlocks(vm);
    if (!b.hasContent || b.hasDeviceRows)
        return "";
    const isIntake = vm.meta?.acquisition?.isIntake === true;
    return `${buildExifNotesHtml(b.mediaFilesTotal, isIntake)}${b.groupsHtml}`;
}
/** Render one titled two-column field-card grid, or "" when it has no
 *  meaningful rows (renderFieldGrid drops null/empty/N/A/UNKNOWN values). */
function renderGroup(title: string, rows: Array<{
    label: string;
    value: string;
}>): string {
    return renderFieldGrid(rows, { title, className: "technical-summary-group" });
}
function titleCase(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}
