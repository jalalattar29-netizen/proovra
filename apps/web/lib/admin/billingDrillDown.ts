/** OA-18 — the provider statuses a drill-down may name; anything else is ignored. */
const SUBSCRIPTION_STATUSES = ["ACTIVE", "TRIALING", "PAST_DUE", "CANCELED"] as const;

/**
 * OA-18 — the drill-down the URL describes, as the API query that reads the
 * SAME population. Pure, so the mapping is testable without a browser.
 *
 *   ?subscriptionStatus=PAST_DUE          → list the PAST_DUE subscriptions
 *   ?paymentStatus=FAILED&paymentWindowDays=30 → failed payments, last 30 days
 */
export function billingDetailQuery(params: {
  subscriptionStatus: string | null;
  paymentStatus: string | null;
  paymentWindowDays: string | null;
}): { subscriptionStatus: string | null; failedPaymentsWindowDays: number | null; query: string } {
  const rawStatus = (params.subscriptionStatus ?? "").toUpperCase();
  const subscriptionStatus = (SUBSCRIPTION_STATUSES as readonly string[]).includes(rawStatus)
    ? rawStatus
    : null;
  const rawDays = params.paymentWindowDays === null ? Number.NaN : Number(params.paymentWindowDays);
  const failedPaymentsWindowDays =
    params.paymentStatus === "FAILED" && Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= 365
      ? rawDays
      : null;
  const qs = new URLSearchParams();
  if (subscriptionStatus) qs.set("subscriptionStatus", subscriptionStatus);
  if (failedPaymentsWindowDays !== null) qs.set("failedPaymentsWindowDays", String(failedPaymentsWindowDays));
  const query = qs.toString();
  return { subscriptionStatus, failedPaymentsWindowDays, query: query ? `?${query}` : "" };
}
