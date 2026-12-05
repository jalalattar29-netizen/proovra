/**
 * OA-25 / OA-27 — the entry points, rendered.
 *
 *   - The account menu shows ONE "Platform admin" item, in its own named
 *     group, to a platform administrator and to nobody else; it is a
 *     `menuitem` the menu's arrow keys reach; an administrator whose session
 *     still owes the second factor sees "verification required" in the item's
 *     accessible name.
 *   - The command palette finds the console by name for an administrator and
 *     not for anybody else.
 *   - The Operations sub-navigation is a named landmark of real links, marks
 *     the current page, and keeps related tools behind one native disclosure.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/operations/health",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("../../components/app-shell-v2/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("../../components/language-switcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("../../components/operational", () => ({ GlobalRuntimeIndicator: () => null }));

type Platform = { isPlatformAdmin: boolean; adminSessionVerification?: "VERIFIED" | "REQUIRED" | null };
const state = vi.hoisted(() => ({
  platform: { isPlatformAdmin: false } as Platform,
  capabilities: { ACCOUNT_SETTINGS_VIEW: true, ACCOUNT_BILLING_VIEW: true } as Record<string, boolean>,
  activeSpace: { type: "PERSONAL", id: "personal-1", displayName: "Personal Space" } as {
    type: "PERSONAL" | "ORGANIZATION";
    id: string;
    displayName: string;
  },
  flags: { isEnterpriseWorkspace: false },
  planFeatures: {} as Record<string, boolean>,
}));

vi.mock("../../lib/platform-context", async (original) => {
  const envelope = () => ({
    user: { firstName: "Ada", lastName: "Admin", email: "ada@example.com", avatarUrl: null },
    platform: state.platform,
    activeSpace: state.activeSpace,
    personalSpace: { id: "personal-1", status: "active" },
    capabilities: state.capabilities,
    organizations: [],
    account: { accountPlan: "PRO" },
    flags: state.flags,
    planFeatures: state.planFeatures,
    contextOptions: {
      personalSpace: { workspaceId: "personal-1", name: "Personal Space", role: "OWNER" },
      ownedWorkspaces: [],
      organizations: [],
    },
  });
  return {
    ...(await original<typeof import("../../lib/platform-context")>()),
    usePlatformContext: () => ({ envelope: envelope(), state: { name: "READY" }, switchWorkspace: vi.fn() }),
    useWorkspaceFragment: () => ({ id: state.activeSpace.id, status: "active" }),
    usePersonalSpaceFragment: () => ({ id: "personal-1", status: "active" }),
  };
});

import { AppAccountToolbar } from "../../components/app-shell-v2/AppAccountToolbar";
import { CommandPalette } from "../../components/navigation/CommandPalette";
import { OperationsSubNav } from "../../components/navigation/SectionSubNav";

afterEach(() => {
  cleanup();
  state.platform = { isPlatformAdmin: false };
  state.capabilities = { ACCOUNT_SETTINGS_VIEW: true, ACCOUNT_BILLING_VIEW: true };
  state.activeSpace = { type: "PERSONAL", id: "personal-1", displayName: "Personal Space" };
  state.flags = { isEnterpriseWorkspace: false };
  state.planFeatures = {};
});

function openAccountMenu() {
  render(<AppAccountToolbar onLogout={() => {}} />);
  const account = document.querySelector<HTMLButtonElement>(".app-topbar-v2-user");
  if (!account) throw new Error("account button missing");
  account.focus();
  act(() => {
    fireEvent.keyDown(account, { key: "Enter" });
  });
  return screen.getByRole("menu", { name: "Account" });
}

describe("OA-25 — Platform admin in the account menu", () => {
  it("a platform administrator gets one item, in a group named for platform administration", () => {
    state.platform = { isPlatformAdmin: true, adminSessionVerification: "VERIFIED" };
    const menu = openAccountMenu();
    const group = within(menu).getByRole("group", { name: "Platform administration" });
    const items = within(group).getAllByRole("menuitem");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("href")).toBe("/admin");
    expect(items[0].textContent).toBe("Platform admin");
    expect(items[0].getAttribute("data-account-menu-item-state")).toBe("READY");
    // Distinct from tenant administration: nothing else in the menu leads to /admin.
    const toAdmin = within(menu)
      .getAllByRole("menuitem")
      .filter((el) => (el.getAttribute("href") ?? "").startsWith("/admin"));
    expect(toAdmin).toHaveLength(1);
  });

  it("the arrow keys reach it", () => {
    state.platform = { isPlatformAdmin: true };
    const menu = openAccountMenu();
    const items = within(menu).getAllByRole("menuitem");
    const target = items.find((el) => el.getAttribute("href") === "/admin");
    expect(target).toBeDefined();
    for (let i = 0; i < items.length && document.activeElement !== target; i += 1) {
      act(() => {
        fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowDown" });
      });
    }
    expect(document.activeElement).toBe(target);
  });

  it("an administrator who still owes the second factor keeps the item, named with the state", () => {
    state.platform = { isPlatformAdmin: true, adminSessionVerification: "REQUIRED" };
    const menu = openAccountMenu();
    const item = within(menu).getByRole("menuitem", { name: "Platform admin, Verification required" });
    expect(item.getAttribute("href")).toBe("/admin");
    expect(item.getAttribute("data-account-menu-item-state")).toBe("VERIFICATION_REQUIRED");
    expect(item.querySelector("[data-account-menu-item-note]")?.textContent).toBe("Verification required");
  });

  it("a non-administrator gets no item and no group, even with a verification value present", () => {
    state.platform = { isPlatformAdmin: false, adminSessionVerification: "VERIFIED" };
    const menu = openAccountMenu();
    expect(within(menu).queryByRole("group", { name: "Platform administration" })).toBeNull();
    expect(menu.querySelector('[data-account-menu-item="platform.admin"]')).toBeNull();
    expect(menu.querySelector('a[href^="/admin"]')).toBeNull();
  });
});

async function searchPalette(text: string) {
  const { container } = render(<CommandPalette />);
  await act(async () => {
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  });
  const input = container.querySelector("[data-command-palette-input]") as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { value: text } });
  });
  return container;
}

describe("OA-25 — Platform admin in the command palette", () => {
  it("an administrator finds the console by name, first", async () => {
    state.platform = { isPlatformAdmin: true, adminSessionVerification: "VERIFIED" };
    const container = await searchPalette("platform admin");
    const first = container.querySelector("[data-command-palette-result-id]");
    expect(first?.getAttribute("data-command-palette-result-id")).toBe("platform.admin");
    expect(container.querySelector("[data-command-palette-admin-verification]")).toBeNull();
  });

  it("says verification required on the row when the session owes the second factor", async () => {
    state.platform = { isPlatformAdmin: true, adminSessionVerification: "REQUIRED" };
    const container = await searchPalette("platform admin");
    const row = container.querySelector('[data-command-palette-result-id="platform.admin"]');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain("Verification required");
  });

  it("nobody else is offered it", async () => {
    const container = await searchPalette("platform admin");
    expect(container.querySelector('[data-command-palette-result-id="platform.admin"]')).toBeNull();
  });
});

describe("OA-26 — Quotas and Batch analysis in the command palette", () => {
  it("an entitled account finds them", async () => {
    state.capabilities = { ...state.capabilities, DASHBOARD_VIEW: true };
    state.planFeatures = { professionalSurfacesIncluded: true };
    const container = await searchPalette("quota");
    expect(container.querySelector('[data-command-palette-result-id="dashboard.quotas"]')).not.toBeNull();
  });

  it("an account whose plan does not include them is not offered them", async () => {
    state.capabilities = { ...state.capabilities, DASHBOARD_VIEW: true };
    state.planFeatures = { professionalSurfacesIncluded: false };
    const container = await searchPalette("quota");
    expect(container.querySelector('[data-command-palette-result-id="dashboard.quotas"]')).toBeNull();
  });
});

describe("OA-27 — Operations sub-navigation", () => {
  it("is a named landmark of links to the pages this actor can open, with the current page marked", () => {
    state.activeSpace = { type: "ORGANIZATION", id: "org-ws", displayName: "Acme" };
    state.flags = { isEnterpriseWorkspace: true };
    state.capabilities = {
      OPERATIONS_VIEW: true,
      OPERATIONS_SUPPRESS: true,
      WORKSPACE_HEALTH_VIEW: true,
      AUTOMATION_VIEW: true,
      ANALYTICS_VIEW: true,
      GOVERNANCE_VIEW: true,
    };
    render(<OperationsSubNav />);
    const nav = screen.getByRole("navigation", { name: "Operations sections" });
    const links = within(nav).getAllByRole("link");
    const hrefs = links.map((l) => l.getAttribute("href"));
    for (const h of ["/operations", "/operations/health", "/operations/reliability", "/operations/automation", "/operations/analytics"]) {
      expect(hrefs).toContain(h);
    }
    // No plan feature for the usage pages → not offered.
    expect(hrefs).not.toContain("/operations/quotas");
    // Every link has a visible name and is in the tab order.
    for (const l of links) {
      expect((l.textContent ?? "").trim().length).toBeGreaterThan(0);
      expect(l.getAttribute("tabindex")).toBeNull();
    }
    const current = links.filter((l) => l.getAttribute("aria-current") === "page");
    expect(current.map((l) => l.getAttribute("href"))).toEqual(["/operations/health"]);
    // Related tools: one native disclosure, not more permanent tabs.
    const details = nav.querySelector("details[data-section-subnav-related]");
    expect(details).not.toBeNull();
    expect(details?.querySelector("summary")?.textContent).toMatch(/^Related tools \(\d+\)$/);
    const related = Array.from(details!.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(related).toContain("/trust-center/status");
    expect(related).toContain("/executive");
  });

  it("offers a Personal Pro operator their own pages and nothing organization-only", () => {
    state.capabilities = { OPERATIONS_VIEW: true, WORKSPACE_HEALTH_VIEW: true, DASHBOARD_VIEW: true };
    state.planFeatures = { professionalSurfacesIncluded: true };
    render(<OperationsSubNav />);
    const nav = screen.getByRole("navigation", { name: "Operations sections" });
    const hrefs = within(nav).getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(hrefs).toEqual(["/operations", "/operations/health", "/operations/quotas", "/operations/batch-analysis"]);
    expect(nav.querySelector("details")).toBeNull();
  });

  it("renders nothing when there is nothing to navigate between", () => {
    state.capabilities = {};
    const { container } = render(<OperationsSubNav />);
    expect(container.querySelector("nav")).toBeNull();
  });
});
