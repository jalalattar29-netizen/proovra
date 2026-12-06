/**
 * PRA-B-14 (post-release audit, 2026-12-06) — a Free (non-admin) deep link to
 * /operations/batch-analysis was bounced to /home without a word. It now gets
 * the plan-restriction state on the page, as /operations/quotas does
 * (B7A-F-007). The gate is unchanged: the page body never mounts and nothing
 * is fetched; a plan that includes the surface still renders it; a platform
 * admin passes the web gate but the API still refuses, and the page says
 * "not included" (no paid entitlement for admins).
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/operations/batch-analysis",
  useRouter: () => ({ replace, push: () => {} }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("../../app/providers", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/ui/ConfirmActionModal", () => ({
  useConfirmAction: () => ({ confirm: async () => true }),
}));
const addToast = vi.fn();
vi.mock("../../components/ui", () => ({
  useToast: () => ({ addToast }),
  Skeleton: () => null,
}));
vi.mock("../../components/dashboard/DashboardShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { PlatformContextProvider } from "../../lib/platform-context";
import BatchAnalysisPage from "../../app/(app)/operations/batch-analysis/page";
import {
  AUTHORITY_SCHEMA_VERSION,
  CAPABILITY_SCHEMA_VERSION,
  NAVIGATION_SCHEMA_VERSION,
} from "../../lib/platform-context/types";

const ME = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const PERSONAL = "11111111-1111-4111-8111-111111111111";

function envelope(opts: { plan: "FREE" | "PRO"; isPlatformAdmin?: boolean }): unknown {
  return {
    authoritySchemaVersion: AUTHORITY_SCHEMA_VERSION,
    capabilitySchemaVersion: CAPABILITY_SCHEMA_VERSION,
    navigationSchemaVersion: NAVIGATION_SCHEMA_VERSION,
    capabilities: {},
    diagnostics: { requestId: "test" },
    workspace: { id: PERSONAL, name: "W", status: "active", scope: "PERSONAL" },
    account: { userId: ME, email: null, displayName: "Me", accountPlan: opts.plan, accountStatus: "active" },
    personalSpace: { status: "active", id: PERSONAL, label: "Personal Space", ownerUserId: ME, plan: opts.plan },
    organizations: [],
    activeSpace: { type: "PERSONAL", id: PERSONAL, displayName: "Personal Space", roleLabel: "Owner", plan: opts.plan },
    contextOptions: {
      personalSpace: { workspaceId: PERSONAL, name: "Personal Space", kind: "PERSONAL", role: "OWNER", lifecycleStatus: "active" },
      ownedWorkspaces: [],
      sharedWorkspaces: [],
      organizations: [],
      activeContext: { workspaceId: PERSONAL, kind: "PERSONAL", organizationId: null, displayName: "W" },
    },
    flags: { isEnterpriseWorkspace: false },
    platform: { isPlatformAdmin: opts.isPlatformAdmin === true },
    planFeatures: { professionalSurfacesIncluded: opts.plan === "PRO" },
  };
}

let batchReply: { status: number; body: unknown } = { status: 200, body: { data: [] } };
let batchHits = 0;
beforeEach(() => {
  replace.mockReset();
  addToast.mockReset();
  batchHits = 0;
  batchReply = { status: 200, body: { data: [] } };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, "");
      if (path.startsWith("/v1/batch-analysis")) {
        batchHits += 1;
        return new Response(JSON.stringify(batchReply.body), {
          status: batchReply.status,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(env: unknown) {
  return render(
    <PlatformContextProvider testEnvelope={env as never}>
      <BatchAnalysisPage />
    </PlatformContextProvider>,
  );
}

describe("PRA-B-14: a Free deep link to batch analysis is told why", () => {
  it("renders the plan-restriction state on the page, never a silent redirect, and fetches nothing", async () => {
    mount(envelope({ plan: "FREE" }));
    const state = await screen.findByTestId("surface-gate-forbidden");
    expect(state.textContent).toContain("Batch analysis is part of the Pro plan");
    expect(state.textContent).toContain("isn't included in this workspace's current plan");
    expect(replace).not.toHaveBeenCalled();
    expect(document.querySelector("[data-batch-list-state]")).toBeNull();
    expect(batchHits).toBe(0);
  });

  it("a plan that includes the surface still renders the console", async () => {
    mount(envelope({ plan: "PRO" }));
    await waitFor(() => expect(batchHits).toBeGreaterThan(0));
    expect(screen.queryByTestId("surface-gate-forbidden")).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("a platform admin on a Free workspace passes the web gate, and the API refusal reads 'not included'", async () => {
    batchReply = {
      status: 403,
      body: {
        error: {
          code: "ENTITLEMENT_REQUIRED",
          message: "Batch analysis and Quotas & usage are included on Pro and above.",
          details: { entitlement: "PROFESSIONAL_SURFACES" },
        },
      },
    };
    mount(envelope({ plan: "FREE", isPlatformAdmin: true }));
    await waitFor(() => expect(document.querySelector("[data-batch-list-state]")).not.toBeNull());
    expect(document.querySelector("[data-batch-list-state]")!.getAttribute("data-batch-list-state")).toBe("not_included");
    expect(addToast).not.toHaveBeenCalled();
  });
});
