"use client";
import { displayStatus } from "../../lib/evidence-copy/display-status";
import { useEvidenceCopy as useExpansionCopy } from "../../lib/evidence-copy/use-evidence-copy";

import { useOptionalLocale } from "../../lib/locale-context";
import { useSharedUiCopy } from "../../lib/use-shared-ui-copy";

/**
 * THE THREE SUMMARIES OF ONE VALUE — the Overview "Evidence outputs" card, the
 * Artifacts tab indicator and the page-level banner.
 *
 * Each renders `EvidenceOutputAttention` (see output-attention.ts) and nothing
 * else: no fetch, no classification, no timer. The page derives the value once
 * per render from the artifact status it already holds, so the three cannot
 * disagree with each other or with the Artifacts tab.
 *
 * Actions are the existing ones, handed in: the updated-report dialog opener
 * (the one canonical dialog), the server-offered recovery verb (the one
 * recovery path), and the Artifacts navigation helper (the one tab router).
 *
 * Announcements: only the banner is a live region, and it renders only for
 * critical / action-required states. The card and the tab indicator are static
 * text, so a state change is announced once, not three times.
 */

import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock3, FileStack, OctagonAlert, RefreshCcw } from "lucide-react";
import {
  OUTPUT_PROGRESS_STEP_LABEL,
  outputActionLabel,
  reportFreshnessChangeCopy,
} from "@proovra/shared";

import { otsLabel, tsaLabel } from "./ArtifactTruthHeader";
import {
  presentOutputAttention,
  recoveryBusyLabel,
  recoveryStandingSentence,
  recoverySentence,
  type ArtifactsFocusTarget,
  type EvidenceOutputAttention,
  type OutputAttentionTone,
} from "./output-attention";

const TONE_ICON: Record<OutputAttentionTone, typeof CheckCircle2> = {
  ok: CheckCircle2,
  neutral: FileStack,
  info: RefreshCcw,
  progress: Clock3,
  warn: AlertTriangle,
  bad: OctagonAlert,
};

/** Steps before the report exists — the package still follows. */
const REPORT_STEPS: ReadonlySet<string> = new Set(["ACCEPTED", "QUEUED", "GENERATING_REPORT", "VERIFYING_REPORT"]);

function AttentionBadge({ text, tone }: { text: string; tone: OutputAttentionTone }) {
  const Icon = TONE_ICON[tone];
  return (
    <span className="rga-badge rga-attention__badge" data-tone={tone} data-testid="evidence-outputs-badge">
      <Icon size={13} strokeWidth={2.4} aria-hidden="true" />
      {text}
    </span>
  );
}

/** A version as shown: "v2", or "Not generated". Display only — never a verdict. */
function versionText(version: number | null): string {
  return version == null ? "Not generated" : `v${version}`;
}

function Fact({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rga-attention__fact">
      <dt>{label}</dt>
      <dd data-testid={testId}>{value}</dd>
    </div>
  );
}

export type EvidenceOutputsCardProps = {
  attention: EvidenceOutputAttention;
  /** The one Artifacts navigation helper (tab + focus). */
  onOpenArtifacts: (focus: ArtifactsFocusTarget) => void;
  /** Opens the ONE canonical updated-report dialog. */
  onGenerateUpdatedReport: () => void;
  /** The server-offered recovery verb, through the existing recovery path. */
  onRecover: (action: "GENERATE" | "RETRY" | "RECOVER", output: "report" | "verificationPackage") => void;
  busy: boolean;
  formatDateTime: (value: string | null | undefined) => string;
};

/** The Overview card. */
export function EvidenceOutputsCard({
  attention: a,
  onOpenArtifacts,
  onGenerateUpdatedReport,
  onRecover,
  busy,
  formatDateTime,
}: EvidenceOutputsCardProps) {
  const expansionCopy = useExpansionCopy();
  const locale = useOptionalLocale();
  const sharedCopy = useSharedUiCopy();
  const p = presentOutputAttention(a);
  let body: ReactNode;
  let actions: ReactNode;

  switch (a.state) {
    case "CURRENT": {
      const tsa = tsaLabel(a.tsa);
      const ots = otsLabel(a.ots);
      body = (
        <>
          <dl className="rga-attention__facts">
            <Fact
              label={expansionCopy.text("Report")}
              value={versionText(a.latestReportVersion)}
              testId="evidence-outputs-report"
            />
            <Fact
              label={expansionCopy.text("Verification package")}
              value={versionText(a.latestPackageVersion)}
              testId="evidence-outputs-package"
            />
            <Fact label={expansionCopy.text("Trusted timestamp")} value={displayStatus(tsa.label, locale)} testId="evidence-outputs-tsa" />
            <Fact
              label={expansionCopy.text("Bitcoin anchoring")}
              value={displayStatus(ots.secondaryStatus ? `${ots.label} · ${ots.secondaryStatus}` : ots.label, locale)}
              testId="evidence-outputs-ots"
            />
            {expansionCopy.text(a.updatedAt ? <Fact label={expansionCopy.text("Last generated")} value={formatDateTime(a.updatedAt)} /> : null)}
          </dl>
          {/* Said only when the server actually compared the facts. */}
          {expansionCopy.text(a.factsCompared ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__text">{expansionCopy.text("All generated outputs reflect the latest verified facts.")}</p>
          ) : null)}
        </>
      );
      actions = (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => onOpenArtifacts("status")} data-testid="evidence-outputs-view">{expansionCopy.text("View artifacts")}</button>
      );
      break;
    }
    case "NOT_AVAILABLE":
      body = (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__text">
          {expansionCopy.text(a.reason === "NOT_INCLUDED"
            ? "Report PDFs and verification packages are not included for this record."
            : a.reason === "ENTITLEMENT_UNAVAILABLE"
              ? "Checking whether reports are included for this record. This page updates on its own."
              : "A report and verification package become available once this record is finalized.")}
        </p>
      );
      actions = (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => onOpenArtifacts("status")} data-testid="evidence-outputs-view">{expansionCopy.text("View artifacts")}</button>
      );
      break;
    case "UPDATE_AVAILABLE": {
      // THE SERVER'S EXPLANATION (2026-10-24): why an update is owed, how many
      // reportable changes, when, and which immutable version is created —
      // never an unexplained count.
      const reasons =
        a.explanation?.reasons ??
        a.materialChanges.map((c, i) => ({ key: `${c.code}:${i}`, code: c.code, reason: c.reason ?? null, label: reportFreshnessChangeCopy(c, a.currentVersion) }));
      const count = a.explanation?.changeCount ?? reasons.length;
      const next = a.explanation?.nextVersion ?? a.targetVersion ?? null;
      body = (
        <>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__lead">{expansionCopy.text("Update available")}</p>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__text" data-testid="evidence-outputs-why">
            {expansionCopy.text(count === 1 ? "1 reportable change" : `${count} reportable changes`)}
            {expansionCopy.text(a.currentVersion != null ? ` since report v${a.currentVersion}` : "")}
            {expansionCopy.text(a.explanation?.firstAtUtc && a.explanation.latestAtUtc
              ? a.explanation.firstAtUtc === a.explanation.latestAtUtc
                ? `, recorded ${formatDateTime(a.explanation.latestAtUtc)}`
                : `, recorded ${formatDateTime(a.explanation.firstAtUtc)} – ${formatDateTime(a.explanation.latestAtUtc)}`
              : "")}{expansionCopy.text(".")}</p>
          <details className="rga-attention__changes" data-testid="evidence-outputs-changes">
            <summary>{expansionCopy.text("Review changes")}</summary>
            <ul className="rga-attention__list">
              {reasons.map((r) => (
                <li key={r.key} data-freshness-code={r.code} data-freshness-reason={r.reason ?? ""}>
                  {r.label}
                </li>
              ))}
            </ul>
          </details>
          {expansionCopy.text(a.canGenerate ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__text" data-testid="evidence-outputs-next-version">
              {expansionCopy.text(next != null ? `Generating creates report v${next} and a matching verification package.` : "Generating creates an updated immutable report and a matching verification package.")}
              {expansionCopy.text(a.currentVersion != null ? ` Report v${a.currentVersion} remains unchanged.` : "")}
            </p>
          ) : a.unavailable ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__text" data-testid="evidence-outputs-unavailable">
              {a.unavailable.title}{expansionCopy.text(". ")}{a.unavailable.description}
            </p>
          ) : null)}
        </>
      );
      actions = (
        <>
          {expansionCopy.text(a.canGenerate ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-primary-action"
              onClick={onGenerateUpdatedReport}
              disabled={busy}
              data-testid="evidence-outputs-generate"
            >{expansionCopy.text("Generate updated report")}</button>
          ) : null)}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => onOpenArtifacts("status")} data-testid="evidence-outputs-review">{expansionCopy.text("Review artifacts")}</button>
        </>
      );
      break;
    }
    case "IN_PROGRESS":
      body = (
        <>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__lead" data-testid="evidence-outputs-progress">
            {expansionCopy.text(a.packageOnly
              ? `Recovering verification package${a.targetVersion != null ? ` v${a.targetVersion}` : ""}`
              : `Generating report${a.targetVersion != null ? ` v${a.targetVersion}` : ""}`)}
          </p>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__text">{expansionCopy.text("Current step: ")}{expansionCopy.text(OUTPUT_PROGRESS_STEP_LABEL[a.stage])}{expansionCopy.text(".")}{expansionCopy.text(a.packageOnly
              ? " The stored report is not changed."
              : REPORT_STEPS.has(a.stage)
                ? " The matching verification package is built next."
                : "")}
          </p>
        </>
      );
      actions = (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => onOpenArtifacts("progress")} data-testid="evidence-outputs-view-progress">{expansionCopy.text("View progress")}</button>
      );
      break;
    case "RECOVERY_AVAILABLE":
      body = (
        <>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__lead">{expansionCopy.text(recoverySentence(a))}</p>
          {expansionCopy.text(a.target === "newVersion" ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__text">{expansionCopy.text(a.error.title)}{expansionCopy.text(". Earlier versions are unchanged.")}</p>
          ) : a.target === "verificationPackage" || a.action === "RETRY" ? (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="rga-attention__text">{expansionCopy.text(recoveryStandingSentence(a))}</p>
          ) : null)}
        </>
      );
      actions = (
        <>
          {expansionCopy.text(a.target === "newVersion" ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-primary-action" onClick={onGenerateUpdatedReport} disabled={busy} data-testid="evidence-outputs-recover">{expansionCopy.text("Try the updated report again")}</button>
          ) : a.action !== "NEW_VERSION" ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-primary-action"
              onClick={() => onRecover(a.action as "GENERATE" | "RETRY" | "RECOVER", a.target as "report" | "verificationPackage")}
              disabled={busy}
              data-testid="evidence-outputs-recover"
              data-evidence-generate-verb={a.action}
            >
              {expansionCopy.text(busy ? (locale === "de" ? (a.action === "RETRY" ? sharedCopy.retrying : sharedCopy.requesting) : recoveryBusyLabel(a.action)) : outputActionLabel(a.target as "report" | "verificationPackage", a.action, "full", undefined, locale))}
            </button>
          ) : null)}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => onOpenArtifacts("recovery")} data-testid="evidence-outputs-review">{expansionCopy.text("Review details")}</button>
        </>
      );
      break;
    case "BLOCKED":
      body = (
        <>
          <p className="rga-attention__lead">{expansionCopy.text(a.title)}</p>
          <p className="rga-attention__text">{expansionCopy.text(a.safeMessage)}</p>
        </>
      );
      actions = (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => onOpenArtifacts(a.focus)} data-testid="evidence-outputs-review">{expansionCopy.text("Review artifacts")}</button>
      );
      break;
  }

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="rga-attention"
      aria-labelledby="evidence-outputs-title"
      data-testid="evidence-outputs-card"
      data-output-attention={a.state}
      data-tone={p.tone}
    >
      <div className="rga-attention__head">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="evidence-outputs-title" className="rga-attention__title">{expansionCopy.text("Evidence outputs")}</h2>
        <AttentionBadge text={displayStatus(p.badge, locale)} tone={p.tone} />
      </div>
      <div className="rga-attention__body">{body}</div>
      <div className="rga-attention__actions">{actions}</div>
    </section>
  );
}

/**
 * The Artifacts tab's accessible name: the visible label, completed by the
 * attention ("Artifacts — update available"). It starts with the visible text,
 * so speech input still matches it; undefined leaves the plain label.
 */
export function outputAttentionTabName(label: string, attention: EvidenceOutputAttention | null): string | undefined {
  const tab = attention ? presentOutputAttention(attention).tab : null;
  return tab ? `${label} — ${tab.suffix}` : undefined;
}

/**
 * The Artifacts tab indicator: an icon whose SHAPE differs per state (never
 * colour alone). Decorative — the state is in the tab's name (above). Static
 * content inside the tab, no control.
 */
export function OutputAttentionTabIndicator({ attention }: { attention: EvidenceOutputAttention | null }) {
  if (!attention) return null;
  const tab = presentOutputAttention(attention).tab;
  if (!tab) return null;
  const Icon = TONE_ICON[tab.tone];
  return (
    <>
      <span
        className="rga-tab-indicator"
        data-tone={tab.tone}
        data-testid="artifacts-tab-indicator"
        data-output-attention={attention.state}
        aria-hidden="true"
      >
        <Icon size={12} strokeWidth={2.6} />
      </span>
    </>
  );
}

/**
 * The page-level banner — critical / action-required states only.
 *
 * "Output action required" (2026-10-08): when the server OFFERS a recovery
 * verb, the banner names the output, says whether a report exists, gives the
 * bounded technical explanation and carries that one verb — the same handler
 * the Overview card and the Artifacts tab use. With no offered verb (an
 * integrity, policy, hold or permission refusal) it states the refusal and
 * links to Artifacts; it never renders a control the server did not offer.
 */
export function EvidenceOutputAttentionBanner({
  attention,
  onReview,
  onRecover,
  onGenerateUpdatedReport,
  busy = false,
}: {
  attention: EvidenceOutputAttention | null;
  onReview: (focus: ArtifactsFocusTarget) => void;
  /** The server-offered recovery verb, through the existing recovery path. */
  onRecover?: (action: "GENERATE" | "RETRY" | "RECOVER", output: "report" | "verificationPackage") => void;
  /** Opens the ONE canonical updated-report dialog. */
  onGenerateUpdatedReport?: () => void;
  busy?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const locale = useOptionalLocale();
  const sharedCopy = useSharedUiCopy();
  if (!attention) return null;
  const banner = presentOutputAttention(attention).banner;
  if (!banner) return null;
  const critical = attention.state === "BLOCKED" && attention.severity === "CRITICAL";
  const recovery = attention.state === "RECOVERY_AVAILABLE" ? attention : null;
  let primary: ReactNode = null;
  if (recovery && recovery.target === "newVersion" && onGenerateUpdatedReport) {
    primary = (
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        className="app-primary-action"
        onClick={onGenerateUpdatedReport}
        disabled={busy}
        data-testid="output-attention-banner-action"
      >{expansionCopy.text("Try the updated report again")}</button>
    );
  } else if (recovery && recovery.action !== "NEW_VERSION" && recovery.target !== "newVersion" && onRecover) {
    const output = recovery.target;
    const verb = recovery.action;
    primary = (
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        type="button"
        className="app-primary-action"
        onClick={() => onRecover(verb, output)}
        disabled={busy}
        aria-disabled={busy || undefined}
        data-testid="output-attention-banner-action"
        data-evidence-generate-verb={verb}
        data-evidence-output={output}
      >
        {expansionCopy.text(busy ? (locale === "de" ? (verb === "RETRY" ? sharedCopy.retrying : sharedCopy.requesting) : recoveryBusyLabel(verb)) : outputActionLabel(output, verb, "full", undefined, locale))}
      </button>
    );
  }
  return (
    <aside data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="evidence-detail-record-banner evidence-detail-record-banner--split"
      data-banner-tone={critical ? "danger" : "warn"}
      role="status"
      aria-live="polite"
      aria-labelledby="output-attention-banner-title"
      data-testid="output-attention-banner"
      data-output-attention={attention.state}
    >
      <div className="evidence-detail-record-banner__copy">
        <strong className="evidence-detail-record-banner__title" id="output-attention-banner-title">
          {expansionCopy.text(banner.title)}
        </strong>
        <span className="evidence-detail-record-banner__body">{expansionCopy.text(banner.body)}</span>
        {expansionCopy.text(recovery && recovery.target !== "newVersion" ? (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-record-banner__body" data-testid="output-attention-banner-detail">
            {expansionCopy.text(recoveryStandingSentence(recovery))}
            {recovery.action === "RETRY" ? ` ${expansionCopy.text(recovery.error.title)}. ${expansionCopy.text(recovery.error.description.replace(/ with the reference below/g, ""))}` : ""}
          </span>
        ) : null)}
      </div>
      <div className="evidence-detail-record-banner__actions">
        {primary}
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action app-secondary-action--filled"
          onClick={() => onReview(banner.focus)}
          data-testid="output-attention-banner-review"
        >{expansionCopy.text("Review artifacts")}</button>
      </div>
    </aside>
  );
}
