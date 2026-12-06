/**
 * POST-RELEASE REMEDIATION W2 — the owner's sign-in visibility, rendered.
 *
 * Mounts the REAL components and pages over the REAL `apiFetch` (only `fetch`
 * is stubbed).
 *
 *   PRA-A-11  the person page's "Sign-ins & sessions" panel: sign-ins told
 *             apart from extension / adopted sessions, recorded state never
 *             "online", account creation separate, cursor paging, a failed read
 *             is not "no sign-ins".
 *   PRA-A-08  Recent platform activity has an Account column linking the person.
 *   PRA-D-08  the Global timeline offers a Sign-ins source and hides system
 *             events by default behind a toggle that states how many.
 *   PRA-A-09  a security event's subject is shown as "About", not as the actor;
 *             an unattributed row reads "Unknown (not recorded)".
 *   PRA-D-02  a People search for a lead's address says it is a lead.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

let currentSearch = "";
let pathname = "/admin/users/x";
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: (href: string) => {
      currentSearch = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
    },
    back: () => {},
  }),
  useSearchParams: () => new URLSearchParams(currentSearch),
  usePathname: () => pathname,
  useParams: () => ({}),
}));

vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import { SignInsSessions } from "../../app/(app)/admin/users/[id]/SignInsSessions";
import AdminDashboardPage from "../../app/(app)/admin/dashboard/page";
import AdminTimelinePage from "../../app/(app)/admin/timeline/page";
import AdminPeoplePage from "../../app/(app)/admin/users/page";

type Call = { path: string; query: URLSearchParams };
let calls: Call[] = [];
let route: (path: string, q: URLSearchParams) => { status: number; body: unknown } | null;

beforeEach(() => {
  calls = [];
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

// ===========================================================================
// PRA-A-11 — Sign-ins & sessions panel
// ===========================================================================

const USER = "22222222-2222-4222-8222-222222222222";
const SIGN_INS_PATH = `/v1/admin/users/${USER}/sign-ins`;

function sessionRow(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    kind: "INTERACTIVE_SIGN_IN",
    issuedAtUtc: "2026-12-05T12:52:39.000Z",
    expiresAtUtc: "2027-01-04T12:52:39.000Z",
    authMethod: "PASSWORD",
    viaSsoConnection: false,
    extensionDerived: false,
    state: "ACTIVE",
    revokedAtUtc: null,
    revokedReason: null,
    quarantined: false,
    quarantinedAtUtc: null,
    quarantineReason: null,
    lastRequestSeenAtUtc: "2026-12-05T18:34:00.000Z",
    countryCode: "DE",
    client: { browser: "Chrome", os: "Windows" },
    ipPreview: "203.0.113.•••",
    ...over,
  };
}

function signInsPage(items: unknown[], nextCursor: string | null) {
  return {
    status: 200,
    body: {
      account: { id: USER, createdAtUtc: "2026-06-24T08:35:40.000Z", population: "registered" },
      view: "all",
      items,
      nextCursor,
      hasMore: nextCursor !== null,
      definitions: {
        signIn: "A sign-in is a session issued after the person proved who they are.",
        recordedState: "Recorded session state: Active = not revoked and not yet expired. This is not whether the person is online.",
        lastRequestSeen: "Last request seen is not presence.",
        notAccounts: "Guest identities and sales or demo leads are not accounts.",
        clientChannel: "Web or app is not recorded per session.",
        coverage: "Sessions are listed from the session inventory.",
      },
    },
  };
}

describe("PRA-A-11 — Sign-ins & sessions panel", () => {
  it("labels each row's kind, method and recorded state, and keeps account creation apart", async () => {
    route = (path, q) => {
      if (path !== SIGN_INS_PATH) return null;
      if (q.get("cursor") === "c1") return signInsPage([sessionRow("s4", { authMethod: "OIDC", viaSsoConnection: true })], null);
      return signInsPage(
        [
          sessionRow("s1"),
          sessionRow("s2", { kind: "EXTENSION_DERIVED", extensionDerived: true, authMethod: null }),
          sessionRow("s3", { kind: "ADOPTED_LEGACY", authMethod: "ADOPTED_LEGACY", state: "REVOKED", revokedAtUtc: "2026-12-01T10:00:00.000Z", revokedReason: "USER_SIGN_OUT" }),
          sessionRow("s5", { state: "EXPIRED", quarantined: true, quarantineReason: "RISK_REVIEW" }),
        ],
        "c1",
      );
    };
    await mount(<SignInsSessions userId={USER} />, SIGN_INS_PATH);
    await waitFor(() => expect(screen.getAllByTestId("admin-sign-in-row")).toHaveLength(4));
    const rows = screen.getAllByTestId("admin-sign-in-row");
    expect(rows[0].textContent).toMatch(/Sign-in/);
    expect(rows[0].textContent).toMatch(/Password/);
    expect(rows[0].textContent).toMatch(/Active/);
    expect(rows[0].textContent).toMatch(/Chrome · Windows/);
    expect(rows[0].textContent).toMatch(/DE · 203\.0\.113\.•••/);
    expect(rows[1].textContent).toMatch(/Browser-extension session \(not a sign-in\)/);
    expect(rows[1].textContent).toMatch(/Derived from a signed-in web session/);
    expect(rows[2].textContent).toMatch(/Adopted legacy session \(not a sign-in\)/);
    expect(rows[2].textContent).toMatch(/Revoked/);
    expect(rows[2].textContent).toMatch(/USER_SIGN_OUT/);
    expect(rows[3].textContent).toMatch(/Expired/);
    expect(rows[3].textContent).toMatch(/Quarantined · RISK_REVIEW/);

    // Times name the zone; UTC on hover.
    const time = rows[0].querySelector("time")!;
    expect(time.getAttribute("dateTime")).toBe("2026-12-05T12:52:39.000Z");
    expect(time.getAttribute("title")).toMatch(/UTC/);

    // No row claims presence.
    for (const r of rows) expect(r.textContent).not.toMatch(/online/i);
    const table = screen.getByRole("table", { name: "Sign-ins and sessions" });
    expect(within(table).getByText("Last request seen")).toBeTruthy();

    expect(screen.getByTestId("admin-sign-ins-account-created").textContent).toMatch(/account creation, not a sign-in/);

    // Cursor paging appends.
    await act(async () => {
      fireEvent.click(screen.getByTestId("admin-sign-ins-load-more"));
    });
    await waitFor(() => expect(screen.getAllByTestId("admin-sign-in-row")).toHaveLength(5));
    expect(callsTo(SIGN_INS_PATH).at(-1)!.query.get("cursor")).toBe("c1");
    expect(screen.getAllByTestId("admin-sign-in-row")[4].textContent).toMatch(/OIDC single sign-on/);
    expect(screen.queryByTestId("admin-sign-ins-load-more")).toBeNull();
  });

  it("'Sign-ins only' asks the API for the interactive view", async () => {
    route = (path) => (path === SIGN_INS_PATH ? signInsPage([sessionRow("s1")], null) : null);
    await mount(<SignInsSessions userId={USER} />, SIGN_INS_PATH);
    expect(callsTo(SIGN_INS_PATH)[0].query.get("view")).toBe("all");
    await act(async () => {
      fireEvent.click(screen.getByTestId("admin-sign-ins-view-interactive"));
    });
    await waitFor(() => expect(callsTo(SIGN_INS_PATH).at(-1)!.query.get("view")).toBe("interactive"));
  });

  it("a failed read is a not-connected state, never 'No sign-ins recorded'", async () => {
    route = (path) =>
      path === SIGN_INS_PATH ? { status: 500, body: { error: { code: "INTERNAL_SERVER_ERROR", message: "boom" } } } : null;
    await mount(<SignInsSessions userId={USER} />, SIGN_INS_PATH);
    await waitFor(() => expect(screen.getByTestId("admin-person-sign-ins").textContent).toMatch(/could not/i));
    expect(screen.queryByText("No sign-ins recorded")).toBeNull();
    expect(screen.queryByText("No sessions recorded")).toBeNull();
  });
});

// ===========================================================================
// PRA-A-08 — Recent platform activity Account column
// ===========================================================================

const SUMMARY = {
  totalUsers: 19,
  registeredUsers: 19,
  unverifiedUsers: 0,
  guestUsers: 204,
  closedUsers: 0,
  activeUsers: 2,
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
    grossRevenueByCurrency: [],
  },
  workspaces: { total: 23, active: 3, pastDue: 0, canceled: 1, inactive: 19, overSeatLimit: 0 },
  workspaceHealth: { storageNearLimitTeams: 0, storageLimitReachedTeams: 0, seatNearLimitTeams: 0, seatLimitReachedTeams: 0 },
};

describe("PRA-A-08 — Recent platform activity names the account", () => {
  it("links an account's address, and says when a row has no account", async () => {
    pathname = "/admin/dashboard";
    const recent = [
      { eventType: "login_completed", label: "Login Completed", severity: "info", path: "/v1/auth/email/login", country: "DE", city: null, createdAt: "2026-12-05T12:52:39.000Z", userId: USER, account: { kind: "ACCOUNT", email: "ree@example.com", href: `/admin/users/${USER}` } },
      { eventType: "page_view", label: "Page View", severity: "info", path: "/pricing", country: null, city: null, createdAt: "2026-12-05T12:50:00.000Z", userId: null, account: null },
      { eventType: "page_view", label: "Page View", severity: "info", path: "/capture", country: null, city: null, createdAt: "2026-12-05T12:49:00.000Z", userId: "33333333-3333-4333-8333-333333333333", account: { kind: "GUEST", email: null, href: null } },
    ];
    route = (path) =>
      path === "/v1/admin/analytics/dashboard"
        ? { status: 200, body: { summary: SUMMARY, geography: { countries: [], cities: [], totalGeoEvents: 0 }, pages: [], recent, trends: [], funnel: [] } }
        : null;
    await mount(<AdminDashboardPage />, "/v1/admin/analytics/dashboard");
    const table = await waitFor(() => screen.getByRole("table", { name: "Recent platform activity" }));
    expect(within(table).getByText("Account")).toBeTruthy();
    const link = within(table).getByTestId("admin-recent-account-link");
    expect(link.textContent).toBe("ree@example.com");
    expect(link.getAttribute("href")).toBe(`/admin/users/${USER}`);
    expect(within(table).getByText("Guest or anonymous (no account)")).toBeTruthy();
    expect(within(table).getByText("Guest identity (not an account)")).toBeTruthy();
  });
});

// ===========================================================================
// PRA-D-08 / PRA-A-09 — Global timeline
// ===========================================================================

describe("PRA-D-08 — Global timeline: sign-ins source and the system toggle", () => {
  const entry = (over: Record<string, unknown>) => ({
    at: "2026-12-05T12:52:39.000Z",
    source: "security_event",
    actor: null,
    actorType: null,
    actorDisplay: null,
    outcome: null,
    previousState: null,
    resultingState: null,
    eventType: "auth_login_failed",
    severity: "medium",
    organizationId: null,
    targetLabel: null,
    href: null,
    ...over,
  });

  it("hides system rows by default with a count, and asks for them when ticked", async () => {
    pathname = "/admin/timeline";
    route = (path, q) => {
      if (path !== "/v1/admin/timeline") return null;
      const includeSystem = q.get("includeSystem") === "true";
      return {
        status: 200,
        body: {
          items: [
            entry({ actorType: "UNKNOWN_NOT_RECORDED", eventType: "mfa_verification_failed" }),
            entry({ actorType: "UNAUTHENTICATED_REQUEST", subject: { userId: USER, email: "ree@example.com", href: `/admin/users/${USER}` } }),
            ...(includeSystem
              ? [entry({ actorType: "SYSTEM", actorDisplay: "System (Reviewer reconcile sweep)", eventType: "reviewer_reconcile_run", system: true })]
              : []),
          ],
          nextCursor: null,
          hiddenSystemEvents: includeSystem ? null : 288,
        },
      };
    };
    await mount(<AdminTimelinePage />, "/v1/admin/timeline");
    await waitFor(() => expect(screen.getByTestId("admin-timeline-hidden-system-count").textContent).toMatch(/288 system events hidden/));
    expect(callsTo("/v1/admin/timeline")[0].query.get("includeSystem")).toBeNull();
    expect(screen.getByText("Unknown (not recorded)")).toBeTruthy();
    expect(screen.queryByText("Unknown legacy actor")).toBeNull();
    expect(screen.getByText("No signed-in requester")).toBeTruthy();
    const about = screen.getByTestId("admin-timeline-subject");
    expect(about.textContent).toMatch(/About: ree@example\.com/);
    expect(about.querySelector("a")?.getAttribute("href")).toBe(`/admin/users/${USER}`);
    expect(screen.queryByText("System (Reviewer reconcile sweep)")).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByTestId("admin-timeline-include-system"));
    });
    await waitFor(() => expect(callsTo("/v1/admin/timeline").at(-1)!.query.get("includeSystem")).toBe("true"));
    await waitFor(() => expect(screen.getByText("System (Reviewer reconcile sweep)")).toBeTruthy());
    expect(screen.getByTestId("admin-timeline-hidden-system-count").textContent).toMatch(/System events are shown/);
  });

  it("opens on the Sign-ins source from ?source=sign_in and names the account", async () => {
    pathname = "/admin/timeline";
    currentSearch = "source=sign_in";
    route = (path) =>
      path === "/v1/admin/timeline"
        ? {
            status: 200,
            body: {
              items: [
                entry({
                  source: "sign_in",
                  actor: USER,
                  actorType: "HUMAN",
                  actorDisplay: "ree@example.com",
                  outcome: "success",
                  eventType: "interactive_sign_in",
                  severity: "low",
                  targetLabel: "Method: Password · DE",
                  href: `/admin/users/${USER}`,
                }),
              ],
              nextCursor: null,
              hiddenSystemEvents: null,
            },
          }
        : null;
    await mount(<AdminTimelinePage />, "/v1/admin/timeline");
    expect(callsTo("/v1/admin/timeline")[0].query.get("source")).toBe("sign_in");
    await waitFor(() => expect(screen.getByText("ree@example.com")).toBeTruthy());
    expect(screen.getAllByText("Sign-in").length).toBeGreaterThan(0);
    // The system toggle belongs to the security-event view, not to sign-ins.
    expect(screen.queryByTestId("admin-timeline-system-toggle")).toBeNull();
  });
});

// ===========================================================================
// PRA-D-02 — People empty-search hint
// ===========================================================================

describe("PRA-D-02 — People says a lead's address is not an account", () => {
  it("shows the lead hint with a link to the inbox, only on an empty result", async () => {
    pathname = "/admin/users";
    currentSearch = "search=lead%40example.com";
    route = (path) => {
      if (path === "/v1/admin/users") {
        return {
          status: 200,
          body: {
            items: [],
            page: 1,
            pageSize: 25,
            total: 0,
            totalPages: 0,
            population: "registered",
            populations: null,
            nonAccountMatches: { contactSales: true, demoRequest: true, invitation: false },
          },
        };
      }
      if (path === "/v1/admin/lifecycle-requests") {
        return { status: 200, body: { items: [], page: 1, pageSize: 25, total: 0, totalPages: 0, view: "outstanding", order: "oldest_first", totals: { outstanding: { closure: 0, dataExport: 0, total: 0 }, all: { closure: 0, dataExport: 0, total: 0 } }, oldestOutstandingRequestedAtUtc: null } };
      }
      return null;
    };
    await mount(<AdminPeoplePage />, "/v1/admin/users");
    const hint = await waitFor(() => screen.getByTestId("admin-people-non-account-hint"));
    expect(hint.textContent).toMatch(/matches a sales lead, not an account/);
    expect(hint.textContent).toMatch(/matches a demo request, not an account/);
    const items = Array.from(hint.querySelectorAll("li")).map((li) => li.textContent ?? "");
    expect(items).toHaveLength(2);
    expect(items.join(" ")).not.toMatch(/invitation/);
    const hrefs = Array.from(hint.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/admin/contact-sales", "/admin/demo-requests"]);
  });
});
