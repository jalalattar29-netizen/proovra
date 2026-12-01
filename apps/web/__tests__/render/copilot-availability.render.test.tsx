/**
 * Round 2 (2026-11-25, T-091) — the workspace AI policy decides, up front,
 * whether the Reviewer Copilot is offered. The Review page reads `copilots`
 * from the member-safe AI status and passes `aiEnabled` to the panel. Real
 * hook and panel, the real apiFetch over a stubbed fetch, RTL cleanup().
 */
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/platform-context", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform-context")>()),
  useActiveWorkspaceId: () => "44444444-4444-4444-8444-444444444444",
}));

import { ReviewerCopilotPanel } from "../../components/ai-copilot/ReviewerCopilotPanel";
import { useCopilotAvailability } from "../../lib/ai/copilot-availability";

const TEAM = "44444444-4444-4444-8444-444444444444";
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function stubStatus(answer: () => Response) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, "");
      calls.push(path);
      if (path.startsWith("/v1/workspaces/ai-assistance-status")) return answer();
      if (path.startsWith("/v1/reviewer-criteria")) return json(200, { sets: [] });
      return json(200, {});
    }),
  );
  return calls;
}

function Page({ org = false, manager = false }: { org?: boolean; manager?: boolean }) {
  const copilots = useCopilotAvailability(TEAM);
  return (
    <ReviewerCopilotPanel
      reviewId="22222222-2222-4222-8222-222222222222"
      // Closure 2026-11-29 (RP-16) — the page's wiring: offered only when known on.
      aiEnabled={copilots?.reviewer === true}
      aiStatus={copilots === null ? "checking" : copilots.unknown ? "unknown" : "known"}
      offState={copilots?.states?.reviewer ?? null}
      isOrganization={org}
      canManageSettings={manager}
      evidence={[{ id: "e1000000-0000-4000-8000-0000000000c1", title: "Evidence ref 0000C1", analysisRevision: "rev-1", status: "IN_REVIEW" }]}
    />
  );
}

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const OFF = /not available to you in this workspace/i;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("T-091 — the Reviewer Copilot follows the workspace AI policy", () => {
  it("policy denies it in an organization: the panel says so before any run and names Settings → AI", async () => {
    const calls = stubStatus(() => json(200, { status: "DISABLED", features: [], copilots: { reviewer: false, case: false }, copilotStates: { reviewer: "DISABLED_FOR_WORKSPACE", case: "DISABLED_FOR_WORKSPACE" } }));
    render(<Page org />);
    await settle();
    expect(screen.getByText(OFF)).toBeTruthy();
    expect(screen.getByText(/Settings → AI/)).toBeTruthy();
    expect(calls.some((c) => c === `/v1/workspaces/ai-assistance-status?teamId=${TEAM}`)).toBe(true);
  });

  // Team review experience (2026-12-01): a Team owner or admin turns the
  // copilot on in Settings → AI, so the panel names who can, and links there
  // only for a viewer who may change it. One case per off state.
  const off = (state: string) => () =>
    json(200, { status: "AVAILABLE", features: [], copilots: { reviewer: false, case: false }, copilotStates: { reviewer: state, case: state } });

  it("turned off for the workspace, viewer can manage settings: links to Settings → AI", async () => {
    stubStatus(off("DISABLED_FOR_WORKSPACE"));
    render(<Page manager />);
    await settle();
    expect(screen.getByText(/The Reviewer Copilot is turned off for this workspace./)).toBeTruthy();
    const link = document.querySelector("[data-copilot-settings-link]");
    expect(link?.getAttribute("href")).toBe("/settings#ai");
    expect(screen.queryByText(/do not offer a switch/)).toBeNull();
  });

  it("turned off for the workspace, viewer cannot manage settings: asks an owner or admin, no link", async () => {
    stubStatus(off("DISABLED_FOR_WORKSPACE"));
    render(<Page />);
    await settle();
    expect(screen.getByText(/turned off for this workspace. Ask a workspace owner or admin./)).toBeTruthy();
    expect(document.querySelector("[data-copilot-settings-link]")).toBeNull();
    expect(screen.queryByText(/Settings → AI/)).toBeNull();
  });

  it("AI off for the workspace: says so, and asks an owner or admin", async () => {
    stubStatus(off("AI_OFF"));
    render(<Page />);
    await settle();
    expect(screen.getByText(/AI assistance is off for this workspace. Ask a workspace owner or admin./)).toBeTruthy();
  });

  it("not in the plan: says so, and does not send anyone to a switch", async () => {
    stubStatus(off("NOT_INCLUDED_IN_PLAN"));
    render(<Page manager />);
    await settle();
    expect(screen.getByText(/not included in this workspace.s plan/)).toBeTruthy();
    expect(document.querySelector("[data-copilot-settings-link]")).toBeNull();
  });

  it("role not permitted: says the policy does not allow it for this role", async () => {
    stubStatus(off("NOT_PERMITTED_FOR_ROLE"));
    render(<Page />);
    await settle();
    expect(screen.getByText(/does not allow the Reviewer Copilot for your role/)).toBeTruthy();
  });

  it("provider unavailable: says the AI service is not available, not that anyone turned it off", async () => {
    stubStatus(off("PROVIDER_UNAVAILABLE"));
    render(<Page manager />);
    await settle();
    expect(screen.getByText(/AI service for the Reviewer Copilot is not available right now/)).toBeTruthy();
    expect(screen.queryByText(/turned off/)).toBeNull();
    expect(document.querySelector("[data-copilot-settings-link]")).toBeNull();
  });

  it("an older API without copilotStates: a plain \"not turned on\", no switch claim", async () => {
    stubStatus(() => json(200, { status: "AVAILABLE", features: [], copilots: { reviewer: false, case: false } }));
    render(<Page />);
    await settle();
    expect(screen.getByText("The Reviewer Copilot is not turned on for this workspace.")).toBeTruthy();
    expect(screen.queryByText(/do not offer a switch/)).toBeNull();
  });

  it("while the status is loading: says it is checking", async () => {
    // Held, then released, so no in-flight read outlives this test.
    let release: (r: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    stubStatus(() => held as never);
    render(<Page />);
    await settle();
    expect(document.querySelector('[data-copilot-unavailable="checking"]')).not.toBeNull();
    expect(screen.getByText(/Checking whether the Reviewer Copilot is available/)).toBeTruthy();
    release(off("DISABLED_FOR_WORKSPACE")());
    await settle();
  });

  it("policy allows it: the panel is offered", async () => {
    stubStatus(() => json(200, { status: "AVAILABLE", features: [], copilots: { reviewer: true, case: false } }));
    render(<Page />);
    await settle();
    expect(screen.queryByText(OFF)).toBeNull();
  });

  // Closure 2026-11-29 (RP-16) — an unreadable policy is UNKNOWN, not "on":
  // the copilot is not offered and the page says it could not be checked.
  it("the status cannot be read: the copilot is not offered and the page says why", async () => {
    stubStatus(() => json(500, { error: { code: "INTERNAL" } }));
    render(<Page />);
    await settle();
    expect(document.querySelector('[data-copilot-unavailable="unknown"]')).not.toBeNull();
    expect(screen.queryByText(OFF)).toBeNull();
  });
});
