/**
 * OWNER ADMINISTRATION REMEDIATION — People and the lifecycle queue, rendered.
 *
 * Mounts the REAL pages over the REAL `apiFetch` (only `fetch` is stubbed), so
 * a failure reaches the page in the shape production gives it.
 *
 *   OA-29  a failed People load showed the failure AND "No people" /
 *          "Page 1 of 0".
 *   OA-35  the page number was not in the URL, so Back from a person returned
 *          to page one.
 *   OA-05  every identity row was listed as a person, with no status, no
 *          sign-in mode, and MFA "Enrolled" for an unfinished enrolment.
 *   OA-04  one "Last login" column, empty for a person who was signed in.
 *   OA-06  a failed lifecycle-queue load said "Nobody has an outstanding …
 *          request. This is a real zero"; the queue showed the newest rows.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

let currentSearch = "";
let replaced: string[] = [];
let pushed: string[] = [];
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => {
      pushed.push(href);
    },
    replace: (href: string) => {
      replaced.push(href);
      // The address really changes, as the router would make it.
      currentSearch = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
    },
    back: () => {},
  }),
  useSearchParams: () => new URLSearchParams(currentSearch),
  usePathname: () => "/admin/users",
  useParams: () => ({}),
}));

import { ToastProvider } from "../../components/ui";
import AdminPeoplePage from "../../app/(app)/admin/users/page";
import { LifecycleRequestQueue } from "../../app/(app)/admin/users/_sections/LifecycleRequestQueue";

type Call = { path: string; query: URLSearchParams };
let calls: Call[] = [];
let usersReply: (q: URLSearchParams) => { status: number; body: unknown };
let lifecycleReply: (q: URLSearchParams) => { status: number; body: unknown };

const POPULATIONS = {
  registeredAccounts: 19,
  unverifiedAccounts: 3,
  guestIdentities: 204,
  closedAccounts: 2,
  allIdentities: 225,
  managedAccounts: 4,
  workspaceMemberships: 61,
  organizationMemberships: 12,
  liveWorkspaces: 23,
};

function person(over: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    email: "ada@example.com",
    name: "Ada Example",
    createdAt: "2026-11-01T10:00:00.000Z",
    provider: "EMAIL",
    accountStatus: "ACTIVE",
    emailVerifiedAt: "2026-11-01T10:05:00.000Z",
    authentication: { methods: ["PASSWORD"], managed: false, managedSource: null, managingOrganizationId: null, provisionedBy: null },
    registrationChannel: "web",
    platformRole: null,
    platformAuthority: null,
    accountTier: "FREE",
    subscriptions: [],
    pendingCancellation: false,
    hasLiveSubscription: false,
    personalWorkspaceId: null,
    ownedWorkspaceCount: 0,
    workspaceMembershipsCount: 1,
    orgMembershipsCount: 0,
    mfaEnrolled: false,
    mfaEnrollmentPending: false,
    lastSignInAt: "2026-12-01T09:00:00.000Z",
    lastLoginAt: "2026-12-01T09:00:00.000Z",
    lastActivityAt: "2026-12-03T15:30:00.000Z",
    memberships: { active: 1, suspended: 0, revoked: 0 },
    country: null,
    timezone: null,
    riskStatus: null,
    ...over,
  };
}

function usersPage(items: unknown[], over: Record<string, unknown> = {}) {
  return {
    status: 200,
    body: { items, page: 1, pageSize: 25, total: items.length, totalPages: items.length ? 1 : 0, population: "registered", populations: POPULATIONS, timeZone: "UTC", ...over },
  };
}

const EMPTY_LIFECYCLE = {
  status: 200,
  body: {
    items: [],
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
    view: "outstanding",
    order: "oldest_first",
    totals: { outstanding: { closure: 0, dataExport: 0, total: 0 }, all: { closure: 4, dataExport: 2, total: 6 } },
    oldestOutstandingRequestedAtUtc: null,
  },
};

beforeEach(() => {
  calls = [];
  replaced = [];
  pushed = [];
  currentSearch = "";
  usersReply = () => usersPage([person()]);
  lifecycleReply = () => EMPTY_LIFECYCLE;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://api.test.invalid");
      calls.push({ path: url.pathname, query: url.searchParams });
      const reply =
        url.pathname === "/v1/admin/users"
          ? usersReply(url.searchParams)
          : url.pathname === "/v1/admin/lifecycle-requests"
            ? lifecycleReply(url.searchParams)
            : { status: 404, body: { error: { code: "not_found", message: "unrouted" } } };
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const userCalls = () => calls.filter((c) => c.path === "/v1/admin/users");
const lifecycleCalls = () => calls.filter((c) => c.path === "/v1/admin/lifecycle-requests");

async function mountPeople() {
  await act(async () => {
    render(
      <ToastProvider>
        <AdminPeoplePage />
      </ToastProvider>,
    );
  });
  await waitFor(() => expect(userCalls().length).toBeGreaterThan(0));
  await act(async () => {});
}

async function mountQueue() {
  await act(async () => {
    render(
      <ToastProvider>
        <LifecycleRequestQueue />
      </ToastProvider>,
    );
  });
  await waitFor(() => expect(lifecycleCalls().length).toBeGreaterThan(0));
  await act(async () => {});
}

describe("OA-29 — a failed People load shows the failure and nothing else", () => {
  for (const [label, reply] of [
    ["a nested server error", { status: 500, body: { error: { code: "INTERNAL_ERROR", message: "boom" } } }],
    ["a flat server error", { status: 500, body: { message: "upstream exploded" } }],
    ["a refusal", { status: 403, body: { error: { code: "FORBIDDEN", message: "Admin access required" } } }],
  ] as const) {
    it(`${label}: no "No people", no "Page 1 of 0", no pager`, async () => {
      usersReply = () => reply;
      await mountPeople();
      await waitFor(() => expect(document.querySelector("[data-admin-read-failure]")).not.toBeNull());

      const text = document.body.textContent ?? "";
      expect(text).not.toMatch(/No people/);
      expect(text).not.toMatch(/Page \d+ of 0/);
      expect(text).not.toMatch(/Page 1 of/);
      expect(screen.queryByTestId("people-result-count")).toBeNull();
      expect(screen.queryByTestId("people-pager")).toBeNull();
      // And it does not claim the list is empty for the filters.
      expect(text).not.toMatch(/No account matches/);
    });
  }

  it("a successful empty answer is the one case that says nothing matches — still without 'Page 1 of 0'", async () => {
    usersReply = () => usersPage([]);
    await mountPeople();
    await waitFor(() => expect(screen.getByTestId("people-result-count")).toBeTruthy());
    expect(screen.getByTestId("people-result-count").textContent).toMatch(/No accounts match/);
    expect(document.body.textContent).not.toMatch(/Page \d+ of 0/);
    expect(screen.queryByTestId("people-pager")).toBeNull();
    expect(document.querySelector("[data-admin-read-failure]")).toBeNull();
  });
});

describe("OA-35 — the page is part of the address", () => {
  it("a URL naming page 2 with a filter opens page 2 with that filter", async () => {
    currentSearch = "tier=PRO&page=2";
    usersReply = (q) => usersPage([person()], { page: Number(q.get("page")), total: 60, totalPages: 3 });
    await mountPeople();
    const first = userCalls()[0]!;
    expect(first.query.get("page")).toBe("2");
    expect(first.query.get("tier")).toBe("PRO");
    await waitFor(() => expect(screen.getByTestId("people-pager").textContent).toMatch(/Page 2 of 3/));
  });

  it("moving to the next page writes it to the address, and the row link carries it back", async () => {
    usersReply = (q) => usersPage([person()], { page: Number(q.get("page")), total: 60, totalPages: 3 });
    await mountPeople();
    await waitFor(() => expect(screen.getByTestId("people-pager").textContent).toMatch(/Page 1 of 3/));
    expect(replaced.some((h) => /page=/.test(h))).toBe(false); // page one is the bare address

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    });
    await waitFor(() => expect(userCalls().at(-1)!.query.get("page")).toBe("2"));
    await waitFor(() => expect(replaced.at(-1)).toMatch(/[?&]page=2/));

    // Opening a row carries the list state (now including the page) so the
    // detail page's return link — and Back — land on page 2.
    await act(async () => {
      fireEvent.click(screen.getByText("ada@example.com"));
    });
    await waitFor(() => expect(pushed.length).toBe(1));
    expect(decodeURIComponent(pushed[0]!)).toMatch(/page=2/);
  });

  it("changing a filter starts again from page one", async () => {
    currentSearch = "page=3";
    usersReply = (q) => usersPage([person()], { page: Number(q.get("page")), total: 80, totalPages: 4 });
    await mountPeople();
    expect(userCalls()[0]!.query.get("page")).toBe("3");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Guest identities/ }));
    });
    await waitFor(() => expect(userCalls().at(-1)!.query.get("population")).toBe("guest"));
    expect(userCalls().at(-1)!.query.get("page")).toBe("1");
  });
});

describe("OA-05 / OA-04 / OA-02 — what the roster lists and says", () => {
  it("lists registered accounts by default and shows each population's own total", async () => {
    await mountPeople();
    expect(userCalls()[0]!.query.get("population")).toBe("registered");
    const total = (p: string) => document.querySelector(`[data-population-total="${p}"]`)?.textContent;
    await waitFor(() => expect(total("registered")).toBe("19"));
    expect(total("guest")).toBe("204");
    expect(total("closed")).toBe("2");
    expect(total("all")).toBe("225");
    expect(document.querySelector('[data-population="registered"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector('[data-population="guest"]')!.getAttribute("aria-pressed")).toBe("false");
    // Memberships and workspaces are named as different things from accounts.
    const explain = screen.getByTestId("people-population-explain").textContent ?? "";
    expect(explain).toMatch(/61 workspace memberships/);
    expect(explain).toMatch(/23 live workspaces/);
    expect(explain).toMatch(/3 of the accounts are not verified/);
  });

  it("each row states its status, sign-in mode, channel, MFA truth, last sign-in and last activity", async () => {
    usersReply = () =>
      usersPage([
        person({ id: "a", email: "verified@example.com" }),
        person({ id: "b", email: "unverified@example.com", accountStatus: "UNVERIFIED", emailVerifiedAt: null, registrationChannel: "native", lastSignInAt: null, lastLoginAt: null, lastActivityAt: null }),
        person({
          id: "c",
          email: "managed@example.com",
          authentication: { methods: ["SSO_SAML"], managed: true, managedSource: "SAML", managingOrganizationId: "org", provisionedBy: "SAML" },
          registrationChannel: "unknown",
        }),
        person({ id: "d", email: "scim@example.com", authentication: { methods: [], managed: true, managedSource: "SCIM", managingOrganizationId: null, provisionedBy: "SCIM" } }),
        person({ id: "e", email: "half-mfa@example.com", mfaEnrolled: false, mfaEnrollmentPending: true }),
        person({ id: "f", email: "mfa@example.com", mfaEnrolled: true }),
      ]);
    await mountPeople();
    await waitFor(() => expect(screen.getByText("unverified@example.com")).toBeTruthy());
    const row = (email: string) => screen.getByText(email).closest("tr")!.textContent ?? "";

    expect(row("verified@example.com")).toMatch(/Active/);
    expect(row("verified@example.com")).toMatch(/Password/);
    expect(row("verified@example.com")).toMatch(/Web/);
    expect(row("unverified@example.com")).toMatch(/Not verified/);
    expect(row("unverified@example.com")).toMatch(/Mobile app/);
    // OA-05 — a managed account used to read "Email".
    expect(row("managed@example.com")).toMatch(/SSO \(SAML\)/);
    expect(row("managed@example.com")).toMatch(/Managed · SAML/);
    expect(row("managed@example.com")).toMatch(/Unknown/); // channel not recorded
    expect(row("scim@example.com")).toMatch(/SCIM-provisioned/);
    // OA-05 — an unfinished enrolment is not "Enrolled".
    expect(row("half-mfa@example.com")).toMatch(/Not finished/);
    expect(row("half-mfa@example.com")).not.toMatch(/Enrolled/);
    expect(row("mfa@example.com")).toMatch(/Enrolled/);

    // OA-04 — two separate columns.
    const headers = Array.from(document.querySelectorAll("th")).map((th) => th.textContent ?? "");
    expect(headers.some((h) => /Last sign-in/.test(h))).toBe(true);
    expect(headers.some((h) => /Last activity/.test(h))).toBe(true);
    expect(headers.some((h) => /^Status/.test(h))).toBe(true);

    // One time zone, stated once.
    expect(screen.getByTestId("people-timezone-note").textContent).toMatch(/Every date and time on this page is shown in /);
  });

  it("the account-state filters are sent to the server and written to the address", async () => {
    currentSearch = "verification=unverified&registrationChannel=native&mfa=none&management=self";
    await mountPeople();
    const q = userCalls()[0]!.query;
    expect(q.get("verification")).toBe("unverified");
    expect(q.get("registrationChannel")).toBe("native");
    expect(q.get("mfa")).toBe("none");
    expect(q.get("management")).toBe("self");
  });
});

describe("OA-06 — account lifecycle requests", () => {
  it("a failed load is a failure, never 'a real zero'", async () => {
    lifecycleReply = () => ({ status: 500, body: { error: { code: "INTERNAL_ERROR", message: "boom" } } });
    await mountQueue();
    await waitFor(() => expect(document.querySelector("[data-admin-read-failure]")).not.toBeNull());
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/real zero/i);
    expect(text).not.toMatch(/Nobody (has|is)/);
    expect(text).not.toMatch(/No outstanding lifecycle requests/);
    expect(screen.queryByTestId("lifecycle-totals")).toBeNull();
    expect(screen.queryByTestId("lifecycle-footer")).toBeNull();
    const shown = document.querySelector("[data-admin-read-failure]")!;
    expect(shown.getAttribute("data-admin-read-failure-kind")).toBe("error");
    expect((shown.textContent ?? "").trim().length).toBeGreaterThan(0);
  });

  it("asks for the outstanding requests, oldest first, and shows totals and pages", async () => {
    const items = Array.from({ length: 25 }, (_, i) => ({
      kind: i % 2 ? "DATA_EXPORT" : "CLOSURE",
      id: `req-${i}`,
      userId: "11111111-1111-4111-8111-111111111111",
      userEmail: `p${i}@example.com`,
      status: "REQUESTED",
      outstanding: true,
      requestedAtUtc: new Date(Date.UTC(2026, 9, 1 + i)).toISOString(),
      completedAtUtc: null,
      failureCode: null,
    }));
    lifecycleReply = (q) => ({
      status: 200,
      body: {
        items,
        page: Number(q.get("page")),
        pageSize: 25,
        total: 170,
        totalPages: 7,
        view: q.get("view"),
        order: q.get("view") === "outstanding" ? "oldest_first" : "newest_first",
        totals: { outstanding: { closure: 130, dataExport: 40, total: 170 }, all: { closure: 137, dataExport: 45, total: 182 } },
        oldestOutstandingRequestedAtUtc: "2026-05-11T08:00:00.000Z",
      },
    });
    await mountQueue();
    const first = lifecycleCalls()[0]!.query;
    expect(first.get("view")).toBe("outstanding");
    expect(first.get("page")).toBe("1");
    // No newest-100 cap: the request names a page size and a page.
    expect(first.get("limit")).toBeNull();
    expect(first.get("pageSize")).toBe("25");

    await waitFor(() => expect(screen.getByTestId("lifecycle-totals").textContent).toMatch(/170 outstanding/));
    expect(screen.getByTestId("lifecycle-totals").textContent).toMatch(/130 account closure/);
    expect(screen.getByTestId("lifecycle-totals").textContent).toMatch(/182 requests ever made/);
    expect(screen.getByTestId("lifecycle-totals").textContent).toMatch(/longest-waiting/);
    expect(screen.getByTestId("lifecycle-result-count").textContent).toMatch(/Showing 1–25 of 170 requests · oldest first/);
    expect(screen.getByTestId("lifecycle-footer").textContent).toMatch(/Page 1 of 7/);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    });
    await waitFor(() => expect(lifecycleCalls().at(-1)!.query.get("page")).toBe("2"));
  });

  it("'nothing outstanding' is said only by an answer that counted none", async () => {
    await mountQueue();
    await waitFor(() => expect(screen.getByText("No outstanding lifecycle requests")).toBeTruthy());
    expect(screen.getByTestId("lifecycle-totals").textContent).toMatch(/0 outstanding/);
    expect(document.querySelector("[data-admin-read-failure]")).toBeNull();
  });
});

describe("OA-24 — the roster shows effective platform authority and where it comes from", () => {
  it("badges an administrator granted by deployment configuration (no database role), names each source, and leaves an ordinary account unbadged", async () => {
    usersReply = () =>
      usersPage([
        person({ id: "u-env", email: "env@example.test", platformRole: null, platformAuthority: { effective: true, sources: ["environment"] } }),
        person({ id: "u-db", email: "db@example.test", platformRole: "admin", platformAuthority: { effective: true, sources: ["database"] } }),
        person({ id: "u-both", email: "both@example.test", platformRole: "admin", platformAuthority: { effective: true, sources: ["database", "environment"] } }),
        person({ id: "u-none", email: "none@example.test", platformRole: null, platformAuthority: { effective: false, sources: [] } }),
        // An API older than the field: read through the database role.
        person({ id: "u-old", email: "old@example.test", platformRole: "admin", platformAuthority: null }),
      ]);
    await mountPeople();
    await waitFor(() => expect(document.querySelectorAll("[data-people-platform-authority]").length).toBe(4));
    const badges = Array.from(document.querySelectorAll("[data-people-platform-authority]")).map((el) => [
      el.getAttribute("data-people-platform-authority"),
      el.textContent,
    ]);
    expect(badges).toEqual([
      ["environment", "Admin Source: deployment configuration"],
      ["database", "Admin Source: database role"],
      ["database+environment", "Admin Source: database role and deployment configuration"],
      ["database", "Admin Source: database role"],
    ]);
  });
});
