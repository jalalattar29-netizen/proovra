// GENERATED: source-bound German display literals; original record expressions stay unchanged.
/**
 * PROOVRA Phase 4B Final Closure — Report section: Lifecycle Summary (I2).
 *
 * Bounded module that renders retention policies, legal holds, archive tiers,
 * transfer status, destruction status, and lifecycle violations inside the
 * evidence report. Provenance-only — never raw reasons, never PII.
 *
 * Section position: AFTER intelligence-summary, BEFORE custody.
 *
 * Data is loaded via projectLifecycleDashboard + the 7 manifest builders
 * from lifecycle-manifest.service.ts. Every field is bounded to
 * counts + ids + chips only. Workspace-anchored on teamId.
 */
import { escapeHtml } from "../formatters.js";
import { renderCallout, renderPageSection } from "../ui.js";
// ---------------------------------------------------------------------------
// Data shape
// ---------------------------------------------------------------------------
export type LifecycleSummaryData = {
    /** Retention — policy count + active templates (bounded). */
    retention: {
        totalPolicies: number;
        activePolicies: number;
        overridePolicies: number;
        /** Per-template counts: e.g. { GDPR_7Y: 2, CUSTOM: 1 } */
        templateBreakdown: Record<string, number>;
        /** Most-recent active policy — name + years only. */
        activePolicy: {
            policyId: string;
            policyName: string;
            years: number;
        } | null;
    };
    /** Legal holds — active/released/expired counts + per-kind breakdown. */
    legalHolds: {
        totalActive: number;
        totalReleased: number;
        totalExpired: number;
        /** Counts per canonical hold SCOPE (EVIDENCE / CASE / WORKSPACE / …). */
        byKind: Record<string, number>;
        /**
         * False when the canonical hold store could not be read. A preservation
         * control must never be reported as "0 active" because a query failed —
         * that is an affirmative forensic claim the report cannot support.
         */
        available: boolean;
    };
    /** Archive — per-tier evidence counts + estimated costs. */
    archive: {
        countByTier: Record<string, number>;
        costEstimateUsdMicrosByTier: Record<string, number>;
        totalTransitions: number;
    };
    /** Transfer — most-recent transfer state + counterparty org slug. */
    transfer: {
        transferId: string;
        state: string;
        toOrganizationSlug: string;
        evidenceCount: number;
        createdAt: string;
        completedAtUtc: string | null;
    } | null;
    /** Destruction — most-recent request state + certificate hash. */
    destruction: {
        requestId: string;
        state: string;
        evidenceCount: number;
        certifiedAtUtc: string | null;
        /** Bounded SHA-256 hex — never the full certificate body. */
        certificateHash: string | null;
    } | null;
    /** Violations — per-code counts from activity events. */
    violations: ReadonlyArray<{
        code: string;
        count: number;
    }>;
    /** Total violation events across all codes. */
    totalViolations: number;
};
// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------
/**
 * Render the lifecycle summary section as an HTML string. Returns "" when
 * data is null so callers can use `.filter(Boolean)` cleanly.
 */
export function renderLifecycleSummarySection(data: LifecycleSummaryData | null): string {
    if (!data)
        return "";
    const hasContent = data.retention.totalPolicies > 0 ||
        data.legalHolds.totalActive > 0 ||
        // An unreadable hold store is itself content: the reader must be told the
        // control could not be checked rather than shown a section with no mention.
        !data.legalHolds.available ||
        data.archive.totalTransitions > 0 ||
        data.transfer !== null ||
        data.destruction !== null;
    if (!hasContent)
        return "";
    const intro = renderCallout({
        tone: "neutral",
        title: "Governance des Beweismittellebenszyklus \u00B7 Begrenzte arbeitsbereichsbezogene \u00DCbersicht",
        body: "PROOVRA erfasst f\u00FCr jeden Beweismittelarbeitsbereich begrenzte Lebenszyklussignale: " + "Aufbewahrungsrichtlinien, rechtliche Sperren, Archivstufenwechsel, \u00DCbertragungen und Vernichtungssteuerung. " + "Dieser Abschnitt zeigt nur Anzahlen und begrenzte Kennungen. Keine Freitextbegr\u00FCndungen oder personenbezogenen Angaben.",
    });
    // Retention block
    const retentionBlock = `
    <h4 data-verify-lifecycle-section="retention">Aufbewahrungsrichtlinien</h4>
    <p class="muted small">${data.retention.totalPolicies} konfiguriert \u00B7 ${data.retention.activePolicies} aktiv \u00B7 Ausnahmen: ${data.retention.overridePolicies}${data.retention.activePolicy
        ? ` \u00B7 Aktive Richtlinie: <strong>${escapeHtml(data.retention.activePolicy.policyName)}</strong> (${data.retention.activePolicy.years} Jahre)` : ""}</p>
    ${Object.keys(data.retention.templateBreakdown).length > 0
        ? `<p class="muted small">${Object.entries(data.retention.templateBreakdown)
            .map(([tmpl, cnt]) => `<span class="redaction-chip">${escapeHtml(tmpl)}: ${cnt}</span>`)
            .join(" ")}</p>`
        : ""}
  `;
    // Legal holds block
    const holdBlock = `
    <h4 data-verify-lifecycle-section="legal-hold">Rechtliche Aufbewahrungssperren</h4>
    ${data.legalHolds.available
        ? `<p class="muted small">${data.legalHolds.totalActive} aktiv \u00B7 ${data.legalHolds.totalReleased} aufgehoben \u00B7 ${data.legalHolds.totalExpired} abgelaufen</p>` : "<p class=\"muted small\" data-legal-hold-unavailable=\"true\">Der Status rechtlicher Sperren konnte f\u00FCr diesen Bericht nicht gelesen werden. Hier wird keine Aussage zu Aufbewahrungskontrollen getroffen.</p>"}
    ${data.legalHolds.available && Object.keys(data.legalHolds.byKind).length > 0
        ? `<p class="muted small">${Object.entries(data.legalHolds.byKind)
            .map(([kind, cnt]) => `<span class="redaction-chip">${escapeHtml(kind)}: ${cnt}</span>`)
            .join(" ")}</p>`
        : ""}
  `;
    // Archive tiers block
    const archiveTiers = ["HOT", "WARM", "COLD", "DEEP_ARCHIVE"] as const;
    const archiveBlock = `
    <h4 data-verify-lifecycle-section="archive">Archivspeicherklassen</h4>
    <p class="muted small">${data.archive.totalTransitions} Wechsel insgesamt</p>
    <p class="muted small">${archiveTiers
        .filter((t) => (data.archive.countByTier[t] ?? 0) > 0)
        .map((t) => `<span class="redaction-chip">${t}: ${data.archive.countByTier[t]} Beweismittel \u00B7 $${((data.archive.costEstimateUsdMicrosByTier[t] ?? 0) / 1000000).toFixed(4)}</span>`)
        .join(" ")}</p>
  `;
    // Transfer block
    const transferBlock = data.transfer
        ? `
    <h4 data-verify-lifecycle-section="transfer">\u00DCbertragungsstatus</h4>
    <p class="muted small">
      Zuletzt: <span class="redaction-chip">${escapeHtml(data.transfer.state)}</span>
      \u00B7 An: <code>${escapeHtml(data.transfer.toOrganizationSlug)}</code>
      \u00B7 Beweismittelelemente: ${data.transfer.evidenceCount}${data.transfer.evidenceCount !== 1 ? "" : ""} ${data.transfer.completedAtUtc ? `\u00B7 Abgeschlossen ${data.transfer.completedAtUtc.slice(0, 10)}` : ""}
    </p>
  ` : "";
    // Destruction block
    const destructionBlock = data.destruction
        ? `
    <h4 data-verify-lifecycle-section="destruction">Vernichtungsstatus</h4>
    <p class="muted small">
      Status: <span class="redaction-chip">${escapeHtml(data.destruction.state)}</span>
      \u00B7 Beweismittelelemente: ${data.destruction.evidenceCount}${data.destruction.evidenceCount !== 1 ? "" : ""} ${data.destruction.certifiedAtUtc ? `\u00B7 Bescheinigt ${data.destruction.certifiedAtUtc.slice(0, 10)}` : ""} ${data.destruction.certificateHash
            ? `\u00B7 Hashwert der Bescheinigung: <code>${escapeHtml(data.destruction.certificateHash.slice(0, 16))}\u2026</code>` : ""}
    </p>
  ` : "";
    // Violations block
    const violationsBlock = data.totalViolations > 0
        ? `
    <h4>Verst\u00F6\u00DFe im Lebenszyklus</h4>
    <p class="muted small">${data.totalViolations} begrenzte Versto\u00DFereignisse.</p>
    <p class="muted small">${data.violations
            .map((v) => `<span class="redaction-chip">${escapeHtml(v.code)}: ${v.count}</span>`)
            .join(" ")}</p>
  ` : "";
    return renderPageSection("\u00DCbersicht des Beweismittellebenszyklus", `
      ${intro}
      ${retentionBlock}
      ${holdBlock}
      ${archiveBlock}
      ${transferBlock}
      ${destructionBlock}
      ${violationsBlock}
      <p class="muted small">
        Lebenszyklussignale sind arbeitsbereichsbezogen und begrenzt. Sie geben den von PROOVRA erfassten Governance-Zustand wieder, keine externen rechtlichen Feststellungen.
      </p>
    `);
}
