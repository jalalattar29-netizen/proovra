/**
 * OA-18 / OA-19 — /admin/billing, rendered.
 *
 *   OA-19  The review queue the API has always returned is on the page, with
 *          its scope, exact totals and a link to each payer. A queue that
 *          could not be read is "not measured", never empty.
 *   OA-18  The URL's filter and window are sent to the API, and the page shows
 *          the list behind the count with "N of total": a subscription-status
 *          link gets a list, the 30-day failed-payments link gets a 30-day
 *          list that says so.
 *   MRR/ARR stay "Not measured".
 */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";

const calls: string[] = [];
let reply: (path: string) => unknown = () => ({});
let search = "";

vi.mock("../../lib/api", () => ({
  apiFetch: async (path: string) => {
    calls.push(path);
    return reply(path);
  },
  readApiToken: () => null,
  apiBaseUrl: () => "https://api.test.invalid",
  setApiToken: () => {},
  ApiError: class ApiError extends Error {},
}));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/admin/billing",
  useParams: () => ({}),
}));

import { ToastProvider } from "../../components/ui";
import AdminBillingPage from "../../app/(app)/admin/billing/page";
import { billingDetailQuery } from "../../lib/admin/billingDrillDown";

const subject = {
  userId: "user-1",
  userEmail: "payer@example.test",
  workspaceId: null,
  workspaceName: null,
  customerId: null,
  customerName: null,
  billingOwnerUserId: null,
  billingOwnerEmail: null,
};
const sub = (id: string, status: string) => ({
  ...subject,
  id,
  provider: "STRIPE",
  plan: "PRO",
  status,
  cancelAtPeriodEnd: false,
  currentPeriodEnd: "2026-12-20T00:00:00.000Z",
  canceledAtUtc: null,
  providerStateAtUtc: null,
  providerSubRefMasked: "sub_…1234",
});

function payload(over: Record<string, unknown> = {}) {
  return {
    generatedAtUtc: "2026-12-05T10:00:00.000Z",
    subscriptions: {
      byStatus: [
        { status: "ACTIVE", count: 40 },
        { status: "PAST_DUE", count: 312 },
      ],
      pendingCancellation: 0,
    },
    revenueByCurrency: [],
    attention: {
      limit: 50,
      pendingCancellation: [],
      pastDue: [sub("pd-1", "PAST_DUE")],
      renewalWindow: [],
      failedPayments: [
        { ...subject, id: "pay-1", provider: "STRIPE", amountCents: 1900, currency: "EUR", status: "FAILED", createdAt: "2026-12-01T00:00:00.000Z" },
      ],
      failedPaymentsWindow: { days: null, sinceUtc: null },
      totals: { pendingCancellation: 0, pastDue: 312, renewalWindow: 0, failedPayments: 77 },
    },
    storageAddons: { activeCount: 0, mrrByCurrency: [], orphanedCount: 0, rows: [], truncated: false },
    webhooks: {
      stripe: { total: 0, failed: 0, lastReceivedAt: null },
      paypal: { total: 0, failed: 0, lastReceivedAt: null },
    },
    reconciliation: {
      runHistory: { state: "NOT_MEASURED", value: null, reason: "x" },
      providerAgreement: {
        subscriptionsWithProviderState: 0,
        subscriptionsNeverConfirmed: 0,
        oldestConfirmationAtUtc: null,
        note: "note",
      },
    },
    reviewQueue: {
      state: "VALUE",
      value: {
        open: 7,
        byReason: [
          { reason: "AMOUNT_MISMATCH", count: 5 },
          { reason: "PARTIAL_REFUND", count: 2 },
        ],
        refundReviewOpen: 2,
        oldestOpenAtUtc: "2026-11-01T00:00:00.000Z",
        rows: [
          {
            id: "rev-1",
            userId: "user-9",
            userEmail: "reviewed@example.test",
            provider: "PAYPAL",
            product: "EVIDENCE_CREDIT",
            reason: "PARTIAL_REFUND",
            providerAction: "CANCELED_AT_PROVIDER",
            refundReviewRequired: true,
            createdAtUtc: "2026-11-01T00:00:00.000Z",
          },
        ],
        truncated: true,
      },
    },
    subscriptionList: null,
    mrrCents: { state: "NOT_MEASURED", value: null, reason: "No billed-amount column." },
    arrCents: { state: "NOT_MEASURED", value: null, reason: "Follows from MRR." },
    ...over,
  };
}

async function mount() {
  await act(async () => {
    render(
      <ToastProvider>
        <AdminBillingPage />
      </ToastProvider>,
    );
  });
  await act(async () => {});
}

// jsdom has no layout: the page's existing "scroll to the section the link
// named" effect needs the method to exist.
const scrolledTo: string[] = [];
Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
  scrolledTo.push(this.id);
};

afterEach(() => {
  scrolledTo.length = 0;
  cleanup();
  calls.length = 0;
  search = "";
});

describe("OA-19 — the billing review queue is rendered", () => {
  it("shows scope, exact totals, reasons, and a link to the payer", async () => {
    reply = () => payload();
    await mount();
    const section = document.getElementById("reviewQueue");
    expect(section).not.toBeNull();
    const scoped = within(section as HTMLElement);
    expect(section!.textContent).toMatch(/across every account on the platform/);
    expect(section!.textContent).toMatch(/no payment provider is called/);
    expect(scoped.getByTestId("admin-billing-review-open").textContent).toBe("7");
    expect(scoped.getByTestId("admin-billing-review-totals").textContent).toMatch(/Refund decisions needed\s*2/);
    expect(scoped.getByTestId("admin-billing-review-reasons").textContent).toMatch(/Amount mismatch: 5/i);
    const table = scoped.getByRole("table", { name: "Open billing review items" });
    const payer = within(table).getByRole("link", { name: "reviewed@example.test" });
    expect(payer.getAttribute("href")).toBe("/admin/users/user-9");
    expect(table.textContent).toMatch(/Refund decision needed/);
    expect(table.textContent).toMatch(/Cancelled at the provider/);
    // 1 row of 7: the count line says so.
    expect(scoped.getByTestId("admin-billing-review-count").textContent).toMatch(/1.*7/);
  });

  it("a queue that could not be read is not measured, never 'nothing waiting'", async () => {
    reply = () =>
      payload({ reviewQueue: { state: "NOT_MEASURED", value: null, reason: "The billing review queue could not be read this cycle." } });
    await mount();
    const section = document.getElementById("reviewQueue")!;
    expect(section.textContent).toMatch(/Review queue not measured/);
    expect(section.textContent).toMatch(/could not be read this cycle/);
    expect(section.textContent).not.toMatch(/Nothing is waiting for review/);
    expect(within(section).queryByTestId("admin-billing-review-open")).toBeNull();
  });

  it("an empty queue that WAS read says so as a real zero", async () => {
    reply = () =>
      payload({
        reviewQueue: {
          state: "VALUE",
          value: { open: 0, byReason: [], refundReviewOpen: 0, oldestOpenAtUtc: null, rows: [], truncated: false },
        },
      });
    await mount();
    const section = document.getElementById("reviewQueue")!;
    expect(within(section).getByTestId("admin-billing-review-open").textContent).toBe("0");
    expect(section.textContent).toMatch(/Nothing is waiting for review/);
  });

  it("MRR stays Not measured", async () => {
    reply = () => payload();
    await mount();
    const mrr = screen.getByText("MRR").parentElement!;
    expect(mrr.textContent).toMatch(/Not measured/);
  });
});

describe("OA-18 — a drill-down shows the population the tile counted", () => {
  it("maps the URL to the API query (pure)", () => {
    const q = (s: string) => {
      const p = new URLSearchParams(s);
      return billingDetailQuery({
        subscriptionStatus: p.get("subscriptionStatus"),
        paymentStatus: p.get("paymentStatus"),
        paymentWindowDays: p.get("paymentWindowDays"),
      });
    };
    expect(q("subscriptionStatus=PAST_DUE").query).toBe("?subscriptionStatus=PAST_DUE");
    expect(q("paymentStatus=FAILED&paymentWindowDays=30").query).toBe("?failedPaymentsWindowDays=30");
    expect(q("paymentStatus=FAILED").query).toBe("");
    // A window without the failed-payment filter, a bad status and a bad window are ignored.
    expect(q("paymentWindowDays=30").query).toBe("");
    expect(q("subscriptionStatus=EVERYTHING").query).toBe("");
    expect(q("paymentStatus=FAILED&paymentWindowDays=9999").query).toBe("");
    expect(q("").query).toBe("");
  });

  it("?subscriptionStatus=PAST_DUE asks for, and lists, the PAST_DUE subscriptions with their total", async () => {
    search = "subscriptionStatus=PAST_DUE";
    reply = () =>
      payload({
        subscriptionList: { status: "PAST_DUE", total: 312, rows: [sub("pd-1", "PAST_DUE"), sub("pd-2", "PAST_DUE")], truncated: true },
      });
    await mount();
    expect(calls).toEqual(["/v1/admin/billing/detail?subscriptionStatus=PAST_DUE"]);
    const list = screen.getByTestId("admin-billing-subscription-list");
    expect(within(list).getByRole("table", { name: "Past due subscriptions" })).toBeTruthy();
    expect(within(list).getAllByRole("row").length).toBe(3); // header + 2
    expect(screen.getByTestId("admin-billing-subscription-list-count").textContent).toMatch(/2.*312/);
    // The badge that was clicked is a link with a name, and is marked current.
    const badge = document.querySelector('[data-subscription-status-link="PAST_DUE"]')!;
    expect(badge.getAttribute("href")).toBe("/admin/billing?subscriptionStatus=PAST_DUE");
    expect(badge.getAttribute("aria-current")).toBe("true");
    expect(badge.getAttribute("aria-label")).toMatch(/312\. Show these subscriptions/);
  });

  it("without a status there is no list and the page says how to get one", async () => {
    reply = () => payload();
    await mount();
    expect(calls).toEqual(["/v1/admin/billing/detail"]);
    expect(screen.queryByTestId("admin-billing-subscription-list")).toBeNull();
    expect(document.getElementById("subscriptionStatus")!.textContent).toMatch(/Select a status to list its subscriptions/);
  });

  it("the 30-day failed-payments link reads a 30-day list and labels it", async () => {
    search = "paymentStatus=FAILED&paymentWindowDays=30";
    reply = () => {
      const p = payload();
      p.attention.failedPaymentsWindow = { days: 30, sinceUtc: "2026-11-05T10:00:00.000Z" } as never;
      p.attention.totals.failedPayments = 3;
      return p;
    };
    await mount();
    expect(calls).toEqual(["/v1/admin/billing/detail?failedPaymentsWindowDays=30"]);
    expect(scrolledTo).toContain("paymentStatus");
    const section = document.getElementById("paymentStatus")!;
    expect(section.textContent).toMatch(/Failed payments — last 30 days/);
    expect(section.textContent).toMatch(/the same window the Overview tile counts/);
    expect(screen.getByTestId("admin-billing-failed-payments-count").textContent).toMatch(/1.*3/);
    expect(within(section).getByRole("link", { name: "Show all time" }).getAttribute("href")).toBe(
      "/admin/billing?paymentStatus=FAILED",
    );
  });

  it("an all-time failed-payments list is labelled all time, with its total", async () => {
    reply = () => payload();
    await mount();
    const section = document.getElementById("paymentStatus")!;
    expect(section.textContent).toMatch(/Failed payments — all time/);
    expect(screen.getByTestId("admin-billing-failed-payments-count").textContent).toMatch(/1.*77/);
    expect(screen.getByTestId("admin-billing-past-due-count").textContent).toMatch(/1.*312/);
  });
});
