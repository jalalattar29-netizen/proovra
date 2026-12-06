/**
 * PRA-B-12 / PRA-B-13 (post-release audit, 2026-12-06) — the Quotas & usage
 * page over the REAL apiFetch (fetch mocked).
 *
 * The API refuses both reads with a nested 403 ENTITLEMENT_REQUIRED when the
 * proven workspace's plan lacks the professional surfaces (enterprise.routes.ts
 * PROFESSIONAL_SURFACES_REFUSAL) — a platform admin included: the API grants
 * no paid entitlement to admins, and the web gates let an admin through, so
 * the page itself must say "not included". A 5xx is a different state, with a
 * working retry, and one failed read must not throw away the other.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const addToast = vi.fn();
vi.mock("../../components/ui", () => ({
  useToast: () => ({ addToast }),
  Skeleton: () => null,
}));
vi.mock("../../app/providers", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/surface/SurfaceGate", () => ({
  SurfaceGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/dashboard/DashboardShell", () => ({
  default: ({
    children,
    title,
    description,
  }: {
    children: React.ReactNode;
    title?: React.ReactNode;
    description?: React.ReactNode;
  }) => (
    <div>
      <h1 data-testid="quotas-title">{title}</h1>
      <div data-testid="quotas-description">{description}</div>
      {children}
    </div>
  ),
}));

import QuotasPage from "../../app/(app)/operations/quotas/page";
import { setActiveWorkspaceId } from "../../lib/api";

type Reply = { status?: number; body?: unknown };
let routes: Record<string, () => Reply> = {};
let hits: string[] = [];

const ENTITLEMENT_REFUSAL: Reply = {
  status: 403,
  body: {
    error: {
      code: "ENTITLEMENT_REQUIRED",
      message: "Batch analysis and Quotas & usage are included on Pro and above.",
      details: { entitlement: "PROFESSIONAL_SURFACES" },
    },
  },
};
const SERVER_ERROR: Reply = {
  status: 500,
  body: { error: { code: "INTERNAL_SERVER_ERROR", message: "Failed to load quotas" } },
};

const QUOTAS = {
  analyses: { limit: 100, used: 12, remaining: 88, resetDate: "2026-12-01T00:00:00.000Z" },
  batchJobs: { limit: null, used: 3, remaining: null },
  apiKeys: { limit: 5, used: 1, remaining: 4 },
  teamMembers: { limit: 10, used: 4, remaining: 6 },
};
const STATS = {
  workspaceId: "team-1",
  dailyAnalyses: { today: 7, thisWeek: 9, thisMonth: 12 },
  costBreakdown: { totalCost: 1.2, thisMonth: 1.2, averagePerAnalysis: 0.1 },
  costBasis: "ILLUSTRATIVE_LIST_RATE_ESTIMATE",
  costIsCharged: false,
  topEvidenceTypes: { photo: 2 },
  activeApiKeys: 1,
  activeBatches: 2,
};

beforeEach(() => {
  cleanup();
  routes = {};
  hits = [];
  addToast.mockReset();
  setActiveWorkspaceId("team-1");
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    hits.push(path);
    const reply = routes[path]?.() ?? { status: 404, body: { error: { code: "not_found" } } };
    return new Response(JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
});

const q = (selector: string) => document.querySelector<HTMLElement>(selector);

describe("PRA-B-12: a plan refusal is a persistent not-included state", () => {
  it("403 ENTITLEMENT_REQUIRED on both reads renders 'not included', no toast and no retry", async () => {
    routes["/v1/quotas"] = () => ENTITLEMENT_REFUSAL;
    routes["/v1/usage-stats"] = () => ENTITLEMENT_REFUSAL;
    render(<QuotasPage />);
    await waitFor(() => expect(q("[data-quotas-load-state]")).not.toBeNull());
    const state = q("[data-quotas-load-state]")!;
    expect(state.getAttribute("data-quotas-load-state")).toBe("not_included");
    expect(state.textContent).toContain("Quotas & usage is not included");
    expect(state.textContent).toContain("not part of this workspace's plan");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(addToast).not.toHaveBeenCalled();
    // No figure is invented beside the refusal.
    expect(screen.queryByText("Today")).toBeNull();
  });

  it("a refusal on one read decides the page even when the other succeeded", async () => {
    routes["/v1/quotas"] = () => ({ body: { data: QUOTAS } });
    routes["/v1/usage-stats"] = () => ENTITLEMENT_REFUSAL;
    render(<QuotasPage />);
    await waitFor(() => expect(q("[data-quotas-load-state]")).not.toBeNull());
    expect(q("[data-quotas-load-state]")!.getAttribute("data-quotas-load-state")).toBe("not_included");
  });

  it("a role refusal (FORBIDDEN) is not called a plan answer", async () => {
    const roleRefusal: Reply = {
      status: 403,
      body: { error: { code: "FORBIDDEN", message: "Your role in this workspace cannot open batch analysis or quotas." } },
    };
    routes["/v1/quotas"] = () => roleRefusal;
    routes["/v1/usage-stats"] = () => roleRefusal;
    render(<QuotasPage />);
    await waitFor(() => expect(q("[data-quotas-load-state]")).not.toBeNull());
    const state = q("[data-quotas-load-state]")!;
    expect(state.getAttribute("data-quotas-load-state")).toBe("forbidden");
    expect(state.textContent).not.toMatch(/plan/);
  });
});

describe("PRA-B-12: a failure is its own state, with a retry that works", () => {
  it("500 on both reads renders 'could not be loaded'; Try again refetches and shows the figures", async () => {
    routes["/v1/quotas"] = () => SERVER_ERROR;
    routes["/v1/usage-stats"] = () => SERVER_ERROR;
    render(<QuotasPage />);
    await waitFor(() => expect(q("[data-quotas-load-state]")).not.toBeNull());
    const state = q("[data-quotas-load-state]")!;
    expect(state.getAttribute("data-quotas-load-state")).toBe("failed");
    expect(state.textContent).toContain("Usage could not be loaded");
    expect(state.textContent).not.toContain("not included");
    expect(addToast).not.toHaveBeenCalled();

    routes["/v1/quotas"] = () => ({ body: { data: QUOTAS } });
    routes["/v1/usage-stats"] = () => ({ body: { data: STATS } });
    const before = hits.length;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    await waitFor(() => expect(screen.getByText("Today")).toBeTruthy());
    expect(hits.slice(before).sort()).toEqual(["/v1/quotas", "/v1/usage-stats"]);
    expect(q("[data-quotas-load-state]")).toBeNull();
  });

  it("a lost answer (network error) is a failure, not a plan denial", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    render(<QuotasPage />);
    await waitFor(() => expect(q("[data-quotas-load-state]")).not.toBeNull());
    expect(q("[data-quotas-load-state]")!.getAttribute("data-quotas-load-state")).toBe("failed");
  });
});

describe("PRA-B-12: one read failed, the other succeeded", () => {
  it("usage-stats failed: the limits that loaded are shown and the failed part is marked", async () => {
    routes["/v1/quotas"] = () => ({ body: { data: QUOTAS } });
    routes["/v1/usage-stats"] = () => SERVER_ERROR;
    render(<QuotasPage />);
    await waitFor(() => expect(q("[data-quotas-load-state='partial']")).not.toBeNull());
    const notice = q("[data-quotas-load-state='partial']")!;
    expect(notice.getAttribute("data-quotas-failed-part")).toBe("usage");
    expect(notice.textContent).toContain("Usage activity could not be loaded");
    // What loaded is on the page.
    expect(screen.getByText("Current Quotas")).toBeTruthy();
    expect(screen.getByText("12 / 100")).toBeTruthy();
    // The failed part is not drawn as zeros.
    expect(screen.queryByText("Today")).toBeNull();

    routes["/v1/usage-stats"] = () => ({ body: { data: STATS } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    await waitFor(() => expect(screen.getByText("Today")).toBeTruthy());
    expect(q("[data-quotas-load-state]")).toBeNull();
  });

  it("quotas failed: the usage activity is shown and the limits are marked as not loaded", async () => {
    routes["/v1/quotas"] = () => SERVER_ERROR;
    routes["/v1/usage-stats"] = () => ({ body: { data: STATS } });
    render(<QuotasPage />);
    await waitFor(() => expect(q("[data-quotas-load-state='partial']")).not.toBeNull());
    const notice = q("[data-quotas-load-state='partial']")!;
    expect(notice.getAttribute("data-quotas-failed-part")).toBe("quotas");
    expect(notice.textContent).toContain("Limits could not be loaded");
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.queryByText("Current Quotas")).toBeNull();
  });
});

describe("PRA-B-13: scope labels match what the API returns", () => {
  it("the page says workspace scope, and marks the batch figures as the caller's own", async () => {
    routes["/v1/quotas"] = () => ({ body: { data: QUOTAS } });
    routes["/v1/usage-stats"] = () => ({ body: { data: STATS } });
    render(<QuotasPage />);
    await waitFor(() => expect(screen.getByText("Current Quotas")).toBeTruthy());
    expect(screen.getByTestId("quotas-title").textContent).toContain("this workspace's usage");
    const description = screen.getByTestId("quotas-description").textContent ?? "";
    expect(description).toContain("counting everyone's activity in it");
    expect(description).toContain("Batch job figures are your own jobs in this workspace");
    expect(description).not.toMatch(/does not show other people/);
    expect(screen.getAllByText("Your Batch Jobs").length).toBeGreaterThan(0);
    expect(screen.getByText("Your Active Batch Jobs")).toBeTruthy();
  });
});
