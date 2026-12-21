"use client";
import { useExpansionCopy } from "../../../../lib/expansion-copy/use-expansion-copy";

import { browserLocationFailureMessage, isLocationCheckFailure, type BrowserLocationFailure } from "./browser-location";
import type { useCaptureLocation } from "../_hooks/useCaptureLocation";

type Props = {
  useLocation: boolean;
  location: ReturnType<typeof useCaptureLocation>;
  busy: boolean;
  /**
   * B4-F-304 — Review & Sign is not ready (readiness blockers): "Finish
   * without location" is not offered as a way around them.
   */
  finishDisabled?: boolean;
  /** Opens the review dialog (the one path to the seal), accepting the location failure. */
  onFinishWithoutLocation: () => void;
};

/**
 * What happened to the location request, stated where it was asked for, with
 * what the user can do: retry, or — unless the plan requires location — finish
 * without it. And, always, what inclusion means for each audience: the report
 * and full package carry it; the public page only by a separate choice.
 */
export function CaptureLocationStatus({ useLocation, location, busy, finishDisabled = false, onFinishWithoutLocation }: Props) {
  const expansionCopy = useExpansionCopy();
  const failed = location.failure ?? (isLocationCheckFailure(location.check) ? (location.check.status as BrowserLocationFailure) : null);
  return (
    <>
      {expansionCopy.text(useLocation && failed ? (
        <div className="capture-location-failure" role="alert" data-capture-location-failure>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(browserLocationFailureMessage(failed, location.required))}</p>
          <div className="capture-location-failure__actions">
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={() => void location.checkNow()}
              disabled={busy || location.check.status === "checking"}
            >{expansionCopy.text("Retry location")}</button>
            {expansionCopy.text(location.failure && !location.required ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onFinishWithoutLocation} disabled={busy || finishDisabled}>{expansionCopy.text("Finish without location")}</button>
            ) : null)}
          </div>
        </div>
      ) : null)}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-location-note">{expansionCopy.text("Included location appears in your report and full verification package. The public verification page shows it only if you choose to show it there.")}</p>
    </>
  );
}
