/**
 * Closure 2026-11-29 (UX-06, RP-11, RP-12, RP-16) — review page states.
 *
 *   - an ARCHIVED review with no decision reads "Archived · no decision": never
 *     "First review required", "already resolved" or a requirement sentence;
 *   - a QUEUED unassigned review offers "Claim review" (server viewer action)
 *     and posts the self-claim door; without claim or assign it says who can;
 *   - focus mode keeps the challenge entry and a visible way back to notes;
 *   - notes: a viewer who may not add sees no composer; older notes page;
 *   - the copilot is not offered while its policy is unknown.
 *
 * Real apiFetch over a stubbed network.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import ReviewWorkspacePage from "../../app/(app)/reviewer-ops/[reviewId]/page";
import { unassignedGuidance } from "../../app/(app)/reviewer-ops/[reviewId]/_components/DecisionLineagePanel";

const teamId = "44444444-4444-4444-8444-444444444444";
const W = "22222222-2222-4222-8222-222222222222";
const evidenceId = "e1000000-0000-4000-8000-0000000000c1";
const OTHER = "b3333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({ search: "" }));

vi.mock("../../components/reviewer-workspace/CodingPanel", async (orig) => ({
  ...(await orig<typeof import("../../components/reviewer-workspace/CodingPanel")>()),
  hasUnsavedCoding: () => false,
}));
vi.mock("../../lib/platform-context", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform-context")>()),
  useActiveSpaceId: () => "44444444-4444-4444-8444-444444444444",
  useActiveWorkspaceId: () => "44444444-4444-4444-8444-444444444444",
  useOptionalPlatformContext: () => ({ envelope: { user: { id: "u-1" }, capabilities: { REVIEW_ESCALATE: true, BULK_ACTIONS: true } } }),
}));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/presence/PresenceIndicator", () => ({ PresenceIndicator: () => null }));
vi.mock("../../app/(app)/reviewer-ops/components/CodingSchemaBindingPanel", () => ({ CodingSchemaBindingPanel: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(mocks.search),
  usePathname: () => "/reviewer-ops/22222222-2222-4222-8222-222222222222",
  useParams: () => ({ reviewId: "22222222-2222-4222-8222-222222222222" }),
}));

const ALL = ["start", "pause", "resume", "request_info", "record_response", "approve", "reject", "reassign", "adjudicate", "archive", "reopen", "escalate", "request_independent_review", "challenge", "claim"];
const viewer = (allowed: string[], reasons: Record<string, string> = {}, extra: Record<string, unknown> = {}) => ({
  userId: "u-1",
  isAssignee: false,
  actions: ALL.map((a) => (allowed.includes(a) ? { action: a, allowed: true } : { action: a, allowed: false, reason: reasons[a] ?? "invalid_transition" })),
  ...extra,
});

let ws: Record<string, unknown>;
let decisions: Record<string, unknown>;
let notes: Record<string, unknown>;
let ai: unknown;
const calls: Array<{ method: string; path: string; body: unknown }> = [];
const fetchMock = vi.fn();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function wsBody(lifecycle: string, assignee: string | null, v: unknown) {
  return {
    projection: {
      workflowId: W,
      evidenceId,
      lifecycleState: lifecycle,
      assignedToUserId: assignee,
      assignedAtUtc: assignee ? "2026-11-20T10:00:00.000Z" : null,
      priority: "NORMAL",
      slaPausedAtUtc: null,
      pausedReason: null,
      slaRollupState: "HEALTHY",
      slaDimensions: [{ dimension: "RESOLUTION", dueAtUtc: null, state: "HEALTHY" }],
    },
    openEscalation: null,
    allowedLifecycleTransitions: [],
    viewer: v,
  };
}
const decisionsBody = (rows: unknown[] = [], state = "first_required", nextAction = "submit_first") => ({
  workflowId: W,
  evidenceId,
  state,
  secondReviewRequirement: { required: false, reason: null },
  callerContext: { userId: "u-1", teamRole: "OWNER", isAdjudicator: true, callerIsFirstReviewer: false, nextAction },
  decisions: rows,
});

beforeEach(() => {
  mocks.search = "";
  ai = { copilots: { reviewer: true, case: true } };
  notes = { workflowId: W, evidenceId, summary: { total: 0 }, items: [], nextCursor: null, viewerMayAdd: true };
  calls.length = 0;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === "GET" && path === `/v1/reviewer-ops/workspace/${W}?teamId=${teamId}`) return json(200, ws);
    if (method === "GET" && path.startsWith(`/v1/reviewer-ops/workspace/${W}/decisions`)) return json(200, decisions);
    if (method === "GET" && path.startsWith(`/v1/reviewer-ops/workspace/${W}/notes`)) {
      if (path.includes("cursor=")) {
        return json(200, { ...notes, items: [{ id: "n-old", type: "observation", body: "Older note", isLegacyPlainText: false, visibility: "TEAM", author: { userId: OTHER, email: null, displayName: "Sam" }, createdAt: "2026-11-01T10:00:00.000Z", resolvedAt: null, resolvedByUserId: null }], nextCursor: null });
      }
      return json(200, notes);
    }
    if (method === "GET" && path.startsWith("/v1/workspaces/ai-assistance-status")) {
      return ai === "fail" ? json(500, { error: { code: "INTERNAL" } }) : json(200, ai);
    }
    if (method === "POST" && path === `/v1/review-operations/evidence/${evidenceId}/claim`) return json(200, { workflow: {} });
    return json(200, {});
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderPage() {
  render(<ReviewWorkspacePage />);
  await screen.findByRole("heading", { name: "Next step" });
  await waitFor(() => expect(document.querySelector('[data-section="reviewer-decision-lineage"]')?.getAttribute("data-decision-state")).not.toBe("loading"));
}

describe("UX-06 — lifecycle and decision outcome are presented separately", () => {
  it("an archived review with no decision says so, and nothing claims a decision or a requirement", async () => {
    ws = wsBody("ARCHIVED", null, viewer(["reopen"], { approve: "review_already_resolved", reject: "review_already_resolved", request_info: "review_already_resolved" }));
    decisions = decisionsBody([]);
    await renderPage();
    const panel = document.querySelector('[data-section="reviewer-decision-lineage"]') as HTMLElement;
    await waitFor(() => expect(panel.getAttribute("data-decision-state")).toBe("archived_without_decision"));
    expect(panel.querySelector('[data-decision-state-chip="archived_without_decision"]')!.textContent).toBe("Archived · no decision");
    expect(panel.textContent).not.toMatch(/First review required/);
    expect(panel.textContent).not.toMatch(/already resolved/);
    expect(panel.textContent).not.toMatch(/One review decides/);
    expect(panel.textContent).not.toMatch(/No decisions recorded yet/);
    expect(panel.querySelector("[data-decision-archived-without-decision]")!.textContent).toMatch(/nothing was approved or rejected/);
    const note = document.querySelector("[data-reviewer-main-blocked-reason]")!.textContent!;
    expect(note).toMatch(/^Archived without a decision: nothing was approved or rejected\. Reopen it to record a decision\.$/);
  });

  it("a queued unassigned review offers Claim and posts the self-claim door", async () => {
    ws = wsBody("QUEUED", null, viewer(["claim"], { approve: "decision_not_from_stage", reject: "decision_not_from_stage", request_info: "decision_not_from_stage" }));
    decisions = decisionsBody([]);
    await renderPage();
    const primary = document.querySelector("[data-reviewer-next-step-primary] button") as HTMLButtonElement;
    expect(primary.textContent).toBe("Claim review");
    expect(document.querySelector("[data-reviewer-main-blocked-reason]")).toBeNull();
    fireEvent.click(primary);
    await screen.findByText("Review claimed. It is assigned to you; start it when you are ready.");
    expect(calls.find((c) => c.method === "POST" && c.path === `/v1/review-operations/evidence/${evidenceId}/claim`)?.body).toEqual({ teamId });
  });

  it("an unassigned review already in review names only the action offered: Assign, never Claim (production 0354b0ce…)", async () => {
    // The API offers Claim only on a QUEUED review; in review, an owner may only assign.
    ws = wsBody("IN_REVIEW", null, viewer(["reassign", "pause", "escalate", "request_independent_review"], { claim: "invalid_transition", approve: "not_assignee", reject: "not_assignee", request_info: "not_assignee" }));
    decisions = decisionsBody([]);
    await renderPage();
    const primary = document.querySelector("[data-reviewer-next-step-primary] button") as HTMLButtonElement;
    expect(primary.textContent).toBe("Assign a reviewer");
    const panel = document.querySelector('[data-section="reviewer-decision-lineage"]') as HTMLElement;
    await waitFor(() => expect(panel.textContent).toMatch(/Nobody holds this review yet\. Assign a reviewer to record a decision\./));
    expect(panel.textContent).not.toMatch(/Claim/);
  });

  it("the panel's sentence follows the action map: Claim when offered, who can when neither is", () => {
    const a = (allowed: boolean) => (allowed ? { allowed: true as const } : { allowed: false as const, reason: "x" });
    expect(unassignedGuidance({ claim: a(true), reassign: a(true) } as never)).toBe("Nobody holds this review yet. Claim it to record a decision.");
    expect(unassignedGuidance({ claim: a(false), reassign: a(true) } as never)).toBe("Nobody holds this review yet. Assign a reviewer to record a decision.");
    expect(unassignedGuidance({ claim: a(false), reassign: a(false) } as never)).toBe("Nobody holds this review yet. A workspace owner or admin assigns reviewers.");
  });

  it("a queued review nobody may claim or assign here says who can, never 'Not available at this stage'", async () => {
    ws = wsBody("QUEUED", null, viewer([], { claim: "reviewer_required", reassign: "review_assign_required", approve: "decision_not_from_stage" }));
    decisions = decisionsBody([]);
    await renderPage();
    expect(document.querySelector("[data-reviewer-main-blocked-reason]")!.textContent).toBe(
      "Nobody is assigned yet. A workspace owner or admin assigns reviewers.",
    );
    expect(document.body.textContent).not.toMatch(/Not available at this stage of the review/);
  });
});

describe("RP-11 — focus mode keeps the challenge and a way back to notes", () => {
  it("shows the challenge entry and the Leave focus mode control in focus mode", async () => {
    mocks.search = "mode=focus";
    ws = wsBody("APPROVED", "u-1", viewer(["challenge"], {}, { challengeableDecisionIds: ["d-1"] }));
    decisions = decisionsBody(
      [{ id: "d-1", stage: "FIRST", decision: "APPROVE", reasonCode: null, rationale: "ok", decidedAt: "2026-11-21T10:00:00.000Z", reviewer: { userId: OTHER, email: null, displayName: "Sam" } }],
      "resolved",
      "no_action_resolved",
    );
    await renderPage();
    expect(document.querySelector("[data-review-focus]")).toBeTruthy();
    expect(document.querySelector("[data-review-focus-leave]")!.textContent).toBe("Leave focus mode");
    await waitFor(() => expect(document.querySelector("[data-review-focus] [data-challenge-decision], [data-review-focus] [data-section='challenge-decision']") ?? screen.queryAllByText(/Challenge/).length).toBeTruthy());
  });
});

describe("RP-12 — notes", () => {
  it("a viewer who may not add notes sees no composer, and older notes can be loaded", async () => {
    ws = wsBody("IN_REVIEW", OTHER, viewer([]));
    decisions = decisionsBody([]);
    notes = {
      workflowId: W,
      evidenceId,
      summary: { total: 2 },
      items: [{ id: "n-new", type: "observation", body: "Newer note", isLegacyPlainText: false, visibility: "TEAM", author: { userId: OTHER, email: null, displayName: "Sam" }, createdAt: "2026-11-20T10:00:00.000Z", resolvedAt: null, resolvedByUserId: null }],
      nextCursor: "n-new",
      viewerMayAdd: false,
    };
    await renderPage();
    await waitFor(() => expect(document.querySelector("[data-reviewer-notes-read-only]")).toBeTruthy());
    expect(document.querySelector("[data-reviewer-notes-form]")).toBeNull();
    const more = document.querySelector("[data-reviewer-notes-more] button") as HTMLButtonElement;
    expect(more.textContent).toBe("Load older notes (1 of 2 shown)");
    fireEvent.click(more);
    await screen.findByText("Older note");
    expect(document.querySelector("[data-reviewer-notes-more]")).toBeNull();
  });
});

describe("RP-16 — the copilot fails closed", () => {
  it("an unreadable AI policy is said, and the copilot is not offered", async () => {
    ai = "fail";
    ws = wsBody("IN_REVIEW", "u-1", viewer([]));
    decisions = decisionsBody([]);
    await renderPage();
    await waitFor(() => expect(document.querySelector('[data-copilot-unavailable="unknown"]')).toBeTruthy());
  });
});
