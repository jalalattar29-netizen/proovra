/**
 * Phase EVIDENCE-IA-ARTIFACTS — Artifacts tab.
 *
 * Generated outputs only: reports, packages, public verification.
 *
 * The "Latest" hero carries only the verification link. The earlier
 * Latest-Report and Latest-Package cards were removed because the
 * ArtifactHistorySection rendered immediately below already lists every
 * version (v1, v2, …) and exposes "Download latest".
 *
 * Phase 1 — Public verification counts (views / report downloads / package
 * downloads / last view) are owned here. Removed from Integrity (no
 * duplication).
 *
 * Phase EVIDENCE-DETAIL-REDESIGN — presentation only, with two truthfulness
 * corrections that the previous build got wrong:
 *
 *   1. DOWNLOAD GATING. "Download latest" used to be enabled whenever the
 *      history array was non-empty. A record can carry prior versions while
 *      the current artifact is pending, failed, unavailable or excluded by
 *      plan — so the control could offer a download that could not succeed.
 *      It now derives from `artifactStatus`, and carries the reason.
 *
 *   2. ZERO vs UNAVAILABLE. Public-verification counters were stringified
 *      unconditionally, so a workspace with no analytics read as "0 views".
 *      They now honour `analyticsAvailable`: a real zero shows "0", and
 *      absent analytics say so instead of claiming no activity.
 */

"use client"; import { verificationPageDisplay } from "../../../../../lib/translation-closure-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

import Link from "next/link";
import { Globe } from "lucide-react";
import { useOptionalLocale } from "../../../../../lib/locale-context";
import { useSharedUiCopy } from "../../../../../lib/use-shared-ui-copy";
import {
  NEW_VERSION_ACTION,
  outputActionLabel,
  outputNoteCopy,
  outputOperationError,
  type OutputTerminalReasonClass,
} from "@proovra/shared";
import { formatValue, OUTPUT_STATE_COPY, type EvidenceDetailCtx } from "./_lib";
import type { EvidenceOutputProjection } from "../review-workspace-types";
import { ArtifactTruthHeader } from "../../../../../components/evidence-outputs/ArtifactTruthHeader";
import { MatchedVersionHistory } from "../../../../../components/evidence-outputs/MatchedVersionHistory";
import { OutputProgressCard } from "../../../../../components/evidence-outputs/OutputProgressCard";
import { formatUserDateTime } from "../../../../../lib/date";
import { ArtifactHistorySection } from "../components/ArtifactHistorySection";
import { RuntimeStatusBanner } from "../../../../../components/operational";
import { formatBytes } from "./_lib";
import { ManageVerificationPagePanel } from "../../../../../components/evidence-outputs/ManageVerificationPagePanel";
import { ReviewerSharesPanel } from "../../../../../components/evidence-outputs/ReviewerSharesPanel";


/**
 * What a terminal failure MEANS, per class — never the raw reason code.
 *
 * The code is a worker branch name; the class is the part a person can act on,
 * and it is what decides whether an action is offered at all.
 */
function terminalFailureCopy(
  reasonClass: OutputTerminalReasonClass | null,
): string {
  switch (reasonClass) {
    case "COMMERCIAL":
      return "The attempt ran while this record was not entitled to the output. Your current plan includes it, so it can be generated now.";
    case "INTEGRITY":
      return "This record cannot produce a truthful artifact — its recorded integrity state does not permit it. The record itself is preserved; re-capture the source material as a new record if a fixed artifact is required.";
    case "POLICY":
      return "A governance policy refused the generation. It becomes possible again when that policy decision changes.";
    case "TECHNICAL":
    default:
      return "The pipeline could not produce it and has stopped retrying. Support can investigate; the evidence record and its integrity state are unaffected.";
  }
}

type OutputKind = "report" | "verificationPackage";

/**
 * ONE OUTPUT'S ACTION — the verb the server chose, named by the shared table.
 *
 * 2026-09-26 — the verb is per output now. A report whose package is missing
 * offers "Retry verification package" on the PACKAGE, and that request
 * rebuilds only the package, from the stored report bytes. The old single
 * control called this "Regenerate report & verification package", which is
 * a different operation with a different result.
 *
 * Nothing here decides whether to render: `action` does. REGENERATE is
 * retired (a new version is its own confirmed action below) and never renders.
 */
function OutputActionButton({
  ctx,
  kind,
  output,
}: {
  ctx: EvidenceDetailCtx;
  kind: OutputKind;
  output: EvidenceOutputProjection;
}) {
  const expansionCopy = useExpansionCopy();
  const locale = useOptionalLocale();
  const sharedCopy = useSharedUiCopy();
  const action = output.action;
  if (action === "NONE" || action === "REGENERATE") return null;
  return (
    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      type="button"
      className="app-secondary-action"
      onClick={() => void ctx.generateOutputs(action, kind)}
      disabled={ctx.generateOutputsBusy}
      data-evidence-action="generate-outputs"
      data-evidence-output={kind}
      data-evidence-generate-verb={action}
      data-evidence-operation={output.operation ?? ""}
    >
      {expansionCopy.text(ctx.generateOutputsBusy ? (action === "RETRY" ? sharedCopy.retrying : sharedCopy.requesting) : outputActionLabel(kind, action, "full", output.operation, locale))}
    </button>
  );
}

/**
 * THE FAILED REQUEST, AS HISTORY — when it stopped, how many attempts it made
 * and its bounded reason code (a support reference, never raw worker text).
 * It is immutable: a retry creates a new request beside it.
 */
function FailedRequestDetail({ output }: { output: EvidenceOutputProjection }) {
  const expansionCopy = useExpansionCopy();
  const at = output.completedAtUtc ?? output.requestedAtUtc;
  return (
    <dl data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-detail-artifact-note" data-testid="failed-request-detail">
      {expansionCopy.text(at ? (
        <>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Stopped")}</dt>
          <dd>{formatUserDateTime(at)}</dd>
        </>
      ) : null)}
      {expansionCopy.text(output.attemptCount ? (
        <>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Attempts")}</dt>
          <dd>{output.attemptCount}</dd>
        </>
      ) : null)}
      {expansionCopy.text(output.terminalReasonCode ? (
        <>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Reference")}</dt>
          <dd data-testid="failed-request-reason">{output.terminalReasonCode}</dd>
        </>
      ) : null)}
    </dl>
  );
}

/** Why no action is offered, when a person should read it. */
function OutputUnavailableNote({
  kind,
  output,
}: {
  kind: OutputKind;
  output: EvidenceOutputProjection;
}) {
 const expansionCopy = useExpansionCopy();
  const copy = outputNoteCopy(output);
  if (!copy) return null;
  return (
    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
      className="evidence-detail-artifact-note"
      data-evidence-output={kind}
      data-evidence-action-unavailable={output.actionUnavailableReason ?? ""}
    >
      {expansionCopy.text(copy)}
    </p>
  );
}

/**
 * THE ONE PANEL, over the canonical state.
 *
 * Presentation only: every decision it renders was made by the server. It
 * chooses copy and tone from `state`, and it renders whatever `action` says —
 * it never infers an action from the state it is branching on, which is the
 * mistake that made the Reports page a second authority.
 *
 * `READY` renders no alert (a downloadable artifact is not a status message)
 * but DOES render a failed attempt beyond it, a new version in flight, and the
 * optional new-version menu.
 */
/**
 * ONE GENERATION-INCIDENT NOTICE PER TAB.
 *
 * The notice is said beside the control it affects. This tab can show two
 * such controls at once — the report's (its own action, or the new-version
 * offer) and the package's recovery — and each rendered its own copy, so a
 * single incident was stated twice, one panel above the other.
 *
 * The report panel comes first, so it owns the notice whenever it shows one.
 * The package panel states it only when the report panel does not. Both
 * panels read this one function, so they cannot disagree about who speaks.
 *
 * Only meaningful while the report is READY: that is the only state in which
 * the package panel renders at all.
 */
export function reportPanelStatesGenerationIncident(
  report: Pick<EvidenceOutputProjection, "state" | "action">,
  newVersion: { action?: string | null; reason?: string | null } | null | undefined,
): boolean {
  if (report.state !== "READY") return true;
  // A new version in flight renders its own progress block, with no notice.
  if (newVersion?.reason === "IN_PROGRESS") return false;
  return report.action !== "NONE" || newVersion?.action === NEW_VERSION_ACTION;
}

/**
 * NOT INCLUDED, SAID FOR ITS ACTUAL REASON (2026-10-12).
 *
 * One sentence used to serve every exclusion: a record on a plan without
 * outputs, a subscription whose payment lapsed and one that ended were all
 * told the same plan list. They end differently — a lapse ends when payment
 * is updated, an exclusion when the plan changes — so each says its own, and
 * a payment destination is linked only where paying is what resolves it.
 * Personal and workspace records alike: the subject is "the plan that covers
 * this record", never "this workspace's plan".
 */
function NotIncludedPanel({ output }: { output: EvidenceOutputProjection }) {
  const expansionCopy = useExpansionCopy();
  const reason = output.ineligibilityReason;
  const preserved =
    "The evidence record itself is signed and preserved — its chain of custody is intact and public verification still works.";
  const copy =
    reason === "PAYMENT_LAPSED"
      ? {
          title: "Reports are paused: the subscription payment has lapsed",
          body: `The subscription that covers this record is past due beyond its grace period, so no new report or verification package is issued. Updating the payment in Billing restores issuance. ${preserved}`,
          link: { href: "/billing", label: "Update payment in Billing", key: "billing" },
        }
      : reason === "SUBSCRIPTION_ENDED"
        ? {
            title: "Reports are paused: the subscription has ended",
            body: `The subscription that covers this record has ended, so no new report or verification package is issued. Renewing it in Billing restores issuance. ${preserved}`,
            link: { href: "/billing", label: "Renew in Billing", key: "billing" },
          }
        : reason === "ENTITLEMENT_UNRESOLVED"
          ? {
              title: "Checking whether reports are included",
              body: "The subscription could not be confirmed just now, so no report is being issued yet. This is not a plan refusal; this page updates on its own.",
              link: null,
            }
          : {
              title: "Reports are not included for this record",
              body: `The plan that covers this record does not include a report PDF or verification package. They are included with Pay-per-evidence credits and with the Pro, Team and Enterprise plans. ${preserved}`,
              link: { href: "/pricing", label: "Compare plans and credits", key: "pricing" },
            };
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-alert app-alert--warn"
      role="status"
      data-evidence-section="reports-plan-gated"
      data-evidence-output-state={output.state}
      data-evidence-ineligibility-reason={reason ?? ""}
    >
      <strong>{copy.title}</strong>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(copy.body)}</p>
      {copy.link ? (
        <p>
          <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href={copy.link.href} data-evidence-link={copy.link.key}>
            {expansionCopy.text(copy.link.label)}
          </Link>
        </p>
      ) : null}
    </div>
  );
}

/**
 * A STORED FILE THE SERVER COULD NOT FIND (2026-10-12).
 *
 * Learned only from a real download that answered 410 — never from a storage
 * probe on page load. An issued version is immutable and is never
 * regenerated in place. AUD-011: the status projection now HEADs the recorded
 * version itself (ARTIFACT_MISSING) and offers an entitled caller a NEW
 * verified version there; this banner keeps what a download answered.
 */
export function MissingStoredArtifactBanner({
  missing,
  reportStatus,
  packageStatus,
}: {
  missing: EvidenceDetailCtx["missingStoredArtifacts"];
  reportStatus: { version: number | null; generatedAtUtc: string | null };
  packageStatus: { version: number | null; generatedAtUtc: string | null };
}) {
  const expansionCopy = useExpansionCopy();
  // Still about the CURRENT artifact: the named version is the current one,
  // or (latest route) no newer artifact has landed since the answer.
  const current = (
    entry: { at: number; version: number | null } | null | undefined,
    status: { version: number | null; generatedAtUtc: string | null },
  ): number | null => {
    if (!entry || status.version == null) return null;
    if (entry.version != null) return entry.version === status.version ? entry.version : null;
    const generated = status.generatedAtUtc ? Date.parse(status.generatedAtUtc) : NaN;
    return Number.isFinite(generated) && generated > entry.at ? null : status.version;
  };
  const items = (
    [
      ["report", current(missing?.report, reportStatus)],
      ["verificationPackage", current(missing?.verificationPackage, packageStatus)],
    ] as const
  ).filter(([, version]) => version != null);
  if (items.length === 0) return null;
  return (
    <>
      {expansionCopy.text(items.map(([kind, version]) => {
        const e = outputOperationError(kind === "report" ? "REPORT_OBJECT_MISSING" : "PACKAGE_OBJECT_MISSING");
        return (
          <div
            key={kind}
            className="app-alert app-alert--warn"
            role="status"
            data-evidence-section="artifact-object-missing"
            data-evidence-output={kind}
          >
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
              {expansionCopy.text(e.title)}{expansionCopy.text(" (version ")}{version}{expansionCopy.text(")")}</strong>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
              {expansionCopy.text(e.description)}{expansionCopy.text(" An issued version is never regenerated in place; where you may issue outputs, a new verified version can be issued instead. The evidence record, its fingerprint, signature and custody history are unchanged.")}</p>
          </div>
        );
      }))}
    </>
  );
}

function ArtifactLifecyclePanel({
  ctx,
  output,
  progressShown,
  onOpenUpdatedReport,
}: {
  ctx: EvidenceDetailCtx;
  output: EvidenceOutputProjection;
  /** The durable progress card is showing the live request; do not repeat it. */
  progressShown: boolean;
  /** Opens the updated-report dialog (rendered here only on an older API). */
  onOpenUpdatedReport: (() => void) | null;
}) {
  const expansionCopy = useExpansionCopy();
  const reasonCopy = outputNoteCopy(output);
  const action = (
    <>
      {/* A confirmed generation incident is said HERE, beside the control
          it affects — not as a banner over the record. */}
      {expansionCopy.text(output.action !== "NONE" ? (
        <RuntimeStatusBanner requires={["artifactGeneration"]} />
      ) : null)}
      <OutputActionButton ctx={ctx} kind="report" output={output} />
      <OutputUnavailableNote kind="report" output={output} />
    </>
  );
  const { workspace } = ctx;
  // BILLING DECISIONS (2026-10-31, D5) — the credit was spent when this record
  // was signed, for this record. A failed output neither loses it nor costs another.
  const creditFunded = workspace.artifactStatus.recordFunding === "EVIDENCE_CREDIT";
  const creditNote = creditFunded ? (
    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-credit-note>{expansionCopy.text("An evidence credit paid for this record, and that stays true. Retrying uses no further credit.")}</p>
  ) : null;
  const newVersion = workspace.artifactStatus.outputs.newVersion;
  const newVersionInFlight =
    output.state === "READY" && newVersion?.reason === "IN_PROGRESS";
  // With the truth header present, the updated-report action lives THERE; the
  // READY arm keeps only the per-output action and its note.
  const showNewVersionHere =
    onOpenUpdatedReport != null && newVersion?.action === NEW_VERSION_ACTION;

  switch (output.state) {
    case "NOT_APPLICABLE":
      /*
       * P1-3 CLOSURE (2026-09-10) — A RECORD CONDITION, STATED AS ONE.
       *
       * Both of these used to render the NOT_INCLUDED arm below, which names
       * plans. So a Pro customer watching their own upload was told reports
       * were not included in their plan, and a record whose recomputed SHA-256
       * disagreed with the value stored at completion was told the same — a
       * billing sentence for an integrity failure, on a forensic surface.
       *
       * The two reasons are rendered separately because they end differently:
       * finalization is coming, and an integrity failure is not.
       */
      return output.notApplicableReason === "INTEGRITY_FAILED" ? (
        <div
          className="app-alert app-alert--warn"
          role="status"
          data-evidence-section="reports-integrity-failed"
          data-evidence-output-state={output.state}
          data-evidence-not-applicable-reason={output.notApplicableReason}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Outputs cannot be produced for this record")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("This record did not pass its integrity check: the fingerprint recomputed from the stored bytes did not match the value recorded when it was completed. A report and verification package can only be produced from a record whose integrity is intact, so none will be generated for this one. The record itself is preserved exactly as received, for inspection. To capture this material as evidence, re-upload or re-capture it as a new record.")}</p>
        </div>
      ) : (
        <div
          className="app-alert"
          role="status"
          data-evidence-section="reports-not-applicable"
          data-evidence-output-state={output.state}
          data-evidence-not-applicable-reason={
            output.notApplicableReason ?? "NOT_FINALIZED"
          }
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Outputs become available once this record is finalized")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("A report and verification package are produced from a finalized record — its fingerprint, signature and chain of custody. This record has not reached that point yet, so there is nothing to generate from and no action to take.")}</p>
        </div>
      );

    case "NOT_INCLUDED":
      return <NotIncludedPanel output={output} />;

    case "ELIGIBLE_NOT_GENERATED":
      // ET-COM-06 — the plan includes outputs, but this record's FIRST report
      // is issued only once payment is confirmed. Said as that, never as
      // "your plan includes it" beside a Generate the server would refuse.
      if (output.actionUnavailableReason === "AWAITING_CONFIRMED_PAYMENT") {
        return (
          <div
            className="app-alert"
            role="status"
            data-evidence-section="reports-awaiting-confirmed-payment"
            data-evidence-output-state={output.state}
            data-evidence-action-unavailable={output.actionUnavailableReason}
          >
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The first report waits for confirmed payment")}</strong>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(reasonCopy)}</p>
            <p>
              <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/billing" data-evidence-link="billing">{expansionCopy.text("Open Billing")}</Link>
            </p>
          </div>
        );
      }
      return (
        <div
          className="app-alert"
          role="status"
          data-evidence-section="reports-eligible-not-generated"
          data-evidence-output-state={output.state}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
            {expansionCopy.text(creditFunded
              ? "An evidence credit already paid for this record's report and verification package"
              : "Your current plan includes a report and verification package for this record")}
          </strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
            {expansionCopy.text(creditFunded
              ? "Nothing has been generated for it yet. "
              : "Nothing has been generated for it yet — records captured before this entitlement applied are not produced automatically. ")}{expansionCopy.text("Generating uses no evidence credit; it does use workspace storage.")}</p>
          {action}
        </div>
      );

    case "ENTITLEMENT_UNAVAILABLE":
      // Evidence-output incident (2026-10-05): this state had no arm, so the
      // panel rendered NOTHING while the header said "Checking subscription".
      // It is neither a plan refusal nor a generation failure, and says so.
      return (
        <div
          className="app-alert"
          role="status"
          aria-live="polite"
          data-evidence-section="reports-entitlement-unavailable"
          data-evidence-output-state={output.state}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Checking whether reports are included")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The subscription could not be confirmed just now, so no report is being issued yet. This is not a plan refusal and not a generation failure; this page updates on its own.")}</p>
        </div>
      );

    case "QUEUED":
      if (progressShown) return null;
      return (
        <div
          className="app-alert"
          role="status"
          aria-live="polite"
          data-evidence-section="reports-queued"
          data-evidence-output-state={output.state}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Report and verification package are queued for generation")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Your request has been accepted and is queued. This page checks for completion on its own; nothing further is needed from you.")}</p>
          <RuntimeStatusBanner requires={["artifactGeneration"]} />
        </div>
      );

    case "GENERATING":
      if (progressShown) return null;
      return (
        <div
          className="app-alert"
          role="status"
          aria-live="polite"
          data-evidence-section="reports-generating"
          data-evidence-output-state={output.state}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Generating report and verification package…")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Both artifacts are produced by one job. They will appear below when it completes.")}</p>
          <RuntimeStatusBanner requires={["artifactGeneration"]} />
        </div>
      );

    case "RETRYABLE_FAILURE":
      return (
        <div
          className="app-alert app-alert--warn"
          role="status"
          data-evidence-section="reports-retryable-failure"
          data-evidence-output-state={output.state}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Report generation failed")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The last attempt did not complete")}{expansionCopy.text(output.attemptCount ? ` (attempt ${output.attemptCount})` : "")}{expansionCopy.text(". The evidence record and its integrity state are unaffected.")}</p>
          {expansionCopy.text(creditNote)}
          {action}
        </div>
      );

    case "TERMINAL_FAILURE":
      return (
        <div
          className="app-alert app-alert--warn"
          role="status"
          data-evidence-section="reports-terminal-failure"
          data-evidence-output-state={output.state}
          data-evidence-terminal-class={output.terminalReasonClass ?? ""}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
            {expansionCopy.text(output.action === "RETRY" && workspace.artifactStatus.outputs.report.version == null
              ? "Report v1 was not generated"
              : "Report generation stopped")}
          </strong>
          {/* The server's reason (escalated to operators, integrity review,
              ...) is the more specific sentence; the class copy is the
              fallback when there is none. */}
          {expansionCopy.text(output.action === "RETRY" ? (
            <>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("A technical step failed after automatic retries, so no report exists for this record yet. The signed evidence record and its integrity state are unaffected. Retrying starts a new attempt at report v1 and its verification packages; the failed attempt stays in this record's history.")}</p>
              <FailedRequestDetail output={output} />
            </>
          ) : reasonCopy ? null : (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(terminalFailureCopy(output.terminalReasonClass))}</p>
          ))}
          {expansionCopy.text(creditNote)}
          {action}
        </div>
      );

    case "BLOCKED":
      /*
       * NO LONGER SILENT. A blocked record rendered nothing at all, so the one
       * state whose entire content is an explanation had none — the reason
       * survived only as the title attribute of a disabled download button.
       *
       * The action still comes from the server, and for a standing block the
       * server returns NONE. It becomes an action again when the request
       * authority re-reads the blocker and finds it gone.
       */
      return (
        <div
          className="app-alert app-alert--warn"
          role="status"
          data-evidence-section="reports-blocked"
          data-evidence-output-state={output.state}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Report generation is blocked")}</strong>
          {expansionCopy.text(reasonCopy ? null : (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("A governance or lifecycle decision is currently preventing generation for this record. It becomes possible again when that decision changes; the evidence record and its integrity state are unaffected.")}</p>
          ))}
          {action}
        </div>
      );

    case "ARTIFACT_MISSING":
      /*
       * AUD-011 — the report ROW exists but a HEAD of its recorded version
       * proved the stored file gone. Stated here, from the status projection,
       * instead of being learned only from a failed download. The version is
       * never re-issued in place; the server offers (to a caller who may
       * issue outputs) ONE new, verified, correctly paired version.
       */
      return (
        <div
          className="app-alert app-alert--warn"
          role="status"
          data-evidence-section="reports-artifact-missing"
          data-evidence-output-state={output.state}
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The stored file of report")}{expansionCopy.text(output.version != null ? ` version ${output.version}` : "")}{expansionCopy.text(" is unavailable")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The report record exists, but its stored file could not be found. An issued version is never regenerated in place: it stays in this record's history as issued. A new verified report and verification package can be issued as the next version. The evidence record, its fingerprint, signature and custody history are unchanged.")}</p>
          {action}
        </div>
      );

    case "READY":
      /*
       * A downloadable artifact is not a status message, so there is no alert
       * for READY itself. What does render: a new version in flight (the
       * downloads below stay the current version until it lands), a failed
       * attempt beyond the current version and what can be done about it, and
       * the optional new-version menu. After a downgrade the server offers
       * nothing here and only the downloads remain. None of it is decided
       * locally.
       */
      if (newVersionInFlight && !progressShown) {
        return (
          <div
            className="app-alert"
            role="status"
            aria-live="polite"
            data-evidence-section="reports-new-version-in-flight"
            data-evidence-output-state={output.state}
          >
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
              {expansionCopy.text(newVersion.nextVersion != null
                ? `Creating version ${newVersion.nextVersion}…`
                : "Creating a new version…")}
            </strong>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The current version stays available below until the new report and verification package are ready. This page checks on its own.")}</p>
          </div>
        );
      }
      if (newVersionInFlight) return null;
      return output.action === "NONE" && reasonCopy === null && !showNewVersionHere ? null : (
        <div
          className="evidence-detail-artifact-actions"
          data-evidence-section="reports-ready-actions"
          data-evidence-output-state={output.state}
        >
          {action}
          {/* A generation incident affects a new version too; said beside it. */}
          {expansionCopy.text(output.action === "NONE" && newVersion?.action === NEW_VERSION_ACTION ? (
            <RuntimeStatusBanner requires={["artifactGeneration"]} />
          ) : null)}
          {expansionCopy.text(showNewVersionHere ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              data-testid="evidence-new-version"
              data-evidence-action="generate-updated-report"
              onClick={onOpenUpdatedReport ?? undefined}
              disabled={ctx.generateOutputsBusy}
            >{expansionCopy.text("Generate updated report")}</button>
          ) : null)}
        </div>
      );
  }
}

/**
 * THE VERIFICATION PACKAGE, WHEN IT IS NOT PAIRED WITH THE CURRENT REPORT.
 *
 * Rendered only once the report exists: before that the package follows the
 * report's own action. A missing package is recovered from the STORED report
 * — same bytes, same version, no new timestamp — and this panel says so
 * rather than describing a regeneration.
 */
function PackageRecoveryPanel({
  ctx,
  report,
  pkg,
  progressShown,
}: {
  ctx: EvidenceDetailCtx;
  report: EvidenceOutputProjection;
  pkg: EvidenceOutputProjection;
  progressShown: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  if (report.state !== "READY") return null;
  const { workspace } = ctx;
  const newVersionOffer = workspace.artifactStatus.outputs.newVersion;
  const reasonCopy = outputNoteCopy(pkg);
  const inFlight = pkg.state === "QUEUED" || pkg.state === "GENERATING";
  if (!inFlight && pkg.action === "NONE" && reasonCopy === null) return null;

  const forVersion =
    report.version != null ? ` for report version ${report.version}` : "";
  const older =
    pkg.latestAvailableVersion != null &&
    (report.version == null || pkg.latestAvailableVersion < report.version) ? (
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The earlier package (version ")}{pkg.latestAvailableVersion}{expansionCopy.text(") stays downloadable from the version history.")}</p>
    ) : null;

  if (inFlight) {
    if (progressShown) return null;
    return (
      <div
        className="app-alert"
        role="status"
        aria-live="polite"
        data-evidence-section="package-recovery-in-flight"
        data-evidence-output-state={pkg.state}
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Recovering the verification package")}{forVersion}{expansionCopy.text("…")}</strong>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The package is being built around the stored report exactly as it is. The report is not changed and no new version is created. This page checks on its own.")}</p>
      </div>
    );
  }

  // AUD-011 — the PAIRED package's stored file is proven gone: the recovery
  // is a new verified pair, never a rebuild of the issued version.
  if (pkg.state === "ARTIFACT_MISSING") {
    return (
      <div
        className="app-alert app-alert--warn"
        role="status"
        data-evidence-section="package-artifact-missing"
        data-evidence-output-state={pkg.state}
        data-evidence-output-action={pkg.action}
      >
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The stored file of the verification package")}{forVersion}{expansionCopy.text(" is unavailable")}</strong>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The package record exists, but its stored file could not be found. An issued package is never rebuilt in place; a new verified report and verification package can be issued as the next version. The evidence record is unchanged.")}</p>
        <OutputActionButton ctx={ctx} kind="verificationPackage" output={pkg} />
        <OutputUnavailableNote kind="verificationPackage" output={pkg} />
      </div>
    );
  }

  // F-02 — a storage refusal says so and links where storage is managed,
  // instead of a bare "Recover" the worker would refuse again.
  const storageLimited = pkg.action === "NONE" && pkg.actionUnavailableReason === "STORAGE_LIMIT";
  const title =
    pkg.action === "RECOVER"
      ? `The verification package${forVersion} is missing`
      : pkg.action === "RETRY"
        ? "Recovering the verification package failed"
        : storageLimited
          ? `The verification package${forVersion} was not issued: the storage allowance is full`
          : "The verification package could not be recovered";
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-alert app-alert--warn"
      role="status"
      data-evidence-section="package-recovery"
      data-evidence-output-state={pkg.state}
      data-evidence-output-action={pkg.action}
    >
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(title)}</strong>
      {expansionCopy.text(pkg.action === "RECOVER" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The report is available. Recovery builds its verification package from the stored report bytes — it does not create a new report version or a new timestamp.")}</p>
      ) : pkg.action === "RETRY" ? (
        <>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The last attempt did not complete")}{expansionCopy.text(pkg.attemptCount ? ` (attempt ${pkg.attemptCount})` : "")}{expansionCopy.text(".")}{expansionCopy.text(report.version != null
              ? ` Report v${report.version} remains valid and the evidence record is unaffected.`
              : " The report and the evidence record are unaffected.")}{expansionCopy.text(" ")}{expansionCopy.text("Retrying builds only the missing verification packages around the stored report.")}</p>
          {expansionCopy.text(pkg.state === "TERMINAL_FAILURE" ? <FailedRequestDetail output={pkg} /> : null)}
        </>
      ) : null)}
      {older}
      {expansionCopy.text(pkg.action !== "NONE" &&
      !reportPanelStatesGenerationIncident(report, newVersionOffer) ? (
        <RuntimeStatusBanner requires={["artifactGeneration"]} />
      ) : null)}
      <OutputActionButton ctx={ctx} kind="verificationPackage" output={pkg} />
      <OutputUnavailableNote kind="verificationPackage" output={pkg} />
      {expansionCopy.text(storageLimited ? (
        <p>
          <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/billing" data-evidence-link="billing-storage">{expansionCopy.text("Manage storage in Billing")}</Link>
        </p>
      ) : null)}
    </div>
  );
}

export function EvidenceArtifactsTab({ ctx }: { ctx: EvidenceDetailCtx }) {
  const expansionCopy = useExpansionCopy();
  const {
    workspace,
    evidenceId,
    verificationPageState,
    stalePending,
    setStalePending,
    setPollStartedAt,
    loadWorkspace,
    downloadReport,
    downloadVerificationPackage,
  } = ctx;

  const summary = workspace.publicVerificationSummary;
  const reportStatus = workspace.artifactStatus.report;
  const packageStatus = workspace.artifactStatus.verificationPackage;

  /**
   * COMMERCIAL + OUTPUT LIFECYCLE CLOSURE (2026-09-08) — ONE state, ONE
   * sentence, per output.
   *
   * The chain that stood here asked `pending` FIRST and the plan flag second,
   * and `pending` meant "no artifact row exists". So a record on a plan without
   * reports rendered the banner "Reports are not included in this plan"
   * directly above a control whose reason read "The report is still being
   * generated" — two contradictory statements on one card, both produced from
   * the same absence.
   *
   * The server now sends the canonical state and the action, and this file
   * renders them. No plan name, no absence, no precedence puzzle.
   */
  // T-139 — the header's record-level gates apply to every version download.
  const versionBlock = ctx.versionDownloadBlock ?? { report: null, package: null };
  const reportOutput = workspace.artifactStatus.outputs.report;
  const packageOutput = workspace.artifactStatus.outputs.verificationPackage;

  const reportDownloadable = reportStatus.available === true;
  const reportDisabledReason = reportDownloadable
    ? null
    : OUTPUT_STATE_COPY[reportOutput.state].reason("report");

  const packageDownloadable = packageStatus.available === true;
  const packageDisabledReason = packageDownloadable
    ? null
    : packageStatus.blocked
      ? (packageStatus.blockedReason ??
        "Verification package export is blocked by an export-governance gate.")
      : OUTPUT_STATE_COPY[packageOutput.state].reason("verification package");

  // A counter is a real number only when analytics are actually available.
  // Otherwise the honest answer is that we do not know — never "0".
  const counter = (value: number): string =>
    summary.analyticsAvailable ? String(value) : "Not available";

  /*
   * ARTIFACTS & VERSIONS (2026-10-06) — the truth header, the durable progress
   * card, the matched pairs and the updated-report dialog. Each reads fields an
   * older API does not send, and each degrades to the previous surface when
   * they are absent (the web deploys before the API).
   */
  const outputs = workspace.artifactStatus.outputs;
  const matched = workspace.artifactStatus.versions ?? null;
  const latestPair = matched?.versions.find((v) => v.latest) ?? null;
  const active = outputs.activeRequest ?? null;
  const progressShown = Boolean(active && active.recent);
  const newVersionOffered = outputs.newVersion?.action === NEW_VERSION_ACTION;
  // The ONE dialog, mounted by the page and shared with the Overview card.
  const openUpdatedReport = ctx.openUpdatedReport;
  // The SAME attention value the Overview card, the tab indicator and the
  // banner render — this tab does not classify freshness on its own.
  const attention = ctx.outputAttention;

  // The one control the SERVER offers for the record now, beside a failure.
  const recoveryAction =
    reportOutput.action !== "NONE" && reportOutput.action !== "REGENERATE" ? (
      <OutputActionButton ctx={ctx} kind="report" output={reportOutput} />
    ) : packageOutput.action !== "NONE" && packageOutput.action !== "REGENERATE" ? (
      <OutputActionButton ctx={ctx} kind="verificationPackage" output={packageOutput} />
    ) : newVersionOffered ? (
      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={openUpdatedReport}>{expansionCopy.text("Try the updated report again")}</button>
    ) : null;

  const headerActions = (
    <>
      {expansionCopy.text(newVersionOffered ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          // Primary only when the attention is UPDATE_AVAILABLE (newer
          // verification facts); an optional re-issue of a current report is a
          // secondary action.
          className={attention?.state === "UPDATE_AVAILABLE" ? "app-primary-action" : "app-secondary-action"}
          onClick={openUpdatedReport}
          disabled={ctx.generateOutputsBusy}
          data-testid="evidence-new-version"
          data-evidence-action="generate-updated-report"
          data-output-attention={attention?.state ?? ""}
        >{expansionCopy.text("Generate updated report")}</button>
      ) : null)}
      {expansionCopy.text(latestPair ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action"
          onClick={() => void ctx.downloadReportVersion(latestPair.reportVersion)}
          disabled={versionBlock.report !== null}
          title={expansionCopy.text(versionBlock.report ?? undefined)}
          data-evidence-disabled-reason={versionBlock.report ?? undefined}
          data-testid="truth-download-report"
          // The stable download hook the full-stack specs read (it lived on the
          // retired per-family card's "Download latest" button).
          data-evidence-artifact-download="report"
          data-evidence-artifact-downloadable={versionBlock.report === null ? "true" : "false"}
        >{expansionCopy.text("Download Report PDF v")}{latestPair.reportVersion}
        </button>
      ) : null)}
      {expansionCopy.text(latestPair?.package && workspace.artifactStatus.packageAccess?.fullForensic !== false ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action"
          onClick={() => void ctx.downloadVerificationPackageVersion(latestPair.package!.version)}
          disabled={versionBlock.package !== null}
          title={expansionCopy.text(versionBlock.package ?? undefined)}
          data-evidence-disabled-reason={versionBlock.package ?? undefined}
          data-testid="truth-download-package"
          data-evidence-artifact-download="package"
          data-evidence-artifact-downloadable={versionBlock.package === null ? "true" : "false"}
        >{expansionCopy.text("Download Verification Package ZIP v")}{latestPair.package.version}
        </button>
      ) : null)}
    </>
  );

  return (
    <>
      {expansionCopy.text(stalePending ? (
        <div
          className="app-alert app-alert--warn"
          role="status"
          data-evidence-section="artifact-stale-pending"
        >
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Report generation is taking longer than usual")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The request is still queued or being processed — reports are produced in turn, so a busy period can delay this one by several minutes. The signed evidence record is preserved, with its chain of custody and integrity intact. This page keeps checking on its own; you can also re-check now, or contact support if this persists.")}</p>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action"
            onClick={() => {
              setStalePending(false);
              setPollStartedAt(null);
              void loadWorkspace();
            }}
            data-evidence-action="artifact-stale-refresh"
          >{expansionCopy.text("Re-check status")}</button>
        </div>
      ) : null)}

      {/* ==================================================================
          THE OUTPUT LIFECYCLE PANEL — TOTAL OVER THE CANONICAL STATE.
          ==================================================================
          RELIABILITY CLOSURE (2026-09-09). The chain that stood here handled
          four of the eight states and fell through to `null` for the rest,
          which produced two defects:

            * READY is the ONLY state whose canonical action is REGENERATE, and
              READY rendered nothing — so the regeneration path in
              `GenerateOutputsButton`, confirmation dialog included, was
              unreachable code. A customer could not create a new version from
              the surface that owns versions.
            * QUEUED and GENERATING rendered nothing, so the moment a person
              clicked Generate the panel they were looking at went blank. The
              only trace of their click was the reason text on a disabled
              download button.

          It is a switch over `EvidenceOutputState` now, so a new state is a
          compile error rather than a silent empty panel. */}
      {expansionCopy.text(matched ? (
        <ArtifactTruthHeader
          latest={latestPair}
          trust={outputs.trust ?? null}
          freshness={outputs.freshness ?? null}
          activeRequest={active}
          formatDateTime={formatUserDateTime}
          formatBytes={formatBytes}
          actions={headerActions}
        />
      ) : null)}
      {expansionCopy.text(active && progressShown ? (
        <OutputProgressCard request={active} recoveryAction={recoveryAction} />
      ) : null)}
      <ArtifactLifecyclePanel
        ctx={ctx}
        output={reportOutput}
        progressShown={progressShown}
        onOpenUpdatedReport={matched ? null : openUpdatedReport}
      />
      <PackageRecoveryPanel
        ctx={ctx}
        report={reportOutput}
        pkg={packageOutput}
        progressShown={progressShown}
      />
      <MissingStoredArtifactBanner
        missing={ctx.missingStoredArtifacts}
        reportStatus={reportStatus}
        packageStatus={packageStatus}
      />

      {/* MANAGE VERIFICATION PAGE (disclosure model 2026-10-18) — the ONE
          control for the record's permanent verification page: the same page
          the report's QR code and the package carry. Every finalized record
          has it; the owner chooses what it discloses. Secure reviewer shares
          (pvs_) sit directly below it. The tenant is the RECORD's workspace
          (evidence.teamId), never an optional reviewer workflow. */}
      <section className="evidence-detail-verify-card-host" data-evidence-section="latest-artifacts">
        <div data-latest-artifact="verify">
          <ManageVerificationPagePanel
            evidenceId={evidenceId}
            teamId={workspace.evidence.teamId ?? workspace.reviewWorkflow?.teamId ?? null}
            onChanged={() => void loadWorkspace()}
          />
        </div>
        <ReviewerSharesPanel
          evidenceId={evidenceId}
          teamId={workspace.evidence.teamId ?? workspace.reviewWorkflow?.teamId ?? null}
          onChanged={() => void loadWorkspace()}
        />
      </section>

      {/* Only when something is downloadable: a downloads incident is about
          the download controls below, not about the record. */}
      {expansionCopy.text(reportDownloadable || packageDownloadable ? (
        <RuntimeStatusBanner requires={["downloads"]} />
      ) : null)}
      {matched ? (
        <MatchedVersionHistory
          history={matched}
          formatDateTime={formatUserDateTime}
          formatBytes={formatBytes}
          onDownloadReportVersion={(v) => void ctx.downloadReportVersion(v)}
          onDownloadPackageVersion={(v) => void ctx.downloadVerificationPackageVersion(v)}
          onDownloadExternalPackageVersion={(v) => void ctx.downloadExternalDisclosurePackageVersion(v)}
          packageAccess={workspace.artifactStatus.packageAccess ?? null}
          downloadBlock={versionBlock}
          latestPackageAction={
            packageOutput.action !== "NONE" && packageOutput.action !== "REGENERATE" ? (
              <OutputActionButton ctx={ctx} kind="verificationPackage" output={packageOutput} />
            ) : null
          }
        />
      ) : (
        <ArtifactHistorySection
          history={workspace.artifactVersions.history}
          onDownloadReport={() => void downloadReport()}
          onDownloadVerificationPackage={() => void downloadVerificationPackage()}
          onDownloadReportVersion={(v) => void ctx.downloadReportVersion(v)}
          onDownloadVerificationPackageVersion={(v) =>
            void ctx.downloadVerificationPackageVersion(v)
          }
          formatDateTime={formatUserDateTime}
          formatBytes={formatBytes}
          evidenceId={evidenceId}
          teamId={workspace.evidence.teamId}
          reportDownloadable={reportDownloadable}
          reportDisabledReason={reportDisabledReason}
          packageDownloadable={packageDownloadable}
          packageDisabledReason={packageDisabledReason}
          versionDownloadBlock={versionBlock}
        />
      )}

      <section
        className="evidence-detail-sharing"
        data-evidence-section="public-verification-sharing"
      >
        <div className="evidence-detail-sharing__head">
          <span className="evidence-detail-sharing__icon" aria-hidden="true">
            <Globe size={20} strokeWidth={2} />
          </span>
          <div className="evidence-detail-sharing__copy">
            <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-sharing__title">{expansionCopy.text("Public verification & sharing")}</h2>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-sharing__description">{expansionCopy.text("External verification and export activity")}</p>
          </div>
        </div>

        {/* One bare row of label/value pairs inside the card, not a grid of
            sub-cards: these are columns of one activity summary. */}
        <div className="evidence-detail-sharing-grid" data-evidence-facts-grid>
          {[
            {
              label: "Verification page",
              value: verificationPageDisplay(verificationPageState?.label, expansionCopy.locale),
            },
            { label: "Public views", value: counter(summary.publicViewCount) },
            {
              label: "Report download links",
              value: counter(summary.reportDownloadCount),
            },
            {
              label: "Package download links",
              value: counter(summary.verificationPackageDownloadCount),
            },
            {
              label: "Last public view",
              value: formatValue(formatUserDateTime(summary.lastPublicViewAt)),
            },
          ].map((item) => (
            <div
              key={item.label}
              className="evidence-detail-sharing-fact"
            >
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-sharing-fact__label">{expansionCopy.text(item.label)}</span>
              <span className="evidence-detail-sharing-fact__value">{item.value}</span>
            </div>
          ))}
        </div>
      </section>

    </>
  );
}
