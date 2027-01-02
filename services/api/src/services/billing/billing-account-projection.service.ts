/**
 * BILLING COMMERCIAL CORRECTNESS (2026-08-27) — THE account-scoped Billing DTO.
 *
 * What this replaces
 * ---------------------------------------------------------------------------
 * `readBillingOverview(userId)` returned one flat aggregate spanning EVERY
 * billing account the user touches — their personal entitlement, every
 * workspace they own, and a `payments` array merging all of them — plus raw
 * Prisma rows (`entitlement`, `payments`, `subscription`) straight onto the
 * wire. Nothing in it was scoped to a payer, and nothing in it was capability
 * filtered.
 *
 * This projection answers ONE question about ONE account for ONE viewer, and
 * every field it emits is a bounded, explicitly-constructed value. There is no
 * spread of a database row anywhere in this file, so a column added by a future
 * migration cannot leak, and no provider payload or provider secret is ever
 * reachable from it.
 *
 * Honesty rules encoded here
 * ---------------------------------------------------------------------------
 *   * A meter NEVER fabricates zero. When the plan excludes a capability it
 *     says NOT_INCLUDED; when a contract governs it without stating a number it
 *     says CONTRACT_MANAGED; when the value genuinely could not be read it says
 *     UNAVAILABLE. Rendering 0/0 for any of those is how a page comes to state
 *     a limit nobody agreed to.
 *   * Amounts, history and actions are withheld INDEPENDENTLY, by capability.
 *     A viewer without `BILLING_AMOUNT_VIEW` receives no price field at all —
 *     not a nulled one — so there is nothing to accidentally render.
 *   * Evidence wording follows the plan's actual window, because "43 of 100"
 *     means something different on a lifetime cap and a rolling 30-day cap.
 */

import { nonOwnerActiveMemberWhere } from "./workspace-seats.service.js";
import * as prismaPkg from "@prisma/client";
import { IN_FLIGHT_REPORT_REQUEST_STATES, type PlanLapseState } from "@proovra/shared";
import {
  EVIDENCE_CREDIT_PRODUCT,
  formatBytesHuman,
  getPlanCapabilities,
  // BILLING SURFACE CORRECTION (2026-08-29) — the SAME admission policy the
  // enforcement chokepoint calls, so what the page says about the next record
  // is what the gate will do with it.
  resolvePersonalEvidenceAdmission,
} from "@proovra/shared-billing";

import {
  paymentRowActions,
  type PaymentRowActions,
} from "./pending-payments.service.js";
import { defaultReconciliationProviders } from "./reconciliation/reconciliation.service.js";
import { prisma } from "../../db.js";
import {
  organizationWorkspaceIds,
  paymentWhereForAccount,
  payerLegacyWorkspaceIds,
  type BillingAccountRef,
} from "./billing-accounts.service.js";
import { readEvidenceCreditWallet } from "./evidence-credits.service.js";
import {
  ENTITLEMENT_GRANT_ENDED,
  PLAN_NO_LONGER_INCLUDES_STORAGE,
  summarizeDependentCancellations,
  type DependentCancellationSummary,
} from "./dependent-cancellation.service.js";
import { resolveEnterpriseContract } from "../organization/enterprise-contract.service.js";
import {
  resolveEffectiveContractEvidenceCap,
  resolveEnterpriseContractLimits,
} from "./enterprise-contract-limits.js";
import {
  AI_USAGE_KEY,
  countPersonalEvidenceRecords,
  evidenceCreationScope,
  readPersonalAdmissionInputs,
  startOfCurrentMonthUtc,
} from "../billing-enforcement.service.js";
import { getWorkspaceUsage } from "../workspace-usage.service.js";
import { storageAddonQuotaWhere } from "../workspace-billing.service.js";
import { error as logError } from "../../utils/logger.js";
import { allowanceSlotEvidenceWhere } from "@proovra/shared-runtime";
import { resolveCommercialContext } from "./commercial-context.service.js";
import { bump } from "../ops/metrics.service.js";
import { listStorageAddonDefinitions } from "../billing.service.js";
import { getEvidenceCreditPriceCents } from "../billing-pricing.service.js";
import { storageAddonRequiresPaidPlan } from "./storage-addon-rules.js";
import { countOpenBillingReviewItems } from "./billing-review.service.js";
// BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — the ONE plan -> storage
// catalogue decision, and the ONE personal-evidence counter, both shared with
// the enforcement path so the meter cannot disagree with the gate.
import { storageAddonOffersForPlan } from "../workspace-usage.service.js";
import {
  resolveCommercialOffer,
  selfServiceProductForPlan,
  stripeOfferAvailability,
  type CommercialOffer,
} from "./commercial-offer.service.js";
import { resolveRuntimeSecret } from "../../config/runtime-secrets.js";
import {
  getPlanPriceCents,
  getStorageAddonCurrency,
  getStorageAddonPriceCents,
  resolveCheckoutCurrency,
  type BillingCurrency,
} from "../billing-pricing.service.js";
import {
  derivePersonalBaseSubscriptionState,
  findLivePersonalBaseSubscription,
  type LiveBaseSubscriptionRow,
} from "./base-subscription.service.js";
import {
  loweringEndsReviewerOperations,
  reviewerOperationsEndingOnCancellation,
  reviewerOperationsEndingOnLowering,
  type CancellationReviewerOperationsEnding,
  type ReviewerOperationsEnding,
} from "./reviewer-operations-ending.service.js";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

// =============================================================================
// Meters
// =============================================================================

/**
 * The window a COUNT meter measures over. It is part of the value, not a label
 * the client picks: 500 records a rolling 30 days and 100 records for the life
 * of the account are different promises, and a shared "N of M" chip cannot say
 * which one a customer bought.
 */
export type UsageWindow = "LIFETIME" | "ROLLING_30_DAYS" | "CALENDAR_MONTH";

export type UsageMeter =
  /** A real measurement. `limit: null` means measured but uncapped. */
  | { state: "MEASURED"; used: number; limit: number | null; window: UsageWindow }
  /** The plan genuinely excludes this capability. */
  | { state: "NOT_INCLUDED" }
  /** An Enterprise contract governs it and states no number. */
  | { state: "CONTRACT_MANAGED" }
  /** Could not be read. NEVER rendered as zero. */
  | { state: "UNAVAILABLE"; reason: string };

/**
 * BILLING SURFACE CORRECTION (2026-08-29) — what the NEXT evidence record
 * actually needs, decided by the same policy the gate enforces.
 *
 * The page was rendering "49 over the 127 your plan includes" from a single
 * number, and every part of that sentence was doing something wrong:
 *
 *   * 127 is not what the plan includes. PRO includes 100. 127 is a
 *     GRANDFATHERED per-payer override (`legacyRecordCapOverride`), which
 *     `resolveCommercialContext` substitutes for the plan cap. Calling it
 *     "your plan" told a customer their plan was something it is not.
 *   * The 49 read as a debt to clear. It is not. Admission does not compare
 *     the deficit against anything — once the lifetime allowance is used up,
 *     each further record is authorised by ONE credit, whether the account is
 *     one over or fifty.
 *   * "buying an evidence credit is what makes room for the next record" was
 *     true, and unbelievable beside a number that implied 49 were needed.
 *
 * So the projection now carries the parts separately, and the page states
 * them. `resolvePersonalEvidenceAdmission` is the SAME pure policy
 * `billing-enforcement` calls, given the same inputs — so what the page says
 * about the next record is what the gate will do with it, by construction.
 */
export type EvidenceAdmission = {
  /** What the PLAN includes, before any grandfather substitution. */
  planIncludedLifetime: number | null;
  /**
   * The cap actually enforced. Differs from `planIncludedLifetime` only for a
   * grandfathered account, and `capSource` says which it is.
   */
  effectiveLifetimeCap: number | null;
  capSource: "PLAN_DEFAULT" | "LEGACY_RECORD_CAP_OVERRIDE";
  /**
   * Records holding a slot of the allowance: every record not yet destroyed,
   * INCLUDING records in Trash (ET-COM-02 — trash is reversible and releases
   * no capacity).
   */
  recordsHeld: number;
  /** Of `recordsHeld`, how many are in Trash. */
  recordsInTrash: number;
  /** Unspent purchased credits. */
  creditsAvailable: number;
  /** Plan capacity left, floored at zero. Null when the plan is uncapped. */
  planCapacityRemaining: number | null;
  /** True once `recordsHeld` has passed the enforced cap. */
  overCap: boolean;
  /** How the NEXT record would be funded, or why it would be refused. */
  next:
    | { allowed: true; funding: "PLAN" | "EVIDENCE_CREDIT" }
    | {
        allowed: false;
        reason: "PLAN_ALLOWANCE_EXHAUSTED_NO_CREDITS" | "CREDIT_REQUIRED_NONE_AVAILABLE";
      };
  /**
   * ET-COM-04 — present ONLY while the account's paid plan has lapsed. Every
   * number above is then the FREE-equivalent creation policy (the allowance
   * the creation gate actually applies), and this says why and which of the
   * three states the next record is in. A lapse is not a suspension.
   */
  planLapse?: {
    lapsedPlan: string;
    lapsedPlanLabel: string;
    state: PlanLapseState;
  };
};

export type StorageMeter =
  | {
      state: "MEASURED";
      usedBytes: string;
      usedLabel: string;
      /** Total capacity: base (or contract) + active add-ons + any override. */
      limitBytes: string;
      limitLabel: string;
      /** Plan or contract base, before add-ons. */
      baseBytes: string;
      baseLabel: string;
      /** Capacity from ACTIVE recurring add-ons. */
      recurringAddonBytes: string;
      recurringAddonLabel: string;
      /** Capacity from grandfathered one-time add-ons. */
      legacyAddonBytes: string;
      legacyAddonLabel: string;
      usagePercent: number;
      nearLimit: boolean;
      limitReached: boolean;
    }
  | { state: "UNAVAILABLE"; reason: string };

// =============================================================================
// Plan / contract summary
// =============================================================================

/**
 * How this account is billed. Deliberately NOT the plan name: "Pro" does not
 * tell a surface whether to expect a renewal date, and inventing a billing
 * cycle for a credit purchase is exactly the fiction this replaces.
 */
export type CommercialModel =
  /** No charge. */
  | "FREE"
  /** A recurring monthly subscription. */
  | "MONTHLY"
  /** One-time evidence credits over a FREE account. */
  | "CREDIT"
  /** Enterprise contract. Terms come from the contract, not from checkout. */
  | "CONTRACT";

export type PlanLifecycle =
  | "ACTIVE"
  | "TRIALING"
  | "PAST_DUE"
  | "ACTION_REQUIRED"
  | "CANCELING"
  | "CANCELLED"
  | "INACTIVE";

export type PlanSummary = {
  planKey: string;
  displayName: string;
  model: CommercialModel;
  /**
   * HOW this account came to be on the tier it is on.
   *
   * BILLING SURFACE CORRECTION (2026-08-30) — the page could not tell a paying
   * customer from one who was GRANTED a tier, and said "Billed monthly · $19.00
   * per month" to both. The last branch of `model` reached for
   * `caps.monthlyPriceCents` whenever a paid tier had no subscription row, so a
   * manually assigned PRO read as a live subscription: a price nobody is
   * charged, a cadence nothing follows, and — until the cancellation section
   * learned to explain itself — a cancel button with no provider behind it.
   *
   *   SUBSCRIPTION — a provider subscription is bound. Price, cadence, renewal
   *                  and cancellation are all real.
   *   GRANTED      — a paid tier with NO bound subscription. Real entitlement,
   *                  no billing relationship: it does not renew, nothing is
   *                  charged, and there is nothing for a provider to cancel.
   *   CONTRACT     — Enterprise, governed by an agreement.
   *   CREDIT       — no tier subscription; the wallet is what was bought.
   *   FREE         — the included tier.
   *
   * The browser never derives this from the plan name: which of the five it is
   * depends on a subscription row the browser cannot see.
   */
  accessKind: "SUBSCRIPTION" | "GRANTED" | "CONTRACT" | "CREDIT" | "FREE";
  /**
   * INTERNAL PLAN GRANT — present ONLY when an internal (non-provider) grant is
   * what puts the account on this tier. accessKind is then GRANTED: nothing is
   * billed, nothing renews, and any real subscription keeps its own section.
   */
  accessSource?: "INTERNAL_GRANT";
  lifecycle: PlanLifecycle;
  /** Present ONLY with BILLING_AMOUNT_VIEW. */
  priceCents?: number | null;
  currency?: BillingCurrency;
  /**
   * The provider-confirmed end of the paid period. Present only when a
   * subscription actually carries one — never synthesised, and never a
   * "next billing date" invented for a credit purchase.
   */
  currentPeriodEndUtc: string | null;
  /** Provider-confirmed "cancels at period end". */
  cancelAtPeriodEnd: boolean;
  /** PRO-BL1-03 — a cancellation keeps the period already paid for (every provider). */
  cancellationKeepsPaidPeriod?: boolean;
  /**
   * A provider-neutral display name. The raw provider enum is deliberately not
   * exposed to a non-financial viewer, and no provider id is exposed to anyone.
   */
  paymentProviderLabel?: string | null;
  /** When the bounded grace window ends, for a PAST_DUE subject. */
  graceEndsAtUtc?: string | null;
  /** True when this account has no assigned billing owner. */
  billingOwnerMissing: boolean;
  /**
   * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — a PROVIDER-ACCEPTED
   * change that has not taken effect yet.
   *
   * Present only while one is outstanding, so its absence means "nothing
   * scheduled" rather than "we did not look". Without it the plan card would
   * show TEAM to a customer who scheduled a downgrade last week and has no way
   * to tell whether we heard them.
   */
  scheduledChange?: {
    planKey: string;
    displayName: string;
    effectiveAtUtc: string | null;
    /**
     * BILLING PAYPAL INTEGRITY (2026-09-28) — the provider has not yet been
     * authorised by the buyer (a PayPal revision awaiting approval). It is
     * NOT a confirmed change: choosing the plan again re-issues the approval,
     * and it lapses if never approved.
     */
    awaitingApproval: boolean;
    /** PRO-BL1-05 — keep the current plan (withdraw a confirmed Stripe downgrade). */
    withdrawOffer?: { planKey: prismaPkg.PlanType; actionLabel: string; effectSummary: string };
  };
  providerTransition?: {
    state: "IN_PROGRESS";
    targetPlanKey: string;
    displayName: string;
    providerLabel: string | null;
    effectiveAtUtc: string | null;
  };
};

export type EnterpriseContractSummary = {
  status: string;
  activationState: string | null;
  effectiveAtUtc: string | null;
  endsAtUtc: string | null;
  /** Contracted seats, or null when the contract is silent. */
  seatCount: number | null;
  /** Contracted storage in GB, or null. */
  storageGb: number | null;
  region: string | null;
  /**
   * True when this projection came from the legacy compatibility fallback
   * rather than a real contract row. The surface must say "contact your
   * account manager" rather than publish a derived number as a term.
   */
  derivedFromLegacyFallback: boolean;
};

export type CollaborationUsage = {
  // BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — `ownedWorkspaces` was
  // REMOVED from the DTO, not merely left unset, so no client can render a
  // workspace allowance that no plan grants.
  collaborationTeams?: { used: number; limit: number };
  seats?: {
    /** ACCEPTED members only. */
    used: number;
    /**
     * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — NULLABLE, because an
     * Enterprise agreement is allowed to be silent about seats.
     *
     * It was `number`, and the organization projection passed
     * `contract.seatCount ?? 0` into it — so a contract that simply does not
     * name a seat count rendered "12 of 0 accepted members". That is the
     * fabricated zero this projection already learned not to publish on the AI
     * meter, in a place nobody had looked: it reads as a breach, it is not one,
     * and no number we could substitute would be the agreement's.
     */
    limit: number | null;
    /** Counted and reported SEPARATELY — an invite is not a member. */
    pendingInvites: number;
  };
};

/**
 * BILLING COMMERCIAL CORRECTNESS (2026-08-27) — what this account may BUY, and
 * what that costs, decided on the server.
 *
 * The checkout surface used to hold this itself: a client function returned
 * `"PRO"` or `"TEAM"` from the account kind and hard-coded the blurb —
 * "500 records, 500 GB" — in the browser. That is a second copy of the
 * commercial catalog, in the one place that cannot be kept in step with it, and
 * it is the same class of defect as the limits the old page rendered from the
 * platform envelope.
 */
export type PlanOffer = {
  /** The plan key the checkout and change routes accept. */
  planKey: "PRO" | "TEAM";
  displayName: string;
  /** Present ONLY with BILLING_AMOUNT_VIEW. */
  priceCents?: number;
  currency?: BillingCurrency;
  /** Server-composed from the canonical catalog. Never written in the client. */
  summary: string;
  /**
   * FREE-AUDIT REMEDIATION (2026-11-13, F-26c) — CHECKOUT offers only: which
   * provider can sell this plan now, from configuration (the same rule storage
   * offers use). A provider without its price or plan id, or its credentials,
   * answered 503 PAYMENTS_UNAVAILABLE after the click.
   */
  checkoutAvailability?: CheckoutAvailability;
  /**
   * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — WHAT this offer does,
   * decided here.
   *
   * The list used to hold only plans ABOVE the current one, and the page
   * turned every one of them into "start a checkout" because that was the only
   * verb it had. Two things were therefore impossible to express: that a
   * customer with a live subscription is CHANGING it rather than buying a
   * second one, and that a lower tier is an offer at all.
   *
   *   CHECKOUT   nothing live — a purchase, through the provider's hosted page
   *   UPGRADE    a live subscription moving UP, effective immediately
   *   DOWNGRADE  a live subscription moving DOWN, effective at period end
   *
   * The client renders the verb; it never derives it by comparing plan names,
   * which is the same comparison the server has already made against a
   * subscription the browser cannot see.
   */
  action: "CHECKOUT" | "UPGRADE" | "DOWNGRADE";
  /** When it takes effect, in the customer's terms. */
  effect: "IMMEDIATE" | "AT_PERIOD_END";
  /**
   * The button's words, composed HERE.
   *
   * "Upgrade to Team", "Switch to Pro" and "Subscribe to Pro" are three
   * different claims about what pressing it will do, and only the server knows
   * which is true — it is the side that can see whether a subscription exists.
   * A browser choosing between them is a browser holding commercial logic.
   */
  actionLabel: string;
  /**
   * What happens, in one sentence, before the customer commits. Shown in the
   * confirmation. Never assembled in the client.
   */
  effectSummary: string;
  /**
   * TEAM-SPEC §0 / R1 (2026-11-23) — DOWNGRADE offers from TEAM only: the
   * Personal Workspace's open reviews and active escalations whose reviewer
   * operations this move ends, so the confirmation can warn BEFORE the
   * customer commits. Read-only counts; never blocks; nothing scheduled.
   */
  endsReviewerOperations?: ReviewerOperationsEnding;
};

/** Per provider: can a checkout for this offer be started now (configuration only). */
export type CheckoutAvailability = { stripe: boolean; paypal: boolean };

export type StorageAddonOffer = {
  key: string;
  label: string;
  storageBytes: string;
  storageLabel: string;
  priceCents: number;
  currency: BillingCurrency;
  /** Every NEW add-on is a recurring monthly subscription. */
  billingCycle: "MONTHLY";
};

/** One older workspace's storage, by the quota enforced there. */
export type LegacyWorkspaceStorage = {
  name: string | null;
  /** The workspace now has another owner: billed to the payer, and no quota counts it. */
  countedByNoQuota: boolean;
  addonCount: number;
  /** Add-on capacity counted by that workspace's quota. */
  addonLabel: string;
  /** Null when that workspace's usage could not be read. */
  usedLabel: string | null;
  limitLabel: string | null;
  /** The base that workspace's plan gives. */
  planLabel: string | null;
  limitReached: boolean | null;
  /** What these add-ons bill per month by currency. Null when amounts are withheld or unknown. */
  monthly: Array<{ currency: string; cents: number }> | null;
};

export type ActiveStorageAddon = {
  id: string;
  addonKey: string;
  label: string;
  storageLabel: string;
  status: string;
  /** MONTHLY for new purchases; ONE_TIME for grandfathered legacy rows. */
  billingCycle: string;
  /** True for a grandfathered one-time purchase. */
  legacyOneTime: boolean;
  /**
   * BILLING PAYPAL INTEGRITY (2026-09-28) — cancelling the base plan also
   * cancels this add-on (its SKU needs a paid plan). A SKU a Free account may
   * hold is kept when the plan ends. The cancellation copy counts only these.
   */
  endsWithPlan: boolean;
  /** Bought under a legacy workspace: its capacity belongs to that workspace. */
  legacyWorkspace: boolean;
  /** That workspace, whose quota counts this add-on. Only ever one this payer owns. */
  legacyWorkspaceId: string | null;
  /** That workspace's name. */
  legacyWorkspaceName: string | null;
  countedByNoQuota: boolean;
  storageBytes: string;
  /** The provider will not renew it: already cancelled, or cancelling at period end. */
  ending: boolean;
  /** A renewal payment failed and the provider is retrying. */
  paymentDue: boolean;
  /** The last day it is paid for, when it is ending. */
  endsAtUtc: string | null;
  /** Why it stops renewing, when that is not the customer cancelling it. */
  endingReason: "PLAN_CHANGE" | "GRANT_ENDED" | null;
  /**
   * Whether THIS add-on can be cancelled by THIS viewer.
   *
   * Decided here rather than in the browser, because it depends on three
   * server facts at once: the viewer's add-on capability, whether the row is
   * a grandfathered one-time purchase (which has no recurring charge to
   * stop), and whether the subscription is still in a cancellable state. A
   * client re-deriving that from a raw status string is a commercial
   * decision in the one place that must not hold them.
   */
  canCancel: boolean;
  canRecheck: boolean;
  canAbandon: boolean;
  attemptReference: string;
  paymentProvider: string | null;
  providerReference: string | null;
  createdAtUtc: string;
  activatedAtUtc: string | null;
  currentPeriodEndUtc: string | null;
  /** Present ONLY with BILLING_AMOUNT_VIEW. */
  priceCents?: number | null;
  currency?: string | null;
};

export type BillingAccountProjection = {
  account: BillingAccountRef;
  plan: PlanSummary;
  usage: {
    evidence: UsageMeter;
    storage: StorageMeter;
    ai: UsageMeter;
  };
  /** PERSONAL accounts only — the evidence-credit wallet. */
  wallet?: {
    availableCredits: number;
    purchasedCredits: number;
    /**
     * Credits granted by platform staff — support remediation, goodwill,
     * internal correction. Reported SEPARATELY from purchases: no payment
     * occurred, and a surface that added them together would tell somebody
     * they had paid for something they had not.
     */
    grantedCredits: number;
    consumedCredits: number;
    hasLedgerHistory: boolean;
    unitPriceCents?: number;
    currency?: BillingCurrency;
    /**
     * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — how many credits ONE
     * purchase grants.
     *
     * The purchase surface showed the BALANCE and the unit price and nothing
     * else, so "3 available" sat directly above a Buy button and the only
     * quantity on screen was the one the customer already had. Whether
     * pressing it bought one credit, three, or topped something up to a round
     * number was not stated anywhere.
     *
     * It comes from the canonical product definition, never from the client:
     * a quantity a browser could choose is a quantity a browser could get
     * wrong, and this product sells a fixed one.
     */
    creditsPerPurchase: number;
    /** F-26c — which provider can sell a credit now. Present with the buy action. */
    checkoutAvailability?: CheckoutAvailability;
  };
  /**
   * PERSONAL accounts only. Absent for a contract-managed Organization, whose
   * allowance is a term of the agreement rather than a wallet plus a cap.
   */
  evidenceAdmission?: EvidenceAdmission;
  /**
   * COMMERCIAL + OUTPUT LIFECYCLE CLOSURE (2026-09-08) — HOW MANY EXISTING
   * RECORDS THE CURRENT PLAN NOW COVERS THAT HAVE NO OUTPUTS YET.
   *
   * A customer who upgrades expects the thing they bought to apply to the work
   * they already have. It does — their historical records became eligible the
   * moment the entitlement changed — but nothing in the product said so, and
   * nothing produced the artifacts, so the upgrade appeared to do nothing for
   * anything captured before it.
   *
   * A COUNT, and deliberately not a job. Generating N artifacts on a plan
   * change would spend real work and real storage on a decision the customer
   * has not made, and would be indistinguishable from an automatic backfill —
   * which is the option this program explicitly rejected. The customer is told
   * the number and shown where to act; the action stays theirs, one record at
   * a time, on the record's own page.
   *
   * `0` is a real answer and renders nothing. Absent when the count could not
   * be taken.
   */
  historicalOutputEligibility?: {
    /** Finalized records this plan covers that have no report yet. */
    eligibleWithoutOutputs: number;
    /** Where to review them. Never a generate-everything action. */
    reviewHref: string;
  };
  collaboration?: CollaborationUsage;
  contract?: EnterpriseContractSummary;
  /** Plans this account may purchase. Empty when it may purchase none. */
  planOffers?: PlanOffer[];
  /**
   * TEAM-SPEC §0 / R1 (2026-11-23, cancel disclosure) — what cancelling ends,
   * told BEFORE the customer confirms. Present only with
   * `actions.canRequestCancellation` (the viewer may cancel) when the effective
   * plan is a paid TEAM subscription (never while an internal grant governs).
   * `endsReviewerOperations.effectiveAt` is the moment the plan actually leaves
   * TEAM (see `cancellationEffectiveDate`); `effectiveImmediately` when the
   * cancel ends it at once; both null/false when the date is only known after
   * the provider answers. Read-only counts; nothing scheduled; never blocks.
   */
  cancellation?: {
    endsReviewerOperations: CancellationReviewerOperationsEnding;
  };
  /**
   * What needs doing, if anything.
   *
   * Composed HERE because every input is a server fact — the bounded grace
   * clock, whether a billing owner is assigned, whether storage is really
   * exhausted. The client used to branch on the lifecycle value to decide
   * whether to show a banner at all, which is a commercial judgement wearing
   * presentation clothes. `null` means nothing needs doing.
   */
  actionRequired: {
    severity: "CRITICAL" | "WARNING";
    title: string;
    messages: string[];
    /** Self-serve reassurance. Null where there is no card to reassure about. */
    reassurance: string | null;
  } | null;
  storageAddons?: {
    offers: StorageAddonOffer[];
    active: ActiveStorageAddon[];
    /** Older workspaces this payer holds add-ons for, each by its own quota. */
    legacyWorkspaces: LegacyWorkspaceStorage[];
  };
  /**
   * Why storage add-ons are not on offer for this account. Normal FREE
   * personal accounts are eligible now; this is for genuinely locked cases.
   *
   * Composed HERE because "which tier unlocks this" is a commercial fact. The
   * page renders the sentence and the action; it does not work out either.
   * Absent whenever add-ons ARE available, so its presence is the condition.
   */
  storageAddonsLocked?: {
    reason: string;
    /** The lowest tier that includes them. Null when nothing self-service does. */
    unlockedByPlan: string | null;
  };
  /**
   * BILLING DEPENDENT-CANCELLATION CONVERGENCE (2026-08-27) — storage add-ons
   * whose cancellation the provider has not confirmed.
   *
   * Present ONLY while something is still owed, so its absence means "nothing
   * outstanding" rather than "we did not look". Counts, timestamps and two
   * booleans: no add-on id, no provider id, no reason code, no error text —
   * the page renders this verbatim.
   */
  dependentStorageCancellation?: DependentCancellationSummary;
  /**
   * What this viewer may actually DO. Derived server-side from the same
   * capabilities the routes enforce, so the client renders affordances rather
   * than deciding them.
   */
  actions: {
    canStartCheckout: boolean;
    canBuyEvidenceCredits: boolean;
    canBuyStorageAddon: boolean;
    canRequestCancellation: boolean;
    /** PRO-BL1-02 — POST /v1/billing/subscription/payment-management is available. */
    paymentManagement?: { provider: "STRIPE" | "PAYPAL" };
    /** Enterprise: the only sanctioned change path. */
    contactAccountManager: boolean;
    /**
     * The label for the manage-plan control.
     *
     * Decided HERE because "is this an upgrade or a change?" is a commercial
     * question about the account's current model, and a client branching on
     * that model to pick a word is a client holding commercial logic. Null
     * when there is no manage action to render.
     */
    manageLabel: string | null;
    /**
     * THE ONE plan-management action, decided here.
     *
     * BILLING SURFACE CORRECTION (2026-08-29) — the card used to render one
     * button per plan offer, so a FREE account got "Subscribe to Pro" AND
     * "Subscribe to Team" side by side and both opened the same drawer, while
     * a PRO account got "Subscribe to Team" for what is an upgrade of the
     * subscription it already has. Which single action a customer is offered
     * depends on whether they have a subscription, whether a change is already
     * scheduled, and whether they may manage billing at all — three facts the
     * browser cannot see.
     */
    planManagement: {
      label: string;
      /** Opening the CHOOSER (no subscription) or the MANAGER (has one). */
      mode:
        | "CHOOSE"
        | "MANAGE"
        | "REVIEW_SCHEDULED"
        | "REVIEW_PROVIDER_TRANSITION"
        /** A granted tier: real access, no billing relationship to manage. */
        | "VIEW_ACCESS"
        /** Enterprise: the agreement, and who can change it. */
        | "VIEW_AGREEMENT";
      enabled: boolean;
    };
    /**
     * A SECOND plan action, for an account whose first one cannot buy anything.
     *
     * BILLING UI REFINEMENT (2026-09-01) — a manually GRANTED tier is real
     * access with no billing relationship, so its one action correctly says
     * "View access details" and offers no provider operation. That is truthful
     * and it was also a dead end: a granted PRO customer who outgrew PRO had
     * nowhere to go on this page. Truthful and commercially trapped is not an
     * acceptable resting state.
     *
     * So the account keeps the honest label AND gets one legitimate move: a
     * NEW subscription checkout for the tier above the one it was granted.
     * That is a purchase, not a transition — there is no provider subscription
     * to transition — so it names the checkout authority and nothing here
     * claims proration, scheduling or an end of period.
     *
     * Absent for granted TEAM, and not by a special case: TEAM is the top
     * self-service tier, so "the tier above the granted one" is empty and no
     * action is composed. A meaningless "View plans" would be the alternative.
     *
     * It is a PURCHASE: `planKey` goes to the new-subscription checkout, never
     * to the plan-transition route. The surface renders it; it does not decide
     * that it exists.
     */
    secondaryPlanAction?: {
      kind: "START_SUBSCRIPTION";
      planKey: "PRO" | "TEAM";
      label: string;
    };
    /**
     * Why cancellation is not on offer, when it is not.
     *
     * Absent when `canRequestCancellation` is true. Present so the surface can
     * say WHICH refusal this is: a viewer who may not cancel and a payer whose
     * subscription we cannot find are different problems with different
     * remedies, and rendering nothing for both is what made a missing
     * subscription look like a product without cancellation.
     */
    cancellationUnavailableReason?: "NOT_AUTHORIZED" | "NO_SUBSCRIPTION_BOUND";
  };
};

// =============================================================================
// Helpers
// =============================================================================

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function providerLabel(
  provider: prismaPkg.PaymentProvider | null | undefined,
): string | null {
  if (provider === prismaPkg.PaymentProvider.STRIPE) return "Card";
  if (provider === prismaPkg.PaymentProvider.PAYPAL) return "PayPal";
  return null;
}

/**
 * THE lifecycle a surface renders.
 *
 * Derived from the canonical commercial lifecycle plus the provider-confirmed
 * `cancelAtPeriodEnd`, so "Canceling" is a real state with a real end date
 * rather than the optimistic local CANCELED the previous cancel route wrote
 * before the provider had agreed to anything.
 */
function resolveLifecycle(input: {
  hasPaidSubject: boolean;
  subscriptionStatus: prismaPkg.SubscriptionStatus | null;
  cancelAtPeriodEnd: boolean;
  commercialState: string;
}): PlanLifecycle {
  if (!input.hasPaidSubject) return "INACTIVE";
  if (input.subscriptionStatus === prismaPkg.SubscriptionStatus.TRIALING) {
    return "TRIALING";
  }
  if (input.cancelAtPeriodEnd) return "CANCELING";
  if (input.subscriptionStatus === prismaPkg.SubscriptionStatus.CANCELED) {
    return "CANCELLED";
  }
  if (input.commercialState === "GRACE") return "PAST_DUE";
  if (
    input.commercialState === "PAST_DUE_EXPIRED" ||
    input.commercialState === "CANCELLED"
  ) {
    // The subject is in a state the customer must act on: grace has run out,
    // or the provider rows are ambiguous. Both need the same banner.
    return "ACTION_REQUIRED";
  }
  if (input.subscriptionStatus === prismaPkg.SubscriptionStatus.PAST_DUE) {
    return "PAST_DUE";
  }
  return "ACTIVE";
}

function storageMeterFrom(input: {
  usedBytes: bigint;
  baseBytes: bigint;
  recurringAddonBytes: bigint;
  legacyAddonBytes: bigint;
  limitBytes: bigint;
}): StorageMeter {
  const limit = input.limitBytes;
  const percent =
    limit > 0n
      ? Math.min(100, Number((input.usedBytes * 1000n) / limit) / 10)
      : 0;
  return {
    state: "MEASURED",
    usedBytes: input.usedBytes.toString(),
    usedLabel: formatBytesHuman(input.usedBytes),
    limitBytes: limit.toString(),
    limitLabel: formatBytesHuman(limit),
    baseBytes: input.baseBytes.toString(),
    baseLabel: formatBytesHuman(input.baseBytes),
    recurringAddonBytes: input.recurringAddonBytes.toString(),
    recurringAddonLabel: formatBytesHuman(input.recurringAddonBytes),
    legacyAddonBytes: input.legacyAddonBytes.toString(),
    legacyAddonLabel: formatBytesHuman(input.legacyAddonBytes),
    usagePercent: Number(percent.toFixed(1)),
    nearLimit: limit > 0n && input.usedBytes * 10n >= limit * 8n,
    limitReached: limit > 0n && input.usedBytes >= limit,
  };
}

/** Split active add-on capacity into recurring and grandfathered legacy. */
async function splitAddonCapacity(params: {
  ownerUserId: string;
  teamId: string | null;
}): Promise<{ recurring: bigint; legacy: bigint }> {
  const rows = await prisma.workspaceStorageAddon.findMany({
    where: {
      ...storageAddonQuotaWhere(params),
      status: {
        in: [
          prismaPkg.WorkspaceStorageAddonStatus.ACTIVE,
          prismaPkg.WorkspaceStorageAddonStatus.PAST_DUE,
        ],
      },
    },
    select: { extraStorageBytes: true, billingCycle: true },
  });

  let recurring = 0n;
  let legacy = 0n;
  for (const r of rows) {
    if (r.billingCycle === prismaPkg.StorageAddonBillingCycle.ONE_TIME) {
      legacy += r.extraStorageBytes;
    } else {
      recurring += r.extraStorageBytes;
    }
  }
  return { recurring, legacy };
}

/**
 * Each older workspace a payer still pays add-ons for, measured by the quota
 * that workspace is enforced at. Its usage, plan and add-ons are that workspace's
 * alone, so they are stated per workspace and never summed into the personal
 * meter. The cost stays with the payer, so it is stated here as well.
 */
async function legacyWorkspaceStorage(
  ownerUserId: string,
  rows: ActiveStorageAddon[],
): Promise<LegacyWorkspaceStorage[]> {
  const live = rows.filter(
    (row) => row.legacyWorkspaceId !== null && (row.status === "ACTIVE" || row.status === "PAST_DUE"),
  );
  const out: LegacyWorkspaceStorage[] = [];
  for (const workspaceId of new Set(live.map((row) => row.legacyWorkspaceId!))) {
    const held = live.filter((row) => row.legacyWorkspaceId === workspaceId);
    // A workspace with another owner counts no add-on of this payer's, and its
    // usage is that owner's.
    const countedByNoQuota = held[0]!.countedByNoQuota;
    const usage = countedByNoQuota
      ? null
      : await resolveCommercialContext({ type: "WORKSPACE", teamId: workspaceId, requesterUserId: ownerUserId })
          .then((context) => getWorkspaceUsage(context.scope))
          .catch((err: unknown) => {
            logError("billing.legacy_workspace_usage_unavailable", err);
            return null;
          });
    const monthly = new Map<string, number>();
    let amountsKnown = true;
    for (const row of held) {
      if (row.legacyOneTime || row.ending) continue;
      if (typeof row.priceCents !== "number" || !row.currency) amountsKnown = false;
      else monthly.set(row.currency, (monthly.get(row.currency) ?? 0) + row.priceCents);
    }
    out.push({
      name: held[0]!.legacyWorkspaceName,
      countedByNoQuota,
      addonCount: held.length,
      addonLabel: formatBytesHuman(held.reduce((sum, row) => sum + BigInt(row.storageBytes), 0n)),
      usedLabel: usage ? formatBytesHuman(usage.storageBytesUsed) : null,
      limitLabel: usage ? formatBytesHuman(usage.storageBytesLimit) : null,
      planLabel: usage ? formatBytesHuman(usage.baseStorageBytesLimit) : null,
      limitReached: usage ? usage.isStorageLimitReached : null,
      monthly: amountsKnown ? [...monthly.entries()].map(([currency, cents]) => ({ currency, cents })) : null,
    });
  }
  return out;
}

function legacyOneTimeRow(cycle: prismaPkg.StorageAddonBillingCycle): boolean {
  return cycle === prismaPkg.StorageAddonBillingCycle.ONE_TIME;
}

async function activeAddonsFor(params: {
  ownerUserId: string;
  teamId: string | null;
  showAmounts: boolean;
  canPurchaseAddons: boolean;
  /**
   * B6-F-62 (free audit 0ea0) — the cancel route asks BILLING_CANCEL only
   * (AUD-08: stopping a charge needs no right to buy another), so the offer
   * follows the same capability; a managed payer is offered what it may do.
   */
  canCancelAddons: boolean;
}): Promise<ActiveStorageAddon[]> {
  // AUD-29 — an add-on bills its owner whichever workspace it was bought for, a
  // workspace since handed to someone else included, and this is the only surface
  // where they can see or stop it. So a Personal account lists all of them.
  const scope: prismaPkg.Prisma.WorkspaceStorageAddonWhereInput = {
    ownerUserId: params.ownerUserId,
    ...(params.teamId === null ? {} : { teamId: params.teamId }),
  };
  const select = {
      id: true,
      teamId: true,
      team: { select: { name: true, ownerUserId: true, workspaceKind: true } },
      dependentCancellationState: true,
      dependentCancellationReasonCode: true,
      addonKey: true,
      extraStorageBytes: true,
      billingCycle: true,
      status: true,
      activatedAtUtc: true,
      currentPeriodEnd: true,
      canceledAtUtc: true,
      expiresAtUtc: true,
      paymentProvider: true,
      externalSubscriptionId: true,
      amountCents: true,
      currency: true,
      createdAt: true,
  } as const;
  // BILLING DECISIONS (2026-10-31) — everything held or in progress, then recent
  // history. A row cut off by the history limit would vanish from the totals.
  const [current, recent] = await Promise.all([
    prisma.workspaceStorageAddon.findMany({
      where: {
        ...scope,
        status: {
          in: [
            prismaPkg.WorkspaceStorageAddonStatus.ACTIVE,
            prismaPkg.WorkspaceStorageAddonStatus.PAST_DUE,
            prismaPkg.WorkspaceStorageAddonStatus.PENDING,
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      select,
    }),
    prisma.workspaceStorageAddon.findMany({ where: scope, orderBy: { createdAt: "desc" }, take: 50, select }),
  ]);
  const rows = [...new Map([...current, ...recent].map((r) => [r.id, r])).values()].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );

  const defs = listStorageAddonDefinitions();
  return rows.map((r) => {
    // The owner's personal workspace is the Personal subject, not an older one:
    // its quota counts this row (`storageAddonQuotaWhere`).
    const heldByPayer = r.team?.ownerUserId === params.ownerUserId;
    const legacyWorkspace =
      r.teamId !== null &&
      r.teamId !== params.teamId &&
      !(heldByPayer && r.team?.workspaceKind === prismaPkg.WorkspaceKind.PERSONAL);
    const endingReason =
      r.dependentCancellationReasonCode === PLAN_NO_LONGER_INCLUDES_STORAGE
        ? ("PLAN_CHANGE" as const)
        : r.dependentCancellationReasonCode === ENTITLEMENT_GRANT_ENDED
          ? ("GRANT_ENDED" as const)
          : null;
    const ending =
      !legacyOneTimeRow(r.billingCycle) &&
      (r.canceledAtUtc !== null || r.expiresAtUtc !== null || endingReason !== null);
    const def = defs.find((d) => d.key === r.addonKey);
    const legacyOneTime =
      r.billingCycle === prismaPkg.StorageAddonBillingCycle.ONE_TIME;
    return {
      id: r.id,
      addonKey: r.addonKey,
      label: def?.label ?? formatBytesHuman(r.extraStorageBytes),
      storageLabel: formatBytesHuman(r.extraStorageBytes),
      status: r.status,
      billingCycle: r.billingCycle,
      legacyOneTime,
      endsWithPlan: !legacyOneTime && storageAddonRequiresPaidPlan(r.addonKey),
      legacyWorkspace,
      legacyWorkspaceId: legacyWorkspace ? r.teamId : null,
      legacyWorkspaceName: legacyWorkspace && heldByPayer ? r.team!.name : null,
      countedByNoQuota: legacyWorkspace && !heldByPayer,
      storageBytes: r.extraStorageBytes.toString(),
      ending,
      paymentDue: r.status === prismaPkg.WorkspaceStorageAddonStatus.PAST_DUE,
      endsAtUtc: ending ? iso(r.expiresAtUtc ?? r.currentPeriodEnd) : null,
      endingReason,
      // B6-F-61 — an add-on already ending (cancelled, expiring, or held by a
      // dependent cancellation) is not offered Cancel again: the route answers
      // a repeat as a no-op.
      canCancel:
        params.canCancelAddons &&
        !legacyOneTime &&
        !ending &&
        (r.status === prismaPkg.WorkspaceStorageAddonStatus.ACTIVE ||
          r.status === prismaPkg.WorkspaceStorageAddonStatus.PAST_DUE),
      canRecheck:
        params.canPurchaseAddons &&
        !legacyOneTime &&
        r.status === prismaPkg.WorkspaceStorageAddonStatus.PENDING,
      canAbandon:
        params.canPurchaseAddons &&
        !legacyOneTime &&
        r.status === prismaPkg.WorkspaceStorageAddonStatus.PENDING,
      attemptReference: `SA-${r.id.slice(0, 8).toUpperCase()}`,
      paymentProvider: r.paymentProvider,
      providerReference: r.externalSubscriptionId,
      createdAtUtc: r.createdAt.toISOString(),
      activatedAtUtc: iso(r.activatedAtUtc),
      currentPeriodEndUtc: iso(r.currentPeriodEnd),
      ...(params.showAmounts
        ? { priceCents: r.amountCents, currency: r.currency }
        : {}),
    };
  });
}

/**
 * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — the tiers ABOVE the one
 * the customer is on.
 *
 * This used to return exactly one offer, chosen by account type: a WORKSPACE
 * was offered TEAM and a PERSONAL account was offered PRO. That is the
 * obsolete model stated as a function — TEAM was not something a person could
 * buy for the workspace they work in, so a PRO customer wanting more capacity
 * was told to create a second workspace.
 *
 * The self-service progression is FREE → PRO → TEAM on ONE Personal Workspace,
 * so the offers are simply the tiers above the current one:
 *
 *   FREE  →  PRO, TEAM      (either, directly)
 *   PRO   →  TEAM           (never PRO again — it is already active)
 *   TEAM  →  nothing        (the top self-service tier)
 *
 * An ORGANIZATION is contract-managed and reaches this with no offers at all.
 */
/**
 * The plan moves this account may make, and what each one WOULD do.
 *
 * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — this returned only the
 * tiers ABOVE the current one, which encoded two assumptions that are no
 * longer true: that the only direction is up, and that every offer is bought
 * through a checkout. Both came from the old model, where TEAM was a different
 * WORKSPACE's plan rather than the next tier of this one — there was no "down"
 * to offer and nothing to change, only more things to buy.
 *
 * A customer on TEAM who needs less should be able to say so and keep what
 * they paid for until the period ends. That is a first-class offer here, not
 * an absence they have to work around by cancelling and re-buying.
 */
function planOffersFor(params: {
  currentPlan: prismaPkg.PlanType;
  /**
   * True when the account has a live subscription. It decides the VERB, not
   * the list: with one, a move is a change on that subscription; without one,
   * it is a purchase. Deriving this from the plan instead would be wrong in
   * exactly the case that matters — a FREE account whose subscription is
   * PAST_DUE still has one, and must not be sent to buy a second.
   */
  hasLiveSubscription: boolean;
  /** The provider of the live subscription a move would change. */
  liveProvider?: prismaPkg.PaymentProvider | null;
  currency: BillingCurrency;
  showAmounts: boolean;
  blockedTargetPlan?: "PRO" | "TEAM" | null;
}): PlanOffer[] {
  const LADDER: ReadonlyArray<"PRO" | "TEAM"> = ["PRO", "TEAM"];

  const rank = (plan: prismaPkg.PlanType): number => {
    switch (plan) {
      case prismaPkg.PlanType.PRO:
        return 1;
      case prismaPkg.PlanType.TEAM:
        return 2;
      // FREE, and the grandfathered PAYG credit overlay, which sits ON a FREE
      // account. Credits are a wallet; they are not a tier.
      default:
        return 0;
    }
  };

  // ENTERPRISE is contracted. Offering it a self-service move would offer to
  // replace a signed agreement with a card payment.
  if (params.currentPlan === prismaPkg.PlanType.ENTERPRISE) return [];

  const current = rank(params.currentPlan);

  return LADDER.filter(
    (planKey) =>
      rank(planKey) !== current && planKey !== params.blockedTargetPlan,
  ).map((planKey) => {
    const up = rank(planKey) > current;
    const action = !params.hasLiveSubscription
      ? ("CHECKOUT" as const)
      : up
        ? ("UPGRADE" as const)
        : ("DOWNGRADE" as const);

    const described = describeOffer(planKey, params.currency, params.showAmounts);

    return {
      ...described,
      action,
      ...(action === "CHECKOUT"
        ? { checkoutAvailability: planCheckoutAvailability(planKey, params.currency) }
        : {}),
      // A purchase and an upgrade both start now. Only a downgrade waits, and
      // it waits because the current period is already paid for.
      //
      // BILLING PAYPAL INTEGRITY (2026-09-28) — except on PayPal, whose only
      // plan-change primitive (`revise`) takes effect from the next billing
      // cycle in BOTH directions. The page said "Starts immediately" to a
      // PayPal subscriber who would stay on the old plan until renewal.
      effect:
        action === "DOWNGRADE" ||
        (action === "UPGRADE" && params.liveProvider === prismaPkg.PaymentProvider.PAYPAL)
          ? ("AT_PERIOD_END" as const)
          : ("IMMEDIATE" as const),
      /*
       * BILLING PLAN-SELECTION CORRECTION (2026-08-31) — one verb for a move
       * between tiers, and no claim about money we have not been given.
       *
       * "Upgrade" and "Switch" were two words for the same act, chosen by
       * direction, and the drawer printed one paragraph per offer beneath the
       * buttons — so a customer read the same reassurance twice before finding
       * the thing they came for. "Move to Team" says what pressing it does
       * without ranking the customer's choice.
       *
       * The UPGRADE sentence claimed "your provider charges the difference for
       * the rest of this period". Nothing in this product computes a
       * proration, no provider has told us one, and it was being said to
       * accounts with no billing period at all. What IS known is the timing,
       * and `effect` already carries it — so the summary describes the
       * CONSEQUENCE and the surface renders the timing from `effect`.
       */
      actionLabel:
        action === "CHECKOUT"
          ? `Subscribe to ${described.displayName}`
          : `Move to ${described.displayName}`,
      effectSummary:
        action === "CHECKOUT"
          ? `You will be taken to your payment provider to subscribe to ${described.displayName}.`
          : action === "UPGRADE"
            ? `More capacity for evidence, storage and collaboration.`
            : `Lower limits than you have now. Nothing you have recorded is deleted.`,
    };
  });
}

/**
 * TEAM-SPEC §0 / R1 — attach the reviewer-operations warning to each DOWNGRADE
 * offer that ends them (TEAM → PRO; FREE is reached by cancelling, which
 * the projection discloses in `cancellation.endsReviewerOperations`).
 */
function withReviewerOperationsEnding(
  currentPlan: prismaPkg.PlanType,
  ending: ReviewerOperationsEnding | null,
  offers: PlanOffer[],
): PlanOffer[] {
  if (!ending) return offers;
  return offers.map((offer) =>
    offer.action === "DOWNGRADE" && loweringEndsReviewerOperations(currentPlan, offer.planKey)
      ? { ...offer, endsReviewerOperations: ending }
      : offer,
  );
}

/**
 * The tier a GRANTED account can genuinely buy its way up to, if any.
 *
 * Deliberately derived from the same ladder the offers use rather than
 * hard-coded, so a third tier would be picked up here without a second place
 * to remember. Returns null at the top of the ladder — granted TEAM has
 * nothing above it, and offering a move to nowhere is worse than offering
 * none.
 */
function grantedUpgradeTarget(
  currentPlan: prismaPkg.PlanType,
): "PRO" | "TEAM" | null {
  switch (currentPlan) {
    case prismaPkg.PlanType.FREE:
      // FREE is not granted access; it reaches the chooser, which offers both.
      return null;
    case prismaPkg.PlanType.PRO:
      return "TEAM";
    default:
      // TEAM (top of the self-service ladder), ENTERPRISE (contracted) and the
      // grandfathered PAYG overlay all have nothing to sell here.
      return null;
  }
}

function describeOffer(
  planKey: "PRO" | "TEAM",
  currency: BillingCurrency,
  showAmounts: boolean,
): Omit<PlanOffer, "action" | "effect" | "actionLabel" | "effectSummary"> {
  const caps = getPlanCapabilities(planKey);

  const records =
    caps.maxEvidenceRecordsPerMonth !== null
      ? `${caps.maxEvidenceRecordsPerMonth} evidence records in any 30 days`
      : caps.maxEvidenceRecords !== null
        ? `${caps.maxEvidenceRecords} lifetime evidence records`
        : "no evidence-record limit";
  const storage = `${formatBytesHuman(caps.includedStorageBytes)} of cumulative storage`;
  const ai =
    caps.aiAdvisoryMonthlyOperations === null
      ? null
      : caps.aiAdvisoryMonthlyOperations > 0
        ? `${caps.aiAdvisoryMonthlyOperations} AI operations a month`
        : null;

  return {
    planKey,
    displayName: caps.displayName,
    summary: [records, storage, ai].filter(Boolean).join(", "),
    ...(showAmounts
      ? {
          priceCents: getPlanPriceCents(planKey as prismaPkg.PlanType, currency),
          currency,
        }
      : {}),
  };
}

/**
 * FREE-AUDIT REMEDIATION (2026-11-13, F-26c) — ONE availability rule for every
 * self-service offer the page shows. It answers from configuration and this
 * process's last Stripe price read-back, never from a provider call, and never
 * holds a secret value: only whether one resolves. "Available" is not a promise;
 * the checkout still verifies the price.
 */
function providerCredentialsConfigured(provider: "STRIPE" | "PAYPAL"): boolean {
  if (provider === "STRIPE") return resolveRuntimeSecret("STRIPE_SECRET_KEY").source !== "missing";
  return (
    Boolean(process.env.PAYPAL_CLIENT_ID?.trim()) &&
    resolveRuntimeSecret("PAYPAL_SECRET").source !== "missing"
  );
}

function checkoutAvailabilityFor(offer: CommercialOffer, paypalPlanEnv: string | null): CheckoutAvailability {
  return {
    stripe: providerCredentialsConfigured("STRIPE") && stripeOfferAvailability(offer).available,
    paypal:
      providerCredentialsConfigured("PAYPAL") &&
      (paypalPlanEnv === null || Boolean(process.env[paypalPlanEnv]?.trim())),
  };
}

function planCheckoutAvailability(planKey: "PRO" | "TEAM", currency: BillingCurrency): CheckoutAvailability {
  return checkoutAvailabilityFor(
    resolveCommercialOffer(selfServiceProductForPlan(planKey as prismaPkg.PlanType), currency),
    `PAYPAL_${planKey}_PLAN_ID_${currency}`,
  );
}

/** A credit is a PayPal ORDER: it needs PayPal's credentials, no plan id. */
function creditCheckoutAvailability(currency: BillingCurrency): CheckoutAvailability {
  return checkoutAvailabilityFor(resolveCommercialOffer({ kind: "EVIDENCE_CREDIT" }, currency), null);
}

/**
 * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — keyed on the PLAN, and
 * the list comes from the ONE authority rather than being re-derived here.
 *
 * This filtered `listStorageAddonDefinitions()` by billing SHAPE. A personal
 * workspace is SINGLE_OCCUPANT on every tier, so a TEAM customer opening the
 * storage drawer was offered the PRO catalogue — +10/+50/+200 GB instead of
 * +100/+500 GB/+1 TB — and could not buy the capacity their plan sells.
 * Measured against the running API, not inferred.
 */
function offersFor(params: {
  plan: prismaPkg.PlanType;
}): StorageAddonOffer[] {
  return storageAddonOffersForPlan(params.plan)
    .map((d) => {
      const currency = getStorageAddonCurrency({ addonKey: d.key });
      const offer = resolveCommercialOffer({ kind: "STORAGE_ADDON", addonKey: d.key }, currency);
      return {
        // BILLING REMEDIATION (2026-10-30, AUD-21) — per SKU and per provider, so
        // one missing price does not hide an offer the other provider can sell,
        // and the page does not invite a purchase that can only be refused.
        checkoutAvailability: checkoutAvailabilityFor(offer, `PAYPAL_PLAN_STORAGE_${d.key}_${currency}`),
        key: d.key,
        label: d.label,
        storageBytes: d.storageBytes.toString(),
        storageLabel: formatBytesHuman(d.storageBytes),
        priceCents: getStorageAddonPriceCents({
          addonKey: d.key,
          currency,
        }),
        currency,
        // Every NEW storage add-on is a recurring monthly subscription. A
        // one-time payment cannot fund perpetual storage, and the previous
        // one-time SKU had no expiry writer at all — it granted capacity for
        // ever, including after the base plan was cancelled.
        billingCycle: "MONTHLY" as const,
      };
    });
}

/**
 * The Billing banner sentence for outstanding storage add-on cancellations.
 *
 * An obligation owed because the provider ACTIVATED a storage add-on PROOVRA
 * could not grant has no cancelled plan behind it, so "Your plan cancellation
 * was accepted" is only said when every outstanding add-on is a plan-
 * cancellation dependant. A mix gets the sentence that is true of both.
 */
export function dependentCancellationBannerMessage(
  summary: Pick<DependentCancellationSummary, "affectedCount" | "supportRequired"> & {
    ungrantableCount?: number;
  },
): string {
  const many = summary.affectedCount > 1;
  const subject = many ? `${summary.affectedCount} storage add-ons are` : "a storage add-on is";
  const pronoun = many ? "They" : "It";
  const ungrantable = summary.ungrantableCount ?? 0;
  const lead =
    ungrantable === 0
      ? `Your plan cancellation was accepted, but ${subject} still being stopped`
      : ungrantable >= summary.affectedCount
        ? `Your payment provider activated ${many ? `${summary.affectedCount} storage add-ons` : "a storage add-on"} that could not be added to your account, and ${many ? "they are" : "it is"} still being stopped`
        : `${subject.charAt(0).toUpperCase()}${subject.slice(1)} still being stopped at your payment provider`;
  return summary.supportRequired
    ? `${lead} and our automatic retries have not succeeded. ${pronoun} may continue billing until your provider confirms the cancellation — please contact support.`
    : `${lead}. ${pronoun} may continue billing until your payment provider confirms the cancellation. We are retrying automatically.`;
}

/**
 * PRO-BL1-05 (WS-BILL) — "Keep <current plan>" for a confirmed scheduled
 * downgrade. Only the PERSONAL base subscription carries its own `plan` and is
 * the one the change route (`POST /v1/billing/subscription/plan`) acts on; a
 * workspace-bound row, PayPal (a revise cannot be taken back without a new
 * approval) and a change still awaiting approval get no offer.
 */
function withdrawOfferFor(subscription: {
  provider: prismaPkg.PaymentProvider;
  pendingPlan: prismaPkg.PlanType | null;
  pendingPlanAwaitingApproval?: boolean;
  plan?: prismaPkg.PlanType;
}): { withdrawOffer?: { planKey: prismaPkg.PlanType; actionLabel: string; effectSummary: string } } {
  const current = subscription.plan;
  if (
    !subscription.pendingPlan ||
    subscription.provider !== prismaPkg.PaymentProvider.STRIPE ||
    subscription.pendingPlanAwaitingApproval === true ||
    (current !== prismaPkg.PlanType.PRO && current !== prismaPkg.PlanType.TEAM)
  ) {
    return {};
  }
  const keep = getPlanCapabilities(current).displayName;
  return {
    withdrawOffer: {
      planKey: current,
      actionLabel: `Keep ${keep}`,
      effectSummary: `Cancels the scheduled move to ${getPlanCapabilities(subscription.pendingPlan).displayName}. You stay on ${keep}; nothing is charged now.`,
    },
  };
}

// =============================================================================
// The projection
// =============================================================================

export async function buildBillingAccountProjection(input: {
  account: BillingAccountRef;
  viewerUserId: string;
  requestedCurrency?: string | null;
}): Promise<BillingAccountProjection> {
  const { account } = input;
  const currency = resolveCheckoutCurrency({
    requestedCurrency: input.requestedCurrency ?? null,
  });
  const showAmounts = account.capabilities.includes("BILLING_AMOUNT_VIEW");
  const canManage = account.capabilities.includes("BILLING_MANAGE");
  const canCancel = account.capabilities.includes("BILLING_CANCEL");
  const canAddon = account.capabilities.includes("BILLING_ADDON_PURCHASE");

  if (account.type === "ORGANIZATION") {
    return buildOrganizationProjection({
      account,
      currency,
      showAmounts,
    });
  }

  // SECOND RE-AUDIT CT-14 — from here on the account IS PERSONAL.
  // `BillingAccountType` is "PERSONAL" | "ORGANIZATION" (billing-accounts.service.ts),
  // the only route (`GET /v1/billing/accounts/:type/:id`) parses exactly those
  // two, and ORGANIZATION returned above. A shared workspace's billing is
  // projected by `buildOrganizationProjection` (its pending-invitation count
  // included). This assignment is the proof in the compiler: widen the type
  // (a WORKSPACE account) and it stops compiling here, at the place the
  // remaining `account.type === "PERSONAL" ? … : …` WORKSPACE arms would need
  // to come back to life.
  const personalAccountType: "PERSONAL" = account.type;
  void personalAccountType;

  // ---- PERSONAL and WORKSPACE share the scope/usage machinery --------------
  //
  // The scope comes OUT of the canonical envelope rather than from a second
  // direct call to the workspace-billing scope adapter. Calling that adapter
  // here would resolve the same subject twice and make this file a second
  // commercial-decision entry point — the convergence the §9.7 ratchet closed,
  // and which its source guard still enforces by name.
  const ctx = await resolveCommercialContext(
    account.type === "PERSONAL"
      ? { type: "PERSONAL_ACCOUNT", userId: account.id }
      : {
          type: "WORKSPACE",
          teamId: account.id,
          requesterUserId: input.viewerUserId,
        },
  );

  const scope = ctx.scope;
  const caps = ctx.capabilities;
  const usage = await getWorkspaceUsage(scope);

  // ---- Subscription -------------------------------------------------------
  const subscription =
    account.type === "PERSONAL"
      ? await findLivePersonalBaseSubscription(account.id)
      : await prisma.subscription.findFirst({
          where: { teamId: account.id },
          orderBy: { updatedAt: "desc" },
          select: {
            provider: true,
            status: true,
            currentPeriodEnd: true,
            cancelAtPeriodEnd: true,
            // BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — the scheduled
            // change, so the plan card can say what is coming and when.
            pendingPlan: true,
            pendingPlanEffectiveAtUtc: true,
            pendingPlanAwaitingApproval: true,
            billedCurrency: true,
            billedUnitAmountCents: true,
          },
        });

  const personalBaseState =
    account.type === "PERSONAL"
      ? derivePersonalBaseSubscriptionState({
          effectivePlan: scope.plan,
          subscription: subscription as LiveBaseSubscriptionRow | null,
        })
      : null;

  const wallet =
    account.type === "PERSONAL"
      ? await readEvidenceCreditWallet(account.id)
      : null;

  /*
   * A base subscription row that the canonical resolver considers commercial
   * authority. PayPal approval-pending rows are stored as TRIALING but are not
   * a paid relationship yet, so they are deliberately absent here.
   */
  const subscriptionRowLive = Boolean(
    account.type === "PERSONAL"
      ? personalBaseState?.hasLiveBaseSubscription
      : subscription && subscription.status !== prismaPkg.SubscriptionStatus.CANCELED,
  );

  /*
   * BILLING PLAN-SELECTION CORRECTION (2026-08-31) — WHY THE ENTITLEMENT GETS
   * A VOTE.
   *
   * This was `subscriptionRowLive` alone, and two authorities that can
   * disagree were being read as one. `scope.plan` is what the account is
   * ENTITLED to; the `Subscription` row is what a provider once told us. A
   * FREE account carrying a non-terminal row on PRO or TEAM — a binding left
   * behind by a plan that was taken away, a webhook that never landed, a
   * migration that lost the link — was therefore projected as a SUBSCRIPTION.
   *
   * Everything downstream then followed correctly from a false premise:
   * `accessKind` became SUBSCRIPTION, `planManagement.mode` became MANAGE, the
   * page opened the MANAGER rather than the CHOOSER, `planOffersFor` turned
   * both tiers into UPGRADEs of a subscription the customer does not have, and
   * pressing one called the paid plan-change route — which compared the target
   * against the ROW's plan and scheduled a period-end move. A FREE customer was
   * told "You will move to Pro at the end of this billing period" without ever
   * being shown a payment method.
   *
   * FREE is not a subscription state. There is no period to charge the
   * difference for, nothing to prorate, and nothing for a provider to cancel.
   * An account the entitlement authority says is FREE is CHOOSING, whatever
   * rows survive beside it.
   *
   * PAST_DUE is deliberately unaffected: `scope.plan` stays PRO through the
   * grace window, so a lapsed payer still MANAGES their subscription rather
   * than being sent to buy a second one.
   */
  // INTERNAL PLAN GRANT — the PROVIDER-derived plan answers "is this row a real
  // subscription?". A granted TEAM is not a payment, so it must not turn a
  // stale row on a provider-FREE account into a live subscription.
  const entitledToPaidTier =
    (scope.providerPlan ?? scope.plan) !== prismaPkg.PlanType.FREE;
  const liveSubscription = subscriptionRowLive && entitledToPaidTier;

  if (subscriptionRowLive && !entitledToPaidTier) {
    // Not repaired here — this is a read path, and a projection that quietly
    // rewrote billing rows would be the worse defect. It is COUNTED, so the
    // size of the population is known and reconciliation can be pointed at it.
    bump("billing_subscription_entitlement_mismatch_total");
  }

  /*
   * HOW the account is on this tier, decided before WHAT it is billed.
   *
   * The order matters and the last case is the correction: a paid tier with no
   * bound subscription is GRANTED, not monthly. The branch this replaces read
   * `caps.monthlyPriceCents > 0 ? "MONTHLY"` there, which took the CATALOGUE's
   * price for a tier nobody had subscribed to and presented it as a charge —
   * so a manually assigned PRO was shown "Billed monthly · $19.00 per month"
   * and a renewal it would never have.
   */
  const grantGoverns = scope.planSource === "INTERNAL_GRANT";
  const accessKind: PlanSummary["accessKind"] = grantGoverns
    ? "GRANTED"
    : scope.plan === "ENTERPRISE"
      ? "CONTRACT"
      : liveSubscription
        ? "SUBSCRIPTION"
        : caps.monthlyPriceCents && caps.monthlyPriceCents > 0
          ? "GRANTED"
          : wallet && wallet.availableCredits > 0
            ? "CREDIT"
            : "FREE";

  // A personal account with credits but no subscription is billed by the
  // CREDIT model — it is not "Free" with nothing to say, and it is certainly
  // not a monthly subscription. A GRANTED tier is not billed at all.
  const model: CommercialModel =
    accessKind === "CONTRACT"
      ? "CONTRACT"
      : accessKind === "SUBSCRIPTION"
        ? "MONTHLY"
        : accessKind === "CREDIT"
          ? "CREDIT"
          : "FREE";

  const plan: PlanSummary = {
    planKey: scope.plan,
    accessKind,
    ...(grantGoverns ? { accessSource: "INTERNAL_GRANT" as const } : {}),
    displayName: caps.displayName,
    model,
    lifecycle: resolveLifecycle({
      hasPaidSubject: scope.plan !== "FREE" || Boolean(subscription),
      subscriptionStatus: subscription?.status ?? null,
      cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
      commercialState: ctx.lifecycle.state,
    }),
    currentPeriodEndUtc: iso(subscription?.currentPeriodEnd ?? null),
    cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
    // PRO-BL1-03 (additive) — this API keeps the paid period on every
    // provider's cancellation, PayPal included. Clients say "you keep it until
    // <date>" only when this is present (an older API lowered PayPal at once).
    cancellationKeepsPaidPeriod: true,
    billingOwnerMissing: account.billingOwnerMissing,
    ...(subscription?.pendingPlan
      ? {
          scheduledChange: {
            planKey: subscription.pendingPlan,
            displayName: getPlanCapabilities(subscription.pendingPlan).displayName,
            effectiveAtUtc: iso(subscription.pendingPlanEffectiveAtUtc ?? null),
            awaitingApproval: subscription.pendingPlanAwaitingApproval === true,
            /*
             * PRO-BL1-05 (WS-BILL) — the way back, decided here. A confirmed
             * Stripe downgrade can be withdrawn before it lands: the change
             * route with the CURRENT plan releases the schedule (plan-transition
             * "A scheduled downgrade withdrawn before it landed"). The web hid
             * every plan action while a change was scheduled, leaving only a
             * full cancellation. Absent on PayPal (a revise cannot be taken
             * back without a new approval) and for an unapproved change.
             */
            ...withdrawOfferFor(subscription),
          },
        }
      : {}),
    ...(personalBaseState?.providerTransition
      ? {
          providerTransition: {
            state: "IN_PROGRESS" as const,
            targetPlanKey: personalBaseState.providerTransition.targetPlan,
            displayName: getPlanCapabilities(
              personalBaseState.providerTransition.targetPlan,
            ).displayName,
            providerLabel: providerLabel(
              personalBaseState.providerTransition.provider,
            ),
            effectiveAtUtc: iso(
              personalBaseState.providerTransition.effectiveAtUtc,
            ),
          },
        }
      : {}),
    /*
     * A PRICE is only sent for a real subscription.
     *
     * `caps.monthlyPriceCents` is what the tier COSTS, not what this account
     * pays. Sending it for a granted entitlement is how the page came to show
     * a customer a monthly charge nobody was making, and there is no honest
     * way for a surface to render a figure it has been handed.
     */
    /*
     * BILLING (2026-09-28) — the price in the currency the PROVIDER bills.
     *
     * This printed the catalogue price in the page's display currency (USD
     * unless asked), so an EUR PayPal subscriber read "$19.00 / month". The
     * subscription now records what its provider bills; the amount is the
     * provider's own unit amount when known, else the server price in THAT
     * currency. A legacy row whose billed currency was never observed shows no
     * figure at all rather than a guessed one.
     */
    ...(showAmounts && accessKind === "SUBSCRIPTION"
      ? {
          ...(subscription?.billedCurrency === "USD" || subscription?.billedCurrency === "EUR"
            ? {
                priceCents:
                  subscription.billedUnitAmountCents ??
                  getPlanPriceCents(scope.plan as prismaPkg.PlanType, subscription.billedCurrency),
                currency: subscription.billedCurrency,
              }
            : {}),
          paymentProviderLabel: providerLabel(subscription?.provider ?? null),
          graceEndsAtUtc: iso(ctx.lifecycle.graceEndsAtUtc),
        }
      : {}),
  };

  // ---- Evidence meter -----------------------------------------------------
  let evidence: UsageMeter;
  let evidenceAdmission: EvidenceAdmission | undefined;
  if (scope.billingShape === "SHARED") {
    // BILLING PRODUCTION CLOSURE (2026-08-27) — the meter resolves its cap the
    // way the gate resolves its cap. `ctx.limits.effectiveMonthlyRecordCap` is
    // the CATALOG value; `assertWorkspaceAllowsEvidenceCreation` asks
    // `resolveEffectiveContractEvidenceCap`. For an ENTERPRISE workspace with a
    // contracted allowance those are different numbers, and a meter that
    // disagrees with the gate is how a customer is refused at a limit the page
    // told them they had not reached.
    const monthlyCap = resolveEffectiveContractEvidenceCap({
      plan: scope.plan,
      contract: scope.contractLimits,
    });
    if (monthlyCap === null) {
      evidence =
        scope.plan === "ENTERPRISE"
          ? { state: "CONTRACT_MANAGED" }
          : { state: "MEASURED", used: usage.evidenceCount, limit: null, window: "LIFETIME" };
    } else {
      const since = new Date(Date.now() - THIRTY_DAYS_MS);
      const used = await prisma.evidence.count({
        where: { teamId: account.id, createdAt: { gte: since }, AND: [allowanceSlotEvidenceWhere()] },
      });
      evidence = {
        state: "MEASURED",
        used,
        limit: monthlyCap,
        window: "ROLLING_30_DAYS",
      };
    }
  } else {
    // ========================================================================
    // BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — a personal account
    // can now hold a ROLLING allowance, and this branch only knew about
    // lifetime ones.
    // ========================================================================
    //
    // TEAM's allowance is 500 evidence records in any 30 days; it has no
    // lifetime cap at all. This reported the LIFETIME window with
    // `effectiveLifetimeRecordCap`, which is null on TEAM — so the page told a
    // TEAM customer they had NO limit while `billing-enforcement` refused them
    // at 500. A meter disagreeing with the gate is the defect the workspace
    // branch above already carries a comment about; TEAM only became reachable
    // on a personal account in this change, so this branch had never had to
    // handle it.
    //
    // The cap comes from `resolveEffectiveContractEvidenceCap` — the SAME
    // authority the gate calls — and the count is taken over the same window,
    // through the same personal counter, so the two cannot drift.
    // ET-COM-04 — the meter is taken on the scope the creation gate decides
    // on. A lapsed paid plan is decided as FREE, so the page shows the Free
    // allowance and the wallet, not the allowance of a plan not in force.
    const creationScope = evidenceCreationScope({
      ...scope,
      commercialLifecycle: {
        state: ctx.lifecycle.state,
        paidActive: ctx.lifecycle.paidActive,
        mutationsAllowed: ctx.lifecycle.mutationsAllowed,
        graceEndsAtUtc: ctx.lifecycle.graceEndsAtUtc,
        providerStatus: ctx.lifecycle.providerStatus,
      },
    });
    const lapsedPlan = creationScope.lapsedPaidPlan ?? null;
    const monthlyCap = resolveEffectiveContractEvidenceCap({
      plan: creationScope.plan,
      contract: creationScope.contractLimits,
    });

    if (monthlyCap !== null && monthlyCap > 0) {
      const since = new Date(Date.now() - THIRTY_DAYS_MS);
      // AUDIT E-04 (2026-11-14) — the gate's own count over the window:
      // plan-occupying records (credit-funded sealed records excluded). Every
      // slot row used to be counted, so a Team payer who had spent credits saw
      // "limit reached" while the gate still admitted plan-funded records.
      const windowInputs = await readPersonalAdmissionInputs(account.id, {
        credits: scope.credits ?? 0,
        cap: monthlyCap,
        since,
      });
      evidence = {
        state: "MEASURED",
        used: windowInputs.planOccupying,
        limit: monthlyCap,
        window: "ROLLING_30_DAYS",
      };
    } else {
      const held = await countPersonalEvidenceRecords(account.id);
      const cap = lapsedPlan
        ? (creationScope.commercialLimits?.effectiveLifetimeRecordCap ?? null)
        : ctx.limits.effectiveLifetimeRecordCap;
      // The gate's own inputs: plan-occupying records (credit-funded sealed
      // records excluded) and credits not already committed to admitted
      // over-allowance uploads. `held` stays the count of records held.
      const admissionInputs = await readPersonalAdmissionInputs(account.id, {
        credits: scope.credits ?? 0,
        cap,
      });
      const nextAdmission = resolvePersonalEvidenceAdmission({
        plan: creationScope.plan,
        currentRecordCount: admissionInputs.planOccupying,
        effectiveLifetimeRecordCap: cap,
        availableEvidenceCredits: admissionInputs.availableCredits,
      });

      // The parts, separately, because the single number they were collapsed
      // into could not be stated truthfully. See `EvidenceAdmission`.
      evidenceAdmission = {
        planIncludedLifetime: lapsedPlan
          ? getPlanCapabilities(creationScope.plan).maxEvidenceRecords
          : caps.maxEvidenceRecords,
        effectiveLifetimeCap: cap,
        capSource: lapsedPlan ? "PLAN_DEFAULT" : ctx.limits.source,
        recordsHeld: held,
        recordsInTrash: await countPersonalEvidenceRecords(account.id, { trashedOnly: true }),
        creditsAvailable: Math.max(0, scope.credits ?? 0),
        planCapacityRemaining: cap === null ? null : Math.max(0, cap - admissionInputs.planOccupying),
        overCap: cap !== null && admissionInputs.planOccupying > cap,
        next: nextAdmission,
        ...(lapsedPlan
          ? {
              planLapse: {
                lapsedPlan: String(lapsedPlan),
                lapsedPlanLabel: getPlanCapabilities(lapsedPlan).displayName,
                state: !nextAdmission.allowed
                  ? ("FREE_ALLOWANCE_EXHAUSTED_NO_CREDIT" as const)
                  : nextAdmission.funding === "PLAN"
                    ? ("FREE_ALLOWANCE_AVAILABLE" as const)
                    : ("FREE_ALLOWANCE_EXHAUSTED_CREDIT_AVAILABLE" as const),
              },
            }
          : {}),
      };

      evidence = {
        state: "MEASURED",
        used: held,
        limit: cap,
        window: "LIFETIME",
      };
    }
  }

  // ---- Storage meter ------------------------------------------------------
  const split = await splitAddonCapacity({
    ownerUserId: scope.ownerUserId,
    teamId: scope.teamId,
  });
  const storage = storageMeterFrom({
    usedBytes: usage.storageBytesUsed,
    baseBytes: usage.baseStorageBytesLimit,
    recurringAddonBytes: split.recurring,
    legacyAddonBytes: split.legacy,
    limitBytes: usage.storageBytesLimit,
  });

  // ---- AI meter -----------------------------------------------------------
  const aiCap = caps.aiAdvisoryMonthlyOperations;
  let ai: UsageMeter;
  if (aiCap === 0) {
    ai = { state: "NOT_INCLUDED" };
  } else if (aiCap === null) {
    ai = { state: "CONTRACT_MANAGED" };
  } else {
    const { getWorkspaceAiUsageThisMonth } = await import(
      "../billing-enforcement.service.js"
    );
    const aiUsage = await getWorkspaceAiUsageThisMonth(scope);
    ai = {
      state: "MEASURED",
      used: aiUsage.consumed,
      limit: aiUsage.cap,
      window: "CALENDAR_MONTH",
    };
  }

  /*
   * ---- Historical records the current plan now covers ----------------------
   *
   * COMMERCIAL + OUTPUT LIFECYCLE CLOSURE (2026-09-08). A COUNT, never a job.
   *
   * Only asked when the plan actually includes reports — on a plan that does
   * not, every finalized record is in this shape and saying so would be an
   * upsell dressed as a status. And only for records with NO report at all: a
   * record that already has one is not waiting for anything.
   *
   * The number is bounded and best-effort. A billing page must render.
   */
  let historicalOutputEligibility:
    | { eligibleWithoutOutputs: number; reviewHref: string }
    | undefined;
  if (caps.reportsIncluded) {
    try {
      const evidenceScope = scope.teamId
        ? { teamId: scope.teamId, deletedAt: null }
        : await (async () => {
            const personalTeam = await prisma.team.findFirst({
              where: { ownerUserId: scope.ownerUserId, isPersonal: true },
              select: { id: true },
            });
            return {
              ownerUserId: scope.ownerUserId,
              deletedAt: null,
              OR: [
                { teamId: null },
                ...(personalTeam ? [{ teamId: personalTeam.id }] : []),
              ],
            };
          })();
      /*
       * RELIABILITY CLOSURE (2026-09-09) — a record the system is CURRENTLY
       * working on is not a record the customer has failed to generate.
       *
       * The predicate was `status: SIGNED` plus `reports: { none: {} }`. Both
       * halves are true of a record whose generation is queued, claimed by a
       * worker this second, or waiting on a retry — there is no report row
       * until the worker writes one — so the number told a customer they had
       * N records "eligible without outputs" while the product was in the
       * middle of producing them. Clicking through to /reports would show them
       * generating, which is a worse experience than a smaller number.
       *
       * The third clause excludes records with a LIVE generation request. It
       * does not exclude a record whose request settled without producing an
       * artifact — a terminal failure or a policy block still leaves the
       * customer with a finalized record and no report, which is exactly what
       * this count is for, and hiding it would be hiding the cases that most
       * need attention.
       *
       * Legal-hold-blocked records stay counted, deliberately. A held record
       * is commercially eligible; what it cannot do is leave the workspace.
       * That is an export policy and this is an eligibility count, and
       * conflating them here would quietly restate a Legal decision as a
       * billing number.
       */
      /*
       * ReportGenerationRequest carries `evidenceId` as a plain column with no
       * Prisma relation back to Evidence, so the exclusion cannot be a nested
       * `none`. It is read as a bounded id list instead.
       *
       * BOUNDED, AND THE BOUND DEGRADES THE RIGHT WAY. If a workspace somehow
       * has more than this many live requests at once, the list truncates and
       * the count reverts toward its previous, slightly-too-large value. That
       * is the correct direction to fail for a best-effort billing number:
       * over-counting shows the customer work they can act on, whereas
       * under-counting would hide records that genuinely have no output.
       */
      const inFlightEvidenceIds = (
        await prisma.reportGenerationRequest.findMany({
          where: {
            artifactType: "REPORT",
            state: { in: [...IN_FLIGHT_REPORT_REQUEST_STATES] },
            ...(scope.teamId ? { teamId: scope.teamId } : {}),
          },
          select: { evidenceId: true },
          distinct: ["evidenceId"],
          take: 5000,
        })
      ).map((row) => row.evidenceId);

      const eligibleWithoutOutputs = await prisma.evidence.count({
        where: {
          ...(evidenceScope as Record<string, unknown>),
          status: "SIGNED",
          reports: { none: {} },
          ...(inFlightEvidenceIds.length > 0
            ? { id: { notIn: inFlightEvidenceIds } }
            : {}),
        } as never,
      });
      historicalOutputEligibility = {
        eligibleWithoutOutputs,
        /*
         * EVIDENCE OUTPUT LIFECYCLE (2026-09-29): the vocabulary now has the
         * member this count needed — `report_awaiting_issuance` ("First
         * issuance pending"): finalized, entitled, no report, nothing live.
         * The Reports filter additionally applies the issuance decision, so
         * it may show FEWER records than this best-effort number (never a
         * different population).
         */
        reviewHref: "/reports?lifecycle=report_awaiting_issuance",
      };
    } catch {
      historicalOutputEligibility = undefined;
    }
  }

  // ---- Collaboration ------------------------------------------------------
  const collaboration: CollaborationUsage = {};
  if (account.type === "PERSONAL") {
    // BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — the "Owned
    // workspaces: 1 of 2" meter was REMOVED from the Billing page.
    //
    // A meter is a promise: it says this is an allowance your plan grants and
    // this is how much of it you have left. No plan grants additional
    // workspaces, so the meter measured an allowance that does not exist and
    // invited people to spend it. The Collaboration Teams meter below is the
    // real collaboration allowance and stays.
    if (caps.maxCollaborationTeamsPerWorkspace > 0) {
      const personalTeam = await prisma.team.findFirst({
        where: { ownerUserId: account.id, isPersonal: true },
        select: { id: true },
      });
      const used = personalTeam
        ? await prisma.collaborationTeam.count({
            where: {
              workspaceId: personalTeam.id,
              status: "ACTIVE",
              archivedAtUtc: null,
            },
          })
        : 0;
      collaboration.collaborationTeams = {
        used,
        limit: caps.maxCollaborationTeamsPerWorkspace,
      };
    }
  }
  // SECOND RE-AUDIT CT-14 — there is no WORKSPACE arm here. The `else` that
  // counted a shared workspace's seats and pending invitations was unreachable
  // (the account is PERSONAL past the ORGANIZATION return; see
  // `personalAccountType` above), so its CT-14 fix could not be exercised and
  // proved nothing. A shared workspace's seats and open invitations are
  // projected — and tested — on the Organization branch
  // (`buildOrganizationProjection`). A personal account reports its
  // Collaboration Teams allowance and never a seats block.

  // ---- Storage add-ons ----------------------------------------------------
  /*
   * FREE storage policy (2026-09-16) — every normal FREE personal account may
   * buy the supported personal storage add-ons. The offer catalog reads the
   * shared entitlement authority; no credit-ledger qualification is involved.
   */
  const addonsEligible = storageAddonOffersForPlan(scope.plan).length > 0;
  // What is held is stated whether or not more is on offer: a plan with nothing
  // to buy can still be paying for add-ons, and this is where they are stopped.
  const addonRows = addonsEligible || account.type === "PERSONAL"
    ? await activeAddonsFor({
        ownerUserId: scope.ownerUserId,
        teamId: scope.teamId,
        showAmounts,
        canPurchaseAddons: canAddon,
        canCancelAddons: canCancel,
      })
    : [];

  // THE banner decision, made once, on the server.
  const storageFull = storage.state === "MEASURED" && storage.limitReached;
  const lifecycleNeedsAction =
    plan.lifecycle === "PAST_DUE" || plan.lifecycle === "ACTION_REQUIRED";
  const bannerMessages: string[] = [];
  if (plan.lifecycle === "PAST_DUE") {
    const until = iso(ctx.lifecycle.graceEndsAtUtc);
    bannerMessages.push(
      until
        ? `We could not take the last payment. Access continues until ${until.slice(0, 10)} while we retry.`
        : "We could not take the last payment.",
    );
  } else if (plan.lifecycle === "ACTION_REQUIRED") {
    bannerMessages.push(
      // ET-COM-04 — a lapse is not a lockout, and the banner says what it is.
      evidenceAdmission?.planLapse
        ? `Your ${evidenceAdmission.planLapse.lapsedPlanLabel} plan has lapsed. Existing evidence and issued reports stay available; new records use the Free allowance or an evidence credit. Renew to restore plan features.`
        : "Billing needs attention before paid features continue.",
    );
  }
  if (account.billingOwnerMissing) {
    bannerMessages.push(
      "No one is currently assigned to pay for this account. A workspace owner or organization administrator needs to take it on.",
    );
  }
  if (storageFull) {
    bannerMessages.push(
      "Storage is full. New evidence cannot be recorded until space is freed or capacity is added.",
    );
  }

  // BILLING DUPLICATE SUBSCRIPTIONS (2026-09-28) — two LIVE base plan
  // subscriptions for one person (for example an old PayPal approval that was
  // abandoned in PROOVRA and later approved at PayPal, next to a newer one)
  // both bill. Neither is cancelled automatically: which to keep is the
  // customer's decision, and cancelling the wrong one ends paid access. It is
  // shown until one of them ends.
  const duplicateBase = scope.teamId
    ? 0
    : await prisma.subscription.count({
        where: {
          userId: scope.ownerUserId,
          OR: [{ teamId: null }, { team: { ownerUserId: scope.ownerUserId } }],
          plan: { in: [prismaPkg.PlanType.PRO, prismaPkg.PlanType.TEAM] },
          providerSubId: { not: "" },
          status: { in: [prismaPkg.SubscriptionStatus.ACTIVE, prismaPkg.SubscriptionStatus.PAST_DUE] },
        },
      });
  const duplicateBaseSubscriptions = duplicateBase > 1;
  if (duplicateBaseSubscriptions) {
    bannerMessages.push(
      `${duplicateBase} plan subscriptions are active and may each be billing you. PROOVRA does not cancel either automatically — contact support so the one you do not want is cancelled at the provider.`,
    );
  }

  // BILLING PAYPAL INTEGRITY (2026-09-28) — provider charges PROOVRA stopped or
  // could not turn into an entitlement (a duplicate plan subscription, a
  // storage activation that could not be granted, a refund of spent credits,
  // a dispute). A persistent server fact, not a toast.
  if (!scope.teamId) {
    const review = await countOpenBillingReviewItems(scope.ownerUserId);
    if (review.providerStillBilling > 0) {
      bannerMessages.push(
        "A payment provider subscription on this account could not be stopped automatically and may still be billing. Support has been notified — please contact us.",
      );
    } else if (review.refundReview > 0) {
      bannerMessages.push(
        "A charge on this account is being reviewed by support (for example a duplicate subscription PROOVRA cancelled at your provider). You do not need to do anything; contact us to hear the outcome.",
      );
    } else if (review.open > 0) {
      bannerMessages.push("A payment on this account is being reviewed by support.");
    }
  }

  // BILLING DEPENDENT-CANCELLATION CONVERGENCE (2026-08-27) — the PERSISTENT
  // half of the failure.
  //
  // A cancellation whose add-ons did not all stop used to be told once, in a
  // toast, and then vanish: after a refresh the customer saw an active add-on
  // with no explanation, while it kept billing. It is now a server fact on the
  // projection, so it survives reload and stays until the provider confirms.
  //
  // A PERSONAL account summarises every add-on its payer pays for, including
  // legacy workspace-scoped ones: those obligations are raised in Operations
  // as "retry from Billing", and this is the Billing that has to show them.
  const dependentCancellation = await summarizeDependentCancellations({
    ownerUserId: scope.ownerUserId,
    teamId: scope.teamId,
    payerScope: account.type === "PERSONAL" && scope.teamId === null,
  });
  if (dependentCancellation) {
    bannerMessages.push(dependentCancellationBannerMessage(dependentCancellation));
  }

  // TEAM-SPEC §0 / R1 — counted once, only for a manager of a TEAM account
  // (the only case a DOWNGRADE offer can end reviewer operations).
  const reviewerOperationsEnding =
    canManage && scope.planSource !== "INTERNAL_GRANT" && loweringEndsReviewerOperations(scope.plan, prismaPkg.PlanType.PRO)
      ? await reviewerOperationsEndingOnLowering({
          userId: scope.ownerUserId ?? account.id,
          fromPlan: scope.plan,
          toPlan: prismaPkg.PlanType.PRO,
        })
      : null;

  // TEAM-SPEC §0 / R1 (cancel disclosure) — the same gate as the cancel action
  // itself (whoever may cancel is told), for a paid TEAM the subscription — not
  // an internal grant — carries.
  const cancellationReviewerOperationsEnding =
    canCancel &&
    liveSubscription &&
    subscription &&
    "providerSubId" in subscription &&
    scope.planSource !== "INTERNAL_GRANT" &&
    loweringEndsReviewerOperations(scope.plan, prismaPkg.PlanType.FREE)
      ? await reviewerOperationsEndingOnCancellation({
          userId: scope.ownerUserId ?? account.id,
          plan: scope.plan,
          subscription: {
            provider: subscription.provider,
            providerSubId: subscription.providerSubId,
            currentPeriodEnd: subscription.currentPeriodEnd ?? null,
          },
        })
      : null;

  return {
    account,
    plan,
    usage: { evidence, storage, ai },
    ...(cancellationReviewerOperationsEnding
      ? { cancellation: { endsReviewerOperations: cancellationReviewerOperationsEnding } }
      : {}),
    ...(dependentCancellation
      ? { dependentStorageCancellation: dependentCancellation }
      : {}),
    actionRequired:
      bannerMessages.length > 0
        ? {
            // An add-on that may still be charging is CRITICAL by the same
            // measure as a failed payment: money is moving against the
            // customer's stated intent.
            severity:
              lifecycleNeedsAction || dependentCancellation || duplicateBaseSubscriptions
                ? "CRITICAL"
                : "WARNING",
            title:
              lifecycleNeedsAction || dependentCancellation || duplicateBaseSubscriptions
                ? "Action required"
                : "Attention needed",
            messages: bannerMessages,
            /*
             * BILLING PAYMENT LIFECYCLE (2026-08-30) — this said "Nothing has
             * been charged again" in a banner whose CRITICAL case is an
             * add-on that MAY STILL BE CHARGING. The comment three lines
             * above says so in as many words, and the reassurance beneath it
             * said the opposite. What is true in every branch is what WE have
             * done, which is nothing further.
             */
            reassurance: dependentCancellation
              ? "We are still working on this and will keep trying. Nothing further has been started from our side."
              : duplicateBaseSubscriptions
                ? null
                : "Nothing further has been charged from our side.",
          }
        : null,
    ...(wallet
      ? {
          wallet: {
            availableCredits: wallet.availableCredits,
            purchasedCredits: wallet.purchasedCredits,
            grantedCredits: wallet.grantedCredits,
            consumedCredits: wallet.consumedCredits,
            hasLedgerHistory: wallet.hasLedgerHistory,
            creditsPerPurchase: EVIDENCE_CREDIT_PRODUCT.creditsGrantedPerPurchase,
            ...(canManage && account.type === "PERSONAL"
              ? { checkoutAvailability: creditCheckoutAvailability(currency) }
              : {}),
            ...(showAmounts
              ? {
                  // BILLING PAYPAL INTEGRITY (2026-09-28) — the price checkout
                  // charges (and the attempt records), not the package default.
                  unitPriceCents: getEvidenceCreditPriceCents(currency),
                  currency,
                }
              : {}),
          },
        }
      : {}),
    ...(evidenceAdmission ? { evidenceAdmission } : {}),
    ...(historicalOutputEligibility ? { historicalOutputEligibility } : {}),
    ...(Object.keys(collaboration).length > 0 ? { collaboration } : {}),
    ...(canManage
      ? {
          // INTERNAL PLAN GRANT — no self-service offer while a grant governs:
          // checkout of any tier at or below it is refused (INTERNAL_GRANT_ACTIVE),
          // and Enterprise is a contact flow, not an offer.
          planOffers: scope.planSource === "INTERNAL_GRANT" ? [] : withReviewerOperationsEnding(scope.plan, reviewerOperationsEnding, planOffersFor({
            // BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — a
            // self-service account is always PERSONAL. The ternary that stood
            // here picked a WORKSPACE subject and, with it, a different plan
            // offer set: that is what made TEAM an offer for a DIFFERENT
            // workspace rather than the next tier of this one.
            currentPlan: scope.plan,
            // THE SAME fact the mode is decided from, not a second computation
            // of it. This used to re-derive "is there a live subscription"
            // inline from the row alone, so the offer verbs could disagree with
            // the drawer the page opened — which is precisely how a FREE
            // account came to be offered two UPGRADES.
            hasLiveSubscription: liveSubscription,
            liveProvider: subscription?.provider ?? null,
            currency: liveSubscription && (subscription?.billedCurrency === "EUR" || subscription?.billedCurrency === "USD") ? subscription.billedCurrency : currency,
            showAmounts,
            blockedTargetPlan:
              (personalBaseState?.providerTransition?.targetPlan as
                | "PRO"
                | "TEAM"
                | undefined) ?? null,
          })),
        }
      : {}),
    // Not eligible, but a self-service tier would make it so — say so.
    // ENTERPRISE is excluded deliberately: its capacity comes from the
    // contract, and offering an "upgrade" would be offering to replace a
    // signed agreement with a card payment.
    ...(!addonsEligible && account.type === "PERSONAL" && scope.plan === "FREE"
      ? {
          storageAddonsLocked: {
            reason: "Additional storage is not available for this account.",
            unlockedByPlan: "PRO",
          },
        }
      : {}),
    ...(addonsEligible || addonRows.length > 0
      ? {
          storageAddons: {
            offers: canAddon && addonsEligible
              ? offersFor({
                  plan: scope.plan,
                })
              : [],
            active: addonRows,
            legacyWorkspaces: await legacyWorkspaceStorage(scope.ownerUserId, addonRows),
          },
        }
      : {}),
    actions: {
      canStartCheckout: canManage,
      // An account paying nothing recurring is UPGRADING; one that already has
      // a subscription is CHANGING it.
      manageLabel: canManage
        ? model === "MONTHLY"
          ? "Change plan"
          : "Upgrade plan"
        : null,
      planManagement: {
        label: !canManage
          ? "View plan"
          : liveSubscription
            ? subscription?.pendingPlan || personalBaseState?.providerTransition
              ? "Review plan change"
              : "Manage plan"
            : accessKind === "GRANTED"
              ? // Nothing to manage with a provider, and something to explain:
                // the access is real, the billing relationship is not.
                "View access details"
              : "Choose a plan",
        mode: liveSubscription
          ? personalBaseState?.providerTransition
            ? ("REVIEW_PROVIDER_TRANSITION" as const)
            : subscription?.pendingPlan
            ? ("REVIEW_SCHEDULED" as const)
            : ("MANAGE" as const)
          : accessKind === "GRANTED"
            ? ("VIEW_ACCESS" as const)
            : ("CHOOSE" as const),
        // A viewer without BILLING_MANAGE sees the card and its facts; the
        // action is present but inert, rather than absent and unexplained.
        enabled: canManage,
      },
      // Credits are a PERSONAL product; a workspace buys a TEAM subscription.
      canBuyEvidenceCredits: canManage && account.type === "PERSONAL",
      canBuyStorageAddon: canAddon && addonsEligible,
      /*
       * BILLING PLAN-SELECTION CORRECTION (2026-08-31) — a ROW is not
       * something a provider can be asked to stop.
       *
       * This was `Boolean(subscription)`, so a terminated row, or a stale one
       * on an account the entitlement says is FREE, still projected a
       * cancellation the customer had nothing to cancel. It is the same
       * mistake the mode made, and it is corrected against the same fact.
       */
      canRequestCancellation: canCancel && liveSubscription,
      // PRO-BL1-02 (additive) — the provider's own page for fixing a failed
      // payment, changing the card and getting invoices; the payer only.
      ...(account.type === "PERSONAL" &&
      canManage &&
      liveSubscription &&
      (subscription?.provider === prismaPkg.PaymentProvider.STRIPE ||
        subscription?.provider === prismaPkg.PaymentProvider.PAYPAL)
        ? { paymentManagement: { provider: subscription.provider as "STRIPE" | "PAYPAL" } }
        : {}),
      /*
       * The one legitimate move a GRANTED account has.
       *
       * Composed HERE, from the same ladder the offers use, because "what can
       * this account actually buy" is a commercial question. The browser gets
       * a plan key and a label; it does not work out that granted PRO can buy
       * TEAM, and it cannot mistake this for a plan transition — there is no
       * subscription to transition, which is exactly why the action exists.
       */
      ...(accessKind === "GRANTED" && canManage
        ? (() => {
            const next = grantedUpgradeTarget(scope.plan);
            return next
              ? {
                  secondaryPlanAction: {
                    kind: "START_SUBSCRIPTION" as const,
                    planKey: next,
                    label: `Start ${
                      describeOffer(next, currency, false).displayName
                    } subscription`,
                  },
                }
              : {};
          })()
        : {}),
      /*
       * THE DEFECT THIS NAMES.
       *
       * `canRequestCancellation` is correctly false without a bound provider
       * subscription — there is nothing to ask a provider to stop. But an
       * account can be ON a paid plan with no subscription row: an entitlement
       * written by provisioning, a webhook that never landed, a binding lost to
       * an old migration. That customer is paying and had NO cancellation
       * action and no explanation, which is indistinguishable from a product
       * that does not let you leave.
       *
       * It is reported rather than papered over: the surface says we cannot
       * find the subscription and sends them to support, and reconciliation
       * remains the thing that can repair the binding.
       */
      ...(canCancel &&
      !liveSubscription &&
      accessKind !== "FREE" &&
      accessKind !== "CREDIT"
        ? // A PAID tier with nothing live behind it is the reportable case:
          // the customer may be paying with nothing for us to stop. FREE has
          // no billing relationship, so the absence of a cancellation needs
          // no explanation — offering one would invent a problem.
          { cancellationUnavailableReason: "NO_SUBSCRIPTION_BOUND" as const }
        : {}),
      ...(!canCancel ? { cancellationUnavailableReason: "NOT_AUTHORIZED" as const } : {}),
      contactAccountManager: false,
    },
  };
}

/**
 * The ORGANIZATION projection.
 *
 * Deliberately different in kind: an Enterprise account is governed by a
 * CONTRACT, not by a checkout, so it offers no self-service actions at all and
 * its numbers come from the contract when the contract states them.
 */
/**
 * What an inactive agreement means, per state.
 *
 * Severity is honest about consequence: an agreement mid-activation is
 * WAITING and nothing is wrong with it, while a suspended or ended one is a
 * live commercial problem. Enterprise is invoiced by agreement, so no
 * `reassurance` about a card is ever appropriate here — the previous
 * implementation was right about that and it is kept.
 */
function contractStateNotice(
  contract: { status?: string | null } | null,
): {
  severity: "CRITICAL" | "WARNING";
  title: string;
  messages: string[];
  reassurance: null;
} {
  switch (contract?.status) {
    case "DRAFT":
      return {
        severity: "WARNING",
        title: "Agreement not yet in effect",
        messages: [
          "This organization's agreement is still being prepared. Your account manager can confirm when it takes effect.",
        ],
        reassurance: null,
      };
    case "PENDING_ACTIVATION":
      return {
        severity: "WARNING",
        title: "Activation in progress",
        messages: [
          "This organization's agreement is signed and waiting for activation to finish. Contracted allowances apply once it is active.",
        ],
        reassurance: null,
      };
    case "SUSPENDED":
      return {
        severity: "CRITICAL",
        title: "Agreement suspended",
        messages: [
          "This organization's agreement is suspended. Contracted allowances do not apply while it is, and your account manager can explain why and what is needed to resume it.",
        ],
        reassurance: null,
      };
    case "TERMINATED":
      return {
        severity: "CRITICAL",
        title: "Agreement ended",
        messages: [
          "This organization's agreement has ended. The terms below are the record of what it covered, not allowances that still apply. Your account manager can discuss a new agreement.",
        ],
        reassurance: null,
      };
    default:
      // No contract on file at all, or a status this build does not know.
      // Neither is something to guess about.
      return {
        severity: "CRITICAL",
        title: "Action required",
        messages: [
          "This organization's agreement is not currently active. Your account manager can confirm its status.",
        ],
        reassurance: null,
      };
  }
}

async function buildOrganizationProjection(input: {
  account: BillingAccountRef;
  currency: BillingCurrency;
  showAmounts: boolean;
}): Promise<BillingAccountProjection> {
  const { account } = input;
  const contract = await resolveEnterpriseContract(account.id);
  const limits = resolveEnterpriseContractLimits(contract);
  const workspaceIds = await organizationWorkspaceIds(account.id);

  // Org-wide seat occupancy, as the seat ceiling counts it: ACTIVE memberships
  // other than each workspace owner's. Counting the owner read "4 in use" against
  // 3 contracted seats on a workspace that had exactly filled them.
  const seatOwners = await prisma.team.findMany({
    where: { id: { in: workspaceIds } },
    select: { id: true, ownerUserId: true },
  });
  const seatsUsed = await prisma.teamMember.count({
    where: { OR: seatOwners.map(nonOwnerActiveMemberWhere) },
  });

  // WS-SCHED / PRO-W2C2-07 — the organisation figure is the SUM of each
  // workspace's CANONICAL storage figure (originals + reports + packages +
  // derived assets, Retention Archive excluded, first issuance excluded): the
  // number quota, add-ons and invoices read. Its own evidence-only aggregate
  // (archive included, artifacts omitted) told owners a second "used" number.
  let usedBytes = 0n;
  for (const workspaceId of workspaceIds) {
    // Through the one public commercial resolver (explicit WORKSPACE subject).
    const owner = seatOwners.find((w) => w.id === workspaceId)?.ownerUserId;
    if (!owner) continue;
    const { scope } = await resolveCommercialContext({ type: "WORKSPACE", teamId: workspaceId, requesterUserId: owner });
    usedBytes += (await getWorkspaceUsage(scope)).storageBytesUsed;
  }

  const baseBytes =
    limits.contractGovernsCapability && limits.storageBytes !== null
      ? limits.storageBytes
      : getPlanCapabilities("ENTERPRISE").includedStorageBytes;

  const contractActive = contract?.status === "ACTIVE";

  return {
    account,
    // WHICH inactive state, not merely that it is inactive.
    //
    // Every non-ACTIVE status collapsed into one sentence: "This
    // organization's agreement is not currently active. Your account manager
    // can confirm its status." An agreement waiting for its owner to finish
    // activation, one that has been suspended, and one that has ENDED are
    // three different situations with three different next steps, and an
    // administrator reading the same words for all of them learns nothing
    // about their own. The status is already on the row; this says it.
    actionRequired: contractActive ? null : contractStateNotice(contract),
    plan: {
      planKey: "ENTERPRISE",
      displayName: "Enterprise",
      model: "CONTRACT",
      // Governed by an agreement, not by a subscription or a catalogue price.
      accessKind: "CONTRACT" as const,
      lifecycle: contractActive ? "ACTIVE" : "ACTION_REQUIRED",
      // A contract has no self-service price and no checkout renewal date.
      // `endsAtUtc` is the contract's own term and is reported on the contract
      // summary, not disguised as a billing cycle.
      currentPeriodEndUtc: null,
      cancelAtPeriodEnd: false,
      billingOwnerMissing: account.billingOwnerMissing,
    },
    usage: {
      evidence:
        limits.contractGovernsCapability &&
        limits.evidenceRecordsPerMonth !== null
          ? {
              state: "MEASURED",
              used: await prisma.evidence.count({
                where: {
                  teamId: { in: workspaceIds },
                  createdAt: { gte: new Date(Date.now() - THIRTY_DAYS_MS) },
                  AND: [allowanceSlotEvidenceWhere()],
                },
              }),
              limit: limits.evidenceRecordsPerMonth,
              window: "ROLLING_30_DAYS",
            }
          : { state: "CONTRACT_MANAGED" },
      storage: storageMeterFrom({
        usedBytes,
        baseBytes,
        recurringAddonBytes: 0n,
        legacyAddonBytes: 0n,
        limitBytes: baseBytes,
      }),
      ai:
        limits.contractGovernsCapability && limits.aiOperationsPerMonth !== null
          ? {
              state: "MEASURED",
              // BILLING PRODUCTION CLOSURE (2026-08-27) — measured, not zero.
              // This read `used: 0` unconditionally, which is precisely the
              // fabricated zero the meter model exists to prevent: an
              // organization that had spent its entire contracted AI allowance
              // displayed "0 of 9,000". The sum is taken over the same
              // `EntitlementUsage` rows, key and period the AI gate decrements.
              used: Number(
                (
                  await prisma.entitlementUsage.aggregate({
                    where: {
                      teamId: { in: workspaceIds },
                      key: AI_USAGE_KEY,
                      periodStartUtc: startOfCurrentMonthUtc(),
                    },
                    _sum: { consumed: true },
                  })
                )._sum.consumed ?? 0n,
              ),
              limit: limits.aiOperationsPerMonth,
              window: "CALENDAR_MONTH",
            }
          : { state: "CONTRACT_MANAGED" },
    },
    collaboration: {
      seats: {
        used: seatsUsed,
        // NULL where the agreement is silent — never a substituted zero.
        limit: limits.seats ?? null,
        // Members re-audit CT-14 — open invitations across the Organization's
        // workspaces, from the workspace invitation authority (`team_invites`).
        pendingInvites: await prisma.teamInvite.count({
          where: {
            teamId: { in: workspaceIds },
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        }),
      },
    },
    ...(contract
      ? {
          contract: {
            status: contract.status,
            activationState: contract.activationState,
            effectiveAtUtc: iso(contract.effectiveAtUtc),
            endsAtUtc: iso(contract.endsAtUtc),
            seatCount: contract.seatCount,
            storageGb: contract.storageGb,
            region: contract.region,
            derivedFromLegacyFallback: contract.legacyDerived,
          },
        }
      : {}),
    actions: {
      // Enterprise contract changes route through the account manager, never
      // through Stripe or PayPal. Offering a checkout the product cannot honour
      // is worse than offering none.
      canStartCheckout: false,
      // Contract changes route through the account manager, so the one action
      // an Organization is offered says so rather than opening a chooser.
      planManagement: {
        label: "View agreement",
        mode: "VIEW_AGREEMENT" as const,
        // Readable by any Enterprise billing viewer: the agreement's terms are
        // what they came for, and CHANGING them is the account manager's,
        // which the drawer says.
        enabled: true,
      },
      cancellationUnavailableReason: "NOT_AUTHORIZED" as const,
      canBuyEvidenceCredits: false,
      canBuyStorageAddon: false,
      canRequestCancellation: false,
      contactAccountManager: true,
      manageLabel: null,
    },
  };
}

// =============================================================================
// Account-scoped payment history
// =============================================================================

export type BillingHistoryEntry = {
  id: string;
  occurredAtUtc: string;
  /** The older workspace this payment was for. Only ever one the payer owns. */
  legacyWorkspaceName?: string;
  /**
   * WHAT WAS BOUGHT. Never a provider payload.
   *
   * BILLING SURFACE CORRECTION (2026-08-29) — this was
   * `r.teamId ? "Workspace subscription" : "Personal account"`, which named
   * the PAYER rather than the purchase. Every personal row on the page — a
   * plan, an evidence credit, a storage add-on — read "Personal account", so
   * the history could not tell a customer what any line was for.
   *
   * It is now resolved from the durable rows that record the purchase itself:
   * the credit ledger entry, the storage add-on, or the subscription bound to
   * that provider reference. Where none of them claims it, the description
   * says only what is certain.
   */
  description: string;
  status: string;
  /** Present ONLY with BILLING_AMOUNT_VIEW. */
  amountCents?: number;
  currency?: string;
  /**
   * Provider-neutral label ("Card", "PayPal"). The provider's own id is NEVER
   * exposed.
   *
   * Outside the amount gate: which provider took a payment is not a monetary
   * figure, and a viewer who may see the history may see that a row is a PayPal
   * row. It is also what makes the row's available actions legible — a PayPal
   * row has no "Cancel payment" because PayPal has no such operation.
   */
  providerLabel?: string | null;
  /**
   * What the customer may do with THIS row, decided by the server from the
   * status, the provider's real capabilities and the viewer's own.
   */
  actions: PaymentRowActions;
};

/**
 * ONE account's payment history.
 *
 * Not "Invoices": PROOVRA has no `Invoice` model, issues no invoice numbers and
 * hosts no invoice PDFs, so calling this section Invoices would name a document
 * the product does not produce.
 *
 * The DTO is explicitly constructed. The previous overview returned raw Prisma
 * `Payment` rows — `userId` included, and whatever a future migration adds.
 */
export async function readBillingHistoryForAccount(input: {
  account: BillingAccountRef;
  limit?: number;
}): Promise<BillingHistoryEntry[]> {
  const showAmounts = input.account.capabilities.includes("BILLING_AMOUNT_VIEW");
  if (!input.account.capabilities.includes("BILLING_HISTORY_VIEW")) {
    return [];
  }

  const where = paymentWhereForAccount({
    account: input.account,
    organizationWorkspaceIds:
      input.account.type === "ORGANIZATION"
        ? await organizationWorkspaceIds(input.account.id)
        : undefined,
    legacyWorkspaceIds:
      input.account.type === "PERSONAL"
        ? await payerLegacyWorkspaceIds(input.account.id)
        : undefined,
  });

  const rows = await prisma.payment.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.min(100, Math.max(1, input.limit ?? 20)),
    select: {
      id: true,
      provider: true,
      providerPaymentId: true,
      amountCents: true,
      currency: true,
      status: true,
      createdAt: true,
      teamId: true,
    },
  });

  const describe = await buildPaymentDescriber(rows);
  // Read from the workspace at display time: the payment row is history and is
  // not rewritten. A workspace the payer no longer owns is not named.
  const legacyTeamIds = [...new Set(rows.map((r) => r.teamId).filter((id): id is string => id !== null))];
  const legacyNames =
    input.account.type === "PERSONAL" && legacyTeamIds.length > 0
      ? new Map(
          (
            await prisma.team.findMany({
              where: {
                id: { in: legacyTeamIds },
                ownerUserId: input.account.id,
                workspaceKind: prismaPkg.WorkspaceKind.OWNED,
              },
              select: { id: true, name: true },
            })
          ).map((team) => [team.id, team.name]),
        )
      : new Map<string, string>();
  const viewerMayCancel = input.account.capabilities.includes("BILLING_CANCEL");
  // Built ONCE for the page rather than per row. Constructing an adapter opens
  // nothing and reads no secret — the credential is read at call time — but a
  // hundred identical constructions per history read is still a hundred.
  const providers = defaultReconciliationProviders();

  return rows.map((r) => ({
    id: r.id,
    occurredAtUtc: r.createdAt.toISOString(),
    ...(r.teamId && legacyNames.has(r.teamId) ? { legacyWorkspaceName: legacyNames.get(r.teamId)! } : {}),
    description: describe(r),
    status: r.status,
    providerLabel: providerLabel(r.provider),
    actions: paymentRowActions({
      status: r.status,
      provider: r.provider,
      viewerMayCancel,
      providers,
    }),
    ...(showAmounts
      ? {
          amountCents: r.amountCents,
          currency: r.currency,
        }
      : {}),
  }));
}

/**
 * WHAT each payment bought, resolved from the durable rows that record it.
 *
 * BILLING SURFACE CORRECTION (2026-08-29). Three lookups, each keyed on the
 * SAME provider reference the payment stores, batched so a page of history
 * costs three queries rather than three per row:
 *
 *   1. an evidence-credit PURCHASE ledger entry  -> "Evidence credit"
 *   2. a storage add-on bound to that payment    -> "<label> storage add-on"
 *   3. a subscription bound to that reference    -> "<Plan> plan"
 *
 * Nothing is guessed from the amount. Two products can cost the same, and a
 * history that inferred the product from the price would eventually tell a
 * customer they bought something they did not.
 */
async function buildPaymentDescriber(
  rows: readonly {
    providerPaymentId: string;
    provider: prismaPkg.PaymentProvider;
    teamId: string | null;
  }[],
): Promise<
  (row: { providerPaymentId: string; teamId: string | null }) => string
> {
  const refs = [...new Set(rows.map((r) => r.providerPaymentId).filter(Boolean))];
  if (refs.length === 0) {
    return (row) => (row.teamId ? "Workspace subscription" : "Subscription payment");
  }

  const [creditPurchases, addons, subscriptions] = await Promise.all([
    prisma.evidenceCreditLedgerEntry.findMany({
      where: {
        entryType: prismaPkg.EvidenceCreditEntryType.PURCHASE,
        providerRef: { in: refs },
      },
      select: { providerRef: true, creditsDelta: true },
    }),
    prisma.workspaceStorageAddon.findMany({
      where: {
        OR: [
          { externalPaymentId: { in: refs } },
          { externalSubscriptionId: { in: refs } },
        ],
      },
      select: {
        externalPaymentId: true,
        externalSubscriptionId: true,
        addonKey: true,
        extraStorageBytes: true,
      },
    }),
    prisma.subscription.findMany({
      where: { providerSubId: { in: refs } },
      select: { providerSubId: true, plan: true },
    }),
  ]);

  const defs = listStorageAddonDefinitions();
  const byRef = new Map<string, string>();

  // Least specific first: a later, more specific match overwrites.
  for (const sub of subscriptions) {
    byRef.set(
      sub.providerSubId,
      `${getPlanCapabilities(sub.plan).displayName} plan`,
    );
  }
  for (const addon of addons) {
    const def = defs.find((d) => d.key === addon.addonKey);
    const label = def?.label ?? formatBytesHuman(addon.extraStorageBytes);
    for (const ref of [addon.externalPaymentId, addon.externalSubscriptionId]) {
      if (ref) byRef.set(ref, `${label} storage add-on`);
    }
  }
  for (const purchase of creditPurchases) {
    if (!purchase.providerRef) continue;
    const credits = Math.max(1, purchase.creditsDelta);
    byRef.set(
      purchase.providerRef,
      credits === 1 ? "Evidence credit" : `${credits} evidence credits`,
    );
  }

  return (row) =>
    byRef.get(row.providerPaymentId) ??
    (row.teamId ? "Workspace subscription" : "Subscription payment");
}
