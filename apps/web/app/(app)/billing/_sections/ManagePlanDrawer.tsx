"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * MANAGE PLAN — everything a customer can do about a subscription they have.
 *
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 * A paying customer had two top-level buttons that opened the same drawer
 * ("Subscribe to Pro", "Subscribe to Team") and, beside them, a cancellation
 * that looked like one more option of equal weight. Both problems are the same
 * problem: the page never said "this is your subscription, here is what you can
 * do with it", so the one thing people came looking for — how to stop paying —
 * was the hardest thing to find, and the words on offer described buying rather
 * than changing.
 *
 * WHAT IT IS NOT
 * ---------------------------------------------------------------------------
 * It is NOT a provider customer portal, and it does not need one. Every action
 * here is an existing PROOVRA authority reached through the existing routes:
 * the plan-transition service moves the tier, and the provider-first
 * cancellation service ends the subscription. The one link out (PRO-BL1-02) is
 * the provider's own hosted page for the card, a failed payment and invoices,
 * offered only when the server projects `actions.paymentManagement`.
 *
 * WHAT THE BROWSER DECIDES
 * ---------------------------------------------------------------------------
 * Nothing. Which moves exist, what each is called, what it will do and when —
 * all of that is `projection.planOffers` and `projection.actions`, composed by
 * the side that can see the subscription. This file renders them.
 */

import { Button } from "../../../../components/ui/Button";
import type {
  BillingAccountProjection,
  PlanOffer,
} from "../../../../lib/api/billing-accounts";
import { BillingDrawer } from "./BillingDrawer";
import {
  cancellationReviewerOperationsNote,
  downgradeAddonNote,
  readCancellationEndsReviewerOperations,
  readEndsReviewerOperations,
  reviewerOperationsEndingNote,
  type EndsReviewerOperations,
} from "./billingMessages";
import { formatDate, formatMoney, presentLifecycle } from "./format";
import { MEMBER_ACCESS_AFTER_PLAN_CHANGE } from "../../../../lib/members/membership-disclosures";

export function ManagePlanDrawer({
  open,
  projection,
  onClose,
  onChangePlan,
  onCancel,
  onResume,
  onManagePayment,
  changeBusyPlan,
  cancelBusy,
  reviewerOperationsEnding,
}: {
  open: boolean;
  projection: BillingAccountProjection;
  onClose: () => void;
  /** Move between tiers on the subscription that already exists. */
  onChangePlan: (offer: PlanOffer) => void;
  /** Provider-first cancellation, ending on FREE. */
  onCancel: () => void;
  /** Undo a scheduled (period-end) cancellation. Absent: not offered. */
  onResume?: () => void;
  /**
   * PRO-BL1-02 — open the provider's own billing page (card, failed payment,
   * invoices). Rendered only when the server projects `actions.paymentManagement`.
   */
  onManagePayment?: () => void;
  changeBusyPlan: string | null;
  cancelBusy: boolean;
  /**
   * TEAM-SPEC §0/R1 — the server's `endsReviewerOperations` for a plan move,
   * by target plan key, when the host has it (e.g. from a plan-change answer
   * that asked for confirmation). An offer that carries the field itself is
   * read too. Informational only.
   */
  reviewerOperationsEnding?: Partial<Record<string, EndsReviewerOperations | null>>;
}) {
  const expansionCopy = useExpansionCopy();
  const { plan, actions, planOffers } = projection;
  const lifecycle = presentLifecycle(plan.lifecycle, {
    periodEndUtc: plan.currentPeriodEndUtc,
    graceEndsAtUtc: plan.graceEndsAtUtc,
  });
  const price = formatMoney(plan.priceCents ?? null, plan.currency ?? null);
  const periodEnd = formatDate(plan.currentPeriodEndUtc);
  const offers = planOffers ?? [];
  const busy = cancelBusy || changeBusyPlan !== null;

  return (
    <BillingDrawer
      open={open}
      title={
        expansionCopy.text(plan.accessKind === "CONTRACT"
          ? "Your agreement"
          : plan.accessKind === "GRANTED"
            ? "Access details"
            : "Manage plan")
      }
      description={
        expansionCopy.text(plan.accessKind === "SUBSCRIPTION"
          ? `Your subscription for ${projection.account.displayName}.`
          : `Your plan for ${projection.account.displayName}.`)
      }
      onClose={onClose}
      testId="billing-manage-plan-drawer"
      footer={
        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="ghost" size="sm" onClick={onClose} disabled={busy}>{expansionCopy.text("Close")}</Button>
      }
    >
      <div className="bill-drawer-body">
        {/* ---- What you are on, stated before anything can be done to it --- */}
        <section>
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading">{expansionCopy.text("Current plan")}</h3>
          <div className="bill-summary" data-billing-manage-current>
            {/*
              ONE line for the thing itself.

              This was a four-row definition list — Plan, Price, Status,
              Renews — which spent a quarter of a drawer restating a heading
              the customer had just read. "Pro · $19 / month" is the same two
              facts in the shape a person already reads them.
            */}
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-panel__lead" data-billing-manage-plan-name>
              <bdi>{plan.displayName}</bdi>
              {expansionCopy.text(price ? (
                <>
                  {expansionCopy.text(" · ")}
                  <bdi>{price}</bdi>
                  {expansionCopy.text(plan.model === "MONTHLY" ? " / month" : null)}
                </>
              ) : null)}
            </p>

            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-summary__note" data-billing-manage-meta>
              {expansionCopy.text([
                lifecycle.label,
                periodEnd && plan.model === "MONTHLY"
                  ? `${plan.cancelAtPeriodEnd ? "Access until" : "Renews"} ${periodEnd}`
                  : null,
                plan.paymentProviderLabel ? `Paid by ${plan.paymentProviderLabel}` : null,
              ]
                .filter(Boolean)
                .join(" · "))}
            </p>

            {/* A scheduled change is stated HERE, before the moves, because it
                changes what every one of them means. */}
            {expansionCopy.text(plan.scheduledChange ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-summary__note" data-billing-manage-scheduled>
                {/* BILLING PAYPAL INTEGRITY (2026-09-28) — a PayPal revision
                    the buyer has not approved is NOT a scheduled change. It
                    used to read "Moving to Team on …" for ever, and hid the
                    offers below, so the approval could never be issued again. */}
                {expansionCopy.text(plan.scheduledChange.awaitingApproval
                  ? `Your change to ${plan.scheduledChange.displayName} is waiting for your approval at PayPal. Nothing changes until you approve it. Choose it again below for a new approval link; an unapproved change lapses after 3 days.`
                  : plan.scheduledChange.effectiveAtUtc
                    ? `Moving to ${plan.scheduledChange.displayName} on ${formatDate(
                        plan.scheduledChange.effectiveAtUtc,
                      )}. You keep everything you have now until then.`
                    : `Moving to ${plan.scheduledChange.displayName} at the end of this billing period. You keep everything you have now until then.`)}
              </p>
            ) : null)}
          </div>
        </section>

        {expansionCopy.text(plan.providerTransition ? (
          <section data-billing-provider-transition>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading">{expansionCopy.text("Plan change in progress")}</h3>
            <div className="bill-summary">
              <p className="bill-panel__lead">
                <bdi>{plan.providerTransition.displayName}</bdi>
              </p>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-summary__note">
                {expansionCopy.text([
                  plan.providerTransition.providerLabel
                    ? `Awaiting confirmation from ${plan.providerTransition.providerLabel}`
                    : "Awaiting confirmation from your payment provider",
                  plan.providerTransition.effectiveAtUtc
                    ? `Expected ${formatDate(plan.providerTransition.effectiveAtUtc)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · "))}
              </p>
            </div>
          </section>
        ) : null)}

        {/* PRO-BL1-02 — the one link out: the provider's own hosted page for the
            payment method, a failed payment and invoices / receipts. */}
        {expansionCopy.text(actions.paymentManagement && onManagePayment && plan.accessKind === "SUBSCRIPTION" ? (
          <section data-billing-payment-management>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading">{expansionCopy.text("Payment method and invoices")}</h3>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-choice__meta">
              {expansionCopy.text(actions.paymentManagement.provider === "PAYPAL"
                ? "Change how PayPal pays this subscription, or see your receipts, in your PayPal account."
                : "Update your card, pay an outstanding invoice, and get your invoices and receipts on Stripe's own secure billing page. PROOVRA shows no card details itself.")}
            </p>
            <div className="bill-stacked-actions">
              <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="secondary" size="sm" disabled={busy} onClick={onManagePayment} data-billing-manage-payment>
                {expansionCopy.text(actions.paymentManagement.provider === "PAYPAL" ? "Open PayPal" : "Manage payment and invoices")}
              </Button>
            </div>
          </section>
        ) : null)}

        {/* PRO-BL1-05 — a confirmed scheduled downgrade can be withdrawn. The
            server composes the action (withdrawOffer); without it nothing is
            offered, as before. */}
        {expansionCopy.text(plan.scheduledChange?.withdrawOffer &&
        !plan.scheduledChange.awaitingApproval &&
        !plan.providerTransition &&
        plan.accessKind === "SUBSCRIPTION" ? (
          <section data-billing-withdraw-scheduled>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading">{expansionCopy.text("Scheduled change")}</h3>
            <div className="bill-stacked-actions">
              <Button
                variant="secondary"
                size="sm"
                loading={changeBusyPlan === plan.scheduledChange.withdrawOffer.planKey}
                disabled={busy}
                onClick={() => {
                  const keep = plan.scheduledChange!.withdrawOffer!;
                  onChangePlan({
                    planKey: keep.planKey,
                    displayName: plan.displayName,
                    summary: keep.effectSummary,
                    action: "UPGRADE",
                    effect: "IMMEDIATE",
                    actionLabel: keep.actionLabel,
                    effectSummary: keep.effectSummary,
                  });
                }}
                data-billing-manage-withdraw
              >
                {plan.scheduledChange.withdrawOffer.actionLabel}
              </Button>
            </div>
            <p className="bill-move__meta">{plan.scheduledChange.withdrawOffer.effectSummary}</p>
          </section>
        ) : null)}

        {/* ---- Moving between tiers ---------------------------------------
            Each move is a BUTTON and one line about that move — never a
            paragraph repeated under every option. The paragraph this replaces
            ended with "nothing you have already recorded changes" beneath each
            offer in turn, so the one reassurance that matters was read twice
            and believed less each time. It is said ONCE now, where the
            consequence is real: cancellation.

            GRANTED access is excluded. There is no provider relationship
            behind it, so a tier move here would be a purchase dressed as a
            change, and the matrix says access information only. -------- */}
        {expansionCopy.text(offers.length > 0 &&
        (!plan.scheduledChange || plan.scheduledChange.awaitingApproval) &&
        !plan.providerTransition &&
        plan.accessKind === "SUBSCRIPTION" ? (
          <section>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading">{expansionCopy.text("Change plan")}</h3>
            <ul className="bill-move-list">
              {expansionCopy.text(offers.map((offer) => {
                const addonNote = downgradeAddonNote(projection, offer);
                // TEAM-SPEC §0/R1 — said BEFORE the move is chosen, and only
                // when the server says this move ends reviewer operations.
                const reviewNote =
                  offer.action === "DOWNGRADE"
                    ? reviewerOperationsEndingNote(
                        readEndsReviewerOperations(
                          (offer as PlanOffer & { endsReviewerOperations?: unknown }).endsReviewerOperations ??
                            reviewerOperationsEnding?.[offer.planKey],
                        ),
                      )
                    : null;
                return (
                <li
                  key={offer.planKey}
                  className="bill-move"
                  data-billing-manage-move={offer.planKey}
                >
                  <Button
                    /*
                     * The plan action inside the plan drawer. `variant` stays
                     * "primary" so every state the primitive owns — loading,
                     * disabled, focus ring, 44px target — is unchanged; the
                     * drawer-scoped class repaints it near-black. A new global
                     * variant would have changed buttons on pages that have
                     * nothing to do with this decision.
                     */
                    variant="primary"
                    size="sm"
                    className="bill-plan-action"
                    loading={changeBusyPlan === offer.planKey}
                    disabled={busy}
                    onClick={() => onChangePlan(offer)}
                    data-billing-manage-offer={offer.planKey}
                    data-billing-manage-offer-action={offer.action}
                  >
                    {/* The SERVER's words. Only the side that can see the
                        subscription knows whether this is a move or a
                        purchase. */}
                    {offer.actionLabel}
                  </Button>
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    className="bill-move__meta"
                    data-billing-manage-effect={offer.planKey}
                  >
                    {offer.effectSummary}{expansionCopy.text(" ")}
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-billing-manage-timing={offer.planKey}>
                      {/*
                       * The TIMING is read from the server's `effect`, never
                       * asserted here — and it is the only thing said about
                       * when money moves. The sentence this replaces claimed
                       * the provider "charges the difference for the rest of
                       * this period", which is a proration nothing in this
                       * product calculates and no provider had told us.
                       */}
                      {expansionCopy.text(offer.effect === "IMMEDIATE"
                        ? "Starts immediately."
                        : periodEnd
                          ? `Takes effect on ${periodEnd}.`
                          : "Takes effect at the end of the period you have already paid for.")}
                    </span>
                  </p>
                  {expansionCopy.text(addonNote ? (
                    <p className="bill-move__meta" data-billing-manage-addon-note={offer.planKey}>
                      {addonNote}
                    </p>
                  ) : null)}
                  {expansionCopy.text(reviewNote ? (
                    <p
                      className="bill-move__meta"
                      role="note"
                      data-billing-manage-review-ops-note={offer.planKey}
                    >
                      {reviewNote}
                    </p>
                  ) : null)}
                  {/* T-105 (MEM-01) — today's behaviour, said before a lowering. */}
                  {expansionCopy.text(offer.action === "DOWNGRADE" ? (
                    <p
                      className="bill-move__meta"
                      role="note"
                      data-billing-manage-member-access-note={offer.planKey}
                    >
                      {MEMBER_ACCESS_AFTER_PLAN_CHANGE}
                    </p>
                  ) : null)}
                </li>
                );
              }))}
            </ul>
          </section>
        ) : null)}

        {/*
          A GRANTED tier has no billing relationship to end.

          The page used to describe one anyway — "Billed monthly", a catalogue
          price and a renewal date — because the projection fell back to what
          the TIER costs whenever a paid plan had no subscription row. There is
          nothing to renew, nothing is charged, and there is nothing for a
          provider to cancel, so the section says that rather than offering a
          button with no provider behind it.
        */}
        {expansionCopy.text(plan.accessKind === "GRANTED" ? (
          <section data-billing-granted-access>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading">{expansionCopy.text("How you have this plan")}</h3>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-choice__meta">
              {plan.displayName}{expansionCopy.text(" access was granted to this account. There is no active billing subscription behind it: nothing is charged, and it does not renew automatically. If you expected to be billed for this, contact support and we will look at it with you.")}</p>
          </section>
        ) : plan.accessKind === "CONTRACT" ? (
          <section data-billing-agreement>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading">{expansionCopy.text("Changing your agreement")}</h3>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-choice__meta">{expansionCopy.text("Enterprise terms are set by your agreement. Your account manager is the person who can change them — this page cannot, and offering a checkout that replaced a signed agreement with a card payment would be worse than offering none.")}</p>
          </section>
        ) : plan.accessKind !== "SUBSCRIPTION" ? (
          /*
           * FREE, and the grandfathered credit overlay that sits on a FREE
           * account, have NO cancellation section at all.
           *
           * They used to fall into the branch below and be shown "End
           * subscription" — for a subscription that does not exist — or, when
           * no row could be found, a message telling them to contact support
           * about a missing subscription they never had. Neither is a thing
           * that has happened to them. The page they belong on is the chooser,
           * and the projection sends them there.
           */
          null
        ) : (
          <section>
            {/*
              "Cancel subscription", not "End subscription".

              "End" is a word for something finishing on its own. What this is
              is a request to a payment provider to stop, made by the customer
              — and the heading, the button and the confirmation now all use
              the same verb, so nobody has to work out whether three different
              words mean three different things.
            */}
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-section__heading">{expansionCopy.text("Cancel subscription")}</h3>

            {expansionCopy.text(plan.cancelAtPeriodEnd ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-choice__meta" data-billing-manage-cancelling>
                {expansionCopy.text(periodEnd
                  ? `Cancels on ${periodEnd}. You keep ${plan.displayName} until then, and nothing is charged again.`
                  : "This subscription is cancelling at the end of the period you have paid for. Nothing is charged again.")}
                {expansionCopy.text(onResume && plan.paymentProviderLabel !== "PayPal" ? (
                  <span className="bill-stacked-actions" style={{ display: "flex", marginBlockStart: 12 }}>
                    <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      variant="secondary"
                      disabled={busy}
                      onClick={onResume}
                      data-billing-manage-resume
                    >{expansionCopy.text("Restart subscription")}</Button>
                  </span>
                ) : null)}
              </p>
            ) : actions.canRequestCancellation ? (
              <>
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-choice__meta" data-billing-manage-cancel-copy>
                  {/*
                   * The ONE place the evidence reassurance is given, because
                   * this is the only action in the drawer where losing it is
                   * the thing a customer is actually afraid of. Under a
                   * purchase it was noise; here it is the answer.
                   *
                   * The timing is the server's paid-through date when there is
                   * one, and is otherwise left as a promise we can keep —
                   * whether a provider stops immediately or at period end is
                   * the provider's answer, and it is confirmed after they give
                   * it rather than predicted here.
                   */}
                  {/* B6-F-67 — the same provider statement the confirmation
                      makes: PayPal ends a subscription immediately, so the
                      period-end sentence was untrue for it. */}
                  {expansionCopy.text(plan.paymentProviderLabel === "PayPal" && plan.cancellationKeepsPaidPeriod
                    ? periodEnd
                      ? `PayPal stops the subscription immediately; you keep your plan until ${periodEnd}, the end of the period you have paid for, and then move to Free.`
                      : "PayPal stops the subscription immediately; you keep your plan until the end of the period you have paid for, and then move to Free."
                    : plan.paymentProviderLabel === "PayPal"
                    ? "PayPal ends a subscription immediately: your plan moves to Free when PayPal confirms the cancellation."
                    : periodEnd
                      ? `Your plan will move to Free at the end of the period you have paid for, on ${periodEnd}.`
                      : "Your plan will move to Free once your payment provider confirms; we will tell you the exact date then.")}{expansionCopy.text(" ")}{expansionCopy.text("Your existing evidence and custody records remain available under the applicable retention and access rules.")}</p>
                {expansionCopy.text((() => {
                  // TEAM-SPEC §0/R1 — cancelling ends reviewer operations too.
                  // Said BEFORE the cancel button from the projection's
                  // `cancellation.endsReviewerOperations`, with the server's
                  // effective date. A host-supplied "FREE" answer (older API)
                  // is still read, without a date.
                  const projected = cancellationReviewerOperationsNote(
                    readCancellationEndsReviewerOperations(projection),
                  );
                  const note =
                    projected ??
                    reviewerOperationsEndingNote(
                      readEndsReviewerOperations(reviewerOperationsEnding?.FREE),
                    );
                  return note ? (
                    <p className="bill-choice__meta" role="note" data-billing-manage-review-ops-note="FREE">
                      {note}
                    </p>
                  ) : null;
                })())}
                {/* T-105 (MEM-01) — today's behaviour, said before cancelling. */}
                <p className="bill-choice__meta" role="note" data-billing-manage-member-access-note="FREE">
                  {MEMBER_ACCESS_AFTER_PLAN_CHANGE}
                </p>
                <div className="bill-stacked-actions" style={{ marginBlockStart: 12 }}>
                  <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    /*
                     * Outlined red, scoped to the drawer: this is the entry
                     * point, not the confirmation. The filled destructive
                     * treatment belongs to the dialog that follows, where the
                     * customer actually decides — and keeping them different
                     * is what stops the last press looking like the first.
                     */
                    variant="secondary"
                    size="sm"
                    className="bill-cancel-action"
                    onClick={onCancel}
                    loading={cancelBusy}
                    disabled={busy}
                    data-billing-manage-cancel
                  >{expansionCopy.text("Cancel subscription")}</Button>
                </div>
              </>
            ) : (
              /*
               * The SERVER said no, and the page says which no it was.
               *
               * Hiding the section entirely is what made cancellation
               * undiscoverable: a customer who cannot cancel and a customer whose
               * subscription we cannot find looked identical — like a product
               * with no cancellation at all.
               */
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-choice__meta" data-billing-manage-cancel-unavailable>
                {expansionCopy.text(actions.cancellationUnavailableReason === "NO_SUBSCRIPTION_BOUND"
                  ? // B6-F-67 — no reassurance we cannot back: this is the
                    // case where a charge may be running with nothing for us
                    // to stop.
                    "We cannot find a live subscription for this plan with your payment provider, so there is nothing here for us to stop. Please contact support and we will look at it with you."
                  : "Ending this subscription is done by the account's billing owner.")}
              </p>
            ))}
          </section>
        ))}
      </div>
    </BillingDrawer>
  );
}
