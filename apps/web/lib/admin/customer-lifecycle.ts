/**
 * OA-40 (owner decision 2E) — suspending or resuming a customer: the reason
 * categories the operator chooses from, the request the API accepts, and the
 * sentence that reports what happened to the customer's notice.
 *
 * `reason` is the operator's own account and is recorded in the PLATFORM audit
 * trail only. `reasonCategory` is the customer-safe category: the customer's
 * own audit trail and the notice to its owners and administrators carry that
 * and nothing else.
 */
export const CUSTOMER_LIFECYCLE_REASON_CATEGORIES = [
  { value: "BILLING", label: "Billing" },
  { value: "CONTRACT", label: "Contract" },
  { value: "SECURITY", label: "Security review" },
  { value: "POLICY", label: "Policy" },
  { value: "CUSTOMER_REQUEST", label: "Customer request" },
  { value: "OTHER", label: "Other" },
] as const;

export type CustomerLifecycleReasonCategory = (typeof CUSTOMER_LIFECYCLE_REASON_CATEGORIES)[number]["value"];

export const CUSTOMER_LIFECYCLE_REASON_MIN = 10;

/** Null when the reason and category can be sent; otherwise what is missing. */
export function customerLifecycleReasonProblem(reason: string, category: string): string | null {
  if (reason.trim().length < CUSTOMER_LIFECYCLE_REASON_MIN) {
    return `Give a reason of at least ${CUSTOMER_LIFECYCLE_REASON_MIN} characters. It is recorded in the platform audit trail.`;
  }
  if (!CUSTOMER_LIFECYCLE_REASON_CATEGORIES.some((c) => c.value === category)) {
    return "Choose a reason category. The customer is told the category, never your note.";
  }
  return null;
}

export type CustomerNotificationOutcome = {
  state: "sent" | "queued" | "partial" | "failed" | "skipped" | "no_recipients";
  recipients: number;
  sent: number;
  queued: number;
  failed: number;
};

export function readCustomerNotification(response: unknown): CustomerNotificationOutcome | null {
  const n = (response as { customerNotification?: Partial<CustomerNotificationOutcome> } | null)?.customerNotification;
  if (!n || typeof n.state !== "string") return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    state: n.state as CustomerNotificationOutcome["state"],
    recipients: num(n.recipients),
    sent: num(n.sent),
    queued: num(n.queued),
    failed: num(n.failed),
  };
}

/**
 * What became of the notice, said as it is. The administrative change has
 * already been committed whatever this says; "sent" is the mail provider
 * accepting it, not proof of delivery. `failed` is true when the operator
 * should follow up with the customer themselves.
 */
export function customerNotificationSentence(outcome: CustomerNotificationOutcome | null): {
  text: string;
  failed: boolean;
} {
  if (!outcome) return { text: "The customer notice's outcome was not reported.", failed: false };
  const people = (n: number) => `${n} owner${n === 1 ? "" : "s"} or administrator${n === 1 ? "" : "s"}`;
  switch (outcome.state) {
    case "sent":
      return { text: `Customer notice sent to ${people(outcome.sent)}.`, failed: false };
    case "queued":
      return {
        text: `Customer notice queued for ${people(outcome.queued)}; it has not been accepted by the mail provider yet.`,
        failed: false,
      };
    case "partial":
      return {
        text: `Customer notice: ${outcome.sent} sent, ${outcome.queued} queued, ${outcome.failed} could not be sent. The change stands; contact the customer about the ones that failed.`,
        failed: true,
      };
    case "failed":
      return {
        text: "The customer notice could not be sent. The change stands; contact the customer directly.",
        failed: true,
      };
    case "skipped":
      return {
        text: "No customer notice was sent: notifications are switched off in this deployment, or the recipients have no address. Contact the customer directly.",
        failed: true,
      };
    case "no_recipients":
      return {
        text: "No customer notice was sent: the organization has no active owner or administrator to notify.",
        failed: true,
      };
    default:
      return { text: "The customer notice's outcome was not reported.", failed: false };
  }
}
