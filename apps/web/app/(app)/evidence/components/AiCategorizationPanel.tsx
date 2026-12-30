"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";

import { ChevronDown, Sparkles } from "lucide-react";
import { useId, useEffect, useState } from "react";
import { apiFetch } from "../../../../lib/api";
import type {
  EvidenceAiCategorization,
  EvidenceAiCategorizationResponse,
} from "../lib/evidence-library-types";

export function AiCategorizationPanel({ evidenceId }: { evidenceId: string }) {
  const expansionCopy = useExpansionCopy();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<EvidenceAiCategorization | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = (await apiFetch(
          `/v1/evidence/${evidenceId}/ai-categorization`
        )) as EvidenceAiCategorizationResponse;
        if (!cancelled) {
          setData(response.categorization ?? null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(toSafeUserError(loadError, { message: "AI categorization unavailable" }).message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [evidenceId, open]);

  const runCategorization = async () => {
    setRunning(true);
    setError(null);
    try {
      const response = (await apiFetch(`/v1/evidence/${evidenceId}/ai-categorization/run`, {
        method: "POST",
      })) as EvidenceAiCategorizationResponse;
      setData(response.categorization ?? null);
    } catch (runError) {
      setError(toSafeUserError(runError, { message: "AI categorization failed" }).message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-detail-tool" data-evidence-tool="ai-categorization">
      <details open={open} onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}>
        <summary
          className="evidence-detail-tool__summary"
          aria-expanded={open}
          aria-controls={panelId}
        >
          <Sparkles
            size={18}
            strokeWidth={2}
            aria-hidden="true"
            className="evidence-detail-tool__icon"
          />
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-tool__title">{expansionCopy.text("AI categorization")}</span>
          <ChevronDown
            size={18}
            strokeWidth={2}
            aria-hidden="true"
            className="evidence-detail-tool__chevron"
          />
        </summary>
        <div
          id={panelId}
          role="region"
          aria-label={expansionCopy.text("AI categorization")}
          className="evidence-detail-tool__panel"
        >
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("AI categorization is advisory and metadata-only. It does not determine factual truth, authorship, integrity, or legal outcome.")}</p>

        {expansionCopy.text(loading ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("Loading AI categorization...")}</p> : null)}
        {expansionCopy.text(error ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.locale === "de" && error === "Please wait a moment and try again."
          ? "Bitte warten Sie einen Moment und versuchen Sie es erneut."
          : expansionCopy.text(error)}</p> : null)}

        {!loading && !running && !error && data?.status === "FAILED" ? (
          <p role="status" className="evidence-library-muted">
            {expansionCopy.locale === "de"
              ? "Die KI-Kategorisierung ist fehlgeschlagen. Es liegt kein gültiges Ergebnis vor."
              : "AI categorization failed. No valid result is available."}
          </p>
        ) : null}
        {!loading && data?.status === "DISABLED" ? (
          // Phase EVIDENCE-LIBRARY-AI-DEDUPE (FIX 5) — the canonical
          // AI advisory sits at the top of this `<details>` block;
          // we used to repeat the backend-stamped `data.legalDisclaimer`
          // here too, which made the user read the same caveat twice.
          // The single inline disclaimer carries the legal floor.
          <div className="evidence-library-disabled-placeholder">
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("AI categorization is not active for this record.")}</strong>
          </div>
        ) : null}

        {expansionCopy.text(!loading && (!data || data.status === "FAILED") ? (
          <div className="evidence-detail-tool__actions">
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => void runCategorization()}
              disabled={running}
            >
              {expansionCopy.text(running ? "Running..." : "Run metadata-only AI categorization")}
            </button>
          </div>
        ) : null)}

        {data && data.status === "COMPLETED" ? (
          <>
            {/* Phase 2.1 — Re-run affordance. The Run button below is
                conditional on null/FAILED; once a COMPLETED record
                exists there was previously no way to ask AI for a
                fresh advisory pass (e.g. after adding evidence parts,
                changing case linkage, or simply wanting an updated
                summary). The backend cost guard
                (`evidenceAiCostGuard.canCategorizeEvidence`) still
                enforces per-user / per-evidence limits; the UI
                surfaces 429 messages from that guard on retry. */}
            <div
              className="evidence-detail-tool__actions"
              data-ai-categorization-rerun
            >
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-secondary-action"
                onClick={() => void runCategorization()}
                disabled={running}
                data-ai-categorization-rerun-button
              >
                {expansionCopy.text(running ? "Refreshing…" : "Re-run AI advisory review")}
              </button>
            </div>
          <div className="evidence-library-note-grid">
            <div className="evidence-library-note-card">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Summary")}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(data.summary ?? "No summary recorded.")}</p>
            </div>
            <div className="evidence-library-note-card">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Suggested categories")}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(data.categories.length ? data.categories.join(", ") : "No categories recorded.")}</p>
            </div>
            <div className="evidence-library-note-card">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Suggested tags")}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(data.suggestedTags.length ? data.suggestedTags.join(", ") : "No suggested tags recorded.")}</p>
            </div>
            <div className="evidence-library-note-card">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Risk flags")}</strong>
              {expansionCopy.text(data.riskFlags.length ? (
                <div className="evidence-library-result-list">
                  {expansionCopy.text(data.riskFlags.map((flag) => (
                    <div key={`${flag.severity}-${flag.title}`} className="evidence-library-result-row">
                      <strong>{flag.title}</strong>
                      <span>{flag.detail}</span>
                    </div>
                  )))}
                </div>
              ) : (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("No AI risk flags recorded.")}</p>
              ))}
            </div>
            <div className="evidence-library-note-card">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Model and timing")}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
                {expansionCopy.text(data.model ?? "Model not recorded")}{expansionCopy.text(" • ")}{expansionCopy.text(data.updatedAt ?? "No update timestamp")}
              </p>
            </div>
            {/* Phase EVIDENCE-LIBRARY-AI-DEDUPE (FIX 5) — the
                "Legal boundary" card here duplicated the canonical
                inline disclaimer at the top of this panel. Removed
                to stop the user reading the same caveat twice; the
                legal protection is unchanged. */}
          </div>
          </>
        ) : null}
        </div>
      </details>
    </section>
  );
}
