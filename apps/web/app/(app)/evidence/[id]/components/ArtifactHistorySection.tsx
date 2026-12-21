"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

import type { ReactNode } from "react";
import { FileText, ShieldCheck } from "lucide-react";
import { useOptionalLocale } from "../../../../../lib/locale-context";
import { useSharedUiCopy } from "../../../../../lib/use-shared-ui-copy";
import { GovernedExportAction } from "../../../../../components/governance/GovernedExportAction";
// RELIABILITY CLOSURE (2026-09-09) — the canonical download names, shared with
// the page header and the Reports page.
import {
  artifactDownloadLabel,
} from "../../../../../lib/evidence/generation-labels";

type ReportVersion = {
  id: string;
  version: number;
  generatedAtUtc: string;
  sizeBytes: string | null;
  immutableRecorded: boolean;
  latest: boolean;
};

type PackageVersion = ReportVersion & {
  packageType: string | null;
  /** The report version this package certifies (2026-09-29). */
  certifiesReportVersion?: number | null;
  /** Format 5: one signature binds every entry, including the report. */
  sealed?: boolean;
};

type ArtifactHistory = {
  reports: ReportVersion[];
  verificationPackages: PackageVersion[];
};

/**
 * One artifact FAMILY. Reports and verification packages are different
 * materials with different provenance, so they keep separate cards, separate
 * version lists and separate download actions — but they share this single
 * anatomy so a reviewer reads them the same way.
 *
 * `downloadable` is supplied by the caller from the artifact's own status,
 * never inferred from the list being non-empty: a record can carry history
 * while the latest artifact is pending, failed or excluded by plan.
 */
function ArtifactFamilyCard({
  title,
  icon: Icon,
  testid,
  versions,
  emptyMessage,
  downloadable,
  disabledReason,
  actionLabel,
  onDownload,
  onDownloadVersion,
  versionBlockedReason = null,
  governed,
  evidenceId,
  teamId,
  renderMeta,
}: {
  title: string;
  icon: typeof FileText;
  testid: string;
  versions: ReportVersion[];
  emptyMessage: string;
  downloadable: boolean;
  disabledReason: string | null;
  actionLabel: string;
  onDownload: () => void;
  /**
   * RELIABILITY CLOSURE (2026-09-09) — open ONE retained version.
   *
   * The list has always shown every version; nothing could open any but the
   * newest, while the regeneration dialog promised they "remain downloadable".
   * The control is per row because the promise was per row.
   */
  onDownloadVersion: (version: number) => void;
  /** T-139 — a record-level gate (integrity failed, export governance) on every version. */
  versionBlockedReason?: string | null;
  governed: boolean;
  evidenceId?: string | null;
  teamId?: string | null;
  renderMeta: (version: ReportVersion) => ReactNode;
}) {
  const expansionCopy = useExpansionCopy();
  const sharedCopy = useSharedUiCopy();
  const downloadButton = (extraDisabled: boolean, onClick: () => void) => {
    const disabled = extraDisabled || !downloadable;
    return (
      <button
        type="button"
        className="app-primary-action"
        onClick={onClick}
        disabled={disabled}
        aria-disabled={disabled}
        aria-describedby={disabled && disabledReason ? `${testid}-reason` : undefined}
        title={expansionCopy.text(disabled ? (disabledReason ?? undefined) : undefined)}
        data-evidence-artifact-download={testid}
        data-evidence-artifact-downloadable={downloadable ? "true" : "false"}
      >
        {/*
          RELIABILITY CLOSURE (2026-09-09) — BOTH of these buttons read
          "Download latest". Two different artifacts, one label, distinguishable
          only by which card the control happened to sit in: linear for a screen
          reader, ambiguous in a bug report, and a fourth spelling of an
          operation the rest of the product already names.

          `actionLabel` is the canonical name, and it is the same string the
          page header and the Reports page render. The card title above still
          says which family this is; the button now says it too.
        */}
        {actionLabel}
      </button>
    );
  };

  return (
    <article data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="evidence-detail-artifact-card"
      data-evidence-artifact-family={testid}
    >
      <div className="evidence-detail-artifact-card__head">
        <span className="evidence-detail-artifact-card__icon" aria-hidden="true">
          <Icon size={20} strokeWidth={2} />
        </span>
        <h3 className="evidence-detail-artifact-card__title">{title}</h3>
        <div className="evidence-detail-artifact-card__action">
          {governed ? (
            <GovernedExportAction
              evidenceId={evidenceId as string}
              teamId={teamId as string}
              actionLabel={actionLabel}
              compactWhenAllowed
              onAction={onDownload}
              renderAction={({ disabled, onClick }) => downloadButton(disabled, onClick)}
            />
          ) : (
            downloadButton(false, onDownload)
          )}
        </div>
      </div>

      {/* The reason the control is disabled is exposed as text, not only as a
          title attribute, so assistive technology reaches it. */}
      {expansionCopy.text(!downloadable && disabledReason ? (
        <p
          id={`${testid}-reason`}
          className="evidence-detail-artifact-card__reason"
          data-evidence-artifact-reason={testid}
        >
          {disabledReason}
        </p>
      ) : null)}

      {versions.length === 0 ? (
        <p
          className="evidence-detail-artifact-card__empty"
          data-evidence-artifact-empty={testid}
        >
          {emptyMessage}
        </p>
      ) : (
        <ul className="evidence-detail-artifact-versions">
          {versions.map((item) => (
            <li
              key={item.id}
              className="evidence-detail-artifact-version"
              data-evidence-artifact-version={item.version}
              data-evidence-artifact-latest={item.latest ? "true" : "false"}
            >
              {expansionCopy.text(renderMeta(item))}
              {/*
                Gated on the SAME `downloadable` verdict as the card action, so
                history is never offered on a record whose artifacts governance
                or integrity currently refuses. The server re-checks anyway; the
                point is not to offer a control that cannot work.
              */}
              {/*
                HISTORY IS OFFERED THE SAME WAY ON WEB AND MOBILE (2026-09-29).
                A prior version stays downloadable whether or not the latest
                artifact is; the server's download gate (access, governance,
                legal hold) decides each request. Hiding it here made the
                "earlier version stays downloadable" sentence false on web.
              */}
              {expansionCopy.text((
                <button
                  type="button"
                  className="app-secondary-action evidence-detail-artifact-version__action"
                  onClick={() => onDownloadVersion(item.version)}
                  disabled={versionBlockedReason !== null}
                  title={expansionCopy.text(versionBlockedReason ?? undefined)}
                  data-evidence-disabled-reason={versionBlockedReason ?? undefined}
                  data-evidence-artifact-version-download={testid}
                  data-evidence-artifact-version-number={item.version}
                >
                  {sharedCopy.downloadVersion}{item.version}
                </button>
              ))}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export function ArtifactHistorySection({
  history,
  onDownloadReport,
  onDownloadVerificationPackage,
  onDownloadReportVersion,
  onDownloadVerificationPackageVersion,
  formatDateTime,
  formatBytes,
  evidenceId,
  teamId,
  reportDownloadable,
  reportDisabledReason,
  packageDownloadable,
  packageDisabledReason,
  versionDownloadBlock = { report: null, package: null },
}: {
  history: ArtifactHistory | undefined;
  onDownloadReport: () => void;
  onDownloadVerificationPackage: () => void;
  onDownloadReportVersion: (version: number) => void;
  onDownloadVerificationPackageVersion: (version: number) => void;
  formatDateTime: (value: string | null | undefined) => string;
  formatBytes: (value: string | number | null | undefined) => string;
  /**
   * Phase 12 Point 4 (Pass E) — export-governance preflight. Both
   * "Download latest" actions consult `/v1/governance/export-eligibility`
   * BEFORE the operator can click; blocked outcomes render the gate
   * that blocked them plus its next-step copy verbatim.
   *
   * This wrapping used to live on the evidence-library `ArtifactPanel`,
   * which had been unmounted when the library preview pane moved to
   * `QueueSelectionPreview` — so evidence exports were reaching the
   * download path with no governance preflight at all. The capability
   * is re-attached here, on the canonical Artifacts surface that owns
   * the real download buttons. When the ids are unavailable the panel
   * degrades to the plain buttons (server authorization is unchanged
   * either way).
   */
  evidenceId?: string | null;
  teamId?: string | null;
  /**
   * Availability comes from the artifact's OWN status, not from the length
   * of its history: a record can carry prior versions while the current one
   * is pending, failed, unavailable or excluded by plan.
   */
  reportDownloadable: boolean;
  reportDisabledReason: string | null;
  packageDownloadable: boolean;
  packageDisabledReason: string | null;
  /** T-139 — the page header's record-level download gates. */
  versionDownloadBlock?: { report: string | null; package: string | null };
}) {
  const expansionCopy = useExpansionCopy();
  const locale = useOptionalLocale();
  const sharedCopy = useSharedUiCopy();
  const reports = history?.reports ?? [];
  const packages = history?.verificationPackages ?? [];
  const governed = Boolean(evidenceId && teamId);

  const metaChip = (item: ReportVersion, extra?: string | null) => (
    <>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-artifact-version__label">{expansionCopy.text("v")}{item.version}</span>
      <span className="evidence-detail-artifact-version__meta">
        <span className="evidence-detail-artifact-version__text">{formatDateTime(item.generatedAtUtc)}</span>
      </span>
      {expansionCopy.text(extra ? (
        <span className="evidence-detail-artifact-version__meta">
        <span className="evidence-detail-artifact-version__text">{extra}</span>
      </span>
      ) : null)}
      <span className="evidence-detail-artifact-version__meta">
        <span className="evidence-detail-artifact-version__text">{formatBytes(item.sizeBytes)}</span>
      </span>
      {/* "Latest" and "Immutable recorded" are plain meta items on the same
          line, not status chips: every current version would otherwise wear a
          green badge, which reads as a quality verdict rather than a position
          in the version list. "Immutable recorded" renders ONLY when the
          backend recorded it; its absence is not a claim either way. */}
      {expansionCopy.text(item.latest ? (
        <span
          className="evidence-detail-artifact-version__meta"
          data-evidence-artifact-marker="latest"
        >
          <span className="evidence-detail-artifact-version__text">{sharedCopy.latest}</span>
        </span>
      ) : null)}
      {expansionCopy.text(item.immutableRecorded ? (
        <span
          className="evidence-detail-artifact-version__meta"
          data-evidence-artifact-marker="immutable"
        >
          <span className="evidence-detail-artifact-version__text">{sharedCopy.immutableRecorded}</span>
        </span>
      ) : null)}
    </>
  );

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} id="artifacts" className="evidence-detail-artifacts">
      <div className="evidence-detail-artifacts__head">
        <span className="evidence-detail-artifacts__icon" aria-hidden="true">
          <FileText size={20} strokeWidth={2} />
        </span>
        <div className="evidence-detail-artifacts__copy">
          <h2 className="evidence-detail-artifacts__title">{sharedCopy.artifactsTitle}</h2>
          <p className="evidence-detail-artifacts__description">
            {sharedCopy.artifactsDescription}
          </p>
        </div>
      </div>

      <ArtifactFamilyCard
        title={sharedCopy.pdfReports}
        icon={FileText}
        testid="report"
        versions={reports}
        emptyMessage={sharedCopy.noReportVersions}
        downloadable={reportDownloadable}
        disabledReason={reportDisabledReason}
        actionLabel={artifactDownloadLabel("report", locale)}
        onDownload={onDownloadReport}
        onDownloadVersion={onDownloadReportVersion}
        versionBlockedReason={versionDownloadBlock.report}
        governed={governed}
        evidenceId={evidenceId}
        teamId={teamId}
        renderMeta={(item) => metaChip(item)}
      />

      <ArtifactFamilyCard
        title={sharedCopy.verificationPackages}
        icon={ShieldCheck}
        testid="package"
        versions={packages}
        emptyMessage={sharedCopy.noPackageVersions}
        downloadable={packageDownloadable}
        disabledReason={packageDisabledReason}
        actionLabel={artifactDownloadLabel("verificationPackage", locale)}
        onDownload={onDownloadVerificationPackage}
        onDownloadVersion={onDownloadVerificationPackageVersion}
        versionBlockedReason={versionDownloadBlock.package}
        governed={governed}
        evidenceId={evidenceId}
        teamId={teamId}
        renderMeta={(item) => {
          const pkg = item as PackageVersion;
          const certifies = pkg.certifiesReportVersion ?? pkg.version;
          return metaChip(
            item,
            // A package issued before format 5 is immutable and is not rewritten:
            // its signed anchoring statement predates the chain-check rule
            // (2026-09-29), so the reader says so instead of repeating it.
            `${sharedCopy.certifiesReport}${certifies} · ${pkg.sealed ? sharedCopy.sealed : sharedCopy.olderFormat}`,
          );
        }}
      />
    </section>
  );
}
