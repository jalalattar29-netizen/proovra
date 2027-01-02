"use client";
import { billingDescriptionText, controlText } from "../../../../lib/customer-control-labels";
import {useClosureCopy} from "../../../../lib/closure-copy/use-closure-copy";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * BILLING COMMERCIAL CORRECTNESS (2026-08-27) — storage add-ons and billing
 * history.
 *
 * Storage add-ons
 * ---------------------------------------------------------------------------
 * Removed from the panel these replace: a second currency badge, a third
 * workspace target picker, a "Jump to plan checkout" link, two raw
 * `err.message` toasts, and a "Cancel recurring add-on" button wired to a route
 * that could not be reached — it demanded a MONTHLY cycle while nothing in the
 * product could create one.
 *
 * Added: the price is stated as MONTHLY, because that is now what it is; and
 * grandfathered one-time purchases are labelled as such rather than mixed in
 * with recurring ones.
 *
 * Billing history
 * ---------------------------------------------------------------------------
 * NOT "Invoices". PROOVRA has no `Invoice` model, issues no invoice numbers and
 * hosts no invoice PDFs, so an Invoices section would name a document the
 * product does not produce. There is likewise no payment-method card: no
 * provider customer id is stored anywhere, so a card brand and last-4 would be
 * invented.
 *
 * Every row is scoped to the SELECTED account. The list this replaces merged
 * personal and every workspace payment into one array and labelled them by
 * `teamId`, so one payer's spending appeared under another payer's plan.
 */

import { scrollRegionProps } from "../../../../lib/ui/scrollRegion";
import { Badge } from "../../../../components/ui/Badge";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import type { AppTone } from "../../../../components/app-primitives/AppStatusBadge";
import { Button } from "../../../../components/ui/Button";
import { Card } from "../../../../components/ui/Card";
import { EmptyState } from "../../../../components/ui/EmptyState";
import type {
  BillingAccountProjection,
  AttemptWaitingFor,
  BillingActivityItem,
  BillingHistoryEntry,
} from "../../../../lib/api/billing-accounts";
import {
  FREE_FIRST_ISSUANCE_STORAGE_NOTE,
  addonCancelOffered,
  addonTermLine,
  formatDate,
  formatMoney,
  statusLabel,
  statusTone,
  summarizeStorageAddons,
  workspaceMonthlyLabel,
} from "./format";

/**
 * The billing tone vocabulary, said in the app-primitive vocabulary.
 *
 * `statusTone` returns the Badge tones this page has always used; the
 * canonical text primitive reads `AppTone`. This maps one onto the other and
 * changes no meaning: succeeded stays success, pending stays the product's
 * "needs attention" amber, failed stays error, abandoned stays neutral.
 */
function toStatusTextTone(
  tone: "verified" | "pending" | "risk" | "neutral",
): AppTone {
  if (tone === "verified") return "green";
  if (tone === "pending") return "amber";
  if (tone === "risk") return "red";
  return "slate";
}

export function StorageAddonsSection({
  projection,
  onManageStorage,
  onChoosePlan,
  onCancelAddon,
  cancelBusyId,
}: {
  projection: BillingAccountProjection;
  /**
   * ONE entry point into the capacity catalogue.
   *
   * What this replaces: an offer card per capacity, each with its own "Add
   * storage" button — three buttons calling one handler, so the page asked the
   * customer to choose twice and looked like three different purchases.
   */
  onManageStorage: () => void;
  /**
   * Fallback for genuinely locked accounts. Normal FREE personal accounts now
   * receive personal storage offers and use `onManageStorage`.
   */
  onChoosePlan: () => void;
  onCancelAddon: (addonId: string) => void;
  cancelBusyId: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const meter = projection.usage.storage;
  const locked = projection.storageAddonsLocked;

  if (locked) {
    return (
      <section className="bill-panel" data-billing-storage-locked>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-panel__title">{expansionCopy.text("Storage")}</h3>
        {/* One isolated run: "0 B of 100 GB" reorders to "100 GB of 0 B" in an
            RTL paragraph when only the numbers are isolated. The USED figure
            is the metric and the total is the context it is measured against,
            so they are separate spans inside that one run. */}
        {expansionCopy.text(meter.state === "MEASURED" ? (
          <p className="bill-panel__lead">
            <bdi>
              <span className="bill-lead__used" data-billing-storage-used>
                {meter.usedLabel}
              </span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-lead__of">{expansionCopy.text(` of ${meter.limitLabel} used`)}</span>
            </bdi>
          </p>
        ) : null)}
        <p className="bill-panel__note">{locked.reason}</p>
        {expansionCopy.text(locked.unlockedByPlan ? (
          projection.actions.planManagement.enabled && (
          <div className="bill-panel__actions">
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              /*
               * "View plans", not "Add storage" or "Manage storage": this
               * branch is only for accounts the server says cannot buy a
               * storage add-on from the current catalog.
               *
               * PROMOTED to the canonical primary action alongside the other
               * self-serve purchase entry points. It read as secondary before,
               * on the reasoning that the overview owns the page's single
               * filled CTA; that hierarchy note is preserved here because it is
               * still the reason "Manage storage" beside it was left alone.
               *
               * THE CANONICAL DARK ACTION (2026-09-10) —
               * `app-secondary-action--filled`.
               *
               * It rendered as the pale OUTLINE secondary, which on a Free
               * account is the only call to action in the storage card and read
               * as a disabled-looking afterthought. `--filled` is the stack's
               * one solid neutral control (`app-primitives.css`): dark
               * `--app-ink-heading` ground, white label, its own dark hover
               * that keeps the label white, and the shared lavender
               * focus-visible ring and disabled opacity from the base class.
               *
               * Reused, not restyled. No inline background, no one-off colour:
               * a hex here would be a second definition of a control the
               * primitive layer already owns, and it is exactly how the old
               * coral marketing CTA leaked onto app surfaces.
               */
              className="app-secondary-action app-secondary-action--filled app-secondary-action--lg"
              onClick={onChoosePlan}
              data-billing-storage-upgrade
            >{expansionCopy.text("View plans")}</button>
          </div>
          )
        ) : null)}
      </section>
    );
  }

  const addons = projection.storageAddons;
  if (!addons) return null;

  /*
   * BILLING ACTIVITY (2026-09-28) — the Storage card lists the add-ons that
   * ARE capacity (active, or in grace after a failed renewal). Checkout
   * attempts that never activated — pending, failed, canceled, abandoned —
   * are purchases, not storage: they live in Billing activity with their
   * explanation and actions. Listing them here as well showed two "pending
   * 50 GB" rows beside a history that said "No payments yet", with no way to
   * tell how the two related.
   */
  const capacityRows = addons.active.filter((addon) =>
    ["ACTIVE", "PAST_DUE"].includes(addon.status.toUpperCase()),
  );
  const openAttempts = addons.active.filter(
    (addon) => addon.status.toUpperCase() === "PENDING",
  ).length;
  const hasOffers = addons.offers.length > 0;
  const hasRows = capacityRows.length > 0;
  const hasBillableActive = hasRows;
  if (!hasOffers && !hasRows && openAttempts === 0) return null;

  // Each row carries its own price; the sum is what a customer holding several
  // actually asks about, and no row can answer it.
  const holdings = summarizeStorageAddons(addons.active);
  const legacyWorkspaces = addons.legacyWorkspaces ?? [];
  const pendingSizes = holdings.skus
    .filter((sku) => sku.pendingCount > 0)
    .map((sku) => sku.storageLabel)
    .join(", ");

  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="bill-panel" data-billing-storage-addons>
      <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-panel__title">{expansionCopy.text("Storage")}</h3>

      {/* What the account HAS, before what it could buy. */}
      {expansionCopy.text(meter.state === "MEASURED" ? (
        <>
          {/* One isolated run: "0 B of 100 GB" reorders to "100 GB of 0 B"
              in an RTL paragraph when only the numbers are isolated. The USED
              figure is the metric and the total is the context it is measured
              against, so they are separate spans inside that one run. */}
          <p className="bill-panel__lead">
            <bdi>
              <span className="bill-lead__used" data-billing-storage-used>
                {meter.usedLabel}
              </span>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-lead__of">{expansionCopy.text(` of ${meter.limitLabel}`)}</span>
            </bdi>
          </p>
          <dl className="bill-facts">
            <div className="bill-facts__row">
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-facts__label">{expansionCopy.text("Included with your plan")}</dt>
              <dd className="bill-facts__value">
                <bdi>{meter.baseLabel}</bdi>
              </dd>
            </div>
            {expansionCopy.text(meter.recurringAddonBytes !== "0" ? (
              <div className="bill-facts__row">
                <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-facts__label">{expansionCopy.text("Add-ons")}</dt>
                <dd className="bill-facts__value">
                  <bdi>{meter.recurringAddonLabel}</bdi>
                </dd>
              </div>
            ) : null)}
            {expansionCopy.text(meter.legacyAddonBytes !== "0" ? (
              <div className="bill-facts__row">
                <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-facts__label">{expansionCopy.text("Kept from earlier purchases")}</dt>
                <dd className="bill-facts__value">
                  <bdi>{meter.legacyAddonLabel}</bdi>
                </dd>
              </div>
            ) : null)}
          </dl>
          {/* B6-F-66 — D-03 (2026-11-15): on Free, a record's FIRST issued
              report and verification package are left out of this figure.
              Stated from the server's own access kind, never a plan name. */}
          {expansionCopy.text(projection.plan.accessKind === "FREE" ? (
            <p className="bill-panel__note" data-billing-storage-first-issuance-note>
              {FREE_FIRST_ISSUANCE_STORAGE_NOTE}
            </p>
          ) : null)}
        </>
      ) : null)}

      {/* The ACTIVE add-ons, each with the action the server allows on it. */}
      {expansionCopy.text(hasRows ? (
        <ul className="bill-addon-list">
          {expansionCopy.text(capacityRows.map((addon) => {
            const price = formatMoney(addon.priceCents ?? null, addon.currency ?? null);
            return (
              <li
                key={addon.id}
                className="bill-addon"
                data-billing-addon={addon.addonKey}
              >
                <div className="bill-addon__facts">
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-addon__size">
                    <bdi>{addon.storageLabel}</bdi>
                    {expansionCopy.text(price ? (
                      <>
                        {expansionCopy.text(" · ")}
                        <bdi>
                          {price}
                          {expansionCopy.text(addon.legacyOneTime ? "" : " / month")}
                        </bdi>
                      </>
                    ) : null)}
                  </span>
                  {expansionCopy.text(addon.legacyWorkspace ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-addon__meta" data-billing-addon-legacy>
                      {expansionCopy.text(addon.legacyWorkspaceName ? (
                        <>{expansionCopy.text("Bought for ")}<bdi>{addon.legacyWorkspaceName}</bdi>{expansionCopy.text(", an older workspace. Its storage applies there.")}</>
                      ) : (
                        "Bought for an older workspace. Its storage applies there."
                      ))}
                    </span>
                  ) : null)}
                  {expansionCopy.text(addon.endingReason ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-addon__meta" data-billing-addon-ending-reason={addon.endingReason}>
                      {expansionCopy.text(addon.endingReason === "PLAN_CHANGE"
                        ? "Your plan change does not include this size, so it will not renew."
                        : "The access that included this size has ended, so it will not renew.")}
                    </span>
                  ) : null)}
                  {/* B6-F-61 — an ending add-on says when it ends, never "Renews". */}
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    className="bill-addon__meta"
                    data-billing-addon-term={addon.ending ? "ending" : "renewing"}
                  >
                    {expansionCopy.text(addonTermLine(addon))}
                  </span>
                </div>
                <div className="bill-addon__actions">
                  <Badge tone={statusTone(addon.status)} dot>
                    {expansionCopy.text(statusLabel(addon.status))}
                  </Badge>
                  {/* The SERVER decides whether this add-on can be cancelled:
                      it depends on the viewer's capability, on whether the row
                      is a grandfathered one-time purchase, and on the
                      subscription's state. B6-F-61/62: never on an ending
                      row, and on BILLING_CANCEL (the route's capability). */}
                  {expansionCopy.text(addonCancelOffered(addon, projection.account) ? (
                    <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      variant="ghost"
                      size="sm"
                      onClick={() => onCancelAddon(addon.id)}
                      loading={cancelBusyId === addon.id}
                      disabled={cancelBusyId === addon.id}
                      data-billing-cancel-addon={addon.id}
                    >{expansionCopy.text("Cancel")}</Button>
                  ) : null)}
                </div>
              </li>
            );
          }))}
        </ul>
      ) : null)}

      {/* Each older workspace has its own quota, so its figures are stated
          beside it and never added to the meter above. */}
      {legacyWorkspaces.length > 0 ? (
        <div data-billing-storage-legacy-workspaces>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-panel__note">{expansionCopy.text("Separate from the storage above. Each older workspace has its own limit.")}</p>
          <ul className="bill-addon-list">
            {legacyWorkspaces.map((workspace, index) => {
              const monthly = workspaceMonthlyLabel(workspace);
              return (
                <li key={workspace.name ?? index} className="bill-addon" data-billing-storage-legacy-workspace>
                  <span className="bill-addon__meta">
                    <strong>
                      <bdi>{workspace.name ?? expansionCopy.text("Older workspace")}</bdi>
                    </strong>
                  </span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-addon__meta" data-billing-storage-legacy-usage>
                    {expansionCopy.text(workspace.countedByNoQuota ? (
                      <>
                        <bdi>{workspace.addonLabel}</bdi>{expansionCopy.text(" of add-ons. This workspace now has another owner, so this storage counts toward no limit. It still bills you until you cancel it.")}</>
                    ) : workspace.usedLabel && workspace.limitLabel && workspace.planLabel ? (
                      <>
                        <bdi>
                          {workspace.usedLabel}{expansionCopy.text(" of ")}{workspace.limitLabel}
                        </bdi>{expansionCopy.text(" ")}{expansionCopy.text("used, with ")}<bdi>{workspace.planLabel}</bdi>{expansionCopy.text(" from its plan and")}{expansionCopy.text(" ")}
                        <bdi>{workspace.addonLabel}</bdi>{expansionCopy.text(" of add-ons")}</>
                    ) : (
                      <>
                        <bdi>{workspace.addonLabel}</bdi>{expansionCopy.text(" of add-ons. Its usage could not be read.")}</>
                    ))}
                  </span>
                  {expansionCopy.text(monthly ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-addon__meta" data-billing-storage-legacy-monthly>{expansionCopy.text("Billed to you: ")}<bdi>{monthly}</bdi>{expansionCopy.text(" / month")}</span>
                  ) : null)}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {expansionCopy.text(capacityRows.length > 1 && holdings.monthlyTotals && holdings.monthlyTotals.length > 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-panel__note" data-billing-storage-commitment>
          {expansionCopy.text(legacyWorkspaces.length > 0 ? "All add-ons billed monthly, older workspaces included: " : "Add-ons billed monthly: ")}
          <bdi>{expansionCopy.text(holdings.monthlyTotals.join(" + "))}</bdi>{expansionCopy.text(" / month")}</p>
      ) : null)}

      {expansionCopy.text(openAttempts > 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-panel__note" data-billing-storage-open-attempts>
          {expansionCopy.text(openAttempts === 1
            ? `1 storage purchase (${pendingSizes}) has not completed yet and is not counted in your capacity. See Billing activity below.`
            : `${openAttempts} storage purchases (${pendingSizes}) have not completed yet and are not counted in your capacity. See Billing activity below.`)}
        </p>
      ) : null)}

      {expansionCopy.text(hasOffers ? (
        <div className="bill-panel__actions">
          {/*
            ONE button into ONE selection flow. The capacities and their prices
            are shown inside it, where the choice is made — rather than as
            three cards each carrying its own button that called this same
            handler.
          */}
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            /*
             * The SAME treatment as "Buy credits" in the card beside it.
             *
             * These two are the same act — a purchase entry point on an
             * allowance card — and they sit in one row, so painting one a
             * filled violet and the other white made the row read as a main
             * card and an afterthought. The page's single filled CTA is the
             * plan action in the overview above.
             */
            className="app-secondary-action app-secondary-action--lg app-secondary-action--filled"
            onClick={onManageStorage}
            data-billing-manage-storage
          >
            {expansionCopy.text(hasBillableActive ? "Manage storage" : "Add storage")}
          </button>
        </div>
      ) : null)}

      {expansionCopy.text(!hasRows && !hasOffers ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-panel__note" data-billing-no-addons>{expansionCopy.text("No extra storage yet.")}</p>
      ) : null)}
    </section>
  );
}

export function BillingHistorySection({
  entries,
  state,
  onRetry,
  onRecheck,
  canRecheck = true,
  recheckBusy,
  accessKind,
  onRecheckPayment,
  onCancelPayment,
  onAbandonPayment,
  rowBusyId,
  resumeUrls,
  activity = [],
  onRecheckAttempt,
  onAbandonAttempt,
  attemptBusyId = null,
  attemptResumeUrls = {},
  attemptWaitingFor = {},
}: {
  entries: BillingHistoryEntry[];
  state: "LOADING" | "READY" | "DENIED" | "ERROR";
  onRetry: () => void;
  /**
   * "Re-check purchases and billing" — REAL provider reconciliation.
   *
   * BILLING RECONCILIATION (2026-08-27) — the label promises a provider check
   * again, because the action now performs one. Its two previous names were
   * both accurate at the time: "Re-check my purchases" over-promised against a
   * local re-read, so it became "Refresh billing status"; the server now asks
   * Stripe or PayPal about the bindings it stored for the selected account, so
   * the promise is true again.
   *
   * The request names the ACCOUNT and nothing else — no session, no
   * subscription, no amount — so it cannot reach another customer's purchase.
   */
  onRecheck: () => void;
  /** False for a viewer the server would refuse (a cancel-only managed identity). */
  canRecheck?: boolean;
  recheckBusy: boolean;
  /** The server's access kind for this account. */
  accessKind: BillingAccountProjection["plan"]["accessKind"];
  /**
   * BILLING SURFACE CORRECTION (2026-08-29) — ONE row's own actions.
   *
   * Separate from the account-wide re-check above, which sweeps every binding.
   * A customer looking at a single stuck "Pending" line wants to know about
   * THAT line, and the account sweep's summary counts cannot tell them.
   */
  onRecheckPayment: (entry: BillingHistoryEntry) => void;
  onCancelPayment: (entry: BillingHistoryEntry) => void;
  /**
   * Give up on a checkout the provider cannot be asked to stop.
   *
   * Offered INSTEAD of cancellation, never beside it: a provider that can
   * really be asked to stop is asked.
   */
  onAbandonPayment: (entry: BillingHistoryEntry) => void;
  /** The row currently talking to the provider, if any. */
  rowBusyId: string | null;
  /**
   * Resume links learned from a re-check, by payment id.
   *
   * Not part of the history payload: a continuation URL is only valid while
   * the provider still holds the flow open, so it is only ever known for as
   * long as the answer that produced it is fresh.
   */
  resumeUrls: Record<string, string>;
  /**
   * BILLING ACTIVITY (2026-09-28) — checkout attempts of every product that
   * have not produced a payment, scoped to the same account as `entries`.
   */
  activity?: BillingActivityItem[];
  onRecheckAttempt?: (item: BillingActivityItem) => void;
  onAbandonAttempt?: (item: BillingActivityItem) => void;
  /** The attempt currently talking to the provider, if any. */
  attemptBusyId?: string | null;
  /** Fresh PayPal approval links learned from a re-check, by attempt id. */
  attemptResumeUrls?: Record<string, string>;
  /** What the provider said each attempt is waiting for, at the latest check. */
  attemptWaitingFor?: Record<string, AttemptWaitingFor>;
}) {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  if (state === "DENIED") {
    return (
      <Card variant="summary" title={expansionCopy.text("Billing history")} data-billing-history-denied>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            margin: 0,
            fontSize: "0.9rem",
            lineHeight: 1.65,
            color: "var(--silver-ink)",
          }}
        >{expansionCopy.text("Payment records for this account are visible to its billing owner.")}</p>
      </Card>
    );
  }

  if (state === "ERROR") {
    return (
      <Card variant="summary" title={expansionCopy.text("Billing history")} data-billing-history-error>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            margin: "0 0 12px",
            fontSize: "0.9rem",
            color: "var(--silver-ink)",
          }}
        >{expansionCopy.text("We could not load payment history just now.")}</p>
        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="secondary" size="sm" onClick={onRetry}>{expansionCopy.text("Try again")}</Button>
      </Card>
    );
  }

  /*
   * CONTEXT AUTHORITY (2026-09-03) — reconciliation needs a provider.
   *
   * The action and its subtitle both promised to "check your payment
   * provider", and both rendered on a contract-managed account that has no
   * payment provider and never will — directly above "No payments yet". The
   * button reached a real endpoint, so it was not dead; it was untrue.
   *
   * `accessKind` is the server's own word for how this account is governed.
   * CONTRACT is the one kind where no self-serve payment can exist, so it is
   * the one kind with nothing to reconcile.
   */
  const providerBacked = accessKind !== "CONTRACT";

  return (
    <Card
      variant="summary"
      title={expansionCopy.text("Billing history")}
      subtitle={
        providerBacked
          ? closureCopy.text("Checks your payment provider for anything we have not recorded on this account, and completes a purchase you already approved.")
          : closureCopy.text("Payments recorded against your organization's agreement.")
      }
      headerAction={
        providerBacked ? (
          canRecheck && (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action app-secondary-action--lg app-secondary-action--filled"
            onClick={onRecheck}
            disabled={recheckBusy}
            aria-busy={recheckBusy || undefined}
            data-billing-recheck
          >
            {expansionCopy.text(recheckBusy ? "Re-checking…" : "Re-check purchases and billing")}
          </button>
          )
        ) : null
      }
      data-billing-history
      /* The Card sets its border as an INLINE style, so the page stylesheet
         cannot reach it — this is the same one canonical step up the other
         Billing panels take, applied where it can actually land. */
      style={{ borderColor: "var(--border-strong, rgba(15, 23, 42, 0.14))" }}
    >
      {expansionCopy.text(activity.length > 0 ? (
        <BillingActivityList
          items={activity}
          onRecheck={onRecheckAttempt}
          onAbandon={onAbandonAttempt}
          busyId={attemptBusyId}
          resumeUrls={attemptResumeUrls}
          waitingFor={attemptWaitingFor}
        />
      ) : null)}
      {expansionCopy.text(activity.length > 0 ? (
        <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading" data-billing-payments-heading>{expansionCopy.text("Payments")}</h4>
      ) : null)}
      {state === "LOADING" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, color: "var(--silver-ink)" }}>{expansionCopy.text("Loading…")}</p>
      ) : entries.length === 0 ? (
        <EmptyState
          compact
          title={expansionCopy.text("No payments yet")}
          purpose={
            activity.length > 0
              ? "No payment has been completed on this account yet. The purchases above appear here once the provider confirms a payment."
              : "Payments for this account will appear here."
          }
        />
      ) : (
        /*
          BILLING SURFACE CORRECTION (2026-08-29) — history is a TABLE.

          It was a flex list whose every row rendered "description · date ·
          provider" as one run of text with the amount and a status pill
          pushed to the far edge. At 390px the description wrapped under the
          date, the amount landed beside a status word it did not belong to,
          and there was nowhere for a row's actions to go.

          This is the canonical `app-table[data-responsive]`, which is a real
          table with real column headers on a wide screen and stacked labelled
          cards below 720px. It is not a Billing table: it is the same surface
          the rest of the product lists records in.
        */
        <div
          className="app-table-surface app-table-surface--scroll"
          {...scrollRegionProps(expansionCopy.text("Billing history"))}
        >
          <table className="app-table" data-responsive data-billing-history-table>
            <thead>
              <tr>
                <th scope="col">{expansionCopy.text("Payment")}</th>
                <th scope="col">{expansionCopy.text("Method")}</th>
                <th scope="col">{expansionCopy.text("Amount")}</th>
                <th scope="col">{expansionCopy.text("Status")}</th>
                <th scope="col">
                  {/* The actions column has no useful label, and an empty
                      header is announced as such rather than guessed at. */}
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-visually-hidden">{expansionCopy.text("Actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const amount = formatMoney(entry.amountCents, entry.currency);
                const when = formatDate(entry.occurredAtUtc);
                const resumeUrl = resumeUrls[entry.id] ?? null;
                const busy = rowBusyId === entry.id;
                /*
                  A pending payment the provider has just told us is still
                  open, and where, is not simply "Pending" — it is waiting for
                  the customer. The word changes with the fact; the underlying
                  status does not, because nothing about the payment changed.
                */
                const awaitingCustomer =
                  resumeUrl !== null && entry.status.toUpperCase() === "PENDING";

                return (
                  <tr data-closure-ui={closureCopy.locale} key={entry.id} data-billing-history-row>
                    <td data-label={controlText("Payment", expansionCopy.locale)}>
                      <div className="bill-history__what">
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-table__primary">
                          {billingDescriptionText(entry.description, expansionCopy.locale)}
                          {expansionCopy.text(entry.legacyWorkspaceName ? (
                            <>
                              {expansionCopy.text(" · ")}
                              <bdi data-billing-history-workspace>{entry.legacyWorkspaceName}</bdi>
                            </>
                          ) : null)}
                        </span>
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-history__when">
                          {expansionCopy.text(when ?? "Date unavailable")}
                          {entry.status === "SUCCEEDED" && <a className="block underline underline-offset-4" href="/withdrawal#purchase"
                            onClick={() => {
                              try { sessionStorage.setItem("withdrawal.selection", JSON.stringify({ id:entry.id, at:Date.now() })); } catch { /* editable manual reference */ }
                            }}>{expansionCopy.locale === "de" ? "Vertrag widerrufen" : "Withdraw from contract"}</a>}
                        </span>
                      </div>
                    </td>
                    <td data-label={controlText("Method", expansionCopy.locale)} className="app-table__muted">
                      {controlText(entry.providerLabel ?? "—", expansionCopy.locale)}
                    </td>
                    <td data-label={controlText("Amount", expansionCopy.locale)}>
                      {expansionCopy.text(amount ? (
                        <bdi className="bill-history__amount">{amount}</bdi>
                      ) : (
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-table__muted">{expansionCopy.text("—")}</span>
                      ))}
                    </td>
                    <td data-label="Status">
                      {/* WORDS, NOT A CAPSULE.
                          A filled pill per row turned the status column into a
                          column of shapes: down twenty rows the capsule becomes
                          the pattern and the word inside it stops being read.
                          `AppStatusText` is the canonical no-surface sibling of
                          `AppStatusBadge` and shares its tone vocabulary, so
                          what each colour MEANS is unchanged — pending is the
                          same amber the rest of the product uses for "needs
                          attention", and no new colour is introduced here. */}
                      <AppStatusText
                        tone={toStatusTextTone(
                          awaitingCustomer ? "pending" : statusTone(entry.status),
                        )}
                        data-billing-history-status={
                          awaitingCustomer ? "ACTION_NEEDED" : entry.status
                        }
                      >
                        {controlText(awaitingCustomer ? "Action needed" : statusLabel(entry.status), expansionCopy.locale)}
                      </AppStatusText>
                    </td>
                    <td data-label="">
                      <div className="bill-history__actions">
                        {expansionCopy.text(resumeUrl ? (
                          <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                            href={resumeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bill-resume-link"
                            data-billing-payment-resume
                          >{expansionCopy.text("Resume payment")}</a>
                        ) : null)}
                        {entry.actions?.canRecheck ? (
                          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                            variant="secondary"
                            size="sm"
                            className="bill-secondary-action"
                            onClick={() => onRecheckPayment(entry)}
                            loading={busy}
                            disabled={busy}
                            data-billing-payment-recheck={entry.id}
                          >{expansionCopy.text("Re-check")}</Button>
                        ) : null}
                        {entry.actions?.canCancel ? (
                          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                            variant="secondary"
                            size="sm"
                            onClick={() => onCancelPayment(entry)}
                            disabled={busy}
                            data-billing-payment-cancel={entry.id}
                          >{expansionCopy.text("Cancel payment")}</Button>
                        ) : null}
                        {entry.actions?.canAbandon ? (
                          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                            variant="secondary"
                            size="sm"
                            onClick={() => onAbandonPayment(entry)}
                            disabled={busy}
                            data-billing-payment-abandon={entry.id}
                          >
                            {/*
                              NOT "Cancel payment". PayPal has no operation
                              that cancels an unapproved order, and a button
                              claiming otherwise would be telling a customer
                              their provider had stopped something it had not.
                              This is the customer's own decision, and the
                              words say whose it is.
                            */}{expansionCopy.text("Abandon payment attempt")}</Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function activityTone(state: BillingActivityItem["state"]): AppTone {
  switch (state) {
    case "AWAITING_APPROVAL":
    case "PROCESSING":
    case "ACTIVATING":
    case "STARTING":
      return "amber";
    case "FAILED":
    case "NEEDS_REVIEW":
    case "REFUSED":
      return "red";
    case "NOT_CONFIRMED_BY_PROVIDER":
    case "PROVIDER_NO_RECORD":
    case "PROVIDER_UNREACHABLE":
    case "PROVIDER_UNVERIFIED":
      return "amber";
    default:
      return "slate";
  }
}

/**
 * BILLING ACTIVITY (2026-09-28) — purchases that have not produced a payment.
 *
 * Each row says what was being bought, with which provider, for how much,
 * when, what the provider last said, and — in the server's own words — why
 * it is not (yet) a payment or an entitlement. The only actions are the ones
 * the server allows: "Check status" (asks the provider, and may complete what
 * the buyer already approved) and "Abandon" (a local disposition that is
 * confirmed first and never claims to cancel anything at the provider). There is
 * deliberately no generic "Cancel": hiding a row cannot stop a live provider
 * subscription.
 *
 * BILLING REMEDIATION (2026-10-30, AUD-18) — a row the server still words as
 * waiting for approval, but whose latest check says the buyer approved it, reads
 * as what it is. "Waiting for your approval" beside an Abandon the server would
 * then refuse sends the customer round a loop with no exit.
 */
export function BillingActivityList({
  items,
  onRecheck,
  onAbandon,
  busyId,
  resumeUrls,
  waitingFor = {},
}: {
  items: BillingActivityItem[];
  onRecheck?: (item: BillingActivityItem) => void;
  onAbandon?: (item: BillingActivityItem) => void;
  busyId: string | null;
  resumeUrls: Record<string, string>;
  waitingFor?: Record<string, AttemptWaitingFor>;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} aria-labelledby="billing-activity-heading" data-billing-activity>
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="billing-activity-heading" className="bill-section__heading">{expansionCopy.text("Billing activity")}</h4>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-panel__note" data-billing-activity-note>{expansionCopy.text("Purchases you started that have not produced a completed payment. A purchase moves to Payments, and is added to your account, only after the payment provider confirms it.")}</p>
      <ul className="bill-addon-list" data-billing-activity-list>
        {items.map((item) => {
          const amount = formatMoney(item.amountCents ?? null, item.currency ?? null);
          const busy = busyId === item.id;
          const resumeUrl = resumeUrls[item.id] ?? null;
          const approved = item.state === "AWAITING_APPROVAL" && waitingFor[item.id] === "ACTIVATION";
          const state = approved ? "ACTIVATING" : item.state;
          return (
            <li
              key={item.id}
              className="bill-addon"
              data-billing-activity-item={item.product}
              data-billing-activity-state={state}
            >
              <div className="bill-addon__facts">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-addon__size">
                  <bdi>{item.description}</bdi>
                  {expansionCopy.text(amount ? (
                    <>
                      {expansionCopy.text(" · ")}
                      <bdi>
                        {amount}
                        {expansionCopy.text(item.recurring ? " / month" : "")}
                      </bdi>
                    </>
                  ) : null)}
                </span>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-addon__meta">
                  {expansionCopy.text([item.providerLabel, `Started ${formatDate(item.createdAtUtc) ?? ""}`.trim()]
                    .filter(Boolean)
                    .join(" · "))}
                </span>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-addon__meta" data-billing-activity-explanation>
                  {expansionCopy.text(approved
                    ? `You approved this at ${item.providerLabel ?? "your payment provider"}, and it has not been activated yet. It is added when the provider activates it. PROOVRA keeps checking automatically.`
                    : item.explanation)}
                </span>
              </div>
              <div className="bill-addon__actions">
                <AppStatusText tone={activityTone(state)} data-billing-activity-status={state}>
                  {expansionCopy.text(approved ? "Activating" : item.statusLabel)}
                </AppStatusText>
                {resumeUrl ? (
                  <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    href={resumeUrl}
                    className="bill-resume-link"
                    rel="noopener noreferrer"
                    data-billing-activity-resume={item.id}
                  >
                    {expansionCopy.text(item.providerLabel === "PayPal" ? "Continue at PayPal" : "Continue checkout")}
                  </a>
                ) : null}
                {item.actions.canRecheck && onRecheck ? (
                  <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    variant="secondary"
                    size="sm"
                    className="bill-secondary-action"
                    onClick={() => onRecheck(item)}
                    loading={busy}
                    disabled={busy}
                    aria-label={expansionCopy.text(`Check status of ${item.description}`)}
                    data-billing-activity-recheck={item.id}
                  >{expansionCopy.text("Check status")}</Button>
                ) : null}
                {item.actions.canAbandon && onAbandon && !approved ? (
                  <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    variant="ghost"
                    size="sm"
                    onClick={() => onAbandon(item)}
                    disabled={busy}
                    aria-label={expansionCopy.text(`Abandon ${item.description}`)}
                    data-billing-activity-abandon={item.id}
                  >{expansionCopy.text("Abandon")}</Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
