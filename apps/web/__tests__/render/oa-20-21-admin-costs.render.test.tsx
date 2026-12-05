/**
 * OA-21 / OA-20 — /admin/costs, rendered over the REAL apiFetch and a stubbed
 * network (the failure's shape decides whether a Retry button exists at all).
 *
 *   OA-21  First read fails, the operator presses "Try again", the second read
 *          succeeds: the figures replace the failure panel. Before the fix the
 *          panel stayed until a full reload.
 *   OA-20  The page distinguishes estimates, measured usage and (absent)
 *          provider invoices; shows the AI assistant ledger; marks local
 *          execution as not a provider charge; shows an unpriced provider as
 *          "Unknown", never $0.00.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/costs",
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
import AdminCostsPage from "../../app/(app)/admin/costs/page";

function dashboard() {
  return {
    windowDays: 30,
    windowStartUtc: "2026-11-05T00:00:00.000Z",
    windowEndUtc: "2026-12-05T00:00:00.000Z",
    estimated: true,
    currency: "USD",
    totals: {
      estimatedCostUsd: 12.5,
      providerCount: 2,
      eventCount: 40,
      budgetsAtRisk: 0,
      aiAssistantCostUsd: 3.25,
      combinedCostUsd: 15.75,
      localExecutionRecordedUsd: 0.4,
      localExecutionOperationCount: 9,
      unpricedOperationCount: 4,
    },
    basis: {
      providerInvoices: { available: false, reason: "No provider invoice is imported into this system." },
      measuredUsage: { costUsd: 1.25, source: "AI assistant operations priced from reported usage." },
      estimates: { costUsd: 14.5, source: "Provider operations priced from unit counts." },
    },
    aiAssistant: {
      connected: true,
      operations: { total: 30, completed: 26, inFlight: 1, failed: 3 },
      measuredUsage: { operationCount: 20, costUsd: 1.25 },
      estimateOnly: { operationCount: 7, costUsd: 2 },
      totalCostUsd: 3.25,
      byFeature: [{ feature: "SUPPORT_CHAT", operations: 27, measuredOperations: 20, costUsd: 3.25 }],
      note: "AI assistant operations are metered in their own ledger; no operation is in both.",
    },
    perProvider: [
      { provider: "DEEPGRAM_TRANSCRIPT", execution: "PROVIDER", costUsdMicros: 12_500_000, costUsd: 12.5, units: 10, operationCount: 20, unpricedOperationCount: 0 },
      { provider: "AZURE_DOCUMENT_INTELLIGENCE", execution: "PROVIDER", costUsdMicros: null, costUsd: null, units: 8, operationCount: 4, unpricedOperationCount: 4 },
      { provider: "LOCAL_DOCUMENT_SUMMARY", execution: "LOCAL", costUsdMicros: 400_000, costUsd: 0.4, units: 900, operationCount: 9, unpricedOperationCount: 0 },
    ],
    topOperations: [
      { provider: "DEEPGRAM_TRANSCRIPT", operation: "TRANSCRIBE_AUDIO", execution: "PROVIDER", costUsdMicros: 12_500_000, costUsd: 12.5, units: 10, count: 20, unpricedCount: 0 },
      { provider: "AZURE_DOCUMENT_INTELLIGENCE", operation: "OCR_DOCUMENT", execution: "PROVIDER", costUsdMicros: null, costUsd: null, units: 8, count: 4, unpricedCount: 4 },
      { provider: "LOCAL_DOCUMENT_SUMMARY", operation: "SUMMARISE_DOCUMENT", execution: "LOCAL", costUsdMicros: 400_000, costUsd: 0.4, units: 900, count: 9, unpricedCount: 0 },
    ],
    budgets: [],
    semanticSpend: { currency: "EUR", note: "EUR", eurSpent: 0, chunksEmbedded: 0, tokensConsumed: 0, dayCount: 0, connected: false },
    entitlements: [],
    entitlementsCap: 200,
    notConnectedCategories: [],
  };
}

const fetchMock = vi.fn();
let replies: Array<() => Response>;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  replies = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    if (!String(url).includes("/v1/admin/costs")) return json(200, {});
    const next = replies.shift();
    if (!next) throw new Error("unexpected extra /v1/admin/costs read");
    return next();
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const costReads = () => fetchMock.mock.calls.filter(([u]) => String(u).includes("/v1/admin/costs")).length;

function mount() {
  render(
    <ToastProvider>
      <AdminCostsPage />
    </ToastProvider>,
  );
}

describe("OA-21 — Retry recovers", () => {
  it("a failed first read, then a successful retry, shows the figures and drops the failure", async () => {
    replies = [
      () => json(503, { error: { code: "SERVICE_UNAVAILABLE", message: "temporarily unavailable" } }),
      () => json(200, dashboard()),
    ];
    mount();
    const failure = await waitFor(() => {
      const el = document.querySelector("[data-admin-read-failure]");
      if (!el) throw new Error("no failure panel yet");
      return el as HTMLElement;
    });
    expect(screen.queryByTestId("admin-costs")).toBeNull();
    const retry = failure.querySelector("[data-admin-read-retry]") as HTMLButtonElement | null;
    expect(retry, "a 503 is retryable: the panel offers a retry").not.toBeNull();

    fireEvent.click(retry!);

    await screen.findByTestId("admin-costs");
    expect(costReads()).toBe(2);
    // The failure panel is gone — the data is not hidden behind it.
    expect(document.querySelector("[data-admin-read-failure]")).toBeNull();
    expect(screen.getByText("Provider estimate")).toBeTruthy();
  });

  it("a retry that fails again keeps the failure, and a later success still recovers", async () => {
    replies = [
      () => json(503, { error: { code: "SERVICE_UNAVAILABLE", message: "x" } }),
      () => json(503, { error: { code: "SERVICE_UNAVAILABLE", message: "x" } }),
      () => json(200, dashboard()),
    ];
    mount();
    const first = await waitFor(() => {
      const el = document.querySelector("[data-admin-read-retry]");
      if (!el) throw new Error("no retry yet");
      return el as HTMLButtonElement;
    });
    fireEvent.click(first);
    await waitFor(() => expect(costReads()).toBe(2));
    const second = await waitFor(() => {
      const el = document.querySelector("[data-admin-read-retry]");
      if (!el) throw new Error("failure panel must remain after a second failure");
      return el as HTMLButtonElement;
    });
    expect(screen.queryByTestId("admin-costs")).toBeNull();
    fireEvent.click(second);
    await screen.findByTestId("admin-costs");
    expect(document.querySelector("[data-admin-read-failure]")).toBeNull();
  });
});

describe("OA-20 — what the figures are", () => {
  beforeEach(() => {
    replies = [() => json(200, dashboard())];
  });

  it("separates estimates, measured usage and absent provider invoices", async () => {
    mount();
    const basis = await screen.findByTestId("admin-costs-basis");
    expect(basis.querySelector('[data-cost-basis="ESTIMATE"]')?.textContent).toMatch(/\$14\.50/);
    expect(basis.querySelector('[data-cost-basis="MEASURED"]')?.textContent).toMatch(/\$1\.25/);
    expect(basis.querySelector('[data-cost-basis="MEASURED"]')?.textContent).toMatch(/still\s+not an invoice/);
    const invoice = basis.querySelector('[data-cost-basis="INVOICE"]')!;
    expect(invoice.textContent).toMatch(/Not available/);
    expect(invoice.textContent).toMatch(/No provider invoice is imported/);
    expect(invoice.textContent).not.toMatch(/\$/);
  });

  it("shows the AI assistant ledger and a combined figure that names both ledgers", async () => {
    mount();
    const ai = await screen.findByTestId("admin-costs-ai");
    expect(ai.textContent).toMatch(/Measured usage/);
    expect(ai.textContent).toMatch(/\$1\.25/);
    expect(ai.textContent).toMatch(/Estimate only/);
    expect(ai.textContent).toMatch(/\$2\.00/);
    expect(within(ai).getByRole("table", { name: "AI assistant cost by feature" }).textContent).toMatch(/20 of 27/);
    const page = screen.getByTestId("admin-costs");
    expect(page.textContent).toMatch(/Combined estimate/);
    expect(page.textContent).toMatch(/\$15\.75/);
    expect(page.textContent).toMatch(/Two separate ledgers; no operation is in both/);
    // The provider tile no longer claims to be the total.
    expect(page.textContent).not.toMatch(/Total estimated spend/);
    expect(page.textContent).toMatch(/4 operations with no price on record are not in this figure/);
  });

  it("local execution reads as no charge; an unpriced provider reads as unknown, never $0.00", async () => {
    mount();
    const table = await screen.findByRole("table", { name: "Per-provider estimated cost" });
    const local = table.querySelector('[data-cost-cell="LOCAL"]')!;
    expect(local.textContent).toMatch(/No charge/);
    expect(local.textContent).toMatch(/\$0\.40 recorded, not incurred/);
    expect(table.querySelector('[data-cost-execution="LOCAL"]')?.textContent).toMatch(/Local — not a provider charge/);
    const unknown = table.querySelector('[data-cost-cell="UNKNOWN"]')!;
    expect(unknown.textContent).toBe("Unknown — no price on record");
    expect(unknown.closest("tr")?.textContent).not.toMatch(/\$0\.00/);
    expect(table.querySelectorAll('[data-cost-cell="ESTIMATE"]').length).toBe(1);
    // Found in the browser: the top-operations table printed "$0.00" for the
    // unpriced operation and "$0.40" as the local one's estimated cost.
    const ops = screen.getByRole("table", { name: "Top operations by estimated cost" });
    expect(ops.querySelector('[data-op-cost-cell="UNKNOWN"]')?.textContent).toBe("Unknown — no price on record");
    expect(ops.querySelector('[data-op-cost-cell="LOCAL"]')?.textContent).toBe("No charge ($0.40 recorded, not incurred)");
    expect(ops.querySelectorAll('[data-op-cost-cell="ESTIMATE"]').length).toBe(1);
    expect(ops.textContent).not.toContain("$0.00");
    expect(screen.getByTestId("admin-costs-local-note").textContent).toMatch(
      /9 operations ran locally[\s\S]*not in any total above[\s\S]*\$0\.40 was recorded against them and is not counted as spend/,
    );
  });
});
