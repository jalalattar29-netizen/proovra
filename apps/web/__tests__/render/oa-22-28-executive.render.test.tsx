/**
 * OA-22 (platform /admin/executive) and OA-28 (tenant /executive), rendered.
 *
 *   OA-22  Every currency is on the page in its own denomination, with no
 *          cross-currency total; "this month" is labelled month to date and
 *          "last month" a full month.
 *   OA-28  A trend's colour follows the metric's meaning: a rising failure
 *          rate is BAD, a falling one GOOD, a rising cost NEUTRAL unless a
 *          budget is breached; the meaning is in words too. A failed read is
 *          an alert with a retry — never "Loading…" forever.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/executive",
  useParams: () => ({}),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

import { ToastProvider } from "../../components/ui";
import AdminExecutivePage from "../../app/(app)/admin/executive/page";
import ExecutiveDashboardPage from "../../app/(app)/executive/page";
import { describeComparisonWindows, revenueRowsByCurrency } from "../../lib/admin/executivePeriods";
import {
  EXECUTIVE_TREND_MEANING,
  trendTone,
  trendToneLabel,
} from "../../lib/executive/trendTone";

const fetchMock = vi.fn();
let handler: (url: string) => Response | Promise<Response>;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => handler(String(url)));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// OA-22 — platform executive
// ---------------------------------------------------------------------------

function adminPayload() {
  const nm = (why: string) => ({ value: null, notMeasured: why });
  const money = (currency: string, amountCents: number, payments: number) => ({ currency, amountCents, payments });
  return {
    generatedAtUtc: "2026-12-05T09:30:00.000Z",
    periods: {
      timezone: "UTC",
      thisMonth: { startUtc: "2026-12-01T00:00:00.000Z", endUtc: "2026-12-05T09:30:00.000Z", complete: false, daysElapsed: 5, daysInMonth: 31 },
      lastMonth: { startUtc: "2026-11-01T00:00:00.000Z", endUtc: "2026-12-01T00:00:00.000Z", complete: true, daysInMonth: 30 },
    },
    revenue: {
      allTimeByCurrency: [money("EUR", 500_000, 40), money("USD", 120_000, 9)],
      thisMonthByCurrency: [money("EUR", 10_000, 2)],
      lastMonthByCurrency: [money("EUR", 90_000, 8), money("USD", 30_000, 3), money("GBP", 7_000, 1)],
      successfulPaymentsAllTime: 49,
      growthRatePct: nm("no baseline"),
    },
    mrrCents: nm("no amount column"),
    arrCents: nm("follows MRR"),
    renewalRiskCents: nm("no model"),
    customers: { activeCustomers: 9, activeBillingWorkspaces: 7, enterpriseContracts: 2 },
    leads: { demoRequestsByStatus: {}, demoRequestsTotal: 0, contactSalesByStatus: {}, contactSalesTotal: 0 },
    usage: {
      evidence: { thisMonth: 40, lastMonth: 310 },
      reports: { thisMonth: 4, lastMonth: 20 },
      packages: { thisMonth: 1, lastMonth: 6 },
    },
    topCustomers: [],
    atRisk: { rule: "rule", items: [], limit: 25 },
    failedOperations: { evidenceHashMismatch: 0, evidenceVerificationFailed: 0, reportGenerationFailures: nm("x") },
  };
}

describe("OA-22 — /admin/executive", () => {
  it("lists every currency in its own denomination and never adds them", async () => {
    handler = () => json(200, adminPayload());
    render(
      <ToastProvider>
        <AdminExecutivePage />
      </ToastProvider>,
    );
    const table = await screen.findByRole("table", { name: "Gross revenue by currency" });
    const rows = within(table).getAllByRole("row").slice(1);
    // EUR and USD from all-time, plus GBP that only last month has.
    expect(rows.map((r) => r.querySelector("td")?.textContent)).toEqual(["EUR", "USD", "GBP"]);
    const usd = rows[1].textContent ?? "";
    expect(usd).toContain("$1,200"); // all time, in USD
    expect(usd).toContain("$300"); // last full month
    // No row and no tile carries the EUR+USD sum (5,000 + 1,200 = 6,200).
    expect(screen.getByTestId("admin-executive").textContent).not.toMatch(/6,200/);
    // The headline tile says it is one currency of several.
    expect(screen.getByTestId("admin-executive-revenue-all-time").textContent).toMatch(
      /across 2 currencies — this tile is EUR only; every currency is listed below/,
    );
  });

  it("labels month to date against a full last month, with the day counts", async () => {
    handler = () => json(200, adminPayload());
    render(
      <ToastProvider>
        <AdminExecutivePage />
      </ToastProvider>,
    );
    const note = await screen.findByTestId("admin-executive-period-note");
    expect(note.textContent).toMatch(/month to date: 5 of 31 days so far \(UTC\)/);
    expect(note.textContent).toMatch(/complete previous month, all 30 days/);
    expect(note.textContent).toMatch(/not like-for-like/);
    const mom = screen.getByTestId("admin-executive-revenue-mom").textContent ?? "";
    expect(mom).toMatch(/Gross revenue \(month to date, EUR\)/);
    expect(mom).toMatch(/last month \(full month\) · not like-for-like/);
    const evidence = screen.getByTestId("admin-executive-usage-evidence").textContent ?? "";
    expect(evidence).toMatch(/40 this month to date · 310 last month \(full month\)/);
    expect(screen.getByTestId("admin-executive").textContent).toMatch(/Usage — month to date vs last full month/);
    expect(screen.getByTestId("admin-executive").textContent).not.toMatch(/Usage \(this month vs last month\)/);
  });

  it("pure helpers: one row per currency across periods; a default sentence without period data", () => {
    const rows = revenueRowsByCurrency(adminPayload().revenue);
    expect(rows).toEqual([
      { currency: "EUR", allTimeCents: 500_000, allTimePayments: 40, thisMonthCents: 10_000, lastMonthCents: 90_000 },
      { currency: "USD", allTimeCents: 120_000, allTimePayments: 9, thisMonthCents: 0, lastMonthCents: 30_000 },
      { currency: "GBP", allTimeCents: 0, allTimePayments: 0, thisMonthCents: 0, lastMonthCents: 7_000 },
    ]);
    expect(describeComparisonWindows(undefined)).toMatch(/not like-for-like/);
  });
});

// ---------------------------------------------------------------------------
// OA-28 — tenant executive
// ---------------------------------------------------------------------------

const metric = (current: number, previous: number) => {
  const delta = current - previous;
  return {
    current,
    previous,
    delta,
    deltaPct: previous === 0 ? 0 : (delta / previous) * 100,
    direction: delta > 0 ? "UP" : delta < 0 ? "DOWN" : "STABLE",
  };
};

function trends(over: { budgetBreaches?: [number, number] } = {}) {
  const up = metric(10, 5);
  const [bc, bp] = over.budgetBreaches ?? [0, 0];
  return {
    generatedAtUtc: "2026-12-05T09:30:00.000Z",
    range: "7d",
    windowStartUtc: "2026-11-28T09:30:00.000Z",
    windowEndUtc: "2026-12-05T09:30:00.000Z",
    previousWindowStartUtc: "2026-11-21T09:30:00.000Z",
    previousWindowEndUtc: "2026-11-28T09:30:00.000Z",
    capture: { captures: up, captureSuccessRatePct: metric(90, 99), mobileSignedRatio: up, mobileAppSealedCount: up },
    review: { reviewed: up, approvalRatePct: up, qcAccuracyPct: up, averageReviewDurationMs: up },
    evidence: { totalEvidence: up, storageBytes: up },
    verification: { verifications: up, publicVerifyViews: up, successRatePct: up },
    ai: { providerCalls: up, estimatedCostUsd: up, corrections: up, averageProviderConfidence: null },
    sla: { jobFailureRatePct: metric(12, 3), providerAvailabilityPct: metric(99, 99) },
    cost: { totalCostUsd: up, blockedCalls: metric(2, 9), budgetBreaches: metric(bc, bp) },
    corrections: { created: up, accepted: up, reverted: up, superseded: up },
    limitations: [],
  };
}

const tile = (label: string) =>
  document.querySelector(`[data-executive-trend-tile="${label}"]`) as HTMLElement;

function mountTenant() {
  render(<ExecutiveDashboardPage />);
}

describe("OA-28 — /executive trend tones", () => {
  it("colours by meaning: rising failure is bad, falling refusals good, rising cost and volume neutral", async () => {
    handler = (url) =>
      url.includes("/v1/executive/trends") ? json(200, { trends: trends() }) : json(200, { metrics: null });
    mountTenant();
    await waitFor(() => expect(tile("Job failure rate %")).not.toBeNull());

    // Rising failure rate: UP, and BAD — it used to be green.
    expect(tile("Job failure rate %").getAttribute("data-trend-direction")).toBe("UP");
    expect(tile("Job failure rate %").getAttribute("data-trend-tone")).toBe("BAD");
    expect(tile("Job failure rate %").textContent).toMatch(/Up — worsening/);
    // A falling success rate is bad; falling blocked calls are good.
    expect(tile("Capture success rate %").getAttribute("data-trend-tone")).toBe("BAD");
    expect(tile("Blocked calls").getAttribute("data-trend-direction")).toBe("DOWN");
    expect(tile("Blocked calls").getAttribute("data-trend-tone")).toBe("GOOD");
    expect(tile("Blocked calls").textContent).toMatch(/Down — improving/);
    // Slower review is worse.
    expect(tile("Avg review duration ms").getAttribute("data-trend-tone")).toBe("BAD");
    // Rising accuracy is good.
    expect(tile("QC accuracy %").getAttribute("data-trend-tone")).toBe("GOOD");
    // Cost and volumes: neutral, and said so.
    for (const label of ["Total cost USD", "Estimated cost USD", "Captures", "Storage bytes", "Provider calls"]) {
      expect(tile(label).getAttribute("data-trend-tone"), label).toBe("NEUTRAL");
      expect(tile(label).textContent, label).toMatch(/Up — neither good nor bad by itself/);
    }
    // No change has no tone; an unmeasured metric is still "Not measured".
    expect(tile("Provider availability %").getAttribute("data-trend-tone")).toBe("NEUTRAL");
    expect(tile("Provider availability %").textContent).toMatch(/No change/);
    expect(tile("Avg provider confidence").getAttribute("data-trend-not-measured")).toBe("true");
  });

  it("a rising cost is bad when the budget is breached in the window", async () => {
    handler = (url) =>
      url.includes("/v1/executive/trends")
        ? json(200, { trends: trends({ budgetBreaches: [3, 0] }) })
        : json(200, { metrics: null });
    mountTenant();
    await waitFor(() => expect(tile("Total cost USD")).not.toBeNull());
    expect(tile("Total cost USD").getAttribute("data-trend-tone")).toBe("BAD");
    expect(tile("Estimated cost USD").getAttribute("data-trend-tone")).toBe("BAD");
    expect(tile("Budget breaches").getAttribute("data-trend-tone")).toBe("BAD");
    // Budget context does not leak into non-cost tiles.
    expect(tile("Captures").getAttribute("data-trend-tone")).toBe("NEUTRAL");
  });

  it("every trend tile on the page has a declared meaning", async () => {
    handler = (url) =>
      url.includes("/v1/executive/trends") ? json(200, { trends: trends() }) : json(200, { metrics: null });
    mountTenant();
    await waitFor(() => expect(tile("Captures")).not.toBeNull());
    const labels = Array.from(document.querySelectorAll("[data-executive-trend-tile]")).map(
      (el) => el.getAttribute("data-executive-trend-tile") as string,
    );
    expect(labels.length).toBeGreaterThanOrEqual(26);
    for (const label of labels) expect(Object.keys(EXECUTIVE_TREND_MEANING), label).toContain(label);
  });

  it("pure rule", () => {
    expect(trendTone({ label: "Job failure rate %", direction: "UP" })).toBe("BAD");
    expect(trendTone({ label: "Job failure rate %", direction: "DOWN" })).toBe("GOOD");
    expect(trendTone({ label: "Budget breaches", direction: "UP" })).toBe("BAD");
    expect(trendTone({ label: "Total cost USD", direction: "UP" })).toBe("NEUTRAL");
    expect(trendTone({ label: "Total cost USD", direction: "UP", budgetBreached: true })).toBe("BAD");
    expect(trendTone({ label: "Total cost USD", direction: "DOWN", budgetBreached: true })).toBe("NEUTRAL");
    expect(trendTone({ label: "Captures", direction: "UP", budgetBreached: true })).toBe("NEUTRAL");
    expect(trendTone({ label: "A tile nobody classified", direction: "UP" })).toBe("NEUTRAL");
    expect(trendTone({ label: "Success rate %", direction: "STABLE" })).toBe("NEUTRAL");
    expect(trendToneLabel("NEUTRAL", "STABLE")).toBe("No change");
  });
});

describe("OA-28 — /executive failure and retry", () => {
  it("a failed trends read is an alert with a retry, not an endless Loading", async () => {
    let trendsReads = 0;
    handler = (url) => {
      if (!url.includes("/v1/executive/trends")) return json(200, { metrics: null });
      trendsReads += 1;
      return trendsReads === 1
        ? json(503, { error: { code: "SERVICE_UNAVAILABLE", message: "down" } })
        : json(200, { trends: trends() });
    };
    mountTenant();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Executive trends could not be loaded/);
    expect(alert.textContent).toMatch(/this is not an\s+empty dashboard/);
    expect(document.body.textContent).not.toMatch(/Loading executive trends/);
    expect(document.querySelector("[data-executive-trend-tile]")).toBeNull();

    const retry = within(alert).getByRole("button", { name: "Try again" });
    await act(async () => {
      fireEvent.click(retry);
    });
    await waitFor(() => expect(tile("Captures")).not.toBeNull());
    expect(trendsReads).toBe(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a network failure (no response at all) is the same actionable state", async () => {
    handler = (url) => {
      if (url.includes("/v1/executive/trends")) throw new TypeError("Failed to fetch");
      return json(200, { metrics: null });
    };
    mountTenant();
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Loading executive trends/);
  });

  it("an answer with no trend data says so and offers a retry", async () => {
    handler = () => json(200, {});
    mountTenant();
    await waitFor(() =>
      expect(document.querySelector('[data-executive-trends-state="empty"]')).not.toBeNull(),
    );
    expect(document.body.textContent).toMatch(/answered without trend data for this range/);
    expect(document.querySelector("[data-executive-trends-retry]")).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/Loading executive trends/);
  });

  it("a failed snapshot read is said, and does not hide the trends", async () => {
    handler = (url) =>
      url.includes("/v1/executive/trends")
        ? json(200, { trends: trends() })
        : json(503, { error: { code: "SERVICE_UNAVAILABLE", message: "down" } });
    mountTenant();
    await waitFor(() => expect(tile("Captures")).not.toBeNull());
    expect(document.querySelector("[data-executive-snapshot-failed]")?.textContent).toMatch(
      /current snapshot could not be loaded/,
    );
  });
});
