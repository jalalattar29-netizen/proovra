"use client";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";

/**
 * Phase P4 (UI) — Evidence Copilot on the Evidence detail page.
 * Structured Evidence-Operations assistant for ONE authorized record.
 * Advisory only; deterministic integrity facts are explained, never decided.
 */
import { buildCopilotIdempotencyKey, identifierLabel } from "@proovra/shared";
import { aiPanelFailure } from "../../lib/ai/assistant-state";
import { useState } from "react";

import { apiFetch, isApiResponseError } from "../../lib/api";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
// RELIABILITY CLOSURE (2026-09-09) — the ONE reader of the typed generation
// outcome, shared with Evidence Detail and the Reports page.
import {
  readGenerationOutcome,
  type GenerationResponse,
} from "../../lib/evidence/generation-outcome";
import { CopilotCitationList, type CopilotCitationData } from "./CopilotCitation";
import { useOptionalPlatformContext } from "../../lib/platform-context/PlatformContextProvider";

/**
 * B6-F-30 (free-user audit 0ea0) — the reviewer-assignment link leads to the
 * reviewer console (/review), which exists only where the plan includes
 * reviewer operations AND the actor holds REVIEWER_OPS_VIEW (the route's own
 * gate, routeRegistry `/review`). The server offered it on record state alone,
 * so a Free owner was sent into the paid surface. Until the API checks the
 * destination (CROSS-LANE), the panel offers it only where the envelope says
 * the destination opens; no envelope, no link.
 */
export function reviewerAssignmentReachable(
  envelope: { capabilities?: Partial<Record<string, boolean>> | null; planFeatures?: { reviewerOperationsIncluded?: boolean } | null } | null | undefined,
): boolean {
  return envelope?.capabilities?.REVIEWER_OPS_VIEW === true && envelope?.planFeatures?.reviewerOperationsIncluded === true;
}

type EvidenceCopilotData = {
  operationalSummary: string;
  missingContext: string[];
  integritySignalExplanations: string[];
  custodyObservations: string[];
  timestampingObservations: string[];
  reportReadiness: string[];
  packageReadiness: string[];
  reviewerPreparation: string[];
  workflowGaps: string[];
  suggestedNavigation: string[];
  suggestedActions: string[];
  citations: CopilotCitationData[];
  advisoryBoundary: string;
};

type RunResult = {
  status: string;
  decision?: string;
  data?: EvidenceCopilotData;
  droppedCitations?: number;
  versionMeta?: { outputSchemaVersion?: string; contextObjectRevisions?: Array<{ id: string; revision: string }> };
};

type ServerAction = {
  suggestionId: string;
  actionType: string;
  displayLabel: string;
  reason: string;
  riskLevel: string;
  /** The exact change proposed; `intent` is sent with the request. */
  proposedChange?: { intent?: string | null; reportVersion?: number | null } | null;
};

/** The intents a suggestion may carry. Anything else sends none. */
function suggestionIntent(
  action: ServerAction | undefined,
): "GENERATE" | "RETRY" | "RECOVER" | null {
  const intent = action?.proposedChange?.intent;
  return intent === "GENERATE" || intent === "RETRY" || intent === "RECOVER"
    ? intent
    : null;
}

/**
 * What confirming does, per intent — stated from what the server will run.
 * A package recovery reuses the stored report and creates no report version.
 */
function suggestionConsequence(intent: "GENERATE" | "RETRY" | "RECOVER" | null): string {
  switch (intent) {
    case "RECOVER":
      return "Rebuilds this record's verification package from its existing report. The report is not changed and no new version is created; evidence bytes, hashes, custody and timestamps are untouched.";
    case "RETRY":
      return "Retries the failed attempt through the standard endpoint. It does not alter evidence bytes, hashes, custody, or verification state.";
    default:
      return "Generates this record's report and verification package through the standard endpoint. It does not alter evidence bytes, hashes, custody, or verification state.";
  }
}

type UiState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; code: string; message: string; settingsHref?: string | null }
  | { kind: "result"; result: RunResult; serverActions: ServerAction[] };

const SECTIONS: Array<{ key: keyof EvidenceCopilotData; label: string; de: string }> = [
  { key: "missingContext", label: "Missing context", de: "Fehlender Kontext" },
  { key: "integritySignalExplanations", label: "Integrity signals (explained)", de: "Integritätssignale im Überblick" },
  { key: "custodyObservations", label: "Custody observations", de: "Hinweise zur Beweismittelkette" },
  { key: "timestampingObservations", label: "Timestamping (TSA / OTS)", de: "Zeitstempel (TSA / OTS)" },
  { key: "reportReadiness", label: "Report readiness", de: "Berichtsstatus" },
  { key: "packageReadiness", label: "Verification Package readiness", de: "Status des Verifizierungspakets" },
  { key: "reviewerPreparation", label: "Reviewer preparation", de: "Vorbereitung der Prüfung" },
  { key: "workflowGaps", label: "Workflow gaps", de: "Lücken im Ablauf" },
  { key: "suggestedNavigation", label: "Where to look next", de: "Weiterführende Bereiche" },
  { key: "suggestedActions", label: "Operational guidance", de: "Empfohlene Schritte" },
];

/**
 * Phase P4 — human-confirmed suggested action. AI proposes; the HUMAN sees the
 * exact change and confirms; the EXISTING canonical endpoint executes with
 * normal authorization + audit. Never one-click, never automatic.
 */
function ConfirmedActionBar({
  evidenceId,
  serverActions,
  onOutputsRequested,
}: {
  evidenceId: string;
  serverActions: ServerAction[];
  onOutputsRequested?: () => void;
}) {
  const closureCopy = useClosureCopy();
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canOpenReview = reviewerAssignmentReachable(useOptionalPlatformContext()?.envelope);
  /*
   * The action exists only when the SERVER offered one. It derives the offer
   * from the canonical output projection now — plan, funding and lifecycle —
   * rather than from `_count.reports > 0`, which offered "Generate Report" on
   * FREE records and "Regenerate Report" on downgraded ones, both of whose
   * canonical action is NONE.
   */
  const generationAction = serverActions.find(
    (a) =>
      a.actionType === "GENERATE_REPORT" ||
      a.actionType === "RETRY_ELIGIBLE_REPORT",
  );
  const canGenerateReport = Boolean(generationAction);
  const intent = suggestionIntent(generationAction);

  async function executeRegenerateReport() {
    if (busy) return;
    setBusy(true);
    try {
      /*
       * RELIABILITY CLOSURE (2026-09-09) — 202 IS NOT PROOF OF ANYTHING.
       *
       * This awaited the call, ignored the body, and reported success. The
       * endpoint answers 202 for EVERY outcome — accepted, collapsed, refused
       * as not-included, blocked, terminal, or lost to a queue outage — because
       * from the caller's side the request was made either way. So the panel
       * told the operator their regeneration had been "queued through the
       * standard audited workflow" for requests the server had just declined,
       * and the catch below never fired because nothing threw.
       *
       * It now reads the typed outcome through the same reader Evidence Detail
       * and the Reports page use.
       */
      const read = readGenerationOutcome(
        (await apiFetch(`/v1/evidence/${evidenceId}/reports/regenerate`, {
          method: "POST",
          body: JSON.stringify(intent ? { intent } : {}),
        })) as GenerationResponse,
      );
      setOutcome(read.message);
    } catch (err) {
      const status = (err as { statusCode?: unknown })?.statusCode;
      setOutcome(
        status === 403
          ? "You are not permitted to generate or recover outputs for this record."
          : status === 409
            ? // The server's own reason sentence (escalated, integrity review, …).
              toSafeUserError(err, {
                message: "This action is not available for the record right now.",
              }).message
            : "The action could not be completed. The standard evidence workflow is unaffected.",
      );
    } finally {
      setBusy(false);
      setConfirming(false);
      // The record's panels re-read what the server now says.
      onOutputsRequested?.();
    }
  }

  return (
    <div data-closure-ui={closureCopy.locale} className="evd-block--divided">
      <strong>{closureCopy.text("Suggested actions")}</strong>
      <p className="evd-muted evd-muted--small evd-block--tight">{closureCopy.text("Actions run through the standard PROOVRA workflow with your normal permissions and audit logging. Nothing runs without your confirmation.")}</p>
      {serverActions.filter((a) => a.actionType === "OPEN_MISSING_METADATA").map((a) => (
        <a key={a.suggestionId} className="app-secondary-action" href={`/evidence/${evidenceId}?tab=overview#record-summary`}>
          {closureCopy.locale === "de" ? "Metadaten öffnen" : a.displayLabel}
        </a>
      ))}
      {!canOpenReview ? null : serverActions.filter((a) => a.actionType === "OPEN_REVIEWER_ASSIGNMENT").map((a) => (
        <a key={a.suggestionId} className="app-secondary-action" href="/review" title={closureCopy.locale === "de" ? "Prüfzuweisung öffnen" : a.reason}>
          {closureCopy.locale === "de" ? "Prüfzuweisung öffnen" : a.displayLabel}
        </a>
      ))}
      {!canGenerateReport ? null : !confirming ? (
        <button className="app-secondary-action" onClick={() => setConfirming(true)} disabled={busy}>
          {/* The server's own label for the verb it offered. This said
              "Generate / regenerate Report…" — one control naming two
              operations, because the panel could not tell which one it was
              offering. */}
          {generationAction?.displayLabel ?? closureCopy.text("Generate report & verification package")}
        </button>
      ) : (
        <div
          className="app-inner-surface app-panel__body"
          role="dialog"
          aria-modal="true"
          aria-label={closureCopy.text(`Confirm: ${generationAction?.displayLabel ?? "generate outputs"}`)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !busy) setConfirming(false);
          }}
        >
          <p className="evd-paragraph evd-block--tight">
            <strong>{closureCopy.text("Confirm:")}</strong> {suggestionConsequence(intent)}
          </p>
          <div className="evd-actions">
            {/* autoFocus moves keyboard/screen-reader focus into the dialog. */}
            <button className="app-primary-action" onClick={() => void executeRegenerateReport()} disabled={busy} aria-busy={busy} autoFocus>
              {busy ? closureCopy.text("Queuing…") : closureCopy.text("Confirm and run")}
            </button>
            <button className="app-secondary-action" onClick={() => setConfirming(false)} disabled={busy}>{closureCopy.text("Cancel")}</button>
          </div>
        </div>
      )}
      {outcome ? <div className="app-alert evd-block--tight" role="status" aria-live="polite">{outcome}</div> : null}
    </div>
  );
}

export function EvidenceCopilotPanel({
  evidenceId,
  analysisRevision,
  aiEnabled = true,
  onOutputsRequested,
}: {
  /** Called after a confirmed output request, so the record re-reads its state. */
  onOutputsRequested?: () => void;
  evidenceId: string;
  /**
   * THE CONCURRENCY AUTHORITY — opaque, server-computed, carried verbatim.
   *
   * This was `evidenceVersion?: number`, built by the caller with `?? 0`.
   * `undefined` now means the projection carried no revision, which disables
   * the run rather than analyzing a record nobody can say is current.
   */
  analysisRevision?: string;
  aiEnabled?: boolean;
}) {
  const closureCopy = useClosureCopy();
  const [state, setState] = useState<UiState>({ kind: "idle" });

  async function run() {
    if (state.kind === "loading") return;
    // FAIL CLOSED. Without a revision there is nothing to compare, so the
    // run is not attempted at all rather than sent for the server to refuse.
    if (analysisRevision === undefined) return;
    setState({ kind: "loading" });
    try {
      const res = (await apiFetch(`/v1/ai/evidence/${evidenceId}/copilot`, {
        method: "POST",
        headers: { "content-type": "application/json", "accept-language": closureCopy.locale === "de" ? "de" : "en" },
        body: JSON.stringify({
          evidenceRevision: analysisRevision,
          processingMode: "METADATA_ONLY",
          // ONE bounded builder, as on every other surface. This was
          // `${evidenceId}:${evidenceVersion ?? 0}` — a key that did not
          // change when the record did, so a retry after a genuine change
          // could be de-duplicated into the previous answer.
          idempotencyKey: buildCopilotIdempotencyKey({
            scope: "evidence",
            scopeId: evidenceId,
            selection: [evidenceId],
            revisions: { [evidenceId]: analysisRevision },
            mode: "METADATA_ONLY",
          }),
        }),
      })) as { data?: RunResult; status?: string; serverActions?: ServerAction[] };
      setState({ kind: "result", result: res.data ?? (res as RunResult), serverActions: res.serverActions ?? [] });
    } catch (err) {
      if (isApiResponseError(err)) {
        // PRO-AI1C-04 — the shared classifier, code first: a spent allowance
        // or a plan refusal is said as such, not as "too many requests".
        const failure = aiPanelFailure(err, friendly);
        setState({ kind: "error", code: err.code ?? String(err.statusCode), message: failure.message, settingsHref: failure.settingsHref });
      } else {
        setState({ kind: "error", code: "NETWORK", message: "Could not reach the AI service. Evidence workflows are unaffected." });
      }
    }
  }

  if (!aiEnabled) return null;

  return (
    <section data-closure-ui={closureCopy.locale} className="app-panel app-panel__body" aria-label={closureCopy.text("Evidence Copilot")}>
      <div className="evd-header">
        <h3 className="evd-title">{closureCopy.text("Evidence Copilot")}</h3>
        <span className="evd-actions">
          <span className="app-chip app-chip--ai">{closureCopy.text("AI-generated")}</span>
          <span className="app-chip">{closureCopy.text("Advisory only")}</span>
          <span className="app-chip">{closureCopy.text("Metadata only")}</span>
        </span>
      </div>
      <p className="evd-muted evd-block--tight">{closureCopy.text("Explains this record's operational state — missing context, deterministic integrity/custody/timestamping signals, and report/package readiness. It never determines truth, authenticity, or admissibility.")}</p>
      <div className="evd-actions evd-block--tight">
        {analysisRevision === undefined && (
          <span role="status" className="evd-muted">
            {closureCopy.locale === "de"
              ? "Die aktuelle Datensatzversion ist nicht verfügbar. Bitte laden Sie die Seite neu."
              : "The current record revision is unavailable. Please reload the page."}
          </span>
        )}
        <button className="app-primary-action" onClick={run} disabled={state.kind === "loading" || analysisRevision === undefined} aria-busy={state.kind === "loading"}>
          {state.kind === "loading" ? closureCopy.text("Analyzing…") : state.kind === "result" ? closureCopy.text("Re-run") : closureCopy.text("Run Evidence Copilot")}
        </button>
        <span aria-live="polite" className="app-visually-hidden">
          {state.kind === "loading" ? closureCopy.text("Analyzing evidence record") : state.kind === "result" ? closureCopy.text("Evidence Copilot result ready") : ""}
        </span>
      </div>

      {state.kind === "error" ? (
        <div className="app-alert app-alert--warn evd-block" role="alert">
          {state.message} <span className="evd-muted">{closureCopy.text("(")}{closureCopy.text(identifierLabel(state.code))}{closureCopy.text(")")}</span>
          {state.settingsHref ? (
            <>
              {" "}
              <a href={state.settingsHref} className="app-link">{closureCopy.text("See AI usage in Settings")}</a>
            </>
          ) : null}
        </div>
      ) : null}
      {state.kind === "result" ? (
        <ResultView
          result={state.result}
          serverActions={state.serverActions}
          onRetry={run}
          onOutputsRequested={onOutputsRequested}
        />
      ) : null}
    </section>
  );
}

function ResultView({
  result,
  serverActions,
  onRetry,
  onOutputsRequested,
}: {
  result: RunResult;
  serverActions: ServerAction[];
  onRetry?: () => void;
  onOutputsRequested?: () => void;
}) {
  const closureCopy = useClosureCopy();
  if (result.status === "provider_unavailable") return <div data-closure-ui={closureCopy.locale} className="app-alert evd-block">{closureCopy.text("AI is currently unavailable. Evidence workflows are unaffected.")}</div>;
  if (result.status === "policy_denied") return <div data-closure-ui={closureCopy.locale} className="app-alert evd-block">{closureCopy.text("Evidence AI is disabled for this workspace ")}{result.decision ? ` (${identifierLabel(result.decision)})` : ""}{closureCopy.text(".")}</div>;
  if (result.status === "schema_error") {
    // The response is DISCARDED and never rendered. The user gets an actionable
    // control rather than a dead end; the internal category is logged
    // server-side and deliberately not shown here.
    return (
      <div data-closure-ui={closureCopy.locale} className="app-alert app-alert--warn evd-block" role="alert" data-copilot-schema-error>
        <p className="evd-paragraph">{closureCopy.text("The AI response did not meet PROOVRA's output contract and was discarded. Nothing from it was saved or shown.")}</p>
        {onRetry ? (
          <button type="button" className="app-secondary-action" onClick={onRetry} data-copilot-retry>{closureCopy.text("Try again")}</button>
        ) : null}
      </div>
    );
  }
  const data = result.data;
  if (result.status === "blocked_prohibited_claim" || !data) {
    return <div data-closure-ui={closureCopy.locale} className="app-alert app-alert--warn evd-block">{closureCopy.text("The AI output contained language PROOVRA cannot present and was blocked.")}</div>;
  }
  return (
    <div data-closure-ui={closureCopy.locale} className="evd-stack evd-block">
      <div>
        <strong>{closureCopy.text("Operational summary")}</strong>
        <p className="evd-paragraph">{data.operationalSummary}{data.operationalSummary.length >= 990 && !/[.!?…]$/u.test(data.operationalSummary.trimEnd()) ? "…" : ""}</p>
      </div>
      {SECTIONS.map(({ key, label, de }) => {
        const items = data[key] as string[];
        if (!Array.isArray(items) || items.length === 0) return null;
        return (
          <div data-closure-ui={closureCopy.locale} key={key}>
            <strong>{closureCopy.locale === "de" ? de : label}</strong>
            <ul className="evd-bullets">
              {items.map((t, i) => <li key={i}>{t}</li>)}
            </ul>
          </div>
        );
      })}
      <div>
        <strong>{closureCopy.text("Validated sources")}</strong>
        <div className="app-copilot-sources"><CopilotCitationList citations={data.citations} /></div>
        {result.droppedCitations ? <p className="evd-muted evd-muted--small evd-block--tight">{result.droppedCitations}{closureCopy.text(" unverifiable citation(s) were removed.")}</p> : null}
      </div>
      <ConfirmedActionBar
        evidenceId={evidenceIdOfResult(result)}
        serverActions={serverActions}
        onOutputsRequested={onOutputsRequested}
      />
      <p className="evd-muted evd-muted--small evd-block--divided">{closureCopy.locale === "de"
        ? "Die KI dient nur zur Beratung. Sie trifft keine Feststellungen zu Wahrheit, Echtheit, Urheberschaft, Identität, Absicht, Haftung, Betrug oder rechtlicher Zulässigkeit."
        : data.advisoryBoundary}</p>
    </div>
  );
}

function evidenceIdOfResult(result: RunResult): string {
  return result.versionMeta?.contextObjectRevisions?.[0]?.id ?? "";
}

function friendly(status: number): string {
  switch (status) {
    case 401: return "Please sign in again.";
    case 403: return "You are not permitted to run AI on this record, or it is disabled by policy.";
    case 404: return "This evidence record is no longer accessible.";
    case 409: return "The record changed since this page loaded. Refresh and try again.";
    case 429: return "Too many AI requests. Please wait a moment.";
    default: return "The AI request could not be completed. Evidence workflows are unaffected.";
  }
}
