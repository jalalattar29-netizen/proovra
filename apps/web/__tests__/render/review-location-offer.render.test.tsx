/**
 * Closure 2026-11-29 (CTX-3) — a direct link to a review that lives in another
 * workspace the viewer belongs to. Before: "This is not available… Retry", with
 * no way forward. Now the page asks the server where the review lives (answered
 * only to someone who could open it there) and offers the switch, naming the
 * workspace from the viewer's own context options. Nothing moves until they
 * choose; an answer outside those options, or a 404, offers nothing.
 *
 * Real page and real apiFetch over a stubbed network; RTL cleanup().
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import ReviewWorkspacePage from "../../app/(app)/reviewer-ops/[reviewId]/page";
import { reviewLocationOffer } from "../../lib/reviewer-workspace/review-location-offer";

const ACTIVE = "44444444-4444-4444-8444-444444444444";
const OTHER_TEAM = "55555555-5555-4555-8555-555555555555";
const W = "22222222-2222-4222-8222-222222222222";

const ctx = vi.hoisted(() => ({
  switchWorkspace: vi.fn(async () => true),
  options: null as unknown,
}));

vi.mock("../../lib/platform-context", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform-context")>()),
  useActiveSpaceId: () => "44444444-4444-4444-8444-444444444444",
  useOptionalPlatformContext: () => ({
    envelope: { capabilities: {}, contextOptions: ctx.options },
    switchWorkspace: ctx.switchWorkspace,
  }),
}));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/presence/PresenceIndicator", () => ({ PresenceIndicator: () => null }));
vi.mock("../../components/ai-copilot/ReviewerCopilotPanel", () => ({ ReviewerCopilotPanel: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/reviewer-ops/22222222-2222-4222-8222-222222222222",
  useParams: () => ({ reviewId: "22222222-2222-4222-8222-222222222222" }),
}));

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function options(shared: Array<{ workspaceId: string; name: string }>) {
  return {
    personalSpace: { workspaceId: ACTIVE, name: "Personal Space", kind: "PERSONAL", role: "OWNER", lifecycleStatus: "active" },
    ownedWorkspaces: [],
    sharedWorkspaces: shared.map((s) => ({ ...s, kind: "PERSONAL", role: "MEMBER", lifecycleStatus: "active" })),
    organizations: [],
    activeContext: { workspaceId: ACTIVE, kind: "PERSONAL", organizationId: null, displayName: null },
  };
}

let locationAnswer: () => Response;
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  ctx.switchWorkspace.mockClear();
  ctx.options = options([{ workspaceId: OTHER_TEAM, name: "Rivera's workspace" }]);
  locationAnswer = () => json(200, { workspaceId: OTHER_TEAM });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, "");
      calls.push(path);
      if (path === `/v1/reviewer-ops/reviews/${W}/location`) return locationAnswer();
      if (path.startsWith(`/v1/reviewer-ops/workspace/${W}`)) {
        return json(404, { error: { code: "REVIEW_WORKFLOW_NOT_FOUND", details: null } });
      }
      return json(200, {});
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CTX-3 — a review in another workspace the viewer belongs to", () => {
  it("names the workspace and switches only when the viewer chooses", async () => {
    render(<ReviewWorkspacePage />);
    const offer = await waitFor(() => {
      const el = document.querySelector(`[data-review-location-offer="${OTHER_TEAM}"]`);
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(offer.textContent).toContain("This review is in Rivera's workspace");
    expect(ctx.switchWorkspace).not.toHaveBeenCalled();
    expect(document.querySelector("[data-reviewer-load-error]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Switch to Rivera's workspace" }));
    await waitFor(() => expect(ctx.switchWorkspace).toHaveBeenCalledWith(OTHER_TEAM));
  });

  it("a 404 from the location route keeps the ordinary load error and offers nothing", async () => {
    locationAnswer = () => json(404, { error: { code: "REVIEW_WORKFLOW_NOT_FOUND", details: null } });
    render(<ReviewWorkspacePage />);
    await waitFor(() => expect(calls).toContain(`/v1/reviewer-ops/reviews/${W}/location`));
    await waitFor(() => expect(document.querySelector("[data-reviewer-load-error]")).not.toBeNull());
    expect(document.querySelector("[data-review-location-offer]")).toBeNull();
  });

  it("a workspace outside the viewer's own context options is never offered", async () => {
    ctx.options = options([]);
    render(<ReviewWorkspacePage />);
    await waitFor(() => expect(calls).toContain(`/v1/reviewer-ops/reviews/${W}/location`));
    await waitFor(() => expect(document.querySelector("[data-reviewer-load-error]")).not.toBeNull());
    expect(document.querySelector("[data-review-location-offer]")).toBeNull();
  });
});

describe("reviewLocationOffer — the pure rule", () => {
  const opts = options([{ workspaceId: OTHER_TEAM, name: "Rivera's workspace" }]) as never;
  it("no offer for the workspace already active, for an unknown id, or without options", () => {
    expect(reviewLocationOffer(opts, ACTIVE, ACTIVE)).toBeNull();
    expect(reviewLocationOffer(opts, "66666666-6666-4666-8666-666666666666", ACTIVE)).toBeNull();
    expect(reviewLocationOffer(null, OTHER_TEAM, ACTIVE)).toBeNull();
    expect(reviewLocationOffer(opts, null, ACTIVE)).toBeNull();
  });
  it("names a shared workspace, and the viewer's own Personal Space as such", () => {
    expect(reviewLocationOffer(opts, OTHER_TEAM.toUpperCase(), ACTIVE)).toEqual({ workspaceId: OTHER_TEAM, name: "Rivera's workspace" });
    expect(reviewLocationOffer(opts, ACTIVE, OTHER_TEAM)).toEqual({ workspaceId: ACTIVE, name: "your Personal Space" });
  });
});
