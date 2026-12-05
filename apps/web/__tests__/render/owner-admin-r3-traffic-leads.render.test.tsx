/**
 * OWNER ADMINISTRATION REMEDIATION — Traffic and the lead inboxes, rendered.
 *
 * Mounts the REAL pages over the REAL `apiFetch` (only `fetch` is stubbed).
 *
 *   OA-03 / OA-43  "Active users", "Evidence created" and "Reports generated"
 *                  were all-time numbers on a page that says its figures are
 *                  for the selected window, identical at 24h / 7d / 30d.
 *   OA-16          the demo inbox counted its tiles over the loaded rows and
 *                  neither inbox could reach past its first page.
 *   OA-14          "Email sent" was shown whatever the provider answered.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

let currentSearch = "";
let pathname = "/admin/dashboard";
let replaced: string[] = [];
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: (href: string) => {
      replaced.push(href);
      currentSearch = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
    },
    back: () => {},
  }),
  useSearchParams: () => new URLSearchParams(currentSearch),
  usePathname: () => pathname,
  useParams: () => ({}),
}));

import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import AdminDashboardPage from "../../app/(app)/admin/dashboard/page";
import AdminDemoRequestsPage from "../../app/(app)/admin/demo-requests/page";
import AdminContactSalesPage from "../../app/(app)/admin/contact-sales/page";

type Call = { path: string; query: URLSearchParams };
let calls: Call[] = [];
let route: (path: string, q: URLSearchParams) => { status: number; body: unknown } | null;

/** The windowed figures differ per window; the all-time ones never do. */
const ACTIVE = { "24h": 2, "7d": 8, "30d": 17 } as const;
const NEW_REG = { "24h": 0, "7d": 3, "30d": 9 } as const;

function summary(range: "24h" | "7d" | "30d", withActivity = true) {
  return {
    totalUsers: 19,
    registeredUsers: 19,
    unverifiedUsers: 3,
    guestUsers: 204,
    closedUsers: 2,
    activeUsers: ACTIVE[range],
    ...(withActivity
      ? {
          activity: {
            window: { startUtc: "2026-11-28T00:00:00.000Z", endUtc: "2026-12-05T00:00:00.000Z" },
            activeRegisteredAccounts: ACTIVE[range],
            signedInAccounts: ACTIVE[range] - 1,
            actedAccounts: 1,
            bySource: { signIns: ACTIVE[range] - 1, activityEvents: 0, evidenceCaptured: 1, reportsRequested: 0 },
            newRegistrations: NEW_REG[range],
            newRegistrationsByChannel: { web: NEW_REG[range] > 0 ? NEW_REG[range] - 1 : 0, native: NEW_REG[range] > 0 ? 1 : 0, extension: 0, unknown: 0 },
            definition: "Distinct registered accounts that are not closed and that either signed in interactively or performed a qualifying signed-in action in the period.",
            qualifyingEventTypes: ["login_completed", "page_view"],
            exclusions: ["Registration on its own (register_completed)", "Guest and anonymous traffic (events without an account)"],
            coverage: {
              signInRecordsStartAtUtc: "2026-11-20T08:00:00.000Z",
              activityEventsStartAtUtc: "2026-11-21T08:00:00.000Z",
              registrationChannelStartAtUtc: null,
              windowFullyCovered: range !== "30d",
              sources: [
                { source: "SIGN_IN", label: "Interactive sign-ins", startAtUtc: "2026-11-20T08:00:00.000Z" },
                { source: "ACTIVITY_EVENT", label: "Signed-in activity events (page views need analytics consent)", startAtUtc: "2026-11-21T08:00:00.000Z" },
                { source: "EVIDENCE_CAPTURED", label: "Evidence captured by the account", startAtUtc: "2026-10-02T08:00:00.000Z" },
                { source: "REPORT_REQUESTED", label: "Reports requested by the account", startAtUtc: null },
              ],
              limitations: ["Sign-ins are recorded for every account. Page views are recorded only in browsers that accepted analytics."],
            },
          },
          scope: { window: { key: range, startUtc: "x", endUtc: "y" }, windowed: ["activeUsers"], allTime: ["totalUsers"] },
          windowed: { evidenceCreated: range === "24h" ? 0 : 1, reportsGenerated: range === "30d" ? 40 : 4 },
        }
      : {}),
    usersWithEvidence: 11,
    totalEvidence: 190,
    reportsGenerated: 673,
    accountTierBreakdown: { free: 15, payg: 1, pro: 2, team: 1 },
    evidenceByType: { photos: 100, videos: 40, documents: 50, other: 0 },
    billing: {
      activeSubscriptions: 3,
      trialingSubscriptions: 0,
      pastDueSubscriptions: 0,
      canceledSubscriptions: 1,
      successfulPayments: 12,
      failedPayments: 1,
      refundedPayments: 0,
      grossRevenueByCurrency: [{ currency: "EUR", amountCents: 12300, payments: 12 }],
    },
    workspaces: { total: 23, active: 3, pastDue: 0, canceled: 1, inactive: 19, overSeatLimit: 0 },
    workspaceHealth: { storageNearLimitTeams: 0, storageLimitReachedTeams: 0, seatNearLimitTeams: 0, seatLimitReachedTeams: 0 },
  };
}

function bundle(range: "24h" | "7d" | "30d", withActivity = true) {
  return {
    summary: summary(range, withActivity),
    geography: { countries: [], cities: [], totalGeoEvents: 0 },
    pages: [],
    recent: [],
    trends: [],
    funnel: [],
  };
}

function demoItem(i: number, over: Record<string, unknown> = {}) {
  return {
    id: `demo-${i}`,
    fullName: `Lead ${i}`,
    workEmail: `lead${i}@example.com`,
    organization: "Northwind",
    jobTitle: null,
    country: null,
    teamSize: null,
    source: null,
    sourcePath: null,
    status: "NEW",
    priority: "NORMAL",
    leadQuality: null,
    leadTrack: "SALES",
    recommendedAction: null,
    responseSlaHours: null,
    qualificationScore: null,
    routingTarget: null,
    routingReason: null,
    routedAt: null,
    followUpStatus: "COMPLETED",
    followUpStep: 0,
    nextFollowUpAt: null,
    lastFollowUpSentAt: null,
    lastFollowUpTemplateKey: null,
    firstRespondedAt: null,
    contactedAt: null,
    contactedByUserId: null,
    spamScore: 0,
    isSpam: false,
    emailSentAt: "2026-12-01T10:00:00.000Z",
    autoReplySentAt: null,
    webhookSentAt: null,
    notificationEmailStatus: "PROVIDER_ACCEPTED",
    notificationEmailErrorCode: null,
    notificationEmailAttemptedAt: "2026-12-01T10:00:00.000Z",
    autoReplyStatus: "PROVIDER_ACCEPTED",
    autoReplyErrorCode: null,
    webhookStatus: "SUPPRESSED",
    webhookErrorCode: "not_configured",
    reviewedAt: null,
    reviewedByUserId: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

const NO_PROBLEMS = {
  status: 200,
  body: { items: [], page: 1, pageSize: 10, total: 0, totalPages: 0, totals: { demoRequests: 0, contactSales: 0, demoFollowUps: 0 }, instrumentation: [] },
};

beforeEach(() => {
  calls = [];
  replaced = [];
  currentSearch = "";
  route = () => null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://api.test.invalid");
      calls.push({ path: url.pathname, query: url.searchParams });
      const reply = route(url.pathname, url.searchParams) ?? { status: 404, body: { error: { code: "not_found", message: "unrouted" } } };
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const callsTo = (p: string) => calls.filter((c) => c.path === p);

async function mount(node: React.ReactNode, firstPath: string) {
  await act(async () => {
    render(
      <ToastProvider>
        <ConfirmActionProvider>{node}</ConfirmActionProvider>
      </ToastProvider>,
    );
  });
  await waitFor(() => expect(callsTo(firstPath).length).toBeGreaterThan(0));
  await act(async () => {});
}

describe("OA-03 / OA-43 — Traffic: windowed figures follow the selector; all-time figures say so", () => {
  beforeEach(() => {
    pathname = "/admin/dashboard";
    route = (path, q) =>
      path === "/v1/admin/analytics/dashboard"
        ? { status: 200, body: bundle((q.get("dateRange") ?? "7d") as "24h" | "7d" | "30d") }
        : null;
  });

  const tile = (grid: string, label: string) => {
    const el = Array.from(screen.getByTestId(grid).querySelectorAll("*")).find(
      (n) => n.children.length === 0 && (n.textContent ?? "").trim() === label,
    );
    if (!el) throw new Error(`tile "${label}" not found in ${grid}`);
    // The KPI surface: walk up to the element that also holds the value.
    let cur: Element | null = el;
    for (let i = 0; i < 6 && cur; i++) {
      if (/\d|Not measured/.test((cur.textContent ?? "").replace(label, ""))) return cur.textContent ?? "";
      cur = cur.parentElement;
    }
    return el.parentElement?.textContent ?? "";
  };

  it("Active accounts and New registrations change with 24 hours / 7 days / 30 days", async () => {
    await mount(<AdminDashboardPage />, "/v1/admin/analytics/dashboard");
    await waitFor(() => expect(screen.getByTestId("admin-windowed-metric-grid")).toBeTruthy());
    expect(screen.getByTestId("admin-windowed-metric-grid").getAttribute("data-window")).toBe("7d");
    expect(tile("admin-windowed-metric-grid", "Active accounts")).toMatch(/8/);
    expect(tile("admin-windowed-metric-grid", "New registrations")).toMatch(/3/);
    expect(tile("admin-windowed-metric-grid", "Reports generated")).toMatch(/4/);

    const seen: Record<string, string> = { "7d": tile("admin-windowed-metric-grid", "Active accounts") };
    for (const [range, active] of [
      ["24h", "2"],
      ["30d", "17"],
    ] as const) {
      await act(async () => {
        fireEvent.click(document.querySelector(`[data-range="${range}"]`)!);
      });
      await waitFor(() => expect(callsTo("/v1/admin/analytics/dashboard").at(-1)!.query.get("dateRange")).toBe(range));
      await waitFor(() =>
        expect(screen.getByTestId("admin-windowed-metric-grid").getAttribute("data-window")).toBe(range),
      );
      await waitFor(() => expect(tile("admin-windowed-metric-grid", "Active accounts")).toMatch(new RegExp(active)));
      seen[range] = tile("admin-windowed-metric-grid", "Active accounts");
    }
    // The finding: identical at every window. They are now three readings.
    expect(new Set(Object.values(seen)).size).toBe(3);
  });

  it("all-time figures sit in their own section, labelled, and do not move", async () => {
    await mount(<AdminDashboardPage />, "/v1/admin/analytics/dashboard");
    await waitFor(() => expect(screen.getByTestId("admin-metric-grid")).toBeTruthy());
    const allTime = () => screen.getByTestId("admin-metric-grid").textContent ?? "";
    expect(screen.getByText("All time")).toBeTruthy();
    expect(allTime()).toMatch(/Evidence, all time/);
    expect(allTime()).toMatch(/Reports, all time/);
    expect(allTime()).toMatch(/190/);
    expect(allTime()).toMatch(/673/);
    // The all-time grid no longer carries a windowed-looking "Active Users".
    expect(allTime()).not.toMatch(/Active Users/);
    // Accounts, guest identities and closed accounts are three different tiles.
    expect(allTime()).toMatch(/Accounts/);
    expect(allTime()).toMatch(/Guest identities/);
    expect(allTime()).toMatch(/Closed accounts/);
    const before = allTime();
    await act(async () => {
      fireEvent.click(document.querySelector('[data-range="30d"]')!);
    });
    await waitFor(() => expect(screen.getByTestId("admin-windowed-metric-grid").getAttribute("data-window")).toBe("30d"));
    expect(allTime()).toBe(before);
    // The page no longer claims every figure is for the selected window.
    expect(document.body.textContent).not.toMatch(/Global platform totals/);
  });

  it("shows the definition of active, what is excluded, and how far back the records go", async () => {
    await mount(<AdminDashboardPage />, "/v1/admin/analytics/dashboard");
    await waitFor(() => expect(screen.getByTestId("admin-activity-definition")).toBeTruthy());
    const text = screen.getByTestId("admin-activity-definition").textContent ?? "";
    expect(text).toMatch(/signed in interactively or performed a qualifying signed-in action/);
    expect(text).toMatch(/Registration on its own/);
    expect(text).toMatch(/Guest and anonymous traffic/);
    expect(text).toMatch(/How far back the records go/);
    // Owner decision 2A — every record source behind "active" is named with
    // where its records begin; a source with none yet says so.
    const coverage = screen.getByTestId("admin-activity-coverage").textContent ?? "";
    expect(coverage).toMatch(/Interactive sign-ins from /);
    expect(coverage).toMatch(/Evidence captured by the account from /);
    expect(coverage).toMatch(/Reports requested by the account from no record yet/);
    expect(screen.getByTestId("admin-activity-by-source").textContent).toMatch(/1 captured\s+evidence/);
    expect(screen.getByTestId("admin-activity-coverage").getAttribute("data-window-covered")).toBe("true");
    expect(text).toMatch(/only in browsers that accepted analytics/);

    // A window that starts before the records do says so instead of implying a full count.
    await act(async () => {
      fireEvent.click(document.querySelector('[data-range="30d"]')!);
    });
    await waitFor(() => expect(screen.getByTestId("admin-activity-coverage").getAttribute("data-window-covered")).toBe("false"));
    expect(screen.getByTestId("admin-activity-coverage").textContent).toMatch(/starts before these records do/);
    expect(screen.getByTestId("admin-activity-coverage").textContent).toMatch(/Nothing is estimated/);
  });

  it("an API that does not window activity gets 'Not measured', never the all-time number under a window heading", async () => {
    route = (path) => (path === "/v1/admin/analytics/dashboard" ? { status: 200, body: bundle("7d", false) } : null);
    await mount(<AdminDashboardPage />, "/v1/admin/analytics/dashboard");
    await waitFor(() => expect(screen.getByTestId("admin-windowed-metric-grid")).toBeTruthy());
    const windowed = screen.getByTestId("admin-windowed-metric-grid").textContent ?? "";
    expect(windowed).toMatch(/Not measured/);
    expect(windowed).not.toMatch(/\b8\b/);
  });
});

describe("OA-16 / OA-14 — demo requests: server totals, pages, and the notification's real state", () => {
  const TOTALS = { all: 137, activeFollowUp: 46, enterpriseTrack: 28, spamFlagged: 14, notificationAttention: 3 };

  beforeEach(() => {
    pathname = "/admin/demo-requests";
    route = (path, q) => {
      if (path === "/v1/admin/lead-notifications") return NO_PROBLEMS;
      if (path !== "/v1/admin/demo-requests") return null;
      const page = Number(q.get("page") ?? "1");
      return {
        status: 200,
        body: {
          // The loaded page holds NONE of the enterprise / spam / follow-up rows.
          items: Array.from({ length: 50 }, (_, i) => demoItem((page - 1) * 50 + i)),
          summary: { NEW: 100, REVIEWED: 10, CONTACTED: 20, QUALIFIED: 5, REJECTED: 1, ARCHIVED: 1 },
          total: 137,
          page,
          pageSize: 50,
          totalPages: 3,
          totals: TOTALS,
        },
      };
    };
  });

  const tileValue = (label: string) => {
    const eyebrow = Array.from(document.querySelectorAll("div")).find(
      (d) => d.children.length === 0 && (d.textContent ?? "").trim() === label,
    );
    if (!eyebrow) throw new Error(`tile ${label} not found`);
    return eyebrow.parentElement?.textContent ?? "";
  };

  it("tiles show the server's platform counts, not a count of the loaded rows", async () => {
    await mount(<AdminDemoRequestsPage />, "/v1/admin/demo-requests");
    await waitFor(() => expect(tileValue("Enterprise Track")).toMatch(/28/));
    // The 50 loaded rows contain 0 enterprise, 0 spam, 0 active follow-up —
    // which is what the page used to display.
    expect(tileValue("Active Follow-up")).toMatch(/46/);
    expect(tileValue("Spam Flagged")).toMatch(/14/);
    expect(tileValue("All requests")).toMatch(/137/);
    expect(tileValue("Notification problems")).toMatch(/3/);
  });

  it("the list has a total and pages, and the page and filters live in the address", async () => {
    currentSearch = "leadTrack=ENTERPRISE&page=2";
    await mount(<AdminDemoRequestsPage />, "/v1/admin/demo-requests");
    const first = callsTo("/v1/admin/demo-requests")[0]!.query;
    expect(first.get("page")).toBe("2");
    expect(first.get("leadTrack")).toBe("ENTERPRISE");
    await waitFor(() => expect(screen.getByTestId("demo-requests-result-count").textContent).toMatch(/Showing 51–100 of 137 demo requests/));
    expect(screen.getByTestId("demo-requests-footer").textContent).toMatch(/Page 2 of 3/);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    });
    await waitFor(() => expect(callsTo("/v1/admin/demo-requests").at(-1)!.query.get("page")).toBe("3"));
    await waitFor(() => expect(replaced.at(-1)).toMatch(/[?&]page=3/));
    expect(replaced.at(-1)).toMatch(/leadTrack=ENTERPRISE/);
  });

  it("an API that sends no totals leaves the tiles unreported instead of counting the page", async () => {
    route = (path) =>
      path === "/v1/admin/lead-notifications"
        ? NO_PROBLEMS
        : path === "/v1/admin/demo-requests"
          ? {
              status: 200,
              body: {
                items: [demoItem(1, { leadTrack: "ENTERPRISE", isSpam: true, followUpStatus: "ACTIVE" })],
                summary: { NEW: 1, REVIEWED: 0, CONTACTED: 0, QUALIFIED: 0, REJECTED: 0, ARCHIVED: 0 },
              },
            }
          : null;
    await mount(<AdminDemoRequestsPage />, "/v1/admin/demo-requests");
    await waitFor(() => expect(tileValue("Enterprise Track")).toMatch(/Not reported/));
    expect(tileValue("Spam Flagged")).toMatch(/Not reported/);
    expect(tileValue("Active Follow-up")).toMatch(/Not reported/);
  });

  it("a failed load shows the failure: no rows, no tiles, no count", async () => {
    route = (path) =>
      path === "/v1/admin/lead-notifications"
        ? NO_PROBLEMS
        : { status: 500, body: { message: "upstream exploded" } };
    await mount(<AdminDemoRequestsPage />, "/v1/admin/demo-requests");
    await waitFor(() => expect(document.querySelector("[data-admin-read-failure]")).not.toBeNull());
    expect(document.body.textContent).not.toMatch(/No demo requests found/);
    expect(screen.queryByTestId("demo-requests-footer")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Enterprise Track/);
  });

  it("OA-14: a refused team notification is flagged on the row instead of reading as sent", async () => {
    route = (path) =>
      path === "/v1/admin/lead-notifications"
        ? NO_PROBLEMS
        : path === "/v1/admin/demo-requests"
          ? {
              status: 200,
              body: {
                items: [
                  demoItem(1, { fullName: "Refused Lead", notificationEmailStatus: "FAILED", notificationEmailErrorCode: "invalid_recipient", emailSentAt: null }),
                  demoItem(2, { fullName: "Accepted Lead" }),
                  demoItem(3, { fullName: "Legacy Lead", notificationEmailStatus: null, autoReplyStatus: null, webhookStatus: null }),
                ],
                summary: { NEW: 3, REVIEWED: 0, CONTACTED: 0, QUALIFIED: 0, REJECTED: 0, ARCHIVED: 0 },
                total: 3,
                page: 1,
                pageSize: 50,
                totalPages: 1,
                totals: { all: 3, activeFollowUp: 0, enterpriseTrack: 0, spamFlagged: 0, notificationAttention: 1 },
              },
            }
          : null;
    await mount(<AdminDemoRequestsPage />, "/v1/admin/demo-requests");
    await waitFor(() => expect(screen.getByText("Refused Lead")).toBeTruthy());
    const card = (name: string) => {
      let el: Element | null = screen.getByText(name);
      for (let i = 0; i < 8 && el; i++) {
        if ((el.textContent ?? "").includes("Open →")) return el.textContent ?? "";
        el = el.parentElement;
      }
      return "";
    };
    expect(card("Refused Lead")).toMatch(/Owner not notified · Failed/);
    expect(card("Accepted Lead")).not.toMatch(/Owner not notified/);
    // A legacy row is unknown — not a failure, and not flagged as one.
    expect(card("Legacy Lead")).not.toMatch(/Owner not notified/);
  });
});

describe("OA-16 / OA-14 — contact sales: pages past the first, and the notification's real state", () => {
  beforeEach(() => {
    pathname = "/admin/contact-sales";
    route = (path, q) => {
      if (path === "/v1/admin/lead-notifications") return NO_PROBLEMS;
      if (path !== "/v1/admin/contact-sales") return null;
      const page = Number(q.get("page") ?? "1");
      const row = (i: number, over: Record<string, unknown> = {}) => ({
        id: `cs-${page}-${i}`,
        fullName: `Inquiry ${page}-${i}`,
        workEmail: `i${i}@example.com`,
        organization: "Contoso",
        jobTitle: null,
        country: null,
        teamSize: null,
        discussionTopic: "rollout",
        stage: "evaluating",
        deploymentTimeline: null,
        estimatedUsers: null,
        sourcePage: null,
        sourcePath: null,
        status: "NEW",
        priority: "NORMAL",
        isSpam: false,
        emailSentAt: "2026-12-01T10:00:00.000Z",
        notificationEmailStatus: "PROVIDER_ACCEPTED",
        reviewedAt: null,
        reviewedByUserId: null,
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
        ...over,
      });
      return {
        status: 200,
        body: {
          ok: true,
          data: {
            items: [
              row(0, { fullName: `Refused ${page}`, notificationEmailStatus: "FAILED", notificationEmailErrorCode: "provider_unavailable", emailSentAt: null }),
              row(1, { fullName: `Unknown ${page}`, notificationEmailStatus: "UNKNOWN", emailSentAt: null }),
              row(2, { fullName: `Accepted ${page}` }),
              row(3, { fullName: `Legacy ${page}`, notificationEmailStatus: null }),
            ],
            total: 121,
            summary: { NEW: 121, REVIEWED: 0, CONTACTED: 0, QUALIFIED: 0, REJECTED: 0, ARCHIVED: 0 },
            page,
            pageSize: 50,
            totalPages: 3,
            totals: { all: 121, spamFlagged: 11, notificationAttention: 2 },
          },
        },
      };
    };
  });

  it("the column says what the provider answered — never 'Sent' for a refused or unanswered notification", async () => {
    await mount(<AdminContactSalesPage />, "/v1/admin/contact-sales");
    await waitFor(() => expect(screen.getByText("Refused 1")).toBeTruthy());
    const row = (name: string) => screen.getByText(name).closest("tr")!.textContent ?? "";
    expect(row("Refused 1")).toMatch(/Failed/);
    expect(row("Refused 1")).not.toMatch(/Sent/);
    expect(row("Unknown 1")).toMatch(/Unknown/);
    expect(row("Accepted 1")).toMatch(/Accepted by provider/);
    // A legacy row has a sent time and no recorded answer: unknown, said so.
    expect(row("Legacy 1")).toMatch(/Unknown \(older record\)/);
    expect(Array.from(document.querySelectorAll("th")).some((th) => /Owner notified/.test(th.textContent ?? ""))).toBe(true);
    expect(screen.getByTestId("contact-sales-notification-problems").textContent).toMatch(/2/);
  });

  it("row 51 is reachable: the pager walks the pages and the address carries the page", async () => {
    await mount(<AdminContactSalesPage />, "/v1/admin/contact-sales");
    await waitFor(() => expect(screen.getByTestId("admin-contact-sales-pager").textContent).toMatch(/Page 1 of 3/));
    // The count names the range on screen, as the demo inbox does — not
    // "Showing 4 of 121", which reads the same on every page.
    expect(screen.getByTestId("admin-contact-sales-count").textContent).toMatch(/Showing 1–4 of 121 inquiries/);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    });
    await waitFor(() => expect(callsTo("/v1/admin/contact-sales").at(-1)!.query.get("page")).toBe("2"));
    await waitFor(() => expect(screen.getByText("Refused 2")).toBeTruthy());
    await waitFor(() => expect(replaced.at(-1)).toMatch(/[?&]page=2/));
    await waitFor(() =>
      expect(screen.getByTestId("admin-contact-sales-count").textContent).toMatch(/Showing 51–54 of 121 inquiries/),
    );
  });

  it("a status in the address is applied on load", async () => {
    currentSearch = "status=CONTACTED&notification=attention&page=2";
    await mount(<AdminContactSalesPage />, "/v1/admin/contact-sales");
    const q = callsTo("/v1/admin/contact-sales")[0]!.query;
    expect(q.get("status")).toBe("CONTACTED");
    expect(q.get("notification")).toBe("attention");
    expect(q.get("page")).toBe("2");
  });
});
