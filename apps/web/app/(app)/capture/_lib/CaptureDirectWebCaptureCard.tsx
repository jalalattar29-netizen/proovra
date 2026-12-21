"use client";
import { useExpansionCopy } from "../../../../lib/expansion-copy/use-expansion-copy";

/**
 * UC-1 — Direct Web Capture entry on the capture surface.
 *
 * A factual, non-blocking card that introduces the browser-extension capture
 * channel and states its TRUTHFUL availability for the visitor's platform. The
 * actual capture happens in the extension, so there is no in-app "capture"
 * button here — and, critically, there is no dead or misleading install link.
 *
 * The availability state comes from the ONE canonical capture-capability
 * authority (`@proovra/shared` F7) via `useCaptureCapabilities`:
 *   - AVAILABLE            → a real external store install link (published only)
 *   - COMING_SOON          → supported desktop browser, extension not yet published
 *   - UNSUPPORTED_BROWSER  → desktop, non-Chromium browser
 *   - UNSUPPORTED_PLATFORM → mobile web (available on desktop Chrome/Edge)
 *   - UNAVAILABLE          → pre-hydration / unknown; neutral description only
 *
 * There is NEVER an "Install" control unless a genuine external store URL exists
 * on a supported desktop browser. The install target is only ever that external
 * URL — never an internal legal/route fallback. Wording follows the UC-1 claim
 * matrix: PROOVRA records HOW a page was captured, never that its content is true.
 */

import { useCaptureCapabilities } from "./useCaptureCapabilities";

/** The authenticated "how it works" disclosure page (NOT the install target). */
const DIRECT_WEB_CAPTURE_LEARN_MORE_HREF = "/settings/legal/direct-web-capture";

function availabilityLine(state: string): string {
  switch (state) {
    case "AVAILABLE":
      return "The PROOVRA browser extension is available for supported desktop Chrome and Edge browsers.";
    case "COMING_SOON":
      // The STATE is real — the server reports it, and the extension is
      // genuinely unpublished. The wording is what changed: "coming soon" is
      // the placeholder idiom the product-consolidation gate forbids, and it
      // also implies a commitment to a date nobody has made. The fact is
      // plainer and truer than the idiom.
      return "The PROOVRA browser extension has not been published yet, so there is nothing to install.";
    case "UNSUPPORTED_BROWSER":
      return "Direct Web Capture requires a Chromium-based desktop browser such as Chrome or Edge.";
    case "UNSUPPORTED_PLATFORM":
      return "Direct Web Capture runs in a browser extension on supported desktop Chrome or Edge browsers. Open PROOVRA on a desktop browser to use it.";
    default:
      return "Direct Web Capture runs through the PROOVRA browser extension on supported desktop browsers.";
  }
}

/**
 * PLACEMENT (2026-10-29). The card used to render unconditionally right under
 * the page title — a full panel about a channel nobody can install yet, above
 * every working capture source, opening with "Don't just upload a screenshot".
 * It now leads the workflow ONLY when the extension is genuinely installable
 * (AVAILABLE). In every other state the page shows `CaptureDirectWebCaptureNote`
 * instead: a compact secondary note below the working sources that says what
 * the extension would do, that it is not installable here, and that browser
 * Screen recording (a different capability: a video of the screen, window or
 * tab you choose) is available now.
 */
export function CaptureDirectWebCaptureCard() {
  const expansionCopy = useExpansionCopy();
  const { directWebCapture } = useCaptureCapabilities();
  const { state, canInstall, installUrl } = directWebCapture;
  if (state !== "AVAILABLE" || !canInstall || !installUrl) return null;

  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="capture-direct-web"
      data-capture-direct-web-capture
      data-direct-web-capture-state={state}
      aria-labelledby="direct-web-capture-heading"
    >
      <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="direct-web-capture-heading" className="capture-direct-web__title">{expansionCopy.text("Direct Web Capture")}</h2>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-direct-web__body">{expansionCopy.text("The PROOVRA browser extension captures a web page in your browser — screenshots and a sanitized copy of its structure — and uploads it through a capture session for your account. PROOVRA independently checks the bytes it receives and records when it received them, together with the limitations the extension detected.")}</p>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-direct-web__note">{expansionCopy.text("PROOVRA records how the page entered the evidence lifecycle. It does not establish that the page's content is true, who authored it, or that a website is genuine.")}</p>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-direct-web__availability" data-capture-direct-web-availability>
        {expansionCopy.text(availabilityLine(state))}
      </p>
      <div className="capture-direct-web__actions">
        {expansionCopy.text(canInstall && installUrl ? (
          <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            className="app-secondary-action"
            data-capture-direct-web-install
            href={installUrl}
            target="_blank"
            rel="noopener noreferrer"
          >{expansionCopy.text("Install the PROOVRA extension")}</a>
        ) : null)}
        <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          className="capture-direct-web__learn-more"
          data-capture-direct-web-learn-more
          href={DIRECT_WEB_CAPTURE_LEARN_MORE_HREF}
        >{expansionCopy.text("Learn how Direct Web Capture works")}</a>
      </div>
    </section>
  );
}

/**
 * The secondary placement: everywhere the extension is NOT installable. Never an
 * install control; states plainly that browser Screen recording works now and is
 * a different capability from extension page capture.
 */
export function CaptureDirectWebCaptureNote() {
  const expansionCopy = useExpansionCopy();
  const { directWebCapture } = useCaptureCapabilities();
  const { state, canInstall, installUrl } = directWebCapture;
  if (state === "AVAILABLE" && canInstall && installUrl) return null;

  return (
    <aside data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="capture-direct-web capture-direct-web--note"
      data-capture-direct-web-capture
      data-direct-web-capture-state={state}
      aria-label={expansionCopy.text("Browser extension capture")}
    >
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-direct-web__body">
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Browser extension page capture")}</strong>{expansionCopy.text(" — screenshots of a web page plus a sanitized copy of its structure — runs in the PROOVRA browser extension.")}{expansionCopy.text(" ")}
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-capture-direct-web-availability>{expansionCopy.text(availabilityLine(state))}</span>
      </p>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-direct-web__note">{expansionCopy.text("To record your screen now, use ")}<strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Screen recording")}</strong>{expansionCopy.text(" in Evidence materials: it records the screen, window or tab you choose as a video. It is not the same as extension page capture.")}{expansionCopy.text(" ")}
        <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          className="capture-direct-web__learn-more"
          data-capture-direct-web-learn-more
          href={DIRECT_WEB_CAPTURE_LEARN_MORE_HREF}
        >{expansionCopy.text("How extension capture works")}</a>
      </p>
    </aside>
  );
}
