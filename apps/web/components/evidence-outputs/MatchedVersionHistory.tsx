"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../lib/evidence-copy/use-evidence-copy";

/**
 * MATCHED VERSION HISTORY — each immutable report beside the package that
 * certifies it.
 *
 * Reports and packages used to be two separate lists, so nothing on screen said
 * which package certified which report, and package v2 could be read beside
 * report v1. Here a row IS a pair, built by the server from the database's own
 * pairing (`verification_packages.report_version`, enforced by the RGA-05
 * foreign key). A version with no package says so; it is never paired with a
 * neighbour. Every version stays independently downloadable.
 */

import { createContext, useContext, useState, type ReactNode } from "react";
import { FileText, ShieldCheck } from "lucide-react";

import { DISCLOSURE_PROFILE_LABELS } from "@proovra/shared";

import type { ArtifactPackageAccess, MatchedHistory, MatchedIssuance, MatchedPackage, MatchedVersion } from "./artifact-status-types";

/**
 * T-139 (audit JRN-08 c) — the record-level gates on a download (recorded
 * integrity failed, an export-governance block) apply to EVERY version's
 * download, as they do to the header's. Null = not blocked.
 */
export type VersionDownloadBlock = { report: string | null; package: string | null };
const DownloadBlockContext = createContext<VersionDownloadBlock>({ report: null, package: null });
function blockedProps(reason: string | null) {
  return reason
    ? { disabled: true, title: reason, "data-evidence-disabled-reason": reason }
    : {};
}

/** PROOVRA's public package record (Public Verify), where anyone holding a package checks it. */
function packageRecordHref(packageId: string): string {
  return `/verify/package/${encodeURIComponent(packageId)}`;
}

const VISIBLE_DEFAULT = 4;

function Digest({ value, label }: { value: string | null; label: string }) {
  const expansionCopy = useExpansionCopy();
  if (!value) return null;
  const short = `${value.slice(0, 12)}…${value.slice(-6)}`;
  return (
    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rga-pair__digest" title={expansionCopy.text(`${label} SHA-256 ${value}`)}>{expansionCopy.text("SHA-256 ")}<code dir="ltr" aria-label={expansionCopy.text(`${label} SHA-256 ${value}`)}>{short}</code>
    </span>
  );
}

function PackageCell({
  version,
  pkg,
  formatDateTime,
  formatBytes,
  onDownload,
  onDownloadExternal,
  access,
  missingAction,
}: {
  version: MatchedVersion;
  pkg: MatchedPackage | null;
  formatDateTime: (v: string | null | undefined) => string;
  formatBytes: (v: string | number | null | undefined) => string;
  onDownload: (v: number) => void;
  onDownloadExternal?: (v: number) => void;
  access: ArtifactPackageAccess | null;
  missingAction: ReactNode;
}) {
  const expansionCopy = useExpansionCopy();
  const block = useContext(DownloadBlockContext);
  if (!pkg) {
    return (
      <div className="rga-pair__artifact rga-pair__artifact--missing" data-testid={`pair-${version.reportVersion}-package-missing`}>
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__name">
          <ShieldCheck size={16} strokeWidth={2} aria-hidden="true" />{expansionCopy.text(" Verification package")}</span>
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta">{expansionCopy.text("No verification package certifies report v")}{version.reportVersion}{expansionCopy.text(".")}</span>
        {missingAction}
      </div>
    );
  }
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rga-pair__artifact" data-testid={`pair-${version.reportVersion}-package`}>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__name">
        <ShieldCheck size={16} strokeWidth={2} aria-hidden="true" />{expansionCopy.text(" Verification package v")}{pkg.version}
      </span>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta">{expansionCopy.text("Certifies report v")}{version.reportVersion}
        {expansionCopy.text(pkg.pairing === "LEGACY_VERSION_NUMBER" ? " (paired by version number; recorded before pairing was stored)" : "")}
        {expansionCopy.text(" · ")}
        {expansionCopy.text(pkg.sealed ? "sealed" : "older format; anchoring not chain-checked")}
      </span>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta">
        {formatDateTime(pkg.generatedAtUtc)}{expansionCopy.text(" · ")}{formatBytes(pkg.sizeBytes)}
      </span>
      <Digest value={pkg.sha256} label={expansionCopy.text(`Verification package v${pkg.version}`)} />
      {expansionCopy.text(pkg.packageId ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta" data-testid={`pair-${version.reportVersion}-package-profile`}>
          {expansionCopy.text(DISCLOSURE_PROFILE_LABELS[pkg.disclosureProfile === "FULL_FORENSIC" ? "FULL_FORENSIC" : "LEGACY"])}
          {expansionCopy.text(" · Package ID ")}
          <code dir="ltr">{pkg.packageId}</code>
          {expansionCopy.text(" · ")}
          <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__link" href={packageRecordHref(pkg.packageId)} target="_blank" rel="noopener noreferrer">{expansionCopy.text("Check with PROOVRA")}</a>
        </span>
      ) : null)}
      {expansionCopy.text(access?.fullForensic === false ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta" data-testid={`pair-${version.reportVersion}-full-restricted`}>{expansionCopy.text("The full forensic package contains the original files, which your role cannot download.")}</span>
      ) : (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action rga-pair__download"
          onClick={() => onDownload(pkg.version)}
          {...blockedProps(block.package)}
          data-testid={`download-package-v${pkg.version}`}
          data-evidence-artifact-version-download="package"
          data-evidence-artifact-version-number={pkg.version}
        >{expansionCopy.text("Download Verification Package ZIP v")}{pkg.version}
        </button>
      ))}
      {/* An OLDER API summarised the external package on the full one. */}
      {expansionCopy.text(version.externalDisclosure === undefined && pkg.externalDisclosure && onDownloadExternal && access?.externalDisclosure !== false ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action rga-pair__download"
          onClick={() => onDownloadExternal(pkg.version)}
          {...blockedProps(block.package)}
          data-testid={`download-external-package-v${pkg.version}`}
        >{expansionCopy.text("Download external disclosure package v")}{pkg.version}
        </button>
      ) : null)}
      {expansionCopy.text(!pkg.packageId ? <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta">{expansionCopy.text("Issued before external disclosure packages existed.")}</span> : null)}
    </div>
  );
}

/** The EXTERNAL_DISCLOSURE package of a version — its own sealed artifact. */
function ExternalPackageCell({
  version,
  pkg,
  formatDateTime,
  formatBytes,
  onDownloadExternal,
  access,
}: {
  version: MatchedVersion;
  pkg: MatchedPackage;
  formatDateTime: (v: string | null | undefined) => string;
  formatBytes: (v: string | number | null | undefined) => string;
  onDownloadExternal?: (v: number) => void;
  access: ArtifactPackageAccess | null;
}) {
  const expansionCopy = useExpansionCopy();
  const block = useContext(DownloadBlockContext);
  const noteId = `pair-${version.reportVersion}-external-note`;
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rga-pair__artifact" data-testid={`pair-${version.reportVersion}-external`}>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__name">
        <ShieldCheck size={16} strokeWidth={2} aria-hidden="true" />{expansionCopy.text(" External disclosure package v")}{pkg.version}
      </span>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta" id={noteId}>{expansionCopy.text("For sharing outside the workspace: every verification material, without the original files, the report or personal identifiers.")}</span>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta">
        {formatDateTime(pkg.generatedAtUtc)}{expansionCopy.text(" · ")}{formatBytes(pkg.sizeBytes)}
      </span>
      <Digest value={pkg.sha256} label={expansionCopy.text(`External disclosure package v${pkg.version}`)} />
      {expansionCopy.text(pkg.packageId ? (
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta" data-testid={`pair-${version.reportVersion}-external-profile`}>
          {expansionCopy.text(DISCLOSURE_PROFILE_LABELS.EXTERNAL_DISCLOSURE)}
          {expansionCopy.text(" · Package ID ")}
          <code dir="ltr">{pkg.packageId}</code>
          {expansionCopy.text(" · ")}
          <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__link" href={packageRecordHref(pkg.packageId)} target="_blank" rel="noopener noreferrer">{expansionCopy.text("Check with PROOVRA")}</a>
        </span>
      ) : null)}
      {expansionCopy.text(onDownloadExternal && access?.externalDisclosure !== false ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action rga-pair__download"
          onClick={() => onDownloadExternal(pkg.version)}
          {...blockedProps(block.package)}
          data-testid={`download-external-package-v${pkg.version}`}
          aria-describedby={noteId}
        >{expansionCopy.text("Download external disclosure package v")}{pkg.version}
        </button>
      ) : null)}
    </div>
  );
}

/** A profile of this version that is not published: being issued, or its last attempt failed. */
function IssuanceNote({ item, formatDateTime }: { item: MatchedIssuance; formatDateTime: (v: string | null | undefined) => string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rga-pair__reason" data-testid={`issuance-${item.disclosureProfile}-${item.state}`} role="status">
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(DISCLOSURE_PROFILE_LABELS[item.disclosureProfile])}{expansionCopy.text(":")}</span>{expansionCopy.text(" ")}
      {expansionCopy.text(item.state === "RESERVED"
        ? "being issued. It is not available until it is published."
        : `the last attempt failed${item.failedAtUtc ? ` (${formatDateTime(item.failedAtUtc)})` : ""}. It is not available; a retry keeps the same package ID.`)}
    </p>
  );
}

export function MatchedVersionHistory({
  history,
  formatDateTime,
  formatBytes,
  onDownloadReportVersion,
  onDownloadPackageVersion,
  onDownloadExternalPackageVersion,
  packageAccess = null,
  latestPackageAction,
  downloadBlock = { report: null, package: null },
}: {
  history: MatchedHistory;
  formatDateTime: (v: string | null | undefined) => string;
  formatBytes: (v: string | number | null | undefined) => string;
  onDownloadReportVersion: (v: number) => void;
  onDownloadPackageVersion: (v: number) => void;
  onDownloadExternalPackageVersion?: (v: number) => void;
  packageAccess?: ArtifactPackageAccess | null;
  /** The server-offered Recover/Retry control for the LATEST version's missing package. */
  latestPackageAction?: ReactNode;
  /** T-139 — the same record-level download gates as the page header. */
  downloadBlock?: VersionDownloadBlock;
}) {
  const expansionCopy = useExpansionCopy();
  const [showAll, setShowAll] = useState(false);
  const versions = history.versions;
  const visible = showAll ? versions : versions.slice(0, VISIBLE_DEFAULT);
  const hidden = versions.length - visible.length;

  return (
    <DownloadBlockContext.Provider value={downloadBlock}>
    <section id="artifacts" className="rga-history" aria-labelledby="rga-history-title" data-testid="matched-version-history">
      <div className="rga-history__head">
        <span className="rga-history__icon" aria-hidden="true">
          <FileText size={20} strokeWidth={2} />
        </span>
        <div>
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="rga-history-title" className="rga-history__title">{expansionCopy.text("Artifacts & Versions")}</h2>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-history__sub">{expansionCopy.text("Every version is immutable. A report and the verification package that certifies it are shown together.")}</p>
        </div>
      </div>

      {versions.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-history__empty" data-testid="matched-history-empty">{expansionCopy.text("No report versions have been generated for this record yet.")}</p>
      ) : (
        <ol className="rga-history__list" reversed>
          {visible.map((v) => (
            <li
              key={v.reportVersion}
              className="rga-pair"
              data-testid={`pair-${v.reportVersion}`}
              data-pair-version={v.reportVersion}
              data-pair-latest={v.latest ? "true" : "false"}
              data-pair-package-version={v.package?.version ?? ""}
            >
              <div className="rga-pair__id">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__version">{expansionCopy.text("Version ")}{v.reportVersion}</span>
                {expansionCopy.text(v.latest ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-badge rga-badge--accent" data-testid={`pair-${v.reportVersion}-latest`}>{expansionCopy.text("Latest")}</span>
                ) : (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-badge rga-badge--muted">{expansionCopy.text("Previous")}</span>
                ))}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-badge">{expansionCopy.text("Immutable")}</span>
                {expansionCopy.text(v.immutableRecorded ? <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-badge">{expansionCopy.text("Object Lock recorded")}</span> : null)}
                {expansionCopy.text(v.issueKind === "UPDATED_REPORT" ? <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-badge rga-badge--muted">{expansionCopy.text("Updated report")}</span> : null)}
                {expansionCopy.text(!v.package ? <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-badge rga-badge--warn">{expansionCopy.text("Incomplete")}</span> : null)}
              </div>
              <div className="rga-pair__cols">
                <div className="rga-pair__artifact" data-testid={`pair-${v.reportVersion}-report`}>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__name">
                    <FileText size={16} strokeWidth={2} aria-hidden="true" />{expansionCopy.text(" Report v")}{v.reportVersion}
                  </span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta">
                    {formatDateTime(v.generatedAtUtc)}{expansionCopy.text(" · ")}{formatBytes(v.sizeBytes)}
                  </span>
                  <Digest value={v.sha256} label={expansionCopy.text(`Report v${v.reportVersion}`)} />
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    className="app-secondary-action rga-pair__download"
                    onClick={() => onDownloadReportVersion(v.reportVersion)}
                    {...blockedProps(downloadBlock.report)}
                    data-testid={`download-report-v${v.reportVersion}`}
                    data-evidence-artifact-version-download="report"
                    data-evidence-artifact-version-number={v.reportVersion}
                  >{expansionCopy.text("Download Report PDF v")}{v.reportVersion}
                  </button>
                </div>
                <PackageCell
                  version={v}
                  pkg={v.package}
                  formatDateTime={formatDateTime}
                  formatBytes={formatBytes}
                  onDownload={onDownloadPackageVersion}
                  onDownloadExternal={onDownloadExternalPackageVersion}
                  access={packageAccess}
                  missingAction={v.latest ? latestPackageAction : null}
                />
                {expansionCopy.text(v.externalDisclosure ? (
                  <ExternalPackageCell
                    version={v}
                    pkg={v.externalDisclosure}
                    formatDateTime={formatDateTime}
                    formatBytes={formatBytes}
                    onDownloadExternal={onDownloadExternalPackageVersion}
                    access={packageAccess}
                  />
                ) : null)}
              </div>
              {expansionCopy.text((v.issuance ?? []).map((item) => (
                <IssuanceNote key={item.packageId} item={item} formatDateTime={formatDateTime} />
              )))}
              {expansionCopy.text(v.issueReason ? (
                <p className="rga-pair__reason">
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Reason recorded:")}</span> <span className="rga-pair__reason-text">{v.issueReason}</span>
                </p>
              ) : null)}
              {expansionCopy.text(v.digestMismatch ? (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__alert" role="alert">{expansionCopy.text("The verification package's recorded report digest does not match this report's stored digest. Contact support; nothing has been changed.")}</p>
              ) : null)}
            </li>
          ))}
        </ol>
      )}
      {expansionCopy.text(hidden > 0 || showAll ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action rga-history__more"
          aria-expanded={showAll}
          onClick={() => setShowAll((s) => !s)}
          data-testid="matched-history-toggle"
        >
          {expansionCopy.text(showAll ? "Show fewer versions" : `Show ${hidden} earlier version${hidden === 1 ? "" : "s"}`)}
        </button>
      ) : null)}
      {expansionCopy.text(history.unpairedPackages.length > 0 ? (
        <div className="rga-history__unpaired" data-testid="matched-history-unpaired">
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-history__subtitle">{expansionCopy.text("Verification packages without a report record")}</h3>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-history__sub">{expansionCopy.text("These packages are kept as they are. Their report record is absent, so they are not paired with any other version.")}</p>
          <ul className="rga-history__list">
            {expansionCopy.text(history.unpairedPackages.map((p) => (
              <li key={p.version} className="rga-pair rga-pair--unpaired">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__name">{expansionCopy.text("Verification package v")}{p.version}</span>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta">
                  {formatDateTime(p.generatedAtUtc)}{expansionCopy.text(" · ")}{formatBytes(p.sizeBytes)}
                </span>
                {/* B5B-F-102 — gated on the same packageAccess as the paired rows. */}
                {expansionCopy.text(packageAccess?.fullForensic === false ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-pair__meta" data-testid={`unpaired-${p.version}-full-restricted`}>{expansionCopy.text("The full forensic package contains the original files, which your role cannot download.")}</span>
                ) : (
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    className="app-secondary-action rga-pair__download"
                    onClick={() => onDownloadPackageVersion(p.version)}
                  >{expansionCopy.text("Download Verification Package ZIP v")}{p.version}
                  </button>
                ))}
              </li>
            )))}
          </ul>
        </div>
      ) : null)}
    </section>
    </DownloadBlockContext.Provider>
  );
}
