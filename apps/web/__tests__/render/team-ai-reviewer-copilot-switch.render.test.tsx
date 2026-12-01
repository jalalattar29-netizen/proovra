/**
 * Team review experience (2026-12-01) — a Team (Personal Workspace) owner or
 * admin turns the Reviewer Copilot on or off in Settings → AI.
 *
 * Real AiSection over the REAL apiFetch (fetch stubbed); RTL cleanup() only.
 * The switch shows where the server projects REVIEWER_OPS_VIEW, defaults off,
 * needs AI on, is plan-locked on plans without the copilot, and saves through
 * the existing PUT (refusal rollback included). Members see the state only;
 * the organization governance view is unchanged.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

type Ctx = { envelope: Record<string, unknown> | null; activeWorkspaceId: string | null };
let ctx: Ctx = { envelope: null, activeWorkspaceId: "team-1" };
vi.mock("../../lib/platform-context", () => ({
  useActiveWorkspaceId: () => ctx.activeWorkspaceId,
  usePlatformContext: () => ({ can: () => false, activeWorkspaceId: ctx.activeWorkspaceId, contextGeneration: 0, envelope: ctx.envelope }),
  WorkspaceContextBanner: () => null,
  useWorkspaceContextSafety: () => ({
    runGuarded: async <T,>(fn: () => Promise<T>, onOk: (r: T) => void) => {
      onOk(await fn());
    },
  }),
}));

import { AiSection } from "../../app/(app)/settings/_sections/AiSection";
import { setActiveWorkspaceId } from "../../lib/api";

type Reply = { status?: number; body?: unknown };
type Call = { path: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let routes: Record<string, (call: Call) => Reply> = {};

const POLICY = {
  aiEnabled: true,
  supportChatEnabled: true,
  captureAssistanceEnabled: true,
  evidenceCategorizationEnabled: true,
  semanticSearchEnabled: false,
  contentIntelligenceEnabled: false,
  reviewerCopilotEnabled: false,
  caseCopilotEnabled: false,
  rawContentProcessingAllowed: false,
  ocrAllowed: false,
  transcriptionAllowed: false,
  embeddingsAllowed: false,
};

const personal = (capabilities: Record<string, boolean>) => ({
  contextOptions: { activeContext: { workspaceId: "team-1", kind: "PERSONAL" } },
  capabilities,
  planFeatures: { aiAssistanceMonthlyOperations: 500 },
});
const TEAM_OWNER = personal({ SETTINGS_MANAGE: true, REVIEWER_OPS_VIEW: true });
const TEAM_MEMBER = personal({ SETTINGS_MANAGE: false, REVIEWER_OPS_VIEW: true });
const PRO_OWNER = personal({ SETTINGS_MANAGE: true });

function aiRoutes(plan: string, policy = POLICY) {
  routes["GET /v1/workspaces/ai-policy"] = () => ({
    body: { policy, version: 3, hasExplicitPolicy: true, lastModifiedByUserId: null, lastModifiedAtUtc: null },
  });
  routes["GET /v1/workspaces/ai-usage"] = () => ({
    body: {
      dayUtc: "2026-12-01",
      monthUtc: "2026-12",
      allowance: { plan, monthlyOperations: 500, consumed: 0, remaining: 500 },
      daily: { operations: 0, costUsdMicros: "0" },
      monthly: { operations: 0, costUsdMicros: "0" },
      copilotRuns: 0,
      blockedProhibitedClaims: 0,
    },
  });
}

beforeEach(() => {
  calls = [];
  routes = {};
  ctx = { envelope: null, activeWorkspaceId: "team-1" };
  setActiveWorkspaceId("team-1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init: RequestInit = {}) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, "");
      const call: Call = {
        path,
        method: (init.method ?? "GET").toUpperCase(),
        body: typeof init.body === "string" && init.body ? JSON.parse(init.body) : null,
      };
      calls.push(call);
      const key = Object.keys(routes)
        .filter((k) => `${call.method} ${path}`.startsWith(k))
        .sort((a, b) => b.length - a.length)[0];
      const reply = key ? routes[key](call) : { status: 404, body: { error: { code: "not_found" } } };
      return new Response(JSON.stringify(reply.body ?? {}), {
        status: reply.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const copilotSwitch = () =>
  q<HTMLInputElement>('[data-cc-ai-feature="reviewerCopilotEnabled"] input[type=checkbox]');

describe("Team Settings → AI: Reviewer Copilot switch", () => {
  it("a Team owner sees the switch off by default, turns it on, and the PUT carries reviewerCopilotEnabled:true", async () => {
    ctx.envelope = TEAM_OWNER;
    aiRoutes("TEAM");
    routes["PUT /v1/workspaces/ai-policy"] = (call) => ({
      body: {
        policy: { ...POLICY, ...(call.body as object) },
        version: 4,
        hasExplicitPolicy: true,
        lastModifiedByUserId: "u",
        lastModifiedAtUtc: "2026-12-01T00:00:00.000Z",
      },
    });
    render(<AiSection />);
    await waitFor(() => expect(copilotSwitch()).not.toBeNull());
    await flush();
    const box = copilotSwitch()!;
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    const card = q("[data-cc-ai-review-assistance-card]")!;
    expect(card.textContent).toMatch(/never records a decision, changes evidence, or creates criteria/);
    expect(card.textContent).toMatch(/metadata only/);
    expect(card.textContent).toMatch(/external AI provider/);
    expect(card.textContent).toMatch(/1 AI operation/);
    // Never points a Team owner at Enterprise governance.
    expect(screen.queryByText(/organization/i)).toBeNull();

    fireEvent.click(box);
    await act(async () => {
      fireEvent.click(q("[data-cc-ai-save]")!);
    });
    await waitFor(() => expect(screen.getByText(/Saved\./)).toBeTruthy());
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.path).toBe("/v1/workspaces/ai-policy");
    expect(put.body).toMatchObject({ teamId: "team-1", expectedVersion: 3, reviewerCopilotEnabled: true });
    expect(copilotSwitch()!.checked).toBe(true);
  });

  it("the switch is disabled while AI assistance is off", async () => {
    ctx.envelope = TEAM_OWNER;
    aiRoutes("TEAM", { ...POLICY, aiEnabled: false });
    render(<AiSection />);
    await waitFor(() => expect(copilotSwitch()).not.toBeNull());
    await flush();
    expect(copilotSwitch()!.disabled).toBe(true);
  });

  it("a plan without the copilot shows it plan-locked", async () => {
    ctx.envelope = TEAM_OWNER;
    aiRoutes("FREE");
    render(<AiSection />);
    await waitFor(() => expect(q("[data-cc-ai-review-assistance-card] [data-cc-ai-plan-locked]")).not.toBeNull());
    expect(copilotSwitch()!.disabled).toBe(true);
    expect(q("[data-cc-ai-review-assistance-card]")!.textContent).toContain("Not included in your plan");
  });

  it("a refused save (403 ENTITLEMENT_REQUIRED) puts the switch back and locks it", async () => {
    ctx.envelope = TEAM_OWNER;
    aiRoutes("TEAM");
    routes["PUT /v1/workspaces/ai-policy"] = () => ({
      status: 403,
      body: {
        error: {
          code: "ENTITLEMENT_REQUIRED",
          message: "This AI capability is not included in this workspace's plan.",
          details: { entitlement: "AI_CAPABILITY", capabilities: ["REVIEWER_COPILOT"], fields: ["reviewerCopilotEnabled"] },
        },
      },
    });
    render(<AiSection />);
    await waitFor(() => expect(copilotSwitch()).not.toBeNull());
    await flush();
    fireEvent.click(copilotSwitch()!);
    await act(async () => {
      fireEvent.click(q("[data-cc-ai-save]")!);
    });
    await waitFor(() => expect(screen.getByText(/Not included in your plan: /)).toBeTruthy());
    expect(copilotSwitch()!.checked).toBe(false);
    expect(copilotSwitch()!.disabled).toBe(true);
  });

  it("a PRO personal workspace (no reviewer operations) gets no switch", async () => {
    ctx.envelope = PRO_OWNER;
    aiRoutes("PRO");
    render(<AiSection />);
    await waitFor(() => expect(q("[data-cc-ai-master-toggle]")).not.toBeNull());
    await flush();
    expect(copilotSwitch()).toBeNull();
    expect(q("[data-cc-ai-review-assistance-card]")).toBeNull();
  });

  it("a Team member who cannot manage AI sees the state read-only, with no switch", async () => {
    ctx.envelope = TEAM_MEMBER;
    routes["GET /v1/workspaces/ai-assistance-status"] = () => ({
      body: {
        status: "AVAILABLE",
        available: true,
        enabled: true,
        features: [],
        copilots: { reviewer: true, case: false },
        copilotStates: { reviewer: "ENABLED", case: "DISABLED_FOR_WORKSPACE" },
        processing: { mode: "METADATA_FIRST", rawEvidenceSentByDefault: false, decisions: "ADVISORY_ONLY" },
      },
    });
    render(<AiSection />);
    await waitFor(() => expect(q("[data-cc-ai-review-assistance-readonly]")).not.toBeNull());
    expect(q("[data-cc-ai-reviewer-copilot-state]")!.textContent).toBe("On");
    expect(q("[data-cc-ai-review-assistance-readonly]")!.textContent).toMatch(/owner or admin decides/);
    expect(copilotSwitch()).toBeNull();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("an organization admin still gets the governance view, not the personal card", async () => {
    ctx.envelope = {
      contextOptions: { activeContext: { workspaceId: "team-1", kind: "ORGANIZATION" } },
      capabilities: { SETTINGS_MANAGE: true, REVIEWER_OPS_VIEW: true },
      planFeatures: { aiAssistanceMonthlyOperations: null },
    };
    aiRoutes("ENTERPRISE");
    render(<AiSection />);
    await waitFor(() => expect(q("[data-cc-ai-org-save]")).not.toBeNull());
    expect(q("[data-cc-ai-review-assistance-card]")).toBeNull();
    expect(q("[data-cc-ai-personal]")).toBeNull();
  });
});
