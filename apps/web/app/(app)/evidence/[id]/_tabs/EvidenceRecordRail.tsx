/**
 * Evidence Record — shared right rail.
 *
 * ONE authority for every tab. It is rendered once by the route orchestrator
 * beside the active tab panel, so Overview, Integrity, Custody and every later
 * tab receive the same structure; no tab may grow a rail of its own.
 *
 * It lives in its own file rather than inline in page.tsx because the
 * orchestrator is held under a byte-size guard whose purpose is to stop
 * presentation accumulating in the route file.
 *
 * GROUPING. Four semantic sections: Risk Signals, Review Workflow,
 * Attributes, Public Verification. `Case` and `Due date` previously sat inside
 * Review Workflow, which read as if they described the workflow rather than
 * the record; they are record attributes and now have their own section. This
 * is a grouping and heading correction only — the same values come from the
 * same projections, no field was added and no capability rule changed.
 */

"use client"; import { verificationPageDisplay } from "../../../../../lib/translation-closure-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

// The rail's states are LABELLED FACTS in a key/value column, not states a
// dense row is scanned by — so they are text, and the label beside them is
// what tells the reader which fact they are.
import { reviewPriorityLabel, reviewWorkflowStateLabel } from "@proovra/shared";

import { AppStatusText } from "../../../../../components/app-primitives";
import { formatUserDateTime } from "../../../../../lib/date";
import {
  getPriorityTone,
  getWorkflowStatusTone,
  type VerificationPageState,
} from "./_lib";
import type { ReviewWorkspaceResponse } from "../review-workspace-types";

/** Whether a case is expected — the shared policy, said in words. */
const CASE_POLICY_LABEL: Readonly<Record<"OPTIONAL" | "RECOMMENDED" | "REQUIRED", string>> = {
  OPTIONAL: "Optional",
  RECOMMENDED: "Recommended",
  REQUIRED: "Required",
};

export function EvidenceRecordRail({
  workspace,
  verificationPage,
  shareUrl,
}: {
  workspace: ReviewWorkspaceResponse;
  /** The verification page's access + disclosure, from describeVerificationPageState. */
  verificationPage: VerificationPageState | null;
  shareUrl: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const attention = workspace.attention;
  const signals = (attention?.items ?? []).filter((i) => i.placement === "SIGNAL");
  const requiredAbove = (attention?.items ?? []).some((i) => i.category === "ACTION_REQUIRED");
  const caseAssignment = attention?.caseAssignment;
  return (
    <aside data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="evidence-detail-sidebar"
      data-evidence-sidebar="status-and-next-action"
    >
      <section
        className="evidence-detail-side-block"
        data-evidence-side="risk-signals"
      >
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-rail-heading">{expansionCopy.text("Risk Signals")}</h2>
        {/* ADVISORY SIGNALS ONLY (2026-10-23), from the server's
            classification: a positive state is not a risk, provenance lives
            in the provenance context, and an item that needs action is in the
            strip above — never repeated here as a large card. */}
        {expansionCopy.text(!attention ? (
          // No classification is not "no risk" (audit F14).
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted evidence-detail-rail-note" data-evidence-risk-unavailable>{expansionCopy.text("Risk signals could not be read.")}</p>
        ) : signals.length === 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted evidence-detail-rail-note" data-evidence-risk-empty>
            {expansionCopy.text(requiredAbove
              ? "Issues that need action are listed under What needs attention."
              : "No current risk signals.")}
          </p>
        ) : (
          <ul className="evidence-detail-rail-signals">
            {expansionCopy.text(signals.map((signal) => (
              <li key={signal.code} data-evidence-risk-code={signal.code} data-tone={signal.tone}>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-rail-signals__kind">{expansionCopy.text("Advisory")}</span>
                <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(signal.label)}</strong>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted">{expansionCopy.text(signal.detail)}</span>
              </li>
            )))}
          </ul>
        ))}
      </section>

      <section
        className="evidence-detail-side-block"
        data-evidence-side="operational-summary"
      >
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-rail-heading">{expansionCopy.text("Review Workflow")}</h2>
        {/* A COMPACT, NON-DUPLICATIVE SUMMARY (2026-10-24): the Review tab is
            the authority; the rail says where the review stands in one line —
            workflow state and current-round decision, separately — and links
            there. */}
        <AppStatusText
          tone={getWorkflowStatusTone(workspace.reviewWorkflow.status)}
        >
          {expansionCopy.text(reviewWorkflowStateLabel(workspace.reviewWorkflow.status))}
        </AppStatusText>
        <p className="evidence-detail-rail-field__value" data-evidence-rail-review>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-evidence-rail-decision>{expansionCopy.locale === "de" ? "Entscheidung: " : expansionCopy.text("Decision: ")}{expansionCopy.text(workspace.reviewWorkflow.decisionLabel ?? "No decision")}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted" data-evidence-rail-priority>
            <span
              className="evidence-detail-rail-dot"
              data-tone={getPriorityTone(workspace.reviewWorkflow.priority)}
              aria-hidden="true"
            />
            {expansionCopy.text(reviewPriorityLabel(workspace.reviewWorkflow.priority))}{expansionCopy.text(" priority")}</span>
        </p>
        <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-inline-link" href="?tab=review#workflow" data-evidence-rail-open-review>{expansionCopy.text("Open review")}</a>
      </section>

      <section
        className="evidence-detail-side-block"
        data-evidence-side="attributes"
      >
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-rail-heading">{expansionCopy.text("Attributes")}</h2>
        <div className="evidence-detail-rail-field">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-rail-field__label">{expansionCopy.text("Case")}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-rail-field__value" data-evidence-rail-case>
            {expansionCopy.text(workspace.relationships.caseName
              ? workspace.relationships.caseName
              : caseAssignment?.restricted
                ? "Linked to a case you cannot open"
                : `None · ${CASE_POLICY_LABEL[caseAssignment?.policy ?? "OPTIONAL"]}`)}
          </span>
        </div>
        {/* A due date is stated when one is SET. "Not available" for a date
            nobody was asked to set read as missing data. */}
        {expansionCopy.text(workspace.reviewWorkflow.dueAt ? (
          <div className="evidence-detail-rail-field">
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-rail-field__label">{expansionCopy.text("Review due")}</span>
            <span className="evidence-detail-rail-field__value">
              {formatUserDateTime(workspace.reviewWorkflow.dueAt)}
            </span>
          </div>
        ) : null)}
      </section>

      {/* Phase CAPTURE-CLOSURE Part C — compact verification-page shortcut.
          The rail carries the page's state (access · disclosure) and a
          shortcut link; the controls live in the Artifacts tab. */}
      <section
        className="evidence-detail-side-block"
        data-evidence-side="public-verification-shortcut"
      >
        <div className="evidence-detail-rail-heading-row">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-rail-heading">{expansionCopy.text("Verification page")}</h2>
          <AppStatusText tone={verificationPage?.tone ?? "slate"}>
            {verificationPageDisplay(verificationPage?.label ?? "State unavailable", expansionCopy.locale)}
          </AppStatusText>
        </div>
        {expansionCopy.text(shareUrl ? (
          <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            href={shareUrl}
            className="evidence-detail-inline-link"
            target="_blank"
            rel="noreferrer"
            data-evidence-side-publish-link
          >{expansionCopy.text("Open verification surface")}</a>
        ) : (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-muted evidence-detail-rail-note">
            {expansionCopy.text(verificationPage?.detail ?? "The verification page's state is not available.")}
          </p>
        ))}
      </section>
    </aside>
  );
}
