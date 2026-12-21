"use client";
import { useExpansionCopy } from "../../lib/expansion-copy/use-expansion-copy";
import { Button } from "../ui";

/**
 * The action zone: what the operator can DO, and how far a running
 * finalization has got.
 *
 * It used to also render a verdict — a headline from `finishReason` (the
 * readiness authority's first blocker), a paragraph naming the outstanding
 * required steps, and a `<small>` naming them again. `CaptureFinalReadiness`
 * now sits directly above this bar and states that verdict once, from the same
 * `SessionReadiness`, with the same complete list. Two boxes an inch apart
 * saying the same thing left the operator checking whether they agreed.
 *
 * Nothing was dropped: the reason and the unmapped-step names moved up into
 * that component. `finishDisabled` still gates the button, and it is still
 * `busy || !sessionReadiness.canFinalize`.
 */
type Props = {
  busy: boolean;
  progress: number;
  sessionStatus: string | null;
  finishDisabled: boolean;
  canClearSession: boolean;
  onReset: () => void;
  onFinalize: () => void;
};

export function CaptureBottomBar({
  busy,
  progress,
  sessionStatus,
  finishDisabled,
  canClearSession,
  onReset,
  onFinalize,
}: Props) {
  const expansionCopy = useExpansionCopy();

  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="capture-bottom-bar">
      <div className="capture-bottom-bar-inner capture-phase4-bottom-bar-inner">
        <div>
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(busy ? "Finalizing" : "Review & Sign")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
            {expansionCopy.text(busy
              ? `Finishing evidence session… ${progress}%`
              : (sessionStatus ??
                "Check what will be sealed, then sign. Nothing is uploaded until you confirm."))}
          </p>
        </div>

        <div className="capture-phase5-final-actions" aria-label={expansionCopy.text("Session final actions")}>
          <Button
            variant="secondary"
            onClick={onReset}
            disabled={busy || !canClearSession}
            className="capture-clear-button capture-secondary-session-action"
          >{expansionCopy.text("Clear Session")}</Button>

          <Button
            onClick={onFinalize}
            disabled={finishDisabled}
            data-capture-finalize
            className="capture-finish-button proovra-cta-btn capture-primary-finalize-action"
          >
            {expansionCopy.text(busy ? "Finishing…" : "Review & Sign")}
          </Button>
        </div>
      </div>
    </section>
  );
}
