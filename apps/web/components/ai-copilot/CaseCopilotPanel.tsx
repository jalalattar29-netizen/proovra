"use client";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";

/**
 * Phase D1/D2/C5/C6 (UI) — Case Copilot on the Case page.
 *
 * WHAT IT IS. It compares the METADATA of evidence an operator explicitly
 * selects — title, type, mime type, status, verification status, whether a
 * report and a package exist, when it was created — and returns an advisory
 * reading of the case: timeline highlights, categories of evidence that appear
 * missing, workflow gaps, metadata that conflicts between records, reviewer
 * preparation notes, a disclosure checklist and open questions. Every
 * substantive observation carries a citation the server resolved against real
 * records; unresolvable ones are dropped before the response is sent.
 *
 * Advisory only. No auto-run. Raw evidence content is never sent. Nothing here
 * is a finding of authenticity, factual truth or admissibility.
 *
 * WHAT WENT WRONG, AND WHERE IT IS FIXED
 * ---------------------------------------------------------------------------
 * Selecting TWO records always failed with "Invalid selection. (INVALID_INPUT)".
 * Nothing about the selection was invalid: this panel built its idempotency key
 * as `${caseId}:${ids.join(",")}` — 73 characters for one record, 110 for two —
 * and the route validates it with `z.string().max(80)`. The key describing the
 * request was too long, so the request never reached the feature.
 *
 * The key is now built by `buildCopilotIdempotencyKey`, which digests the
 * selection instead of concatenating it, so its length no longer grows with the
 * selection. It is bounded BY the route's own limit, declared once.
 *
 * The panel also listed every linked record — including ones still uploading —
 * with no statement about whether they could be analyzed, and the route
 * enforced no rule at all. Eligibility is now
 * `evaluateCopilotEvidenceEligibility`, derived from persisted fields, and the
 * SAME function runs on the server before any spend.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { aiPanelFailure } from "../../lib/ai/assistant-state";
import {
  AlertCircle,
  FileText,
  Image as ImageIcon,
  Mic,
  Video,
} from "lucide-react";

import {
  COPILOT_SELECTION_MAX,
  COPILOT_SELECTION_REFRESH_MESSAGE,
  buildCopilotIdempotencyKey,
  copilotIneligibilityReason,
  evaluateCopilotEvidenceEligibility,
  evidencePackageVersionLabel,
  type CopilotEligibility,
  type EvidenceAnalysisRevision, identifierLabel } from "@proovra/shared";

import { apiFetch, isApiResponseError } from "../../lib/api";
import type { AppTone } from "../app-primitives/AppStatusBadge";
import { AppStatusText } from "../app-primitives/AppStatusText";
import { CopilotCitationList, type CopilotCitationData } from "./CopilotCitation";
import "./case-copilot.css";

export type CaseCopilotEvidence = {
  id: string;
  title: string;
  type: string;
  /**
   * THE CONCURRENCY AUTHORITY — opaque, server-computed, carried verbatim.
   *
   * `undefined` means the projection did not carry one, which makes the record
   * INELIGIBLE rather than analyzable against a guess.
   *
   * Nothing in this component parses, orders or compares it. That is the
   * point: a client that cannot compute a revision cannot fabricate one, and
   * fabricating one is precisely what `?? 0` did.
   */
  analysisRevision: EvidenceAnalysisRevision | undefined;
  /**
   * PRESENTATION ONLY: which verification package exists, if any.
   *
   * A separate prop from the revision, deliberately. These were one value
   * doing two jobs, which is how a package counter ended up guarding a
   * fourteen-field prompt.
   */
  packageVersion: number | null | undefined;
  status: string;
  /** `EvidenceLifecycleState`. Absent on an older projection. */
  lifecycleState?: string | null;
  /** Whether this record is linked to the case being analyzed. */
  caseLinked?: boolean;
  stale?: boolean;
};

type CaseCopilotData = {
  caseSummary: string;
  timelineHighlights: string[];
  missingEvidenceCategories: string[];
  workflowGaps: string[];
  conflictingMetadata: string[];
  reviewerPreparation: string[];
  disclosureChecklist: string[];
  unresolvedQuestions: string[];
  citations: CopilotCitationData[];
  advisoryBoundary: string;
};

type RunResult = {
  status: string;
  decision?: string;
  data?: CaseCopilotData;
  droppedCitations?: number;
  advisoryBoundary?: string;
  versionMeta?: {
    outputSchemaVersion?: string;
    contextObjectRevisions?: Array<{ id: string; revision: string }>;
  };
};

type UiState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string; retryable: boolean }
  | { kind: "result"; result: RunResult };

const SECTIONS: Array<{ key: keyof CaseCopilotData; label: string }> = [
  { key: "timelineHighlights", label: "Timeline highlights" },
  { key: "missingEvidenceCategories", label: "Missing evidence categories" },
  { key: "workflowGaps", label: "Workflow gaps" },
  { key: "conflictingMetadata", label: "Conflicting metadata" },
  { key: "reviewerPreparation", label: "Reviewer preparation" },
  { key: "disclosureChecklist", label: "Disclosure checklist" },
  { key: "unresolvedQuestions", label: "Unresolved questions" },
];

/**
 * The lifecycle tone for a record STATUS.
 *
 * One vocabulary, one map. `REPORTED` and `UPLOADING` are not equivalent and
 * must not look it, and a failed integrity check is not a caution.
 */
function statusTone(status: string): AppTone {
  switch (status.toUpperCase()) {
    case "REPORTED":
    case "SIGNED":
      return "green";
    case "UPLOADED":
      return "blue";
    case "CREATED":
    case "UPLOADING":
      return "amber";
    case "FAILED_HASH_MISMATCH":
      return "red";
    default:
      return "slate";
  }
}

function statusLabel(status: string): string {
  if (!status) return "Unknown";
  const s = status.toUpperCase();
  if (s === "FAILED_HASH_MISMATCH") return "Integrity failed";
  return s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");
}

/** A semantic glyph for the record KIND. Decorative; the label carries meaning. */
function KindIcon({ type }: { type: string }) {
  const common = { size: 14, strokeWidth: 2, "aria-hidden": true } as const;
  switch (type.toUpperCase()) {
    case "PHOTO":
    case "IMAGE":
      return <ImageIcon {...common} />;
    case "VIDEO":
      return <Video {...common} />;
    case "AUDIO":
      return <Mic {...common} />;
    default:
      return <FileText {...common} />;
  }
}

export function CaseCopilotPanel({
  caseId,
  linkedEvidence,
  aiEnabled = true,
  onRefreshEvidence,
}: {
  caseId: string;
  linkedEvidence: CaseCopilotEvidence[];
  aiEnabled?: boolean;
  /** Re-read the case, when the server refuses a selection this list allowed. */
  onRefreshEvidence?: () => void;
}) {
  const closureCopy = useClosureCopy();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [state, setState] = useState<UiState>({ kind: "idle" });
  /**
   * The client half of duplicate-run protection. The button is disabled while
   * committing; a ref rejects a re-entrant call the disabled attribute cannot
   * catch, and the route's dedupe window is the third.
   */
  const runInFlight = useRef(false);

  /**
   * ONE eligibility verdict per record, derived from persisted fields by the
   * shared authority the ROUTE also runs. The panel never composes its own
   * rule and never infers one from rendered text.
   */
  const evaluated = useMemo(
    () =>
      linkedEvidence.map((e) => ({
        evidence: e,
        verdict: evaluateCopilotEvidenceEligibility({
          status: e.status,
          lifecycleState: e.lifecycleState,
          // Absent on an older projection. `undefined` means "not stated",
          // which the authority treats as linked — this panel only ever lists
          // the case's own evidence.
          caseLinked: e.caseLinked,
          stale: e.stale,
          // FAIL CLOSED on a version this panel cannot determine, rather than
          // sending a guess the route will refuse.
          analysisRevision: e.analysisRevision,
          analysisRevisionKnown: true,
        }) as CopilotEligibility,
      })),
    [linkedEvidence],
  );

  const eligibleIds = useMemo(
    () => evaluated.filter((x) => x.verdict.eligible).map((x) => x.evidence.id),
    [evaluated],
  );

  /**
   * PRUNE STALE SELECTIONS.
   *
   * A record can finish uploading, be unlinked or be scheduled for destruction
   * between rendering the list and pressing Run. Dropping it here means the
   * count, the pre-run summary and the request all describe the same set —
   * rather than the request quietly carrying a record the panel no longer
   * shows.
   */
  useEffect(() => {
    setSelected((prev) => {
      const allowed = new Set(eligibleIds);
      const next = new Set([...prev].filter((id) => allowed.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [eligibleIds]);

  const selectedList = evaluated
    .filter((x) => selected.has(x.evidence.id) && x.verdict.eligible)
    .map((x) => x.evidence);
  const selectedCount = selectedList.length;
  const overLimit = selectedCount > COPILOT_SELECTION_MAX;

  const toggle = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const run = useCallback(async () => {
    if (runInFlight.current) return;
    if (selectedCount === 0 || overLimit) return;
    runInFlight.current = true;
    setState({ kind: "loading" });

    const ids = selectedList.map((e) => e.id);
    // Only records whose REVISION is known reach here — eligibility refuses
    // the rest — so this cannot send a record without one. The server requires
    // a revision for EVERY selected id and refuses the run otherwise, which is
    // the guarantee that matters; this is the client half of it.
    const revisions: Record<string, string> = {};
    for (const e of selectedList) {
      if (e.analysisRevision !== undefined) revisions[e.id] = e.analysisRevision;
    }

    try {
      const res = (await apiFetch(`/v1/ai/case/${caseId}/copilot`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          selectedEvidenceIds: ids,
          selectedEvidenceRevisions: revisions,
          processingMode: "METADATA_ONLY",
          // BOUNDED. The previous key concatenated every id and exceeded the
          // route's own `max(80)` at two selections, which is what produced
          // "Invalid selection. (INVALID_INPUT)".
          idempotencyKey: buildCopilotIdempotencyKey({
            scope: "case",
            scopeId: caseId,
            selection: ids,
            // REVISION-AWARE. Without this, a retry after a record genuinely
            // changed produced the SAME key as the run before it and could be
            // de-duplicated into an answer computed from the old snapshot.
            revisions,
            mode: "METADATA_ONLY",
          }),
        }),
      })) as { data?: RunResult; status?: string };
      const result: RunResult = res.data ?? (res as RunResult);
      setState({ kind: "result", result });
    } catch (err) {
      setState({ kind: "error", ...describeFailure(err, onRefreshEvidence) });
    } finally {
      runInFlight.current = false;
    }
  }, [caseId, selectedCount, overLimit, selectedList, onRefreshEvidence]);

  if (!aiEnabled) {
    return (
      <section data-closure-ui={closureCopy.locale} className="app-panel app-panel__body case-copilot" aria-label={closureCopy.text("Evidence Operations Copilot")}>
        <CopilotHeader />
        <p className="case-copilot__restricted" data-case-copilot-restricted>{closureCopy.text("AI assistance is turned off for this workspace by policy. Case and evidence workflows are unaffected.")}</p>
      </section>
    );
  }

  const disabledReason =
    selectedCount === 0
      ? "Select at least one eligible evidence record to run the Copilot."
      : overLimit
        ? `Select at most ${COPILOT_SELECTION_MAX} records.`
        : null;

  return (
    <section data-closure-ui={closureCopy.locale}
      className="app-panel app-panel__body case-copilot"
      aria-label={closureCopy.text("Evidence Operations Copilot")}
      data-case-copilot
    >
      <CopilotHeader />

      {/* ---- Selection toolbar ------------------------------------------- */}
      <div className="case-copilot__toolbar">
        <h4 className="case-copilot__section-title">{closureCopy.text("Select evidence")}</h4>
        <div className="case-copilot__toolbar-actions">
          <span
            className="case-copilot__count"
            data-case-copilot-selected-count={selectedCount}
            aria-live="polite"
          >
            {selectedCount}{closureCopy.text(" selected")}</span>
          <button
            type="button"
            className="app-secondary-action"
            onClick={() => setSelected(new Set(eligibleIds))}
            disabled={eligibleIds.length === 0}
            data-case-copilot-select-all
          >{closureCopy.text("Select all")}</button>
          <button
            type="button"
            className="app-secondary-action app-secondary-action--danger"
            onClick={() => setSelected(new Set())}
            disabled={selected.size === 0}
            data-case-copilot-clear
          >{closureCopy.text("Clear")}</button>
        </div>
      </div>

      {/* ---- Bounded selector -------------------------------------------- */}
      {linkedEvidence.length === 0 ? (
        <p className="case-copilot__empty" data-case-copilot-empty>{closureCopy.text("No evidence is linked to this case yet.")}</p>
      ) : (
        <ul className="case-copilot__list" data-case-copilot-list>
          {evaluated.map(({ evidence: e, verdict }) => {
            const isSelected = selected.has(e.id);
            const disabled = !verdict.eligible;
            return (
              <li data-closure-ui={closureCopy.locale}
                key={e.id}
                className="case-copilot__row"
                data-case-copilot-row={e.id}
                data-selected={isSelected ? "true" : "false"}
                data-eligible={verdict.eligible ? "true" : "false"}
              >
                {/*
                  ONE control for the whole row. A <label> wrapping the real
                  checkbox gives every pixel of the row to it, with no nested
                  interactive element and exactly one tab stop.
                */}
                <label className="case-copilot__row-control">
                  <input
                    type="checkbox"
                    className="app-checkbox"
                    checked={isSelected}
                    disabled={disabled}
                    aria-disabled={disabled || undefined}
                    onChange={() => toggle(e.id)}
                    data-case-copilot-checkbox={e.id}
                    aria-label={closureCopy.text(`Select ${e.title}`)}
                  />
                  <span className="case-copilot__row-body">
                    <span
                      className="case-copilot__row-title"
                      title={e.title}
                      data-case-copilot-row-title
                    >
                      {e.title}
                    </span>
                    <span className="case-copilot__row-meta">
                      <span className="case-copilot__kind" data-case-copilot-kind={e.type}>
                        <KindIcon type={e.type} />
                        {closureCopy.text(identifierLabel(e.type))}
                      </span>{" "}
                      {/* The record's STATE, as text. The KIND beside it keeps
                          its chip: a kind is a classification and a state is a
                          state, and giving both the same capsule is what made
                          this row read as two interchangeable boxes. Tone is
                          unchanged — `statusTone` still owns it. */}
                      <AppStatusText
                        tone={statusTone(e.status)}
                        data-case-copilot-status={e.status}
                      >
                        {closureCopy.text(statusLabel(e.status))}
                      </AppStatusText>
                    </span>
                    {disabled ? (
                      <span
                        className="case-copilot__row-reason"
                        data-case-copilot-reason={verdict.eligible ? undefined : verdict.reason}
                      >
                        {verdict.eligible ? null : copilotIneligibilityReason(verdict.reason)}
                      </span>
                    ) : null}
                  </span>
                </label>
                {/*
                  THE PACKAGE STATE, which is what an operator actually wants to
                  read. Every record used to say `v0` — including records the
                  same page called "Package ready" — because the projection never
                  carried the field and the client defaulted it to zero.

                  This is presentation, NOT the concurrency guard: the opaque
                  revision decides staleness and is never rendered, because an
                  operator cannot act on a digest. The two were one value doing
                  both jobs, and that is exactly how the defect survived.
                */}
                <span
                  className="case-copilot__row-version"
                  data-case-copilot-package={
                    e.packageVersion === undefined
                      ? "unknown"
                      : String(e.packageVersion)
                  }
                  data-case-copilot-revision={
                    e.analysisRevision === undefined ? "unknown" : "known"
                  }
                >
                  {evidencePackageVersionLabel(e.packageVersion)}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {/* ---- Pre-run summary --------------------------------------------- */}
      {selectedCount > 0 ? (
        <div className="case-copilot__prerun" data-case-copilot-prerun>
          <h4 className="case-copilot__section-title">{closureCopy.text("Before you run")}</h4>
          <dl className="case-copilot__facts">
            <Fact label={closureCopy.text("Records")}>
              {selectedCount}{closureCopy.text(" selected")}<SelectedNames names={selectedList.map((e) => e.title)} />
            </Fact>
            <Fact label={closureCopy.text("Data shared")}>{closureCopy.text("Metadata only")}</Fact>
            <Fact label={closureCopy.text("Raw content")}>{closureCopy.text("Not sent")}</Fact>
            <Fact label={closureCopy.text("Processing")}>{closureCopy.text("External AI provider")}</Fact>
            <Fact label={closureCopy.text("Estimated usage")}>{closureCopy.text("1 AI operation")}</Fact>
            <Fact label={closureCopy.text("Training")}>{closureCopy.text("Never used to train models")}</Fact>
            <Fact label={closureCopy.text("Retention")}>{closureCopy.text("Bounded advisory record, per workspace policy")}</Fact>
          </dl>
        </div>
      ) : null}

      {/* ---- Action ------------------------------------------------------- */}
      <div className="case-copilot__actions">
        <button
          type="button"
          className="app-primary-action app-primary-action--block"
          onClick={() => void run()}
          disabled={selectedCount === 0 || overLimit || state.kind === "loading"}
          aria-busy={state.kind === "loading"}
          aria-describedby={disabledReason ? "case-copilot-run-hint" : undefined}
          data-case-copilot-run
        >
          {state.kind === "loading"
            ? closureCopy.text("Analyzing…")
            : state.kind === "result"
              ? closureCopy.text("Re-run Case Copilot")
              : closureCopy.text("Run Case Copilot")}
        </button>
        {disabledReason ? (
          <p className="case-copilot__hint" id="case-copilot-run-hint">
            {disabledReason}
          </p>
        ) : null}
        {state.kind === "loading" ? (
          <p className="case-copilot__hint" aria-live="polite">{closureCopy.text("Advisory only — this does not change any record.")}</p>
        ) : null}
      </div>

      {state.kind === "error" ? (
        <div
          className="app-alert app-alert--warn case-copilot__error"
          role="alert"
          data-case-copilot-error
        >
          <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
          <span>{state.message}</span>
          {state.retryable ? (
            <button
              type="button"
              className="app-secondary-action"
              onClick={() => void run()}
              data-case-copilot-retry
            >{closureCopy.text("Retry")}</button>
          ) : null}
        </div>
      ) : null}

      {state.kind === "result" ? <ResultView result={state.result} /> : null}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="case-copilot__fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * The selected filenames, bounded.
 *
 * At the maximum selection an inline list would be fifty filenames inside a
 * right rail. Three are named and the rest are counted, with the full list
 * available on demand.
 */
function SelectedNames({ names }: { names: string[] }) {
  const closureCopy = useClosureCopy();
  const shown = names.slice(0, 3);
  const rest = names.length - shown.length;
  return (
    <span data-closure-ui={closureCopy.locale} className="case-copilot__names" data-case-copilot-names>
      {shown.join(", ")}
      {rest > 0 ? (
        <>
          {" "}
          <details className="case-copilot__names-more">
            <summary>{closureCopy.text("and ")}{rest}{closureCopy.text(" more")}</summary>
            <ul>
              {names.slice(3).map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </details>
        </>
      ) : null}
    </span>
  );
}

function CopilotHeader() {
  const closureCopy = useClosureCopy();
  return (
    <header data-closure-ui={closureCopy.locale} className="case-copilot__header">
      <h3 className="case-copilot__title">{closureCopy.text("Evidence Operations Copilot")}</h3>
      <p className="case-copilot__purpose">{closureCopy.text("Compare selected evidence metadata to surface cross-record patterns and review gaps.")}</p>
      {/*
        BOUNDARIES, not decoration. Each is a separate list item so a screen
        reader announces three statements rather than one run-together name,
        and the treatment is restrained so they cannot outweigh the title.
      */}
      <ul className="case-copilot__disclosures" aria-label={closureCopy.text("AI disclosures")}>
        {/*
          The `{" "}` nodes are deliberate. A whitespace-only text node is
          ignored for flex layout but keeps the labels apart in `textContent`
          and in the accessible name — as bare siblings these serialised as
          "AI-generatedAdvisory onlyMetadata only" for a reader and a scraper.
          The visible separator is a CSS dot, which never reaches either.
        */}
        <li>{closureCopy.text("AI-generated")}</li>{" "}
        <li>{closureCopy.text("Advisory only")}</li>{" "}
        <li>{closureCopy.text("Metadata only")}</li>
      </ul>
    </header>
  );
}

function ResultView({ result }: { result: RunResult }) {
  const closureCopy = useClosureCopy();
  if (result.status === "provider_unavailable") {
    return (
      <div data-closure-ui={closureCopy.locale} className="app-alert case-copilot__error" role="status">{closureCopy.text("AI is currently unavailable. Case workflows are unaffected.")}</div>
    );
  }
  if (result.status === "policy_denied") {
    return (
      <div data-closure-ui={closureCopy.locale} className="app-alert case-copilot__error" role="status">{closureCopy.text("Case Copilot is disabled for this workspace.")}</div>
    );
  }
  if (result.status === "no_selection") {
    return (
      <div data-closure-ui={closureCopy.locale} className="app-alert case-copilot__error" role="status">{closureCopy.text("Select at least one evidence record to analyze.")}</div>
    );
  }
  if (result.status === "schema_error") {
    return (
      <div data-closure-ui={closureCopy.locale} className="app-alert app-alert--warn case-copilot__error" role="alert">{closureCopy.text("The AI response could not be validated and was discarded. Nothing from it is shown. Try again.")}</div>
    );
  }
  const data = result.data;
  if (result.status === "blocked_prohibited_claim" || !data) {
    return (
      <div data-closure-ui={closureCopy.locale} className="app-alert app-alert--warn case-copilot__error" role="alert">{closureCopy.text("The AI output contained language PROOVRA cannot present and was blocked. AI cannot determine truth, authenticity, or admissibility.")}</div>
    );
  }
  return (
    <div data-closure-ui={closureCopy.locale} className="case-copilot__result" data-case-copilot-result>
      <h4 className="case-copilot__section-title">{closureCopy.text("Advisory summary")}</h4>
      <p className="case-copilot__summary">{data.caseSummary}</p>

      {SECTIONS.map(({ key, label }) => {
        const items = data[key] as string[];
        if (!Array.isArray(items) || items.length === 0) return null;
        return (
          <section data-closure-ui={closureCopy.locale} key={key} className="case-copilot__result-section">
            <h5>{label}</h5>
            <ul>
              {items.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </section>
        );
      })}

      <section className="case-copilot__result-section">
        <h5>{closureCopy.text("Validated sources")}</h5>
        <div className="app-copilot-sources">
          <CopilotCitationList citations={data.citations} />
        </div>
        {result.droppedCitations ? (
          <p className="case-copilot__hint">
            {result.droppedCitations}{closureCopy.text(" unverifiable citation(s) were removed.")}</p>
        ) : null}
      </section>

      <p className="case-copilot__boundary">{data.advisoryBoundary}</p>

      <details className="case-copilot__technical">
        <summary>{closureCopy.text("Technical details")}</summary>
        <p>{closureCopy.text("Output schema v")}{result.versionMeta?.outputSchemaVersion ?? "1"}{closureCopy.text(" · analyzed ")}{result.versionMeta?.contextObjectRevisions?.length ?? 0}{closureCopy.text(" object version(s)")}</p>
      </details>
    </div>
  );
}

/**
 * What to tell the operator, and whether retrying can help.
 *
 * Every branch is a DIFFERENT product situation: a provider outage, a contract
 * rejection, a policy restriction and an out-of-date selection are not the same
 * problem and must not read as one. None of them exposes a status code, a
 * server code or tenant membership — the panel used to print `(INVALID_INPUT)`
 * beside the sentence, which told the user nothing and told an attacker the
 * shape of the validator.
 */
function describeFailure(
  err: unknown,
  onRefreshEvidence?: () => void,
): { message: string; retryable: boolean } {
  if (!(isApiResponseError(err))) {
    return {
      message:
        "Could not reach the AI service. Evidence workflows are unaffected.",
      retryable: true,
    };
  }
  // PRO-AI1C-04 — a spent allowance, a plan without AI, a restricted
  // subscription or a workspace policy is decided by the shared classifier
  // (code first) and is NOT retryable: pressing Retry cannot change it.
  if (err.statusCode === 402 || err.statusCode === 429 || err.code === "AI_WORKSPACE_POLICY_DENIED") {
    const failure = aiPanelFailure(err, () => "");
    if (failure.message) return { message: failure.message, retryable: failure.retryable };
  }
  switch (err.statusCode) {
    case 422:
      // The server ran the SAME eligibility authority and disagreed with the
      // list this panel rendered, which means the list is stale.
      onRefreshEvidence?.();
      return { message: COPILOT_SELECTION_REFRESH_MESSAGE, retryable: false };
    case 409:
      onRefreshEvidence?.();
      return {
        message:
          "A selected record changed while you were choosing. The list has been refreshed — review the selection and try again.",
        retryable: false,
      };
    case 400:
      return {
        message:
          "That selection could not be sent. Clear the selection and choose the records again.",
        retryable: false,
      };
    case 401:
      return { message: "Please sign in again.", retryable: false };
    case 403:
      return {
        message:
          "You do not have permission to run AI analysis on this case, or it is disabled by workspace policy.",
        retryable: false,
      };
    case 404:
      return {
        message: "The case or a selected record is no longer accessible.",
        retryable: false,
      };
    case 429:
      return {
        message:
          "The workspace AI limit has been reached, or requests are arriving too quickly. Try again shortly.",
        retryable: true,
      };
    case 502:
    case 503:
      return {
        message:
          "AI is temporarily unavailable. Case workflows are unaffected.",
        retryable: true,
      };
    default:
      return {
        message:
          "The AI request could not be completed. Case workflows are unaffected.",
        retryable: true,
      };
  }
}
