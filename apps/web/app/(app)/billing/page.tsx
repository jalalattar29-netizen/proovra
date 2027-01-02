"use client";
import { detectCurrency } from "../../../lib/currency";
import { confirmationText } from "../../../lib/confirmation-copy";
import { useBusinessCopy as useExpansionCopy } from "../../../lib/business-copy/use-business-copy";

/**
 * BILLING COMMERCIAL CORRECTNESS (2026-08-27) — the Billing page, rebuilt
 * around the billing ACCOUNT.
 *
 * What the page this replaces did
 * ---------------------------------------------------------------------------
 * It rendered nine full-width panels in one flat column, spanning every payer
 * the viewer touched at once: a four-card summary strip that summed ACROSS
 * accounts, a Teams card whose "Current usage: N of M" compared a Collaboration
 * Team membership count against the account's Owned Workspace cap, an
 * always-expanded Checkout Console with three separate workspace pickers, a
 * personal card showing storage five different ways, one card per owned
 * workspace printing internal resolver outputs ("Effective capability view",
 * "Billing ownership: Not assigned"), and a payment list merging personal and
 * workspace payments together.
 *
 * What it does now
 * ---------------------------------------------------------------------------
 * ONE account at a time, chosen in a selector that only appears when there is
 * more than one to choose. Everything below it — plan, usage, collaboration,
 * add-ons, history, actions — comes from a single account-scoped server
 * projection, so the sections cannot disagree about who is paying. Checkout is
 * a drawer that opens on intent.
 *
 * The browser renders; it does not decide. Every capability, limit, price and
 * lifecycle state on this page was resolved by the server for THIS viewer on
 * THIS account.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { PageShell, PageHeader, PageSection, Skeleton, useToast } from "../../../components/ui";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { EmptyState } from "../../../components/ui/EmptyState";
import { useConfirmAction } from "../../../components/ui/ConfirmActionModal";
import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { RelatedToolLinks } from "../../../components/navigation/SectionSubNav";
import type { SectionNavEntry } from "../../../lib/navigation/sectionNavigation";
// The app's icon set, already the source of every other glyph in the shell.
import { LifeBuoy } from "lucide-react";
import { captureException } from "../../../lib/sentry";
import { toSafeUserError } from "../../../lib/feedback/toSafeUserError";
import { useActiveCustomerOrganizationId, useTenantGuard } from "../../../lib/platform-context";
import {
  listBillingAccounts,
  readBillingAccount,
  readBillingHistory,
  requestCancellation,
  requestResume,
  requestPaymentManagementLink,
  changePlan,
  reconcileAccount,
  recheckPayment,
  cancelPayment,
  abandonPayment,
  abandonCheckoutAttempt,
  hasCapability,
  recheckCheckoutAttempt,
  type AttemptWaitingFor,
  type BillingActivityItem,
  retryStorageCancellation,
  type BillingAccountProjection,
  type BillingAccountRef,
  type BillingHistoryEntry,
  type PlanOffer,
} from "../../../lib/api/billing-accounts";
import { AccountSelector } from "./_sections/AccountSelector";
import {
  ActionRequiredBanner,
  EnterpriseContractCard,
} from "./_sections/PlanAndUsage";
import {
  BillingOverview,
  EvidenceDetailCard,
  PlanCapabilitiesCard,
} from "./_sections/BillingOverview";
import {
  BillingHistorySection,
  StorageAddonsSection,
} from "./_sections/StorageAndHistory";
import { CheckoutDrawer, type CheckoutIntent } from "./_sections/CheckoutDrawer";
import { ManagePlanDrawer } from "./_sections/ManagePlanDrawer";
import { usePayPalReturn } from "./_sections/usePayPalReturn";
import { formatDate } from "./_sections/format";
import {
  cancellationReviewerOperationsNote,
  describeAttemptAbandon,
  describeAttemptRecheck,
  describeBillingError,
  describeReconciliation,
  describeResume,
  downgradeAddonNote,
  safeCheckoutResumeUrl,
  safePayPalResumeUrl,
  readCancellationEndsReviewerOperations,
} from "./_sections/billingMessages";
import { apiFetch } from "../../../lib/api";
// Route-owned presentation. Everything shared — the header, the panels, the
// responsive table, the action tiers — stays on the canonical app-* set.
import "./billing.css";
import {
  BILLING_PLAN_PARAM,
  BILLING_WORKSPACE_PARAM,
  buildBillingHref,
  parseBillingPlanHint,
  parseBillingWorkspaceLocator,
  type BillingWorkspaceLocator,
} from "../../../lib/navigation/billingWorkspaceLocator";

/** OA-26 — Billing's links to the caller's own usage pages. */
const BILLING_USAGE_LINKS: ReadonlyArray<SectionNavEntry> = [
  {
    key: "quotas",
    routeId: "dashboard.quotas",
    label: "Workspace usage & quotas",
    description: "This workspace's analysis usage and limits.",
  },
];

/**
 * The URL names the selected account through the CANONICAL billing locator —
 * the same `?workspace=` vocabulary Pricing and the team pages already build
 * with `buildBillingHref`. A private `?account=` param would have been a second
 * parser for one question, which is exactly what that module exists to prevent.
 */
function toLocator(a: BillingAccountRef): BillingWorkspaceLocator {
  if (a.type === "ORGANIZATION") return { kind: "organization", organizationId: a.id };
  return { kind: "personal" };
}

/**
 * Resolve a locator against the accounts the SERVER said this viewer may see.
 *
 * A locator naming an account that is not in that list resolves to `null` and
 * the page falls back to the first one: a URL can name a subject, but it can
 * never grant one.
 */
function accountFromLocator(
  locator: BillingWorkspaceLocator,
  accounts: BillingAccountRef[],
): BillingAccountRef | null {
  if (locator.kind === "personal") {
    return accounts.find((a) => a.type === "PERSONAL") ?? null;
  }
  if (locator.kind === "organization") {
    return (
      accounts.find(
        (a) => a.type === "ORGANIZATION" && a.id === locator.organizationId,
      ) ?? null
    );
  }
  // BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — a `?workspace=` link
  // naming a team resolves to NOTHING, and the page falls back to Personal.
  //
  // The locator vocabulary is shared with pages that legitimately name a
  // workspace, so the parser still understands the shape; what changed is that
  // no workspace is a billing account, so none can be selected. Returning null
  // rather than throwing keeps an old bookmark working — it lands on the
  // account the customer actually has, instead of an error about a subject
  // they never had.
  return null;
}

/** The return notice's rail colour, from its tone. */
function returnNoticeTone(tone: "pending" | "success" | "error" | "info" | undefined) {
  if (tone === "success") return "verified" as const;
  if (tone === "error") return "risk" as const;
  if (tone === "info") return "neutral" as const;
  return "pending" as const;
}

export default function BillingPage() {
  return (
    <PageRouteGate routeId="account.billing">
      <BillingPageInner />
    </PageRouteGate>
  );
}

type Phase =
  | { kind: "LOADING" }
  | { kind: "NO_ACCOUNTS" }
  | { kind: "READY" }
  | { kind: "ERROR"; title: string; message: string };

function BillingPageInner() {
  const expansionCopy = useExpansionCopy();
  const { addToast } = useToast();
  const { confirm } = useConfirmAction();
  const { stamp, isStale } = useTenantGuard();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [phase, setPhase] = useState<Phase>({ kind: "LOADING" });
  const [accounts, setAccounts] = useState<BillingAccountRef[]>([]);
  const [selected, setSelected] = useState<BillingAccountRef | null>(null);
  const [projection, setProjection] = useState<BillingAccountProjection | null>(null);

  const [history, setHistory] = useState<BillingHistoryEntry[]>([]);
  // BILLING ACTIVITY (2026-09-28) — checkout attempts without a payment, read
  // in the SAME request as the payments so the two can never disagree about
  // which account they belong to.
  const [activity, setActivity] = useState<BillingActivityItem[]>([]);
  const [attemptBusyId, setAttemptBusyId] = useState<string | null>(null);
  const [attemptResumeUrls, setAttemptResumeUrls] = useState<Record<string, string>>({});
  // What each attempt was waiting for at its latest check. Like a resume link,
  // valid only for the answer that produced it.
  const [attemptWaitingFor, setAttemptWaitingFor] = useState<Record<string, AttemptWaitingFor>>({});
  const [historyState, setHistoryState] =
    useState<"LOADING" | "READY" | "DENIED" | "ERROR">("LOADING");

  const [checkout, setCheckout] = useState<CheckoutIntent | null>(null);
  /*
   * THE ONE plan-management surface.
   *
   * Which one it is comes from the server (`actions.planManagement.mode`):
   * an account with no subscription is CHOOSING, one that has a subscription
   * is MANAGING it. The page opens whichever the server named rather than
   * inferring it from the plan.
   */
  const [managePlanOpen, setManagePlanOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  // The plan key being changed to, so only that one button spins and a
  // second change cannot be started while the first is with the provider.
  const [changeBusyPlan, setChangeBusyPlan] = useState<string | null>(null);
  const [cancelAddonBusy, setCancelAddonBusy] = useState<string | null>(null);
  const [recheckBusy, setRecheckBusy] = useState(false);

  // A billing failure carries the API's request id, shown as a support reference
  // and never inside the sentence.
  const showError = useCallback(
    (error: { message: string; tone: "success" | "info" | "error"; supportReference?: string }) => {
      addToast(
        error.message,
        error.tone,
        undefined,
        error.supportReference ? { supportReference: error.supportReference } : undefined,
      );
    },
    [addToast],
  );

  const requestedLocator = useMemo(
    () => parseBillingWorkspaceLocator(searchParams),
    [searchParams],
  );
  const activeOrganizationId = useActiveCustomerOrganizationId();

  // ---- Accounts ----------------------------------------------------------
  useEffect(() => {
    const captured = stamp();
    let cancelled = false;

    listBillingAccounts()
      .then((list) => {
        if (cancelled || isStale(captured)) return;
        setAccounts(list);
        if (list.length === 0) {
          setPhase({ kind: "NO_ACCOUNTS" });
          return;
        }
        // RT-007 — an owner working in their organization opens on its contract,
        // not on a Free personal plan with purchase buttons. An explicit link
        // still wins, and Personal stays one click away in the selector.
        const activeOrganization = list.find(
          (a) => a.type === "ORGANIZATION" && a.id === activeOrganizationId,
        );
        // B6-F-69 — an ABSENT `?workspace=` parses to the personal locator,
        // which always matched the personal account, so the organization
        // default could never apply. Only an explicit link wins over it.
        const explicit = searchParams.has(BILLING_WORKSPACE_PARAM)
          ? accountFromLocator(requestedLocator, list)
          : null;
        setSelected(explicit ?? activeOrganization ?? accountFromLocator(requestedLocator, list) ?? list[0]!);
        setPhase({ kind: "READY" });
      })
      .catch((err) => {
        if (cancelled || isStale(captured)) return;
        captureException(err, { feature: "billing_accounts" });
        const safe = toSafeUserError(err, {
          message: "Billing could not be loaded just now.",
        });
        setPhase({ kind: "ERROR", title: safe.title, message: safe.message });
      });

    return () => {
      cancelled = true;
    };
    // `requestedLocator` intentionally excluded: it seeds the INITIAL
    // selection only. Re-running on every URL change would fight the selector.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, isStale]);

  // ---- The selected account's projection ----------------------------------
  //
  // BILLING REMEDIATION (2026-10-30, AUD-16) — `keep` is a re-read of the account
  // already on screen. The projection is only blanked when the account CHANGES:
  // both drawers live under it, so blanking it on every refresh unmounted the
  // checkout drawer, and with it the PayPal recovery panel a refused checkout
  // had just opened. A failed re-read leaves the page where it is, for the same
  // reason. It says so rather than replacing the page with an error screen.
  const projectionRequest = useRef(0);
  const loadProjection = useCallback(
    async (account: BillingAccountRef, options: { keep?: boolean } = {}) => {
      const captured = stamp();
      const request = ++projectionRequest.current;
      if (!options.keep) setProjection(null);
      try {
        const next = await readBillingAccount({
          type: account.type,
          id: account.id,
          currency: detectCurrency(),
        });
        if (isStale(captured) || request !== projectionRequest.current) return;
        setProjection(next);
      } catch (err) {
        if (isStale(captured) || request !== projectionRequest.current) return;
        captureException(err, { feature: "billing_account_projection" });
        if (options.keep) {
          addToast("We could not refresh Billing just now. What you see may be out of date.", "info");
          return;
        }
        const safe = toSafeUserError(err, {
          message: "This billing account could not be loaded.",
        });
        setPhase({ kind: "ERROR", title: safe.title, message: safe.message });
      }
    },
    [stamp, isStale, addToast],
  );

  const loadHistory = useCallback(
    async (account: BillingAccountRef) => {
      const captured = stamp();
      setHistoryState("LOADING");
      try {
        const { items, activity: attempts } = await readBillingHistory({
          type: account.type,
          id: account.id,
        });
        if (isStale(captured)) return;
        setHistory(items);
        setActivity(attempts);
        // A resume link is only valid for the answer that produced it.
        setAttemptResumeUrls({});
        setAttemptWaitingFor({});
        setHistoryState("READY");
      } catch (err) {
        if (isStale(captured)) return;
        setActivity([]);
        const status = (err as { statusCode?: number })?.statusCode;
        // A missing capability is a DENIAL, never an empty list — otherwise it
        // reads as "you have no payments".
        setHistoryState(status === 403 ? "DENIED" : "ERROR");
        if (status !== 403) {
          captureException(err, { feature: "billing_account_history" });
        }
      }
    },
    [stamp, isStale],
  );

  useEffect(() => {
    if (!selected) return;
    void loadProjection(selected);
    void loadHistory(selected);
  }, [selected, loadProjection, loadHistory]);

  const selectAccount = useCallback(
    (account: BillingAccountRef) => {
      setSelected(account);
      // The ONE sanctioned builder for a billing link that names a subject.
      router.replace(buildBillingHref(toLocator(account)), { scroll: false });
    },
    [router],
  );

  const refresh = useCallback(() => {
    if (!selected) return;
    void loadProjection(selected, { keep: true });
    void loadHistory(selected);
  }, [selected, loadProjection, loadHistory]);

  // ---- Return from PayPal -------------------------------------------------
  //
  // PayPal sends the buyer back here with its own `token` / `subscription_id`.
  // The SERVER captures the order or reads the subscription and applies it;
  // this only asks, reports the outcome and refreshes. A browser-side
  // `success=1` grants nothing. Stripe's return is read here too: it has nothing
  // to confirm, so it leaves a notice saying where the purchase stands.
  const personalAccount = useMemo(
    () => accounts.find((a) => a.type === "PERSONAL") ?? null,
    [accounts],
  );
  const {
    confirming: paypalConfirming,
    returnNotice,
    dismissReturnNotice,
  } = usePayPalReturn({
    searchParams,
    notify: (message, tone, supportReference) =>
      addToast(message, tone, undefined, supportReference ? { supportReference } : undefined),
    onSettled: refresh,
    replaceUrl: (search) => router.replace(`/billing${search}`, { scroll: false }),
    // A Stripe return re-checks (or abandons) its attempt on this account.
    personalAccount,
    // B6-F-70 — the same in-page abandon dialog as Billing activity; a return
    // link never closes a checkout without this click.
    confirmAbandon: async (answer) =>
      await confirm({
        title: confirmationText("Close this Stripe checkout?", expansionCopy.locale),
        description:
          answer.warning ??
          "You left Stripe checkout before paying. Closing it removes it from PROOVRA's open purchases.",
        confirmLabel: answer.cancelsAtProvider ? confirmationText("Close checkout", expansionCopy.locale) : confirmationText("Abandon in PROOVRA", expansionCopy.locale),
        cancelLabel: confirmationText("Keep it", expansionCopy.locale),
        tone: "warning",
        testId: "billing-abandon-attempt",
      }),
  });

  // ---- Outstanding storage add-on cancellations ---------------------------
  //
  // Its own action, not the base Cancel button shown again. The plan is
  // already cancelled; what is outstanding is the add-ons, and a control
  // offering to cancel the plan again would be offering to do something that
  // has already happened.
  const [addonRetryBusy, setAddonRetryBusy] = useState(false);
  const handleRetryStorageCancellation = useCallback(async () => {
    if (!selected || addonRetryBusy) return;
    setAddonRetryBusy(true);
    try {
      const result = await retryStorageCancellation(selected);
      addToast(
        result.outcome === "UPDATED"
          ? "Your storage add-ons are stopped. Nothing further will be charged for them."
          : result.supportRequired
            ? "We still could not stop every add-on. Support has been notified and is looking at it."
            : "We asked your payment provider again. We will keep retrying until it confirms.",
        result.outcome === "UPDATED" ? "success" : "info",
      );
      refresh();
    } catch (err) {
      captureException(err, { feature: "billing_addon_cancel_retry" });
      const safe = describeBillingError(err, {
        message:
          "We could not reach your payment provider. Nothing has changed — we will keep retrying automatically.",
      });
      showError(safe);
    } finally {
      setAddonRetryBusy(false);
    }
  }, [selected, addonRetryBusy, addToast, refresh, showError]);

  // ---- Cancellation ------------------------------------------------------
  /*
   * BILLING RESTART (2026-09-28) — undo a scheduled cancellation. The server
   * asks the provider first; a PayPal subscription is refused with the reason.
   */
  const handleResume = useCallback(async () => {
    if (!selected || !projection || cancelBusy) return;
    const ok = await confirm({
      title: `Restart ${projection.plan.displayName}?`,
      description:
        confirmationText("Your subscription will renew as normal at the end of the current period, and you will be charged then. Storage add-ons already set to end are not restarted.", expansionCopy.locale),
      confirmLabel: confirmationText("Restart subscription", expansionCopy.locale),
      cancelLabel: confirmationText("Keep it cancelling", expansionCopy.locale),
      tone: "neutral",
      testId: "billing-resume-subscription",
    });
    if (!ok) return;
    setCancelBusy(true);
    try {
      const result = await requestResume();
      const notice = describeResume(result, projection);
      addToast(notice.message, notice.tone);
      await refresh();
    } catch (err) {
      captureException(err, { feature: "billing_resume_subscription" });
      const safe = describeBillingError(err, {
        message: "We could not restart this subscription. Nothing has changed; it is still set to end.",
      });
      showError(safe);
    } finally {
      setCancelBusy(false);
    }
  }, [selected, projection, cancelBusy, confirm, addToast, refresh, showError]);

  // PRO-BL1-02 — the provider's own page for the card, a failed payment and invoices.
  const handleManagePayment = useCallback(async () => {
    if (!projection || cancelBusy) return;
    setCancelBusy(true);
    try {
      const link = await requestPaymentManagementLink();
      if (!link) {
        showError(describeBillingError(new Error("unexpected payment page"), {
          message: "We could not open your payment provider's billing page. Nothing has changed.",
        }));
        return;
      }
      window.location.assign(link.url);
    } catch (err) {
      captureException(err, { feature: "billing_payment_management" });
      showError(describeBillingError(err, {
        message: "We could not open your payment provider's billing page. Nothing has changed.",
      }));
    } finally {
      setCancelBusy(false);
    }
  }, [projection, cancelBusy, showError]);

  const handleCancel = useCallback(async () => {
    if (!selected || !projection) return;

    // The copy states what the PROVIDER will actually do. The dialog this
    // replaces promised "ends at the current period" while the route called
    // Stripe's immediate DELETE.
    //
    // BILLING SURFACE CORRECTION (2026-08-29) — and it now states the whole
    // consequence, not just the part about the plan.
    //
    // Cancelling a subscription also cancels the RECURRING STORAGE ADD-ONS
    // that hang off it (`cancelDependentRecurringAddons`, in the same
    // transaction as the plan). A customer who is not told that finds out when
    // the capacity goes. And the fear this dialog actually raises is not about
    // the add-ons at all — it is whether the evidence survives. It does, and
    // saying so is the difference between a decision and a gamble.
    // BILLING PAYPAL INTEGRITY (2026-09-28) — only add-ons whose SKU needs a
    // paid plan end with it. Storage a Free account may hold is kept.
    const recurringAddons = (projection.storageAddons?.active ?? []).filter(
      (addon) => !addon.legacyOneTime && addon.status === "ACTIVE" && addon.endsWithPlan !== false,
    );
    const keptAddons = (projection.storageAddons?.active ?? []).filter(
      (addon) => !addon.legacyOneTime && addon.status === "ACTIVE" && addon.endsWithPlan === false,
    );
    const paypal = projection.plan.paymentProviderLabel === "PayPal";
    const paidUntil = formatDate(projection.plan.currentPeriodEndUtc);
    // TEAM-SPEC §0/R1 — what cancelling ends for review work, and when, from
    // the projection (before confirming), never from the cancel answer.
    const reviewOpsNote = cancellationReviewerOperationsNote(
      readCancellationEndsReviewerOperations(projection),
    );

    const ok = await confirm({
      title: `Cancel ${projection.plan.displayName} for ${selected.displayName}?`,
      description: (
        <div style={{ display: "grid", gap: 10 }} data-billing-cancel-consequences>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0 }}>{expansionCopy.text("We will ask your payment provider to stop renewing it.")}{expansionCopy.text(" ")}
            {expansionCopy.text(paypal && projection.plan.cancellationKeepsPaidPeriod
              ? paidUntil
                ? `PayPal stops the subscription immediately and it cannot be restarted, but you keep ${projection.plan.displayName} until ${paidUntil}, the end of the period you have already paid for.`
                : `PayPal stops the subscription immediately and it cannot be restarted, but you keep ${projection.plan.displayName} until the end of the period you have already paid for.`
              : paypal
              ? `PayPal ends a subscription immediately: ${projection.plan.displayName} ends when PayPal confirms the cancellation, and it cannot be restarted.`
              : paidUntil
                ? `You have paid through ${paidUntil}; where the provider supports it you keep ${projection.plan.displayName} until then, and we will confirm the exact date after they answer.`
                : "Where the provider supports it you keep your current plan until the end of the period you have already paid for, and we will confirm the exact date after they answer.")}{expansionCopy.text(" ")}{expansionCopy.text("Nothing is charged again.")}</p>
          <ul style={{ margin: 0, paddingInlineStart: 20, display: "grid", gap: 6 }}>
            <li>{expansionCopy.text("Your evidence is not deleted. Records, custody history, hashes, signatures and verification packages all stay exactly as they are.")}</li>
            <li>
              {expansionCopy.text(recurringAddons.length > 0
                ? `${recurringAddons.length} recurring storage add-on${
                    recurringAddons.length === 1 ? "" : "s"
                  } will be cancelled with it, so that extra capacity ends too.`
                : "No storage add-on depends on this plan, so no storage is cancelled.")}
            </li>
            {expansionCopy.text(reviewOpsNote ? (
              <li data-billing-cancel-review-ops-note>{reviewOpsNote}</li>
            ) : null)}
            {expansionCopy.text(keptAddons.length > 0 ? (
              <li>
                {expansionCopy.text(`${keptAddons.length} storage add-on${keptAddons.length === 1 ? "" : "s"} you can keep on Free ${keptAddons.length === 1 ? "stays" : "stay"} active and keep${keptAddons.length === 1 ? "s" : ""} renewing. Cancel ${keptAddons.length === 1 ? "it" : "them"} separately if you no longer want the capacity.`)}
              </li>
            ) : null)}
            <li>{expansionCopy.text("Your account moves to Free. You can subscribe again at any time.")}</li>
          </ul>
        </div>
      ),
      confirmLabel: confirmationText("Cancel subscription", expansionCopy.locale),
      cancelLabel: confirmationText("Keep subscription", expansionCopy.locale),
      tone: "danger",
      testId: "billing-cancel-subscription",
    });
    if (!ok) return;

    setCancelBusy(true);
    try {
      const outcome = await requestCancellation();
      const ends = formatDate(outcome.accessEndsAtUtc);
      addToast(
        outcome.result === "ACTION_REQUIRED"
          ? "Your plan is cancelled, but a storage add-on could not be stopped. Please contact support — it may still be charging."
          : outcome.mode === "PERIOD_END" && ends
            ? `Cancelled. You keep access until ${ends}.`
            : "Cancelled with your payment provider.",
        outcome.result === "ACTION_REQUIRED" ? "error" : "success",
      );
      refresh();
    } catch (err) {
      captureException(err, { feature: "billing_cancel" });
      // Never "nothing has changed" for a lost answer: a timeout can follow a
      // cancellation the provider accepted.
      const safe = describeBillingError(err, {
        message:
          "We could not confirm this cancellation with your payment provider. Check Billing in a few minutes before trying again.",
        unknownOutcome: true,
      });
      showError(safe);
      refresh();
    } finally {
      setCancelBusy(false);
    }
  }, [selected, projection, confirm, addToast, refresh, showError, expansionCopy]);

  /**
   * Open whichever plan surface the SERVER says this account has.
   *
   * CHOOSE — no subscription yet, so the chooser: pick a tier and pay.
   * MANAGE / REVIEW_SCHEDULED — a subscription exists, so the manager: what it
   * is, how to move it, and how to end it.
   */
  const openPlanManagement = useCallback(() => {
    if (!projection) return;
    if (projection.actions.planManagement.mode === "CHOOSE") {
      // A viewer who may only cancel has nothing to choose here, and the server
      // sent them no offers to choose from.
      if (projection.actions.planManagement.enabled) setCheckout({ kind: "PLAN" });
      return;
    }
    setManagePlanOpen(true);
  }, [projection]);

  // ---- The plan a Pricing CTA chose (F-26d) --------------------------------
  //
  // FREE-AUDIT REMEDIATION (2026-11-13) — read ONCE, when the Personal account's
  // projection is on screen, then removed from the URL. It only opens the surface
  // the SERVER offers this account: the checkout drawer on that plan when it is a
  // purchase, the plan manager when the account already has a subscription, the
  // credit drawer when credits are on sale. A plan the server does not offer
  // opens nothing. Price and entitlement stay the server's.
  const planHint = useRef(parseBillingPlanHint(searchParams));
  useEffect(() => {
    const hint = planHint.current;
    if (!hint || !projection || selected?.type !== "PERSONAL" || projection.account.id !== selected.id) return;
    planHint.current = null;
    const next = new URLSearchParams(searchParams.toString());
    next.delete(BILLING_PLAN_PARAM);
    const qs = next.toString();
    router.replace(`/billing${qs ? `?${qs}` : ""}`, { scroll: false });
    if (hint === "PAYG") {
      if (projection.actions.canBuyEvidenceCredits) setCheckout({ kind: "CREDITS" });
      return;
    }
    const offer = (projection.planOffers ?? []).find((o) => o.planKey === hint);
    if (!offer || !projection.actions.planManagement.enabled) return;
    if (offer.action === "CHECKOUT" && projection.actions.planManagement.mode === "CHOOSE") {
      setCheckout({ kind: "PLAN", planKey: hint });
      return;
    }
    if (projection.actions.planManagement.mode !== "CHOOSE") setManagePlanOpen(true);
    // `searchParams` is read for the current query only; the hint is consumed once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projection, selected, router]);

  // ---- One payment's own lifecycle ---------------------------------------
  //
  // BILLING SURFACE CORRECTION (2026-08-29) — a pending row had no way to end.
  // These two ask the SERVER, which asks the provider; neither decides
  // anything here, and neither can present a local guess as a provider fact.
  const [paymentBusyId, setPaymentBusyId] = useState<string | null>(null);
  const [resumeUrls, setResumeUrls] = useState<Record<string, string>>({});

  const handleRecheckPayment = useCallback(
    async (entry: BillingHistoryEntry) => {
      if (!selected || paymentBusyId) return;
      setPaymentBusyId(entry.id);
      try {
        const result = await recheckPayment(selected, entry.id);

        setResumeUrls((current) => {
          const next = { ...current };
          if (result.resumeUrl) next[entry.id] = result.resumeUrl;
          // A link that is no longer offered is REMOVED, not left behind. A
          // stale "Resume payment" is worse than none: it sends a paying
          // customer to a page the provider has already closed.
          else delete next[entry.id];
          return next;
        });

        switch (result.outcome) {
          case "UPDATED":
            addToast("We checked with your provider and updated this payment.", "success");
            void loadHistory(selected);
            refresh();
            break;
          /*
           * WHY it failed decides what a customer should do about it, and
           * three of these four are not outages. Telling someone to try again
           * shortly when the provider has never heard of the reference, or
           * when it is refusing our credentials, sends them round a loop that
           * has no exit — which is the loop the abandon action exists to
           * break, and it is named here.
           */
          case "PROVIDER_UNAVAILABLE":
            addToast(
              "We couldn't verify this payment with your payment provider. Its status is still pending and nothing was changed in PROOVRA.",
              "error",
            );
            break;
          case "PROVIDER_REFERENCE_NOT_FOUND":
            addToast(
              "Your payment provider could not find this payment attempt. It stays pending in PROOVRA until you re-check it or abandon the local attempt.",
              "info",
            );
            break;
          case "PROVIDER_REFERENCE_INVALID":
            addToast(
              "This older payment attempt cannot be matched with your payment provider automatically. You can remove it from your active Billing view.",
              "info",
            );
            break;
          case "PROVIDER_AUTHORIZATION_FAILED":
            // An operator problem, not the customer's — and not one more
            // pressing of this button can fix. Support has been signalled by
            // the server; the customer is told plainly that waiting is not the
            // remedy.
            addToast(
              "We could not verify this payment because our connection to the payment provider needs attention. Our team has been notified. Nothing was changed in PROOVRA.",
              "error",
            );
            break;
          default:
            addToast(
              result.resumeUrl
                ? "This payment is still open with your provider. Use Resume payment to finish it."
                : "Your provider reports no change to this payment.",
              "info",
            );
        }
      } catch (err) {
        captureException(err, { feature: "billing_payment_recheck" });
        const safe = describeBillingError(err, {
          message:
            "We could not check this payment with your provider. Nothing has changed — try again in a moment.",
        });
        showError(safe);
      } finally {
        setPaymentBusyId(null);
      }
    },
    [selected, paymentBusyId, addToast, loadHistory, refresh, showError],
  );

  const handleCancelPayment = useCallback(
    async (entry: BillingHistoryEntry) => {
      if (!selected || paymentBusyId) return;

      const ok = await confirm({
        title: confirmationText("Stop this payment?", expansionCopy.locale),
        description:
          // A provider CANCELLATION only reaches this dialog when the
          // provider really supports one, and it only succeeds on an
          // unsettled payment — so "nothing was taken" is a precondition the
          // server enforces, not a guess.
          "We will ask your payment provider to close it. It has not been paid, so nothing is being reversed. The record stays in your billing history.",
        confirmLabel: confirmationText("Stop payment", expansionCopy.locale),
        cancelLabel: confirmationText("Leave it open", expansionCopy.locale),
        tone: "danger",
        testId: "billing-cancel-payment",
      });
      if (!ok) return;

      setPaymentBusyId(entry.id);
      try {
        const result = await cancelPayment(selected, entry.id);
        setResumeUrls((current) => {
          const next = { ...current };
          delete next[entry.id];
          return next;
        });
        addToast(
          result.outcome === "ALREADY_FINISHED"
            ? "Your provider reports this payment had already finished. Nothing was changed."
            : "Your provider has closed this payment. Nothing was charged.",
          result.outcome === "ALREADY_FINISHED" ? "info" : "success",
        );
        void loadHistory(selected);
      } catch (err) {
        captureException(err, { feature: "billing_payment_cancel" });
        const safe = describeBillingError(err, {
          message:
            "We could not reach your payment provider, so this payment is unchanged in PROOVRA.",
        });
        showError(safe);
      } finally {
        setPaymentBusyId(null);
      }
    },
    [selected, paymentBusyId, confirm, addToast, loadHistory, showError],
  );

  /**
   * What the customer is told about an abandonment, by OUTCOME.
   *
   * Never "nothing has been charged": where the provider could not be asked,
   * that is a claim about money made from ignorance. What is always true is
   * what PROOVRA did.
   */
  const announceAbandonOutcome = useCallback(
    (outcome: string) => {
      switch (outcome) {
        case "ABANDONED":
        case "ALREADY_ABANDONED":
          addToast(
            "This payment attempt was removed from your active Billing view. Nothing was canceled or changed at your payment provider.",
            "success",
          );
          break;
        case "PROVIDER_ANSWERED":
          addToast(
            "Your payment provider told us what actually happened to this payment, so we recorded that instead.",
            "info",
          );
          break;
        case "ALREADY_FINISHED":
          addToast("This payment had already finished. Nothing was changed.", "info");
          break;
        case "ABANDON_NOT_ALLOWED":
          addToast("Your payment provider is still processing this payment, so it cannot be abandoned. Check it again later.", "info");
          break;
        default:
          addToast("This payment attempt is unchanged.", "info");
      }
    },
    [addToast],
  );


  /**
   * Give up on an attempt the provider cannot be asked to stop.
   *
   * TWO STEPS, and the second one only when the server asks for it.
   *
   * The first request lets the SERVER reconcile: if the provider proves the
   * payment settled, failed, was cancelled or expired, that truth is recorded
   * and the customer is told what actually happened. Only when the provider
   * cannot be asked at all does the server answer
   * ABANDON_CONFIRMATION_REQUIRED — and then the customer is shown exactly
   * what abandoning does and does not mean before they decide.
   *
   * What this replaces: one dialog that promised "no completed charge is
   * reversed, because there is none" before anyone had asked the provider,
   * followed by a 503 whenever the provider was unreachable — which is the one
   * case the action exists for.
   */
  const handleAbandonPayment = useCallback(
    async (entry: BillingHistoryEntry) => {
      if (!selected || paymentBusyId) return;

      setPaymentBusyId(entry.id);
      try {
        const first = await abandonPayment(selected, entry.id);

        if (first.outcome === "ABANDON_CONFIRMATION_REQUIRED") {
          // The server could not get an answer. Ask the customer the honest
          // question, with the server's own wording for what it could not
          // verify.
          const ok = await confirm({
            title: confirmationText("Abandon this payment attempt?", expansionCopy.locale),
            description:
              (first.warning ??
                "Your payment provider could not be reached. This will remove the attempt from your active Billing view only.") +
              " If your provider later confirms a completed payment, PROOVRA will record it.",
            confirmLabel: confirmationText("Abandon local attempt", expansionCopy.locale),
            cancelLabel: confirmationText("Keep pending", expansionCopy.locale),
            // A warning, not a destruction: nothing is deleted and no money
            // moves. Red would be telling the customer something untrue to
            // discourage a legitimate choice.
            tone: "warning",
            testId: "billing-abandon-payment",
          });
          if (!ok) {
            setPaymentBusyId(null);
            return;
          }

          const confirmed = await abandonPayment(selected, entry.id, {
            confirmed: true,
          });
          announceAbandonOutcome(confirmed.outcome);
          void loadHistory(selected);
          return;
        }

        announceAbandonOutcome(first.outcome);
        void loadHistory(selected);
      } catch (err) {
        captureException(err, { feature: "billing_payment_abandon" });
        const safe = describeBillingError(err, {
          message:
            "We could not complete that just now. This payment attempt is unchanged in PROOVRA.",
        });
        showError(safe);
      } finally {
        setPaymentBusyId(null);
      }
    },
    [selected, paymentBusyId, confirm, loadHistory, announceAbandonOutcome, showError],
  );

  /**
   * "Re-check purchases and billing" — the ACCOUNT-wide provider sweep.
   *
   * Distinct from a row's own re-check: this asks about every binding the
   * server stored for this account. It was written inline in the JSX, which is
   * why the history panel could not be compact.
   */
  const handleAccountRecheck = useCallback(async () => {
    if (!selected || recheckBusy) return;
    setRecheckBusy(true);
    try {
      const result = await reconcileAccount(selected);
      // BILLING ACTIVITY (2026-09-28) — one specific, truthful sentence built
      // from what was checked, what changed and what still needs the
      // customer. "Pending" only when the provider itself said so.
      const notice = describeReconciliation(result);
      addToast(notice.message, notice.tone);
      // Nothing was checked when the request was refused (busy / too soon).
      if (result.checked) {
        void loadProjection(selected, { keep: true });
        await loadHistory(selected);
        const waiting: Record<string, AttemptWaitingFor> = {};
        for (const attempt of result.summary?.attempts ?? []) {
          if (attempt.waitingFor) waiting[attempt.attemptId] = attempt.waitingFor;
        }
        setAttemptWaitingFor(waiting);
      }
    } catch (err) {
      captureException(err, { feature: "billing_restore" });
      const safe = describeBillingError(err, {
        message:
          "We could not check with your payment provider. Your billing records are unchanged — try again in a moment.",
      });
      showError(safe);
    } finally {
      setRecheckBusy(false);
    }
  }, [selected, recheckBusy, addToast, loadProjection, loadHistory, showError]);

  // ---- Plan change -------------------------------------------------------
  //
  // BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — moving between tiers on
  // the subscription that already exists.
  //
  // The confirmation text is the SERVER's `effectSummary`, not a sentence
  // assembled here from the plan names. What a change does — charged pro rata
  // now, or taking effect when the paid period ends — depends on the
  // subscription and the provider, neither of which the browser can see. The
  // one thing this page adds is the promise that nothing is deleted, and even
  // that comes from the server string.
  const handleChangePlan = useCallback(
    async (offer: PlanOffer) => {
      if (changeBusyPlan) return;

      // The server's sentence, and what it cannot know to say: a Team-size add-on
      // survives this move and keeps billing.
      const addonNote = projection ? downgradeAddonNote(projection, offer) : null;
      const ok = await confirm({
        title: offer.actionLabel + "?",
        description: offer.effectSummary + (addonNote ? ` ${addonNote}` : ""),
        confirmLabel: offer.actionLabel,
        cancelLabel: confirmationText("Keep current plan", expansionCopy.locale),
        // A downgrade is a WARNING, not a danger: nothing is destroyed by it,
        // and dressing it in the same red as "cancel my subscription" would be
        // telling the customer something untrue to discourage a legitimate
        // choice. An upgrade needs no colour at all.
        tone: offer.action === "DOWNGRADE" ? "warning" : "neutral",
        testId: "billing-change-plan",
      });
      if (!ok) return;

      setChangeBusyPlan(offer.planKey);
      try {
        // The confirmation above named the storage this plan does not include.
        const result = await changePlan({
          plan: offer.planKey,
          currency: offer.currency,
          ...(addonNote ? { confirmStorageEnding: true } : {}),
        });
        // PayPal cannot revise an agreement without the buyer's authorisation,
        // so it hands back a link instead of a done deal. Saying "changed"
        // here would be claiming something the provider has not agreed to.
        if (result.approvalUrl) {
          const approval = safePayPalResumeUrl(result.approvalUrl);
          if (!approval) {
            // The change is with the provider, so it is not reported as failed,
            // and an unrecognised address is not followed.
            captureException(new Error("Unexpected PayPal approval URL"), { feature: "billing_change_plan" });
            addToast(
              `We could not open PayPal's approval page for your change to ${offer.displayName}. Nothing changes until you approve it. Check Billing, or contact support if this continues.`,
              "error",
            );
            refresh();
            return;
          }
          window.location.assign(approval);
          return;
        }

        const on = formatDate(result.effectiveAtUtc ?? null);
        if (!result.providerConfirmed) {
          addToast(
            on
              ? `Your change to ${offer.displayName} is pending with your payment provider and is expected on ${on}.`
              : `Your change to ${offer.displayName} is pending with your payment provider.`,
            "info",
          );
          refresh();
          return;
        }

        addToast(
          result.outcome === "UPGRADE"
            ? `You are on ${offer.displayName}.`
            : on
              ? `You will move to ${offer.displayName} on ${on}. Nothing changes until then.`
              : `You will move to ${offer.displayName} at the end of this billing period.`,
          "success",
        );
        refresh();
      } catch (err) {
        captureException(err, { feature: "billing_change_plan" });
        // As for a cancellation: a lost answer is not proof that nothing moved.
        const safe = describeBillingError(err, {
          message:
            "We could not confirm this plan change with your payment provider. Check Billing in a few minutes before trying again.",
          unknownOutcome: true,
        });
        showError(safe);
        refresh();
      } finally {
        setChangeBusyPlan(null);
      }
    },
    [changeBusyPlan, confirm, addToast, refresh, projection, showError],
  );
  const handleCancelAddon = useCallback(
    async (addonId: string) => {
      const ok = await confirm({
        title: confirmationText("Cancel this storage add-on?", expansionCopy.locale),
        description:
          confirmationText("It stops renewing at your provider. Evidence already stored is never deleted by cancelling an add-on — but if you are over your remaining capacity you will not be able to record new evidence until you free space or add capacity back.", expansionCopy.locale),
        confirmLabel: confirmationText("Cancel add-on", expansionCopy.locale),
        cancelLabel: confirmationText("Keep add-on", expansionCopy.locale),
        tone: "danger",
        testId: "billing-cancel-addon",
      });
      if (!ok) return;
      setCancelAddonBusy(addonId);
      try {
        await apiFetch("/v1/billing/storage-addons/cancel", {
          method: "POST",
          body: JSON.stringify({ addonId }),
        });
        addToast("Storage add-on cancelled", "success");
        refresh();
      } catch (err) {
        captureException(err, { feature: "billing_cancel_addon" });
        const safe = describeBillingError(err, {
          message:
            "We could not confirm this cancellation with your payment provider. Check Billing in a few minutes before trying again.",
          unknownOutcome: true,
        });
        showError(safe);
      } finally {
        setCancelAddonBusy(null);
      }
    },
    [confirm, addToast, refresh, showError],
  );

  /*
   * BILLING ACTIVITY (2026-09-28) — ONE attempt's actions, for every product.
   *
   * "Check status" asks the provider and reports its answer in words; it
   * never redirects on its own. A still-open PayPal approval yields a
   * "Continue at PayPal" link the customer chooses to follow. "Abandon" asks
   * the provider first; only when the provider cannot settle it does the
   * customer see — and confirm — what abandoning does and does not mean.
   */
  const handleRecheckAttempt = useCallback(
    async (item: BillingActivityItem) => {
      if (!selected || attemptBusyId) return;
      setAttemptBusyId(item.id);
      try {
        const result = await recheckCheckoutAttempt(selected, item.id);
        const resume = result.outcome === "STILL_PENDING" ? safeCheckoutResumeUrl(result.resumeUrl) : null;
        const notice = describeAttemptRecheck({ ...result, resumeUrl: resume });
        addToast(notice.message, notice.tone);
        await loadHistory(selected);
        if (resume) setAttemptResumeUrls((prev) => ({ ...prev, [item.id]: resume }));
        const waitingFor = result.waitingFor;
        if (waitingFor) setAttemptWaitingFor((prev) => ({ ...prev, [item.id]: waitingFor }));
        if (result.outcome === "UPDATED") void loadProjection(selected, { keep: true });
      } catch (err) {
        captureException(err, { feature: "billing_checkout_attempt_recheck" });
        const safe = describeBillingError(err, {
          message: "We could not check this purchase just now. Nothing was changed.",
        });
        showError(safe);
      } finally {
        setAttemptBusyId(null);
      }
    },
    [selected, attemptBusyId, addToast, loadHistory, loadProjection, showError],
  );

  const handleAbandonAttempt = useCallback(
    async (item: BillingActivityItem) => {
      if (!selected || attemptBusyId) return;
      setAttemptBusyId(item.id);
      try {
        const first = await abandonCheckoutAttempt(selected, item.id);
        if (first.outcome === "ABANDON_CONFIRMATION_REQUIRED") {
          const ok = await confirm({
            title: `Abandon this purchase? (${item.description})`,
            description:
              first.warning ??
              "Abandoning only removes this from PROOVRA's open purchases. It does not cancel anything at the payment provider.",
            confirmLabel: first.cancelsAtProvider ? confirmationText("Close checkout", expansionCopy.locale) : confirmationText("Abandon in PROOVRA", expansionCopy.locale),
            cancelLabel: confirmationText("Keep it", expansionCopy.locale),
            tone: "warning",
            testId: "billing-abandon-attempt",
          });
          if (!ok) return;
          const confirmed = await abandonCheckoutAttempt(selected, item.id, true);
          const notice = describeAttemptAbandon(confirmed);
          addToast(notice.message, notice.tone);
        } else {
          const notice = describeAttemptAbandon(first);
          addToast(notice.message, notice.tone);
        }
        await loadHistory(selected);
        void loadProjection(selected, { keep: true });
      } catch (err) {
        captureException(err, { feature: "billing_checkout_attempt_abandon" });
        const safe = describeBillingError(err, {
          message: "We could not abandon this purchase just now. Nothing was changed.",
        });
        showError(safe);
      } finally {
        setAttemptBusyId(null);
      }
    },
    [selected, attemptBusyId, confirm, addToast, loadHistory, loadProjection, showError],
  );

  /**
   * May this viewer act on a catalogue price at all?
   *
   * FALSE for a contract-managed account, and FALSE when there is no billing
   * account to act on. Both are server-decided: `accessKind` is projected by
   * `buildBillingAccountProjection`, and the absence of an account is the
   * `listBillingAccounts` answer.
   */
  const selfServePricingRelevant =
    phase.kind !== "NO_ACCOUNTS" &&
    Boolean(selected) &&
    projection?.plan.accessKind !== "CONTRACT";

  const billingDisplayLocale = expansionCopy.locale;
  const header = useMemo(
    () => (
      <PageHeader
        title={
          /*
            BILLING UI REFINEMENT (2026-09-01) — a SPAN, not an <h1>.

            `PageHeader` renders its own <h1> around whatever `title` is given
            (its own contract says so: "header renders a single <h1>"). Passing
            an <h1> produced <h1><h1>Billing</h1></h1> — invalid heading
            structure, a hydration error logged on every load of this page, and
            two level-1 headings for anyone navigating by heading.

            Fixed at the CONSUMER rather than by relaxing the shell: the shell
            is right that a page has one <h1>, and other pages depend on it.
            The class and the probe attribute are kept so the styling and the
            existing contract tests are unaffected.
          */
          expansionCopy.text(<span data-owned-german-copy={billingDisplayLocale === "de" ? "true" : undefined} className="cc-title" data-billing-title>{expansionCopy.text("Billing")}</span>)
        }
        subtitle={
          <span data-owned-german-copy={billingDisplayLocale === "de" ? "true" : undefined} className="cc-subtitle" data-billing-subtitle>{expansionCopy.text("Your plan, what you have used, and what you have paid.")}</span>
        }
        primaryAction={
          /*
           * CONTEXT AUTHORITY (2026-09-03) — pricing is offered only where it
           * is relevant.
           *
           * This was unconditional. An Enterprise organization under an
           * agreement, and an organization member told "billing is managed for
           * you", were both handed a link to the self-serve tier table — an
           * invitation to compare prices that have nothing to do with their
           * contract, on a page whose whole point is that they cannot buy here.
           *
           * The condition is the SERVER's own `plan.accessKind`, not a plan
           * name: CONTRACT means an agreement governs this account, and there
           * is no catalogue tier to look up.
           */
          selfServePricingRelevant ? (
          /*
           * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — Pricing opens in
           * a NEW TAB.
           *
           * It is a reference page read WHILE deciding, not a destination. In
           * the same tab it replaced the Billing page, so anyone who followed
           * it to compare tiers lost their usage, their renewal date and any
           * half-finished checkout, and came back by pressing Back.
           *
           * `rel` is not optional with `target="_blank"`: without
           * `noopener` the opened page gets a `window.opener` handle back
           * into this one.
           */
          <a
            href="/pricing"
            target="_blank"
            rel="noopener noreferrer"
            className="app-header-primary-action"
            data-billing-view-pricing
          >
            <span data-owned-german-copy={billingDisplayLocale === "de" ? "true" : undefined}>{expansionCopy.text("View pricing")}</span>
          </a>
          ) : null
        }
      />
    ),
    [selfServePricingRelevant, billingDisplayLocale, expansionCopy],
  );

  const withdrawalLink = (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3 text-[#0F172A]">
        <a className="app-secondary-action !h-auto min-h-11 max-w-full !whitespace-normal py-2 text-center" href="/cancellation">
          {billingDisplayLocale === "de" ? "Verträge hier kündigen" : "Cancel contracts here"}
        </a>
        <a className="app-secondary-action app-secondary-action--filled !h-auto min-h-11 max-w-full !whitespace-normal py-2 text-center" href="/withdrawal">
          {billingDisplayLocale === "de" ? "Vertrag widerrufen" : "Withdraw from contract"}
        </a>
      </div>
  );

  if (phase.kind === "LOADING") {
    return (
      <PageShell data-billing-page header={header}>
      {withdrawalLink}
        <PageSection>
          <div style={{ display: "grid", gap: 16 }}>
            <Skeleton width="100%" height="180px" />
            <Skeleton width="100%" height="160px" />
          </div>
        </PageSection>
      </PageShell>
    );
  }

  if (phase.kind === "ERROR") {
    return (
      <PageShell data-billing-page header={header}>
      {withdrawalLink}
        <PageSection>
          <Card variant="status" tone="risk" role="alert" data-billing-error title={phase.title}>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, color: "var(--silver-ink)" }}>{expansionCopy.text(phase.message)}</p>
            <div style={{ marginTop: 14 }}>
              <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="secondary" size="sm" onClick={() => window.location.reload()}>{expansionCopy.text("Try again")}</Button>
            </div>
          </Card>
        </PageSection>
      </PageShell>
    );
  }

  if (phase.kind === "NO_ACCOUNTS" || !selected) {
    // A managed enterprise identity has no personal account and may hold no
    // billing authority anywhere. Saying so plainly beats an empty page.
    return (
      <PageShell data-billing-page header={header}>
      {withdrawalLink}
        <PageSection>
          <div data-billing-no-accounts>
            <EmptyState
              framed
              title={expansionCopy.text("Billing is managed for you")}
              purpose="Your organization looks after billing for this account. Your administrator can make changes."
            />
          </div>
        </PageSection>
      </PageShell>
    );
  }

  return (
    <PageShell data-billing-page header={header}>
      {withdrawalLink}
      {expansionCopy.text(paypalConfirming ? (
        <PageSection>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" aria-live="polite" data-billing-paypal-confirming>{expansionCopy.text("Confirming your payment with your payment provider…")}</p>
        </PageSection>
      ) : null)}
      {returnNotice ? (
        <PageSection>
          <Card
            variant="status"
            tone={returnNoticeTone(returnNotice.tone)}
            role="status"
            aria-live="polite"
            data-billing-return-notice
            data-billing-return-notice-tone={returnNotice.tone ?? "pending"}
            title={returnNotice.title}
          >
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, color: "var(--silver-ink)" }}>{expansionCopy.text(returnNotice.message)}</p>
            {returnNotice.supportReference ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: "8px 0 0", color: "var(--silver-ink)" }} data-billing-return-reference>{expansionCopy.text("Support reference: ")}<bdi>{returnNotice.supportReference}</bdi>
              </p>
            ) : null}
            <div style={{ marginTop: 12 }}>
              <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="ghost" size="sm" onClick={dismissReturnNotice} data-billing-return-dismiss>{expansionCopy.text("Dismiss")}</Button>
            </div>
          </Card>
        </PageSection>
      ) : null}
      {expansionCopy.text(accounts.length > 1 ? (
        <PageSection>
          <AccountSelector
            accounts={accounts}
            selected={selected}
            onSelect={selectAccount}
          />
        </PageSection>
      ) : null)}

      {!projection ? (
        <PageSection>
          <Skeleton width="100%" height="200px" />
        </PageSection>
      ) : (
        <>
          {/*
            THE COMPOSITION.

            What this replaces: seven full-width panels stacked down the page —
            plan, usage, credits, workspaces-and-teams, storage, history,
            support — each the width of the page and the height of a paragraph.
            The page was two and a half screens tall and almost none of it was
            information.

            One dominant overview answers the page's question. Below it a
            two-column grid puts the wide things (the evidence detail, the
            history table) beside the narrow ones (credits, storage,
            capabilities), so a fact the size of "0 of 2" occupies a row rather
            than a card. Support is a line.
          */}
          <div className="bill-page" data-billing-layout>
            <ActionRequiredBanner
              projection={projection}
              onRetryStorageCancellation={handleRetryStorageCancellation}
              retryBusy={addonRetryBusy}
            />

            <BillingOverview
              projection={projection}
              onManagePlan={() => openPlanManagement()}
              /*
                A granted account's way OUT of a tier it was given.

                It opens the ordinary new-subscription checkout on the plan the
                SERVER named — the same drawer, the same payment selector, the
                same request body as any other purchase. Deliberately not the
                plan-transition route: there is no provider subscription to
                transition, and a failed, cancelled or abandoned checkout
                therefore leaves the granted access exactly as it was.
              */
              onStartSubscription={(planKey) =>
                setCheckout({ kind: "PLAN", planKey })
              }
              changeBusyPlan={changeBusyPlan}
            />

            {/*
              BILLING UI REFINEMENT (2026-09-01) — the row order follows what a
              customer came to find out.

              The two-column grid put the billing-history TABLE in a column of
              its own, which made the longest, least-asked-about thing on the
              page the widest and tallest thing on it, while Evidence and
              Storage — the two allowances anyone actually opens Billing to
              check — were stacked one under the other in a narrow column
              beside it.

              They are the same KIND of fact and they are now the same row:
              two equal columns that align heading, value, track and action.
              History spans the full width beneath them, where a wide table
              belongs and where its width is a feature rather than a claim
              about its importance.
            */}
            <div className="bill-row" data-billing-row="allowances">
              <EvidenceDetailCard
                projection={projection}
                onBuyCredits={
                  projection.actions.canBuyEvidenceCredits
                    ? () => setCheckout({ kind: "CREDITS" })
                    : undefined
                }
                onChoosePlan={() => openPlanManagement()}
                onAddStorage={
                  projection.actions.canBuyStorageAddon &&
                  (projection.storageAddons?.offers ?? []).length > 0
                    ? () => setCheckout({ kind: "STORAGE" })
                    : undefined
                }
              />

              <StorageAddonsSection
                projection={projection}
                onManageStorage={() => setCheckout({ kind: "STORAGE" })}
                onChoosePlan={() => openPlanManagement()}
                onCancelAddon={(id) => void handleCancelAddon(id)}
                cancelBusyId={cancelAddonBusy}
              />
            </div>

            {/* The tier facts that are not meters, and the agreement, keep the
                same compact row treatment rather than becoming full-width
                cards carrying one value each. */}
            <div className="bill-row" data-billing-row="details">
              <PlanCapabilitiesCard projection={projection} />
              <EnterpriseContractCard projection={projection} />
            </div>

            <BillingHistorySection
              entries={history}
              state={historyState}
              onRetry={() => selected && void loadHistory(selected)}
              recheckBusy={recheckBusy}
              onRecheckPayment={(entry) => void handleRecheckPayment(entry)}
              onCancelPayment={(entry) => void handleCancelPayment(entry)}
              onAbandonPayment={(entry) => void handleAbandonPayment(entry)}
              rowBusyId={paymentBusyId}
              resumeUrls={resumeUrls}
              activity={activity}
              onRecheckAttempt={(item) => void handleRecheckAttempt(item)}
              onAbandonAttempt={(item) => void handleAbandonAttempt(item)}
              attemptBusyId={attemptBusyId}
              attemptResumeUrls={attemptResumeUrls}
              attemptWaitingFor={attemptWaitingFor}
              onRecheck={() => void handleAccountRecheck()}
              canRecheck={hasCapability(selected, "BILLING_MANAGE")}
              accessKind={projection.plan.accessKind}
            />

            {/*
              OA-26 — Billing shows what the PLAN allows; the caller's own
              analysis usage against its limits lives on /operations/quotas,
              which nothing linked to. One line, rendered only when that page
              would load for this account (role and plan gates are the
              registry's; RelatedToolLinks renders nothing otherwise).
            */}
            <RelatedToolLinks
              label={expansionCopy.text("Usage")}
              testId="billing-usage"
              entries={BILLING_USAGE_LINKS}
            />

            {/*
              BILLING UI REFINEMENT (2026-09-01) — the way out, made visible.

              It was grey text on a grey surface with a grey link, at the bottom
              of the one page people reach when nothing above it answered their
              question. The link did not look like a control, and the sentence
              beside it — "Your billing records are the ones we act on" — was a
              vague reassurance about money rather than an offer of help.

              Still a STRIP and not a card: one compact row on desktop, stacking
              on a narrow screen. A support prompt at the same visual weight as
              the allowances above it would be the opposite mistake.
            */}
            <div className="bill-support-strip" data-billing-support>
              <span className="bill-support-strip__icon" aria-hidden="true">
                <LifeBuoy size={17} strokeWidth={2} />
              </span>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="bill-support-strip__copy">
                {expansionCopy.text(projection.actions.contactAccountManager
                  ? "Changes to your agreement go through your account manager."
                  : "Something here not matching what you expected? We can look at it with you.")}
              </p>
              <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                /*
                 * "/support" is the destination the rest of the app already
                 * uses for exactly this — the error boundaries, the not-found
                 * page and the MFA challenge all send people there.
                 *
                 * It opens in a NEW TAB, and that is what stops it signing the
                 * customer out: `/support` lives OUTSIDE the `(app)` route
                 * group, so following it in the same tab tore down the
                 * authenticated shell — and the session token is held in
                 * MEMORY ONLY (lib/api.ts: "In-memory only … NEVER persist"),
                 * so that navigation destroyed the only copy of it.
                 */
                href={
                  projection.actions.contactAccountManager
                    ? "/contact-sales"
                    : "/support"
                }
                target="_blank"
                rel="noopener noreferrer"
                /* The Billing secondary treatment, on an ANCHOR: this must stay
                   a real link so the new tab, the middle-click and the context
                   menu all behave as a link, while looking like the button it
                   functionally is. */
                className="bill-support-strip__action ui-button bill-secondary-action"
                data-billing-support-action
              >
                {expansionCopy.text(projection.actions.contactAccountManager
                  ? "Contact your account manager"
                  : "Get help")}
              </a>
            </div>
          </div>

          <ManagePlanDrawer
            open={managePlanOpen}
            projection={projection}
            onClose={() => setManagePlanOpen(false)}
            onChangePlan={(offer) => void handleChangePlan(offer)}
            onCancel={() => void handleCancel()}
            /* Restarting needs BILLING_MANAGE, which a cancel-only viewer lacks. */
            onResume={projection.actions.planManagement.enabled ? () => void handleResume() : undefined}
            onManagePayment={projection.actions.paymentManagement ? () => void handleManagePayment() : undefined}
            changeBusyPlan={changeBusyPlan}
            cancelBusy={cancelBusy}
          />

          <CheckoutDrawer
            open={checkout !== null}
            /* No plan is preselected: the chooser opens with nothing chosen
               and checkout refuses until the customer picks. */
            intent={checkout ?? { kind: "PLAN" }}
            projection={projection}
            onClose={() => setCheckout(null)}
            onCompleted={refresh}
            onError={(title, message, supportReference) =>
              addToast(
                `${title}: ${message}`,
                "error",
                undefined,
                supportReference ? { supportReference } : undefined,
              )
            }
          />
        </>
      )}
    </PageShell>
  );
}
