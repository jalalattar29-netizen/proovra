"use client";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";

/**
 * Phase C4/D6 (UI) — Validated citation chip. Renders ONLY server-approved
 * citations (the backend already dropped invalid/stale/cross-tenant/invented
 * ones). Uses the server-generated `route` — never a model URL. If a route is
 * missing it renders as plain text ("source unavailable"), never a broken link.
 *
 * PRESENTATION AUTHORITY. This component is shared by four copilot surfaces
 * (evidence detail, case, reviewer ops, operations intelligence), so its
 * styling lives in the shared `app-primitives.css` authority as
 * `.app-copilot-citation*` — never in a route stylesheet, which would leave
 * the other three consumers unstyled. No inline style remains here: every
 * declaration was static, so none of it needed to be computed in JS.
 */
import Link from "next/link";

export type CopilotCitationData = {
  type: string;
  objectId: string;
  displayLabel: string;
  route: string;
  objectVersion: number | null;
};

const TYPE_LABEL: Record<string, string> = {
  EVIDENCE_RECORD: "Evidence",
  CASE: "Case",
  CUSTODY_EVENT: "Custody",
  VERIFICATION_SIGNAL: "Signal",
  REVIEW_ASSIGNMENT: "Assignment",
  REVIEW_DECISION: "Decision",
  REPORT: "Report",
  VERIFICATION_PACKAGE: "Package",
  POLICY: "Policy",
  WORKFLOW_STATUS: "Workflow",
};

// PRO-AI1-05 — one leading slash only: "//host" is protocol-relative and
// would leave the application (stored runs may still carry such a route).
const SAFE_ROUTE = /^\/(?!\/)[a-z0-9/_:.[\]-]*$/i;

export function CopilotCitation({ citation }: { citation: CopilotCitationData }) {
  const closureCopy = useClosureCopy();
  const germanEvidence = closureCopy.locale === "de" && citation.type === "EVIDENCE_RECORD";
  const typeLabel = germanEvidence ? "Beweismittel" : TYPE_LABEL[citation.type] ?? "Source";
  const label =
    (germanEvidence ? citation.displayLabel.replace(/^Evidence Record (?=[a-f0-9-]{36}$)/i, "Beweisdatensatz ") : citation.displayLabel) +
    (citation.objectVersion != null ? ` · v${citation.objectVersion}` : "");
  const linkable = Boolean(citation.route) && SAFE_ROUTE.test(citation.route);

  const inner = (
    <span className="app-chip app-copilot-citation">
      <span className="app-chip__tag app-copilot-citation__type">{typeLabel}</span>
      <span className="app-copilot-citation__label">{label}</span>
    </span>
  );

  if (!linkable) {
    return (
      <span data-closure-ui={closureCopy.locale} title={closureCopy.text("Source no longer available")} className="app-copilot-citation--unavailable">
        {inner}
      </span>
    );
  }
  return (
    <Link href={citation.route} className="app-link" title={germanEvidence ? "Beweismittel öffnen" : closureCopy.text(`View ${typeLabel} source`)}>
      {inner}
    </Link>
  );
}

export function CopilotCitationList({ citations }: { citations: CopilotCitationData[] }) {
  const closureCopy = useClosureCopy();
  if (!citations || citations.length === 0) {
    return <span data-closure-ui={closureCopy.locale} className="app-copilot-citation-empty">{closureCopy.text("No validated sources.")}</span>;
  }
  return (
    <div data-closure-ui={closureCopy.locale} className="app-copilot-citation-list">
      {citations.map((c) => (
        <CopilotCitation key={`${c.type}:${c.objectId}:${c.objectVersion ?? ""}`} citation={c} />
      ))}
    </div>
  );
}
