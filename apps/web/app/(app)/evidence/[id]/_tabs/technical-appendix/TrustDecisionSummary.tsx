/**
 * TrustDecisionSummary — the structured replacement for the raw
 * `trustDecisionSnapshot` JSON dump.
 *
 * Reads the same `trustDecision` object the worker generates (and the report
 * renderer consumes) and states it signal by signal (2026-10-08): each
 * signal's ONE verification status (VERIFIED | FAILED | NOT_CHECKED |
 * NOT_APPLICABLE | UNAVAILABLE), the bounded summary, the anchoring posture
 * and the reviewer action. There is no score, weighted point, verdict,
 * reliance level or confidence label — the object is read through
 * readStoredTrustDecision, so an old snapshot that still carries one never
 * restates it. Nothing here re-derives or re-thresholds a technical result.
 *
 * Moved out of the tab file so the tab orchestrates and this owns the
 * decision presentation.
 */

"use client";
import { displayStatus } from "../../../../../../lib/evidence-copy/display-status";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../../lib/evidence-copy/use-evidence-copy";

import {
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleMinus,
  CircleSlash,
  Clock,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  readStoredTrustDecision,
  toVerificationStatus,
  VERIFICATION_STATUS_LABELS,
  type TrustSignal,
  type TrustSignalState,
  type VerificationStatus, VERIFICATION_STATUS_TONES } from "@proovra/shared";
import { appendixAppTone } from "./MetadataRow";
import { TechnicalDisclosure } from "./TechnicalDisclosure";

/**
 * The trust decision as the API returns it — read ONLY through
 * readStoredTrustDecision (an older snapshot may still carry a score, points,
 * a verdict or a reliance level; none of it is rendered).
 */
export type TrustDecisionForRender = Record<string, unknown>;

/** One icon per canonical state — text AND icon, never colour alone. */
const STATE_ICONS: Record<TrustSignalState, LucideIcon> = {
  PASSED: CircleCheck,
  FAILED: CircleAlert,
  PENDING: Clock,
  PRESENT_NOT_INDEPENDENTLY_VERIFIED: TriangleAlert,
  NOT_CHECKED: CircleHelp,
  STALE: TriangleAlert,
  UNAVAILABLE: CircleHelp,
  NOT_APPLICABLE: CircleMinus,
};

// AUD-47 (2026-10-20) — NOT_CHECKED is neutral on every surface (THE shared VERIFICATION_STATUS_TONES): not checked is not a warning.
const STATUS_TONE: Record<VerificationStatus, "success" | "danger" | "warning" | "neutral"> = VERIFICATION_STATUS_TONES;

function describeSignalStatus(signal: TrustSignal) {
  const status = toVerificationStatus(signal.state);
  return {
    state: signal.state,
    status,
    tone: STATUS_TONE[status],
    icon: STATE_ICONS[signal.state] ?? CircleSlash,
  };
}

export function TrustDecisionSummary({
  trust,
}: {
  trust: TrustDecisionForRender | null;
}) {
  const expansionCopy = useExpansionCopy();
  const decision = readStoredTrustDecision(trust);
  if (!decision) {
    return (
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-empty" data-trust-summary-empty>{expansionCopy.text("Trust decision is not yet available for this record.")}</p>
    );
  }

  // Only facts the response actually carries are rendered.
  const facts: Array<{ label: string; value: string }> = [];
  if (decision.anchoringStatusLabel) {
    facts.push({ label: "Anchoring", value: decision.anchoringStatusLabel });
  }

  const signals = decision.signals;

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-trust-summary className="ta-decision">
      <section className="ta-decision-card">
        <div className="ta-decision-card__head">
          <span className="ta-decision-card__icon" aria-hidden="true">
            <ShieldCheck size={20} strokeWidth={2} />
          </span>
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-decision-card__title">{expansionCopy.text("Verification summary")}</h3>
        </div>

        {/* THE bounded summary: what passed, that NOT_CHECKED was not
            independently verified, and the fixed limitation. */}
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-decision-boundary" data-trust-summary-bounded>
          {expansionCopy.locale === "de" ? expansionCopy.text(decision.summary).replace(/\bNot checked\b/g, "Nicht geprüft") : decision.summary}
        </p>

        {expansionCopy.text(facts.length > 0 ? (
          <div className="ta-decision-facts" data-trust-summary-facts>
            {expansionCopy.text(facts.map((fact) => (
              <div key={fact.label} className="ta-decision-fact">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-decision-fact__label">{expansionCopy.text(fact.label)}</span>
                <span
                  className="ta-decision-fact__value"
                  data-trust-fact={fact.label.toLowerCase().replace(/\s+/g, "-")}
                >
                  {displayStatus(fact.value, expansionCopy.locale)}
                </span>
              </div>
            )))}
          </div>
        ) : null)}

        {expansionCopy.text(decision.reviewerAction ? (
          <div className="ta-decision-explanations">
            <div
              className="ta-decision-explanation"
              data-trust-summary-reviewer-action
            >
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-decision-explanation__title">
                <CircleCheck size={15} strokeWidth={2} aria-hidden="true" />{expansionCopy.text("Reviewer next step")}</span>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-decision-explanation__body">{expansionCopy.text(decision.reviewerAction)}</p>
            </div>
          </div>
        ) : null)}
      </section>

      {expansionCopy.text(signals.length > 0 ? (
        <section className="ta-signals" data-trust-summary-signals>
          <div className="ta-signals__head">
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-signals__title">{expansionCopy.text("Per-signal detail")}</h3>
          </div>

          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-signals__lede">{expansionCopy.text("Each signal is stated in exactly one status: Verified, Failed, Not checked, Not applicable or Unavailable. A signal marked “Not checked” was not independently verified.")}</p>

          <div className="ta-signals__list">
            {expansionCopy.text(signals.map((signal) => {
              const described = describeSignalStatus(signal);
              const StateIcon = described.icon;
              return (
                <TechnicalDisclosure
                  key={signal.key}
                  title={expansionCopy.text(signal.label)}
                  data-trust-signal-key={signal.key}
                  data-trust-signal-status={described.status}
                  data-trust-signal-state={described.state}
                  data-trust-signal-tone={described.tone}
                  leading={<StateIcon size={15} strokeWidth={2.4} aria-hidden="true" />}
                  trailing={
                    <span className="ta-signal-trailing">
                      {/* The signal's ONE verification status, as text. */}
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        className="app-status-text ta-signal-state"
                        data-size="xs"
                        data-tone={appendixAppTone(described.tone)}
                        data-trust-signal-pill
                      >
                        {expansionCopy.text(VERIFICATION_STATUS_LABELS[described.status])}
                      </span>
                    </span>
                  }
                >
                  {expansionCopy.text(signal.summary ? (
                    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-signal-summary">{expansionCopy.text(signal.summary)}</p>
                  ) : null)}
                  {expansionCopy.text(signal.detail ? (
                    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-signal-detail">{expansionCopy.text(signal.detail)}</p>
                  ) : null)}
                  {expansionCopy.text(!signal.summary && !signal.detail ? (
                    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ta-signal-summary">{expansionCopy.text("No further detail was recorded for this signal.")}</p>
                  ) : null)}
                </TechnicalDisclosure>
              );
            }))}
          </div>
        </section>
      ) : null)}
    </div>
  );
}
