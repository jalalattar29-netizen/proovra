/**
 * OA-22 — pure helpers for the platform Executive Dashboard: what the two
 * month windows are, and one revenue row per currency. In lib (not in the page
 * file) so they can be tested and because a Next page may export only its
 * component.
 */

export type CurrencyTotal = { currency: string; amountCents: number; payments: number };

/** OA-22 — the two windows, as the API states them. Absent on an older API. */
export type ExecutivePeriods = {
  timezone: string;
  thisMonth: { startUtc: string; endUtc: string; complete: false; daysElapsed: number; daysInMonth: number };
  lastMonth: { startUtc: string; endUtc: string; complete: true; daysInMonth: number };
};

/** "1–5 Dec (5 of 31 days)" against "all 30 days of the month before", in words. */
export function describeComparisonWindows(periods: ExecutivePeriods | undefined): string {
  if (!periods) {
    return "This month is the calendar month so far; last month is the complete previous month. The two are not like-for-like.";
  }
  const t = periods.thisMonth;
  const l = periods.lastMonth;
  return `This month is month to date: ${t.daysElapsed} of ${t.daysInMonth} days so far (${periods.timezone}). Last month is the complete previous month, all ${l.daysInMonth} days. The two are not like-for-like — a lower figure this month is not, by itself, a decline.`;
}

/** Every currency that appears in any period, largest all-time first. */
export function revenueRowsByCurrency(revenue: {
  allTimeByCurrency: CurrencyTotal[];
  thisMonthByCurrency: CurrencyTotal[];
  lastMonthByCurrency: CurrencyTotal[];
}): Array<{
  currency: string;
  allTimeCents: number;
  allTimePayments: number;
  thisMonthCents: number;
  lastMonthCents: number;
}> {
  const find = (rows: CurrencyTotal[], c: string) => rows.find((r) => r.currency === c);
  const order: string[] = [];
  for (const rows of [revenue.allTimeByCurrency, revenue.thisMonthByCurrency, revenue.lastMonthByCurrency]) {
    for (const r of rows ?? []) if (!order.includes(r.currency)) order.push(r.currency);
  }
  return order.map((currency) => ({
    currency,
    allTimeCents: find(revenue.allTimeByCurrency ?? [], currency)?.amountCents ?? 0,
    allTimePayments: find(revenue.allTimeByCurrency ?? [], currency)?.payments ?? 0,
    thisMonthCents: find(revenue.thisMonthByCurrency ?? [], currency)?.amountCents ?? 0,
    lastMonthCents: find(revenue.lastMonthByCurrency ?? [], currency)?.amountCents ?? 0,
  }));
}
