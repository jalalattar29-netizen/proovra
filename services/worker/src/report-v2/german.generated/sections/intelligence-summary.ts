// GENERATED: source-bound German display literals; original record expressions stay unchanged.
/**
 * PROOVRA Phase 3B — Report section: Intelligence summary.
 *
 * Bounded module that renders document + transcript + confidence
 * + correction + provider summaries inside the evidence report.
 * Provenance-only — never raw OCR / transcript / entity text.
 *
 * Phase 4A Final Closure — `renderIntelligenceSummarySection` is now
 * invoked from `services/worker/src/report-v2/render-html.ts:33`
 * whenever `ReportViewModel.intelligenceSummary` is non-null. The
 * `trustReferences` block is populated by the worker job processor
 * at `services/worker/src/processor.ts` (provisional + finalized
 * report paths) via `buildTrustReferencesForReport({ prisma, teamId })`,
 * which is failure-safe and returns `undefined` for team-less
 * evidence — in which case the section is skipped and the report
 * renders byte-identical to the pre-Phase-4A output.
 */
import { escapeHtml } from "../formatters.js";
import { renderCallout, renderPageSection } from "../ui.js";
export type IntelligenceSummarySection = {
    document: {
        totalRecords: number;
        perKind: ReadonlyArray<{
            kind: string;
            count: number;
        }>;
        perProvider: ReadonlyArray<{
            provider: string;
            count: number;
        }>;
        perConfidence: ReadonlyArray<{
            band: string;
            count: number;
        }>;
        correctionCount: number;
    } | null;
    transcript: {
        totalSegments: number;
        totalSpeakers: number;
        totalDurationMs: number;
        perProvider: ReadonlyArray<{
            provider: string;
            count: number;
        }>;
        correctionCount: number;
    } | null;
    confidence: {
        perBand: ReadonlyArray<{
            band: string;
            count: number;
        }>;
        reviewedCount: number;
        acceptedCount: number;
        rejectedCount: number;
        correctedCount: number;
    } | null;
    correctionHistory: {
        totalCorrections: number;
        perKind: ReadonlyArray<{
            kind: string;
            count: number;
        }>;
    } | null;
    providers: ReadonlyArray<{
        provider: string;
        callCount: number;
        estimatedCostUsdMicros: number;
    }>;
    // Phase 3B Enterprise Closure — quality + trend + budget + audit
    // sections. All optional so callers can compose the section
    // incrementally without forcing a schema bump everywhere.
    providerQuality?: ReadonlyArray<{
        provider: string;
        rank: number;
        callCount: number;
        correctionRatePct: number;
        failureRatePct: number;
        confidenceAccuracy: number;
        rankingScore: number;
    }>;
    correctionVersionChain?: {
        totalVersions: number;
        chainCount: number;
    };
    budgetGovernance?: {
        totalBreaches: number;
        softBreaches: number;
        hardBreaches: number;
        blockedCalls: number;
    };
    auditEvents?: {
        totalEvents: number;
        perCategory: ReadonlyArray<{
            category: string;
            count: number;
        }>;
    };
    // Phase 4A — Trust + governance + methodology + AI disclosure +
    // security references. Optional. Each entry is a bounded
    // `(title, slug, version)` triple — never the article body.
    trustReferences?: {
        trustCenter: ReadonlyArray<{
            title: string;
            slug: string;
            version: number;
        }>;
        methodology: ReadonlyArray<{
            title: string;
            slug: string;
            version: number;
        }>;
        aiDisclosure: ReadonlyArray<{
            title: string;
            slug: string;
            version: number;
        }>;
        security: ReadonlyArray<{
            title: string;
            slug: string;
            version: number;
        }>;
        subprocessors: ReadonlyArray<{
            name: string;
            slug: string;
            vendor: string;
        }>;
        governance: {
            policyCount: number;
            activeGrants: number;
            crossOrgActive: number;
        };
    };
};
export function renderIntelligenceSummarySection(section: IntelligenceSummarySection): string {
    const hasAnything = (section.document?.totalRecords ?? 0) > 0 ||
        (section.transcript?.totalSegments ?? 0) > 0 ||
        section.providers.length > 0;
    if (!hasAnything)
        return "";
    const intro = renderCallout({
        tone: "neutral",
        // AUD-019 — claim no review that did not happen: a provider suggestion
        // being recorded does not mean a person checked it, and a diarised
        // speaker label is not an identified person.
        title: "KI-gest\u00FCtzte Analyse \u00B7 Maschinenvorschl\u00E4ge, keine gepr\u00FCften Feststellungen",
        body: "PROOVRAs Analyseebene erfasst maschinell erzeugte Vorschl\u00E4ge von Anbietern. " + "Ihr Vorhandensein bedeutet nicht, dass eine Person sie gepr\u00FCft hat. " + "Die nachstehenden Korrekturzahlen sind der einzige Nachweis von Eingaben durch Pr\u00FCfende. " + "Eine Korrektur wird neben dem erhalten bleibenden Anbieterdatensatz angef\u00FCgt. " + "Die Anzahl der Sprecher bezeichnet vom Anbieter vergebene Kennzeichnungen, " + "nicht identifizierte Personen. Die Zusammenfassungen nennen begrenzte Anzahlen und " + "Konfidenzbereiche. Sie geben niemals rohe OCR-Inhalte, " + "Transkripttexte oder extrahierte Entit\u00E4tswerte wieder.",
    });
    const documentTable = section.document
        ? `
      <h4>Dokumentenanalyse</h4>
      <p class="muted small">${section.document.totalRecords} begrenzte Datens\u00E4tze \u00B7 ${section.document.correctionCount} Korrekturen</p>
      ${chipRow(section.document.perKind)}
      ${chipRow(section.document.perProvider)}
      ${chipRow(section.document.perConfidence)}
    ` : "";
    const transcriptTable = section.transcript
        ? `
      <h4>Transkriptanalyse</h4>
      <p class="muted small">${section.transcript.totalSegments} Segmente \u00B7 ${section.transcript.totalSpeakers} Sprecherkennzeichnungen \u00B7 ${Math.round(section.transcript.totalDurationMs / 1000)}s \u00B7 ${section.transcript.correctionCount} Korrekturen</p>
      ${chipRow(section.transcript.perProvider)}
    ` : "";
    const confidenceTable = section.confidence
        ? `
      <h4>Aufschl\u00FCsselung der Konfidenz</h4>
      <p class="muted small">Gepr\u00FCft ${section.confidence.reviewedCount} \u00B7 Akzeptiert ${section.confidence.acceptedCount} \u00B7 Abgelehnt ${section.confidence.rejectedCount} \u00B7 Korrigiert ${section.confidence.correctedCount}</p>
      ${chipRow(section.confidence.perBand)}
    ` : "";
    const correctionTable = section.correctionHistory
        ? `
      <h4>Korrekturverlauf</h4>
      <p class="muted small">${section.correctionHistory.totalCorrections} Korrekturen durch Pr\u00FCfende</p>
      ${chipRow(section.correctionHistory.perKind)}
    ` : "";
    const providerTable = section.providers.length > 0
        ? `
      <h4>Anbieter\u00FCbersicht</h4>
      <table class="redaction-summary-table">
        <thead>
          <tr>
            <th>Anbieter</th>
            <th>Aufrufe</th>
            <th>Gesch\u00E4tzte Kosten</th>
          </tr>
        </thead>
        <tbody>
          ${section.providers
            .map((p) => `
                <tr>
                  <td><code>${escapeHtml(p.provider)}</code></td>
                  <td>${p.callCount}</td>
                  <td>$${(p.estimatedCostUsdMicros / 1000000).toFixed(4)}</td>
                </tr>
              `)
            .join("")}
        </tbody>
      </table>
    ` : "";
    // Phase 3B Enterprise Closure — provider quality summary.
    const providerQualityTable = section.providerQuality && section.providerQuality.length > 0
        ? `
      <h4>\u00DCbersicht zur Anbieterqualit\u00E4t</h4>
      <table class="redaction-summary-table">
        <thead>
          <tr>
            <th>Rang</th>
            <th>Anbieter</th>
            <th>Aufrufe</th>
            <th>Korrektur %</th>
            <th>Fehler %</th>
            <th>Konfidenzgenauigkeit</th>
            <th>Bewertung</th>
          </tr>
        </thead>
        <tbody>
          ${section.providerQuality
            .map((q) => `
                <tr>
                  <td>#${q.rank}</td>
                  <td><code>${escapeHtml(q.provider)}</code></td>
                  <td>${q.callCount}</td>
                  <td>${q.correctionRatePct}%</td>
                  <td>${q.failureRatePct}%</td>
                  <td>${(q.confidenceAccuracy * 100).toFixed(0)}%</td>
                  <td>${(q.rankingScore * 100).toFixed(0)}</td>
                </tr>
              `)
            .join("")}
        </tbody>
      </table>
    ` : "";
    // Phase 3B Enterprise Closure — correction version chain summary.
    const versionChainBlock = section.correctionVersionChain
        ? `
      <h4>Versionskette der Korrekturen</h4>
      <p class="muted small">${section.correctionVersionChain.chainCount} Ketten \u00B7 ${section.correctionVersionChain.totalVersions} unver\u00E4nderliche Versionen aufbewahrt.</p>
    ` : "";
    // Phase 3B Enterprise Closure — budget governance summary.
    const budgetBlock = section.budgetGovernance
        ? `
      <h4>\u00DCbersicht zur Budgetsteuerung</h4>
      <p class="muted small">${section.budgetGovernance.totalBreaches} \u00DCberschreitungen (${section.budgetGovernance.softBreaches} weich, ${section.budgetGovernance.hardBreaches} hart) \u00B7 ${section.budgetGovernance.blockedCalls} blockierte Anbieteraufrufe.</p>
    ` : "";
    // Phase 3B Enterprise Closure — audit events summary.
    const auditBlock = section.auditEvents
        ? `
      <h4>\u00DCbersicht der Audit-Ereignisse</h4>
      <p class="muted small">${section.auditEvents.totalEvents} begrenzte Lebenszyklusereignisse.</p>
      ${chipRow(section.auditEvents.perCategory)}
    ` : "";
    // Phase 4A — Trust + governance references. Bounded slugs +
    // versions only — never article bodies.
    const trustReferencesBlock = section.trustReferences
        ? `
      <h4>Vertrauens- &amp; Governance-Referenzen</h4>
      <p class="muted small">
        Trust Center: ${section.trustReferences.trustCenter.length} ver\u00F6ffentlichte Abschnitte \u00B7 Methodik: ${section.trustReferences.methodology.length} \u00B7 KI-Offenlegung: ${section.trustReferences.aiDisclosure.length} \u00B7 Sicherheit: ${section.trustReferences.security.length} \u00B7 Unterauftragsverarbeiter: ${section.trustReferences.subprocessors.length} aktiv \u00B7 Richtlinien: ${section.trustReferences.governance.policyCount} \u00B7 Delegierte Berechtigungen: ${section.trustReferences.governance.activeGrants} \u00B7 Organisations\u00FCbergreifende Berechtigungen: ${section.trustReferences.governance.crossOrgActive}.
      </p>
      ${section.trustReferences.trustCenter.length > 0
            ? `<p class="muted small">${section.trustReferences.trustCenter.map((r) => `<span class="redaction-chip">${escapeHtml(r.title)} (v${r.version})</span>`).join(" ")}</p>`
            : ""}
      ${section.trustReferences.subprocessors.length > 0
            ? `<p class="muted small">Unterauftragsverarbeiter: ${section.trustReferences.subprocessors.map((s) => `<span class="redaction-chip">${escapeHtml(s.name)}</span>`).join(" ")}</p>` : ""}
    ` : "";
    return renderPageSection("Analyse\u00FCbersicht", `
      ${intro}
      ${documentTable}
      ${transcriptTable}
      ${confidenceTable}
      ${correctionTable}
      ${providerTable}
      ${providerQualityTable}
      ${versionChainBlock}
      ${budgetBlock}
      ${auditBlock}
      ${trustReferencesBlock}
      <p class="muted small">
        KI-Ausgaben sind niemals gesicherte Tatsachen. Korrekturen durch Pr\u00FCfende haben Vorrang. Die festgelegten Einschr\u00E4nkungen gelten durchgehend und werden in der Fu\u00DFzeile des Executive-Dashboards angezeigt.
      </p>
    `);
}
function chipRow(rows: ReadonlyArray<{
    count: number;
} & Record<string, unknown>>): string {
    if (rows.length === 0)
        return `<p class="muted small">—</p>`;
    return `<p class="muted small">${rows
        .map((r) => `<span class="redaction-chip">${escapeHtml(String(Object.values(r)[0]))}: ${r.count}</span>`)
        .join(" ")}</p>`;
}
