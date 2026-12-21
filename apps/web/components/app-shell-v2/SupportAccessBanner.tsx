"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * PHASE 10 STEP 5 (2026-07-23) — persistent SUPPORT ACCESS banner.
 *
 * Renders whenever the canonical platform-context envelope reports ACTIVE
 * support access (`envelope.supportAccess.active`). It makes the dual
 * identity VISIBLE — the support actor is operating within a customer org
 * under a bounded, audited grant, never an invisible impersonation. The
 * banner is intentionally NON-dismissible: it must stay on screen for the
 * whole support session so the operator can never forget they are inside a
 * customer's tenant.
 *
 * Self-contained: reads only the envelope + the shared ProovraBanner
 * primitive. Renders nothing (null) for every ordinary user.
 */

import { usePlatformContext } from "../../lib/platform-context";
import { ProovraBanner } from "../feedback/ProovraBanner";

function formatExpiry(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "an unknown time";
  const deltaMs = t - Date.now();
  if (deltaMs <= 0) return "now (expiring)";
  const mins = Math.round(deltaMs / 60_000);
  if (mins < 60) return `in ${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `in ${hours}h ${rem}m` : `in ${hours}h`;
}

export function SupportAccessBanner() {
  const expansionCopy = useExpansionCopy();
  const ctx = usePlatformContext();
  const support = ctx.envelope?.supportAccess;
  if (!support || !support.active) return null;

  const org = support.organizationName ?? support.organizationId;

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} data-support-access-banner data-support-mode={support.mode}>
      {/* OA-13 — says what the grant does. It used to read "You are acting as
          support inside <org>", which described an impersonation that does not
          exist: a grant gives no access to the customer's workspace. */}
      <ProovraBanner severity="warning" title={expansionCopy.text("Support access active")}>{expansionCopy.text("You hold support access to ")}<strong>{org}</strong>{expansionCopy.text(". Its record titles and record owners' email addresses are shown to you in platform search and evidence operations, and each disclosure is recorded against you. It gives no access to the customer's workspace. It ends")}{expansionCopy.text(" ")}
        {formatExpiry(support.expiresAtUtc)}{expansionCopy.text(".")}</ProovraBanner>
    </div>
  );
}
