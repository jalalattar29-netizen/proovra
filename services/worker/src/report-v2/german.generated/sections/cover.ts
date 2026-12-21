// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {englishReportControlText,ownedReportStructureLabel,ownedReportText} from "../../owned-german-copy.js";
// D:\digital-witness\services\worker\src\report-v2\sections\cover.ts
import { reportAssetDataUrl } from "../../asset-data-url.js";
import type { ReportViewModel } from "../../types.js";
import { escapeHtml, safe } from "../formatters.js";
import { renderInlineQrBlock } from "../ui.js";
import { VERIFICATION_LIMITATION, formatTimestampForReportUtc, resolveEvidenceAcquisition } from "@proovra/shared";
import { buildSignalCards } from "../signal-cards.js";
const coverHeaderLockupUrl = reportAssetDataUrl("report-header.png");
function titleCaseEvidenceType(value: string): string {
    if (!value.trim())
        return "Digitaler Beweismitteldatensatz";
    return value
        .replace(/\bMedia\b/g, "media")
        .replace(/\bEvidence\b/g, "evidence")
        .replace(/\bPackage\b/g, "package")
        .replace(/\bRecord\b/g, "record");
}
function buildCoverSubtitle(vm: ReportViewModel): string {
    const summary = vm.contentSummary;
    const kinds = [
        summary.videoCount > 0 ? "Video" : null,
        summary.imageCount > 0 ? "Bild" : null,
        summary.pdfCount > 0 ? "PDF" : null,
        summary.audioCount > 0 ? "Audio" : null,
        summary.textCount > 0 ? "Text" : null,
        summary.otherCount > 0 ? "Sonstiges" : null,
    ].filter(Boolean) as string[];
    const structure = summary.itemCount > 1 ? "Mehrteiliges Beweismittelpaket" : "Einzelnes Beweismittel";
    const itemLabel = `Elemente: ${summary.itemCount}${summary.itemCount === 1 ? "" : ""}`;
    const kindLabel = kinds.length > 0 ? kinds.join(", ") : "Digitale Beweismittel";
    const sizeLabel = summary.totalSizeDisplay || vm.meta.fileSizeLabel || "Gr\u00F6\u00DFe nicht erfasst";
    return `${structure} • ${itemLabel} • ${kindLabel} • ${sizeLabel}`;
}
function renderDecisionIndicator(params: {
    label: string;
    value: string;
    tone: "success" | "warning" | "danger" | "neutral";
    mark: string;
}): string {
    // The compact value is THE canonical layer/state label (getTrustLayerStateLabel),
    // passed in by the caller: only the PASSED state of a layer reads as verified or anchored.
    const compactValue = params.value;
    return `
    <div class="cover-decision-indicator tone-${params.tone}">
      <div class="cover-decision-line">
        <span class="cover-decision-mark">
          ${escapeHtml(params.mark)}
        </span>
        <span class="cover-decision-label">
          ${escapeHtml(params.label)}
        </span>
      </div>

      <div class="cover-decision-value">
        ${escapeHtml(compactValue)}
      </div>
    </div>
  `;
}
function renderCoverEvidenceVisual(vm: ReportViewModel): string {
    const hero = vm.presentation.buckets.heroItem;
    if (!hero) {
        return "\n      <div class=\"cover-evidence-visual cover-evidence-placeholder\">\n        <div class=\"cover-evidence-placeholder-kind\">EVIDENCE</div>\n        <div class=\"cover-evidence-placeholder-note\">\n          Beweismittel durch aufbewahrte Metadaten und technische Referenzen dargestellt.\n        </div>\n      </div>\n    ";
    }
    const asset = hero.asset;
    const fileName = safe(asset.originalFileName || asset.label, "Unbenanntes Beweismittelelement");
    if (asset.previewDataUrl) {
        return `
      <div class="cover-evidence-visual">
        <img src="${asset.previewDataUrl}" alt="${escapeHtml(fileName)}" />
      </div>
    `;
    }
    return `
    <div class="cover-evidence-visual cover-evidence-placeholder">
      <div class="cover-evidence-placeholder-kind">${escapeHtml(hero.previewRenderKind.toUpperCase())}</div>
      <div class="cover-evidence-placeholder-note">
        Beweismittel durch aufbewahrte Metadaten und technische Referenzen dargestellt.
      </div>
    </div>
  `;
}
export function renderCoverSection(vm: ReportViewModel): string {
    // The cover states the evidence's own verification layers (the first five
    // of the eight signal cards) — never an overall verdict, confidence or score.
    // Its tone follows core integrity: a failed signal is danger.
    const cards = buildSignalCards(vm);
    const core = cards.find((c) => c.key === "core_integrity");
    const presentationTone = cards.some((c) => c.tone === "danger")
        ? "danger"
        : englishReportControlText(core?.status) === "Verified"
            ? "success"
            : "warning";
    const integrityBadgeClass = presentationTone === "success"
        ? "badge-success"
        : presentationTone === "danger"
            ? "badge-danger"
            : "badge-warning";
    const integrityBadgeText = englishReportControlText(core?.status) === "Verified" ? "Erfasste Integrit\u00E4t verifiziert" : `Kernintegrit\u00E4t ${(core?.status ?? "Nicht verf\u00FCgbar").toLowerCase()}`;
    const primaryItemCount = vm.contentItems.filter((item) => item.artifactRole === "primary_evidence").length;
    const primaryHash = vm.primaryContentItem?.sha256 ||
        vm.technicalAppendix.fileSha256 || "Nicht erfasst";
    const evidenceType = titleCaseEvidenceType(vm.meta.publicEvidenceTypeLabel || "Digitaler Beweismitteldatensatz");
    const leadItemLabel = safe(vm.primaryContentItem?.originalFileName || vm.primaryContentItem?.label, "Kein f\u00FChrendes Element bestimmt");
    const leadItemDisplayLabel = primaryItemCount > 1
        ? `Prim\u00E4rer Beweismittelsatz (${primaryItemCount} Elemente)` : leadItemLabel;
    const reportMode = vm.presentationMode === "simple"
        ? "Kompakter Pr\u00FCfbericht" : vm.presentationMode === "medium"
        ? "Ausgewogener Pr\u00FCfbericht" : "Vollst\u00E4ndiger forensischer Bericht";
    const verifyUrl = vm.verifyUrl.trim();
    // Storage verification details belong to the Technical Appendix, not the QR panel.
    // CANONICAL VERIFICATION IDENTITY (owner decision 2026-10-14) — every
    // report prints the record's permanent verification link and QR code. The
    // only exception is a page withdrawn at issuance for a legal, privacy or
    // security reason, and the report says exactly that.
    const verificationBlock = vm.publicVerificationPublished === false
        ? "\n    <div class=\"cover-verify-texts\" data-public-verification=\"withdrawn\">\n      <div class=\"cover-verify-title\">\u00D6ffentliche Verifizierung</div>\n      <div class=\"cover-verify-hint\">Verifizierungsseite zur\u00FCckgezogen</div>\n      <div class=\"cover-verify-hint\">Die Verifizierungsseite dieses Datensatzes war bei Ausstellung des Berichts aufgrund einer rechtlichen, datenschutzbezogenen oder sicherheitsbezogenen Ma\u00DFnahme zur\u00FCckgezogen. Daher wird kein Verifizierungslink gedruckt.</div>\n    </div>\n  " : `
    <div class="cover-verify-qr-wrap">
      ${vm.qr.publicDataUrl
        ? renderInlineQrBlock(vm.qr.publicDataUrl, vm.qr.publicLabel)
        : "<div class=\"cover-verify-placeholder\">QR-Code nicht verf\u00FCgbar</div>"}
    </div>
    <div class="cover-verify-texts">
      <div class="cover-verify-title">\u00D6ffentliche Verifizierung</div>
      <div class="cover-verify-hint">Scannen Sie den Code, um die Verifizierungsseite dieses Datensatzes zu \u00F6ffnen. Keine Anmeldung erforderlich.</div>
      <a
        class="cover-verify-url"
        href="${escapeHtml(verifyUrl)}"
        target="_blank"
        rel="noopener noreferrer"
      >${escapeHtml(verifyUrl)}</a>
    </div>
  `;
    return `
    <section class="report-cover report-cover-premium cover-tone-${presentationTone}">
      <div class="cover-certificate-card cover-tone-${presentationTone}">
        <div class="cover-certificate-top">
          <img
            class="cover-header-lockup"
            src="${escapeHtml(coverHeaderLockupUrl)}"
            alt="PROOVRA \u2014 Integrity in Every Evidence"
          />

          <div class="cover-top-badge badge ${integrityBadgeClass}">
            ${escapeHtml(integrityBadgeText)}
          </div>
        </div>

        <div class="cover-certificate-body cover-premium-body">
          <div class="cover-decision-hero">
            <div class="cover-eyebrow">Entscheidungs\u00FCbersicht</div>

            <h1 class="cover-certificate-title">
              Verifizierungsdatensatz f\u00FCr digitale Beweismittel
            </h1>

            <div class="cover-certificate-subtitle">
              ${escapeHtml(buildCoverSubtitle(vm))}
            </div>

            <div class="cover-status-stamp ${integrityBadgeClass}">
              <span>${presentationTone === "success" ? "✓" : "!"}</span>
              <strong>${escapeHtml(integrityBadgeText)}</strong>
            </div>
          </div>

          <div class="cover-decision-grid cover-trust-signal-grid">
            ${cards
        .slice(0, 5)
        .map((c) => renderDecisionIndicator({ label: c.label, value: c.status, tone: c.tone, mark: c.mark }))
        .join("")}
          </div>
                    <div class="cover-main-grid">
            <div class="cover-evidence-panel">
              ${renderCoverEvidenceVisual(vm)}

              <div class="cover-evidence-meta">
                <div class="cover-panel-title">Beweismittelmomentaufnahme</div>

                <div class="cover-snapshot-grid">
                  <div>
                    <div class="cover-meta-label">Beweismitteltyp</div>
                    <div class="cover-meta-value">${escapeHtml(evidenceType)}</div>
                  </div>
                  <div>
                    <div class="cover-meta-label">Struktur</div>
                    <div class="cover-meta-value">${escapeHtml(ownedReportStructureLabel(vm.structureLabel))}</div>
                  </div>
                  <div>
                    <div class="cover-meta-label">Anzahl der Elemente</div>
                    <div class="cover-meta-value">${escapeHtml(String(vm.contentSummary.itemCount))}</div>
                  </div>
                  <div>
<div class="cover-meta-label">${primaryItemCount > 1 ? "Prim\u00E4rer Beweismittelsatz" : "F\u00FChrendes Element"}</div>
<div class="cover-meta-value">${escapeHtml(leadItemDisplayLabel)}</div>
                  </div>
                </div>
              </div>
            </div>

            <div class="cover-verify-box cover-verify-box-premium">
              ${verificationBlock}
            </div>
          </div>

          <div class="cover-meta-grid">
            <div class="cover-meta-card">
              <div class="cover-meta-label">Verifizierungsreferenz</div>
              <div class="cover-meta-value">${escapeHtml(vm.evidenceReference)}</div>
            </div>

            <div class="cover-meta-card">
              <div class="cover-meta-label">Erstellt (UTC)</div>
              <div class="cover-meta-value">${escapeHtml(formatTimestampForReportUtc(vm.generatedAtUtc))}</div>
            </div>

            <div class="cover-meta-card">
              <div class="cover-meta-label">Berichtsmodus</div>
              <div class="cover-meta-value">${escapeHtml(reportMode)}</div>
            </div>

            <div class="cover-meta-card">
              <div class="cover-meta-label">Verifizierungsstatus</div>
              <div class="cover-meta-value">${escapeHtml(vm.verificationStatusLabel)}</div>
            </div>

            <div class="cover-meta-card">
              <div class="cover-meta-label">Beweismittelstatus bei Berichtserstellung</div>
              <div class="cover-meta-value">${escapeHtml(vm.recordStatusLabel)}</div>
            </div>

            <div class="cover-meta-card cover-meta-card-wide">
<div class="cover-meta-label">${
    // Wire contract D — digest semantics follow the STORED parts.
    vm.technicalPartCount > 1
        ? vm.primaryContentItem?.userItemKind === "recording" &&
            (vm.primaryContentItem.technicalParts?.length ?? 0) > 1
            ? "SHA-256 des ersten Aufzeichnungsteils (segmentierte Aufzeichnung \u2013 Einzelteil-Hashes folgen)" : "SHA-256 des f\u00FChrenden Elements (mehrteiliges Paket \u2013 Einzelteil-Hashes folgen)"
        : "SHA-256 der Originaldatei"}</div>
              <div class="cover-meta-value cover-meta-value-code cover-primary-hash">
                ${escapeHtml(primaryHash)}
              </div>
            </div>
          </div>

<div class="cover-boundary-note cover-boundary-inline">
  <div class="cover-boundary-title">Aussagegrenze des Berichts.</div>
  <div class="cover-boundary-followup">${escapeHtml(ownedReportText(VERIFICATION_LIMITATION))}</div>
  <div class="cover-boundary-followup" data-acquisition-boundary>${escapeHtml(ownedReportText(resolveEvidenceAcquisition({ acquisitionMode: vm.meta.acquisitionMode ?? null }).boundary))}</div>
</div>
      </div>
    </section>
  `;
}
