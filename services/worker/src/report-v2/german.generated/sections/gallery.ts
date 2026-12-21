// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {englishReportControlText} from "../../owned-german-copy.js";
import { PresentationEvidenceItem, ReportEvidenceAsset, ReportViewModel } from "../../types.js";
import { escapeHtml, safe } from "../formatters.js";
import { renderCallout, renderPageSection } from "../ui.js";
import { formatTimestampForReportUtc } from "@proovra/shared";
import { combinedRecordingReportLine } from "../combined-recording-line.js";
function buildAssetName(asset: ReportEvidenceAsset): string {
    return (safe(asset.originalFileName, "") ||
        safe(asset.label, "Unbenanntes Beweismittelelement"));
}
/**
 * Wire contract D (2026-10-29) — ONE continuous screen recording is ONE card.
 * Its stored parts are TECHNICAL: listed with their own SHA-256 (in the card
 * when few, otherwise in a register that follows the gallery). Nothing about
 * the parts is re-hashed or reordered.
 */
const INLINE_TECHNICAL_PART_LIMIT = 3;
function isRecording(asset: ReportEvidenceAsset): boolean {
    return asset.userItemKind === "recording";
}
function recordingTechnicalParts(asset: ReportEvidenceAsset) {
    return isRecording(asset) && Array.isArray(asset.technicalParts)
        ? asset.technicalParts
        : [];
}
function technicalPartsSummary(asset: ReportEvidenceAsset): string {
    const n = recordingTechnicalParts(asset).length;
    return `${n} technischer Teil${n === 1 ? "" : "s"}`;
}
/** The card's digest row: a single-file recording's own file; never a part posing as the whole. */
function itemDigestValue(asset: ReportEvidenceAsset): string {
    const parts = recordingTechnicalParts(asset);
    if (parts.length > 1) {
        return parts.length <= INLINE_TECHNICAL_PART_LIMIT
            ? `Gespeichert als ${technicalPartsSummary(asset)} (Hashwerte unten)` : `Gespeichert als ${technicalPartsSummary(asset)} (siehe Technische Teile der Bildschirmaufzeichnung)`;
    }
    return asset.sha256 ?? "Nicht erfasst";
}
function renderInlineTechnicalParts(asset: ReportEvidenceAsset): string {
    const parts = recordingTechnicalParts(asset);
    if (parts.length <= 1 || parts.length > INLINE_TECHNICAL_PART_LIMIT)
        return "";
    return parts
        .map((part) => renderGalleryMetaRow(`Technischer Teil ${part.partIndex + 1}: SHA-256`, part.sha256 ?? "Nicht erfasst"))
        .join("");
}
function mediaKindLabel(item: PresentationEvidenceItem): string {
    if (isRecording(item.asset))
        return "Bildschirmaufzeichnung";
    switch (item.previewRenderKind) {
        case "video":
            return "Videobeweismittel";
        case "audio":
            return "Audiobeweismittel";
        case "document":
            return "Dokumentbeweismittel";
        case "text":
            return "Textbeweismittel";
        case "image":
            return "Bildbeweismittel";
        default:
            return "Beweismittelelement";
    }
}
function renderMediaOverlay(item: PresentationEvidenceItem): string {
    if (item.previewRenderKind === "video") {
        return "\n      <div class=\"gallery-media-overlay\" aria-hidden=\"true\">\n        <div class=\"gallery-play-icon\"></div>\n        <div class=\"gallery-media-badge\">Video</div>\n      </div>\n    ";
    }
    if (item.previewRenderKind === "audio") {
        return "\n      <div class=\"gallery-media-overlay\" aria-hidden=\"true\">\n        <div class=\"gallery-audio-icon\">\n          <span></span><span></span><span></span><span></span><span></span>\n        </div>\n        <div class=\"gallery-media-badge\">Audio</div>\n      </div>\n    ";
    }
    if (item.previewRenderKind === "document" || item.previewRenderKind === "text") {
        return `
      <div class="gallery-media-overlay" aria-hidden="true">
        <div class="gallery-document-icon">
          <span class="gallery-document-fold"></span>
          <span class="gallery-document-line"></span>
          <span class="gallery-document-line"></span>
          <span class="gallery-document-line short"></span>
        </div>
        <div class="gallery-media-badge">${item.previewRenderKind === "text" ? "Text" : "Dokument"}</div>
      </div>
    `;
    }
    return "";
}
function renderGalleryMetaRow(label: string, value: string): string {
    const isHash = englishReportControlText(label) === "SHA-256" ||
        englishReportControlText(label) === "Lead Item SHA-256" ||
        englishReportControlText(label) === "Item SHA-256" ||
        /^Technical part d+ SHA-256$/.test(englishReportControlText(label));
    return `
    <div class="gallery-meta-row${isHash ? " gallery-meta-row-sha" : ""}">
      <div class="gallery-meta-label">${escapeHtml(label)}</div>
      <div class="gallery-meta-value${isHash ? " gallery-sha-value" : ""}">
        ${escapeHtml(value)}
      </div>
    </div>
  `;
}
function renderDuplicateDigestBadge(item: PresentationEvidenceItem): string {
    const duplicate = item.asset.duplicateDigest;
    if (!duplicate)
        return "";
    return `
    <div class="gallery-duplicate-badge">
      Hash-Gruppe ${escapeHtml(duplicate.groupId)}
    </div>
  `;
}
function renderPreviewMedia(item: PresentationEvidenceItem, opts?: {
    emphasis?: boolean;
}): string {
    const asset = item.asset;
    const fileName = buildAssetName(asset);
    const emphasisClass = opts?.emphasis ? " gallery-thumb-emphasis" : "";
    const overlay = renderMediaOverlay(item);
    if (asset.previewDataUrl) {
        return `
      <div class="gallery-thumb${emphasisClass} gallery-thumb-kind-${escapeHtml(item.previewRenderKind)}">
        <img src="${asset.previewDataUrl}" alt="${escapeHtml(fileName)}" />
        ${overlay}
      </div>
    `;
    }
    if (item.previewRenderKind === "text" && asset.previewTextExcerpt) {
        return `
      <div class="gallery-thumb gallery-thumb-text${emphasisClass} gallery-thumb-kind-text">
        <div class="gallery-thumb-text-inner">
          <div class="gallery-thumb-text-title">Erfasster Textauszug</div>
          <div class="gallery-thumb-text-body">${escapeHtml(asset.previewTextExcerpt)}</div>
        </div>
        ${overlay}
      </div>
    `;
    }
    return `
    <div class="gallery-thumb${emphasisClass} gallery-thumb-kind-${escapeHtml(item.previewRenderKind)}">
      <div class="gallery-thumb-placeholder">
        <div class="gallery-thumb-placeholder-title">${escapeHtml(mediaKindLabel(item))}</div>
        <div class="gallery-thumb-placeholder-note">
          Aufbewahrter Originalinhalt wird durch erfasste Metadaten, Hashreferenzen und den Verifizierungsablauf dargestellt.
        </div>
      </div>
      ${overlay}
    </div>
  `;
}
function reviewerRoleLabel(asset: ReportEvidenceAsset): string {
    if (asset.artifactRole === "primary_evidence")
        return "Hauptbeweismittel";
    if (asset.artifactRole === "supporting_evidence")
        return "Erg\u00E4nzend";
    return "Kontext";
}
function reviewerMappingLabel(asset: ReportEvidenceAsset): string {
    if (isRecording(asset))
        return "Bildschirmaufnahme";
    return (safe(asset.checklistStepLabel, "") ||
        safe(asset.reviewerRepresentationLabel, "") || "Nicht zugeordnet / erg\u00E4nzend");
}
/** Contract A — exactly which audio tracks were recorded, as the manifest stated. */
function renderRecordingAudioRow(asset: ReportEvidenceAsset, vm: ReportViewModel): string {
    // B4-F-206 (free audit 0ea0) — any other video states a client-reported absence of audio.
    const audio = isRecording(asset)
        ? vm.continuousRecording?.audioStatement
        : (asset.audioNotRecordedStatement ?? null);
    const combined = isRecording(asset) && vm.combinedRecording
        ? renderGalleryMetaRow("Abgeleitete Kopie", combinedRecordingReportLine(vm.combinedRecording, formatTimestampForReportUtc))
        : "";
    return (audio ? renderGalleryMetaRow("Audio", audio) : "") + combined;
}
function renderSupportingCard(item: PresentationEvidenceItem, vm: ReportViewModel): string {
    const asset = item.asset;
    const fileName = buildAssetName(asset);
    const duplicate = asset.duplicateDigest;
    return `
    <article class="gallery-card${duplicate ? " gallery-card-duplicate" : ""}">
        <div class="gallery-card-header">
        <div class="gallery-card-file-name">${escapeHtml(fileName)}</div>
<div class="gallery-card-role">
  ${escapeHtml(reviewerRoleLabel(asset))} · ${escapeHtml(reviewerMappingLabel(asset))}
</div>
      </div>

      ${renderPreviewMedia(item)}

<div class="gallery-card-meta gallery-card-meta-compact">
  ${renderGalleryMetaRow("Rolle", reviewerRoleLabel(asset))}
  ${renderGalleryMetaRow("Zuordnung", reviewerMappingLabel(asset))}
  ${renderGalleryMetaRow("Typ", mediaKindLabel(item))}
  ${renderGalleryMetaRow("Format", safe(asset.mimeType, "N/A"))}
  ${renderGalleryMetaRow("Gr\u00F6\u00DFe", safe(asset.displaySizeLabel, "N/A"))}
  ${renderGalleryMetaRow("SHA-256 des Elements", itemDigestValue(asset))}
  ${renderRecordingAudioRow(asset, vm)}
  ${renderInlineTechnicalParts(asset)}
  ${renderDuplicateDigestBadge(item)}
</div>
          </article>
  `;
}
function renderMetadataOnlyCard(item: PresentationEvidenceItem): string {
    const asset = item.asset;
    const fileName = buildAssetName(asset);
    return `
    <article class="gallery-secondary-item">
      <div class="gallery-secondary-name">${escapeHtml(fileName)}</div>
      <div class="gallery-secondary-grid">
        <div class="gallery-meta-label">Darstellung</div>
        <div class="gallery-meta-value">Im PDF nur Metadaten</div>

        <div class="gallery-meta-label">Typ</div>
        <div class="gallery-meta-value">${escapeHtml(mediaKindLabel(item))}</div>

        <div class="gallery-meta-label">Format</div>
        <div class="gallery-meta-value">${escapeHtml(safe(asset.mimeType, "N/A"))}</div>

        <div class="gallery-meta-label">Gr\u00F6\u00DFe</div>
        <div class="gallery-meta-value">${escapeHtml(safe(asset.displaySizeLabel, "N/A"))}</div>

        <div class="gallery-meta-label">SHA-256 des Elements</div>
        <div class="gallery-meta-value gallery-sha-value">${escapeHtml(itemDigestValue(asset))}</div>
      </div>
      ${renderInlineTechnicalParts(asset)}
      ${renderDuplicateDigestBadge(item)}
    </article>
  `;
}
function chunkItems<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size));
    }
    return chunks;
}
function buildDuplicateDigestGroups(vm: ReportViewModel): Array<{
    groupId: string;
    sha256: string;
    fileNames: string[];
}> {
    const groups = new Map<string, {
        groupId: string;
        sha256: string;
        fileNames: string[];
    }>();
    for (const item of vm.contentItems) {
        const duplicate = item.duplicateDigest;
        const sha256 = safe(item.sha256, "");
        if (!duplicate || !sha256 || sha256 === "N/A")
            continue;
        if (!groups.has(duplicate.groupId)) {
            groups.set(duplicate.groupId, {
                groupId: duplicate.groupId,
                sha256,
                fileNames: [],
            });
        }
        groups.get(duplicate.groupId)!.fileNames.push(safe(item.originalFileName || item.label, "Unbenanntes Beweismittelelement"));
    }
    return Array.from(groups.values());
}
function renderDuplicateDigestRegister(vm: ReportViewModel): string {
    const groups = buildDuplicateDigestGroups(vm);
    if (groups.length === 0)
        return "";
    return renderPageSection("Verzeichnis doppelter Hashwerte", `
      <div class="duplicate-digest-register-page">
        ${renderCallout({
        title: "Verzeichnis gleicher Inhalts-Hashwerte",
        body: "Dieses Verzeichnis listet Beweismittelelemente mit demselben SHA-256-Inhalts-Hash auf. \u00DCbereinstimmende Hashwerte zeigen identischen aufbewahrten Dateiinhalt an. Unterschiedliche Dateinamen, Rollen, Upload-Positionen oder Paketreferenzen k\u00F6nnen weiterhin relevant sein und bleiben deshalb als getrennte Beweismittelelemente erhalten.",
        tone: "neutral",
    })}

        <div class="duplicate-digest-register-list">
          ${groups
        .map((group) => `
                <article class="duplicate-digest-group-card">
                  <div class="duplicate-digest-group-line">
                    <div class="duplicate-digest-group-id">${escapeHtml(group.groupId)}</div>
                    <div class="duplicate-digest-group-count">
                      ${escapeHtml(String(group.fileNames.length))} \u00FCbereinstimmende Elemente
                    </div>
                  </div>

                  <div class="duplicate-digest-sha-value">${escapeHtml(group.sha256)}</div>

                  <div class="duplicate-digest-file-list-text">
                    ${escapeHtml(group.fileNames.join(", "))}
                  </div>
                </article>
                              `)
        .join("")}
        </div>
      </div>
    `, {
        pageBreakBefore: true,
        className: "duplicate-digest-register-section",
    });
}
function renderRecordingTechnicalPartsRegister(vm: ReportViewModel): string {
    const recordings = vm.contentItems.filter((asset) => recordingTechnicalParts(asset).length > INLINE_TECHNICAL_PART_LIMIT);
    if (recordings.length === 0)
        return "";
    return renderPageSection("Technische Teile der Bildschirmaufzeichnung", `
      <div class="duplicate-digest-register-page">
        ${renderCallout({
        title: "Eine Aufzeichnung, in technischen Teilen gespeichert",
        body: "Die Bildschirmaufzeichnung ist ein Beweismittelelement. Sie wurde als die unten aufgef\u00FChrten geordneten Teile aufbewahrt, jeder mit eigenem SHA-256-Wert. Gemeinsam bilden sie das Original. Der Erfassungsdatensatz der Aufzeichnung steht im technischen Anhang.",
        tone: "neutral",
    })}
        <div class="gallery-secondary-list">
          ${recordings
        .flatMap((asset) => recordingTechnicalParts(asset).map((part) => `
                  <article class="gallery-secondary-item">
                    <div class="gallery-secondary-name">${escapeHtml(`Technischer Teil ${part.partIndex + 1}`)}</div>
                    <div class="gallery-secondary-grid">
                      <div class="gallery-meta-label">Format</div>
                      <div class="gallery-meta-value">${escapeHtml(safe(part.mimeType, "N/A"))}</div>
                      <div class="gallery-meta-label">Gr\u00F6\u00DFe</div>
                      <div class="gallery-meta-value">${escapeHtml(safe(part.displaySizeLabel, "N/A"))}</div>
                      <div class="gallery-meta-label">SHA-256</div>
                      <div class="gallery-meta-value gallery-sha-value">${escapeHtml(part.sha256 ?? "Nicht erfasst")}</div>
                    </div>
                  </article>
                `))
        .join("")}
        </div>
      </div>
    `, {
        pageBreakBefore: true,
        className: "recording-technical-parts-section",
    });
}
export function renderGallerySection(vm: ReportViewModel): string {
    const { buckets } = vm.presentation;
    const previewItems = [
        ...buckets.primaryPreviewItems,
        ...buckets.supportingPreviewItems,
    ];
    const previewItemIds = new Set(previewItems.map((item) => item.asset.id));
    const metadataOnlyItems = buckets.metadataOnlyItems.filter((item) => !previewItemIds.has(item.asset.id));
    if (previewItems.length === 0 && metadataOnlyItems.length === 0) {
        return "";
    }
    const pages: string[] = [];
    const previewChunks = chunkItems(previewItems, 4);
    previewChunks.forEach((chunk, index) => {
        pages.push(renderPageSection(previewChunks.length > 1
            ? `Beweismittelgalerie ${index + 1}/${previewChunks.length}` : "Beweismittelgalerie", `
          ${index === 0
            ? renderCallout({
                title: "Einheitliche Beweismittelgalerie",
                body: "Prim\u00E4re, unterst\u00FCtzende und Kontextelemente werden gemeinsam zur effizienten Pr\u00FCfung dargestellt. Rollen- und Pr\u00FCflistenzuordnungen kennzeichnen den Pr\u00FCfzweck jedes Elements. Ma\u00DFgeblich bleiben aufbewahrte Originale, Hashwerte, Beweismittelkette, Zeitstempel und Verifizierungsmaterialien.",
                tone: "neutral",
            })
            : ""}

          <div class="gallery-support-grid support-grid">
            ${chunk.map((item) => renderSupportingCard(item, vm)).join("")}
          </div>
        `, {
            pageBreakBefore: true,
            className: "evidence-presentation-section evidence-gallery-section unified-evidence-gallery-section",
        }));
    });
    const metadataChunks = chunkItems(metadataOnlyItems, 6);
    metadataChunks.forEach((chunk, index) => {
        pages.push(renderPageSection(metadataChunks.length > 1
            ? `Beweismittel nur mit Referenz ${index + 1}/${metadataChunks.length}` : "Beweismittel nur mit Referenz", `
          ${index === 0
            ? renderCallout({
                title: "Beweismittel nur mit Referenz",
                body: "Diese Elemente geh\u00F6ren zum aufbewahrten Paket, enthalten aber keine direkte PDF-Vorschau. Ihre Identit\u00E4t, ihr Format, ihre Rolle, ihre Zuordnung und ihre Hashreferenzen bleiben der Vollst\u00E4ndigkeit halber erhalten.",
                tone: "neutral",
            })
            : ""}

          <div class="gallery-secondary-list">
            ${chunk.map(renderMetadataOnlyCard).join("")}
          </div>
        `, {
            pageBreakBefore: true,
            className: "evidence-presentation-section evidence-gallery-section",
        }));
    });
    const technicalPartsRegister = renderRecordingTechnicalPartsRegister(vm);
    if (technicalPartsRegister) {
        pages.push(technicalPartsRegister);
    }
    const duplicateRegister = renderDuplicateDigestRegister(vm);
    if (duplicateRegister) {
        pages.push(duplicateRegister);
    }
    return pages.join("");
}
