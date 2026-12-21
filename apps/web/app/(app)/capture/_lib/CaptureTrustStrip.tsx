"use client";
import { useExpansionCopy } from "../../../../lib/expansion-copy/use-expansion-copy";

/**
 * Capture — the trust/protection strip.
 *
 * Three compact statements about what the platform does with material once it
 * is staged. This is EXPLANATORY PRODUCT COPY and nothing else: it reads no
 * session state, computes no verdict, and is not an integrity authority. The
 * deterministic pipeline reports itself in Integrity Preparation on the rail;
 * this strip only tells a first-time operator what is about to happen.
 *
 * WHAT IT MAY NEVER SAY
 * ---------------------------------------------------------------------------
 * No admissibility, authenticity or truth claim — "Court-ready", "Legally
 * admissible", "Court approved", "Authenticity proven", "Truth verified". The
 * platform records and verifies preservation state; it does not adjudicate.
 * `capture-workflow-hierarchy.test.ts` fails if any of those appear here.
 *
 * Nor "end-to-end" protection (UC-PROV-011): bytes travel over TLS to
 * encrypted storage and the server recomputes SHA-256 over the stored
 * plaintext at completion, which true end-to-end encryption would preclude.
 */

import { Fingerprint, Lock, ScrollText } from "lucide-react";

const TRUST_ITEMS = [
  {
    id: "integrity",
    Icon: Fingerprint,
    title: "Integrity by design",
    detail: "Hash, map, and verify automatically",
  },
  {
    id: "protected",
    Icon: Lock,
    title: "Encrypted in transit and at rest",
    detail: "TLS upload to encrypted storage; hashes recomputed server-side",
  },
  {
    id: "audit",
    Icon: ScrollText,
    title: "Verifiable audit trail",
    detail: "Recorded evidence operations and preservation history",
  },
] as const;

export function CaptureTrustStrip() {
  const expansionCopy = useExpansionCopy();
  return (
    <ul data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="capture-trust-strip" data-capture-trust-strip>
      {expansionCopy.text(TRUST_ITEMS.map(({ id, Icon, title, detail }) => (
        <li key={id} className="capture-trust-item" data-capture-trust-item={id}>
          <span className="capture-trust-item__icon" aria-hidden="true">
            <Icon size={16} strokeWidth={2} />
          </span>
          <span className="capture-trust-item__copy">
            <strong>{expansionCopy.text(title)}</strong>
            <small>{expansionCopy.text(detail)}</small>
          </span>
        </li>
      )))}
    </ul>
  );
}

export default CaptureTrustStrip;
