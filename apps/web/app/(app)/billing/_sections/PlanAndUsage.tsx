"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * What survives here: the ACTION-REQUIRED banner and the Enterprise contract
 * card.
 *
 * BILLING REDESIGN (2026-08-30) — the plan summary, the three usage meters and
 * the collaboration card were DELETED from this file, not moved: they were
 * four full-width panels answering one question between them, and they are now
 * one `BillingOverview` surface plus two compact panels beside it. Their
 * former contents — a card whose right half was empty, a usage row whose
 * Evidence column carried a paragraph while its neighbours carried a line, and
 * a page-wide card holding "0 of 2" — are what made the page a column of
 * near-identical rectangles.
 *
 * What was already removed from the surface these replaced, and why:
 *   * "Workspace plan view" / "Effective capability view" / "Billing status" —
 *     three internal resolver outputs printed as customer copy.
 *   * "Billing ownership: Assigned / Not assigned" — a nullable foreign key
 *     rendered as prose, for a field that authorized nothing.
 *   * "Workspace health: Near limit: No / Limit reached: No" — two booleans a
 *     customer cannot act on.
 *   * "Projects" — a metric PROOVRA has no concept of.
 */

import { useEffect, useRef } from "react";

import { Button } from "../../../../components/ui/Button";
import { Card } from "../../../../components/ui/Card";
import type { BillingAccountProjection } from "../../../../lib/api/billing-accounts";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import { formatDate } from "./format";

/**
 * The anchor Operations links to (`/billing?workspace=personal#billing-action-required`)
 * for a storage add-on that is still billing. It names THIS card: the server
 * banner and, under it, the dedicated retry and support actions.
 */
export const BILLING_ACTION_REQUIRED_ANCHOR = "billing-action-required";

/** Whether a location hash names the action-required card. */
export function hashTargetsActionRequired(hash: string | null | undefined): boolean {
  return (hash ?? "").replace(/^#/, "") === BILLING_ACTION_REQUIRED_ANCHOR;
}

export function ActionRequiredBanner({
  projection,
  onRetryStorageCancellation,
  retryBusy = false,
}: {
  projection: BillingAccountProjection;
  /**
   * BILLING DEPENDENT-CANCELLATION CONVERGENCE (2026-08-27) — retry the
   * outstanding storage add-on cancellations.
   *
   * Passed in rather than derived here: whether there is anything to retry is
   * the server's `dependentStorageCancellation`, and what pressing it does is
   * the page's. This component renders a decision, as it already did for the
   * banner itself.
   */
  onRetryStorageCancellation?: () => void;
  retryBusy?: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const banner = projection.actionRequired;
  const outstanding = projection.dependentStorageCancellation;

  // The card renders only after the projection loads, which is after the
  // browser has already tried (and failed) to honour the hash. Scroll once,
  // when the card first exists, and move focus to it so the deep link lands
  // a keyboard or screen-reader user on the condition as well.
  const scrolled = useRef(false);
  useEffect(() => {
    if (!banner || scrolled.current) return;
    if (typeof window === "undefined" || !hashTargetsActionRequired(window.location.hash)) return;
    const el = document.getElementById(BILLING_ACTION_REQUIRED_ANCHOR);
    if (!el) return;
    scrolled.current = true;
    el.scrollIntoView({ block: "start" });
    el.focus({ preventScroll: true });
  }, [banner]);

  if (!banner) return null;

  return (
    <Card
      variant="status"
      tone={banner.severity === "CRITICAL" ? "risk" : "pending"}
      role="alert"
      id={BILLING_ACTION_REQUIRED_ANCHOR}
      tabIndex={-1}
      data-billing-action-required
      title={banner.title}
    >
      <div style={{ display: "grid", gap: 6 }}>
        {expansionCopy.text(banner.messages.map((m) => (
          <p
            key={m}
            style={{
              margin: 0,
              fontSize: "0.9rem",
              lineHeight: 1.65,
              color: "var(--silver-ink)",
            }}
          >
            {m}
          </p>
        )))}
      </div>
      {expansionCopy.text(banner.reassurance ? (
        <p
          style={{
            margin: "12px 0 0",
            fontSize: "0.85rem",
            color: "var(--silver-ink)",
          }}
        >
          {banner.reassurance}
        </p>
      ) : null)}

      {outstanding && outstanding.actionAvailable && onRetryStorageCancellation ? (
        <div
          style={{ marginTop: 14, display: "flex", gap: 10, flexWrap: "wrap" }}
          data-billing-addon-retry
        >
          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            variant="secondary"
            size="sm"
            onClick={onRetryStorageCancellation}
            loading={retryBusy}
            disabled={retryBusy}
            data-billing-addon-retry-action
          >{expansionCopy.text("Retry stopping storage add-ons")}</Button>
          {outstanding.supportRequired ? (
            // MANUAL_INTERVENTION. The automatic retries are spent and the
            // add-on may still be charging, so the customer is given a real
            // next step rather than being asked to keep pressing a button.
            //
            // Free-user audit 0ea0 (B6-F-60): this set `window.location.href`
            // to "/settings/support", a route that does not exist, so the one
            // way forward from a charge that may still be running was a 404 —
            // and a same-tab full navigation that discarded the in-memory
            // session. It now goes where the page's support strip goes:
            // `/support` (the billing route is listed there), in a NEW TAB so
            // the authenticated shell and this banner both stay.
            <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              href="/support"
              target="_blank"
              rel="noopener noreferrer"
              className="ui-button bill-secondary-action"
              data-billing-addon-support
            >{expansionCopy.text("Contact support")}</a>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}


/**
 * WHERE AN AGREEMENT IS IN ITS OWN SETUP.
 *
 * `activationState` was projected onto the contract and then never rendered,
 * so an organization whose agreement had been signed but whose owner had not
 * yet been onboarded saw a generic "Action required" with nothing to act on —
 * the one fact that explains it was on the wire and thrown away.
 *
 * Three states, in the product's words rather than the enum's. Amber is
 * WAITING, not failing: nothing has gone wrong while an invitation is
 * outstanding, and painting it red would send an administrator to support over
 * a step that is simply not finished yet.
 */
function activationPresentation(
  state: string | null | undefined,
): { label: string; tone: "green" | "amber"; detail: string | null } | null {
  switch (state) {
    case "ACTIVATED":
      // Nothing outstanding, so nothing more to say about it.
      return { label: "Activated", tone: "green", detail: null };
    case "OWNER_INVITED":
      return {
        label: "Owner invitation pending",
        tone: "amber",
        detail:
          "An organization owner has been invited and has not completed setup yet.",
      };
    case "PENDING_OWNER":
      return {
        label: "Owner setup required",
        tone: "amber",
        detail:
          "The agreement is waiting for an organization owner to complete activation.",
      };
    default:
      // An agreement that states no activation step has none to report.
      return null;
  }
}

/**
 * The agreement's own status, as a word.
 *
 * Separate from the activation step: an agreement can be ACTIVE while its
 * owner onboarding is still finishing, and it can be TERMINATED with that
 * onboarding long since ACTIVATED. Two facts, two rows.
 */
function contractStatusPresentation(status: string | null | undefined): {
  label: string;
  tone: "green" | "amber" | "red";
} | null {
  switch (status) {
    case "ACTIVE":
      return { label: "Active", tone: "green" };
    case "DRAFT":
      return { label: "Draft", tone: "amber" };
    case "PENDING_ACTIVATION":
      return { label: "Pending activation", tone: "amber" };
    case "SUSPENDED":
      return { label: "Suspended", tone: "red" };
    case "TERMINATED":
      return { label: "Ended", tone: "red" };
    default:
      return null;
  }
}

export function EnterpriseContractCard({
  projection,
}: {
  projection: BillingAccountProjection;
}) {
  const expansionCopy = useExpansionCopy();
  const contract = projection.contract;
  if (!contract) return null;

  const activation = activationPresentation(contract.activationState);
  const status = contractStatusPresentation(contract.status);
  // An agreement that has ended or been suspended is not describing
  // allowances that apply — it is the record of what it covered. The server
  // already refuses to let its numbers govern anything
  // (`contractGovernsCapability` is false for every non-ACTIVE status); this
  // is the same truth said in the heading a reader actually looks at.
  const isHistorical =
    contract.status === "TERMINATED" || contract.status === "SUSPENDED";

  const rows: Array<[string, string]> = [];
  const effective = formatDate(contract.effectiveAtUtc);
  const ends = formatDate(contract.endsAtUtc);
  if (effective) rows.push(["Effective from", effective]);
  if (ends) rows.push([isHistorical ? "Term ended" : "Term ends", ends]);
  if (contract.seatCount !== null) {
    rows.push([
      isHistorical ? "Seats covered" : "Contracted seats",
      String(contract.seatCount),
    ]);
  }
  if (contract.storageGb !== null) {
    rows.push([
      isHistorical ? "Storage covered" : "Contracted storage",
      `${contract.storageGb} GB`,
    ]);
  }
  // PROV-018 — the region is recorded on the contract and enforces nothing:
  // evidence is stored in the platform's one configured storage location.
  // The label says so rather than implying data residency.
  if (contract.region) {
    rows.push(["Region on agreement (does not set where data is stored)", contract.region]);
  }

  return (
    <Card variant="summary" title={expansionCopy.text("Agreement")} data-billing-contract>
      {expansionCopy.text(status ? (
        <p
          style={{ margin: "0 0 10px" }}
          data-billing-contract-status={contract.status}
        >
          <AppStatusText tone={status.tone} size="sm">
            {expansionCopy.text(status.label)}
          </AppStatusText>
        </p>
      ) : null)}

      {expansionCopy.text(activation ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{ margin: "0 0 14px" }}
          data-billing-contract-activation={contract.activationState}
        >
          <AppStatusText tone={activation.tone} size="sm">
            {expansionCopy.text(activation.label)}
          </AppStatusText>
          {expansionCopy.text(activation.detail ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              style={{
                marginInlineStart: 8,
                fontSize: "0.9rem",
                color: "var(--silver-ink)",
              }}
            >
              {expansionCopy.text(activation.detail)}
            </span>
          ) : null)}
        </p>
      ) : null)}

      {expansionCopy.text(contract.derivedFromLegacyFallback ? (
        // Honest rather than confident: this projection was derived, not read
        // from a contract record, so no number here is published as a term.
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            margin: "0 0 12px",
            fontSize: "0.9rem",
            lineHeight: 1.65,
            color: "var(--silver-ink)",
          }}
          data-billing-contract-legacy
        >{expansionCopy.text("We do not have your full agreement on file here. Your account manager holds the authoritative terms.")}</p>
      ) : null)}

      {expansionCopy.text(rows.length > 0 ? (
        <dl
          style={{
            display: "grid",
            gap: 10,
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            margin: 0,
          }}
        >
          {expansionCopy.text(rows.map(([label, value]) => (
            <div key={label}>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: "0.12em",
                  textTransform: "uppercase",
                  color: "var(--silver-ink)",
                }}
              >
                {expansionCopy.text(label)}
              </dt>
              <dd
                style={{
                  margin: "4px 0 0",
                  fontSize: "0.95rem",
                  color: "var(--ink-primary)",
                }}
              >
                {value}
              </dd>
            </div>
          )))}
        </dl>
      ) : null)}
    </Card>
  );
}
