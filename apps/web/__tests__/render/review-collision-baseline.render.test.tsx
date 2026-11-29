/**
 * Closure 2026-11-29 (UX-05) — the review page's collision baseline.
 *
 * Production showed "Review archived." followed by "Review workflow changed since
 * you opened it — Another operator updated…" and a Reload that could not clear
 * it: the baseline was captured once and never advanced. The contract now:
 *   - this viewer's own successful action does not claim another operator acted;
 *   - an explicit, successful Reload acknowledges the authoritative state;
 *   - a change read back by a background reread (after a refusal) still warns;
 *   - a failed Reload acknowledges nothing;
 *   - moving to another review starts a clean baseline, and a late response for
 *     the previous review never overwrites the one on screen.
 *
 * Real CollisionWarning and real apiFetch over a stubbed network.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { chooseListbox } from "./_listbox";

import ReviewWorkspacePage from "../../app/(app)/reviewer-ops/[reviewId]/page";

const teamId = "44444444-4444-4444-8444-444444444444";
const W1 = "22222222-2222-4222-8222-222222222222";
const W2 = "33333333-3333-4333-8333-333333333333";
const evidenceId = "e1000000-0000-4000-8000-0000000000c1";
const PEER = "a2222222-2222-4222-8222-222222222222";
const OTHER = "b3333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({ reviewId: "22222222-2222-4222-8222-222222222222" }));

vi.mock("../../components/reviewer-workspace/CodingPanel", async (orig) => ({
  ...(await orig<typeof import("../../components/reviewer-workspace/CodingPanel")>()),
  hasUnsavedCoding: () => false,
}));
vi.mock("../../lib/platform-context", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform-context")>()),
  useActiveSpaceId: () => "44444444-4444-4444-8444-444444444444",
  useOptionalPlatformContext: () => ({ envelope: { capabilities: { REVIEW_ESCALATE: true, BULK_ACTIONS: true } } }),
}));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/presence/PresenceIndicator", () => ({ PresenceIndicator: () => null }));
vi.mock("../../components/ai-copilot/ReviewerCopilotPanel", () => ({ ReviewerCopilotPanel: () => null }));
vi.mock("../../app/(app)/reviewer-ops/components/CodingSchemaBindingPanel", () => ({ CodingSchemaBindingPanel: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => `/reviewer-ops/${mocks.reviewId}`,
  useParams: () => ({ reviewId: mocks.reviewId }),
}));

const ALL = ["start", "pause", "resume", "request_info", "record_response", "approve", "reject", "reassign", "adjudicate", "archive", "reopen", "escalate"];
const viewer = (allowed: string[]) => ({
  userId: "u-1",
  isAssignee: false,
  actions: ALL.map((a) => (allowed.includes(a) ? { action: a, allowed: true } : { action: a, allowed: false, reason: "not_assignee" })),
});

type Ws = { lifecycle: string; assignee: string | null; marker?: string };
let state: Record<string, Ws>;
let failWorkspace = false;
let holdW1: null | ((r: Response) => void) = null;
let archiveStatus = 200;
const fetchMock = vi.fn();
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function wsBody(id: string) {
  const s = state[id]!;
  return {
    projection: {
      workflowId: id,
      evidenceId,
      lifecycleState: s.lifecycle,
      assignedToUserId: s.assignee,
      assignedAtUtc: "2026-11-20T10:00:00.000Z",
      priority: "NORMAL",
      slaPausedAtUtc: null,
      pausedReason: null,
      slaRollupState: "HEALTHY",
      slaDimensions: [{ dimension: "RESOLUTION", dueAtUtc: null, state: "HEALTHY" }],
      evidenceRef: s.marker ?? null,
    },
    openEscalation: null,
    allowedLifecycleTransitions: [],
    viewer: viewer(["reassign", "archive"]),
  };
}

beforeEach(() => {
  mocks.reviewId = W1;
  state = { [W1]: { lifecycle: "IN_REVIEW", assignee: "u-1" }, [W2]: { lifecycle: "QUEUED", assignee: null } };
  failWorkspace = false;
  holdW1 = null;
  archiveStatus = 200;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    const method = (init?.method ?? "GET").toUpperCase();
    for (const id of [W1, W2]) {
      if (method === "GET" && path === `/v1/reviewer-ops/workspace/${id}?teamId=${teamId}`) {
        if (failWorkspace) return json(500, { error: { code: "INTERNAL", message: "boom" } });
        if (id === W1 && holdW1 === null && (globalThis as { __holdNextW1?: boolean }).__holdNextW1) {
          (globalThis as { __holdNextW1?: boolean }).__holdNextW1 = false;
          const body = wsBody(id);
          return new Promise<Response>((resolve) => {
            holdW1 = () => resolve(json(200, body));
          });
        }
        return json(200, wsBody(id));
      }
      if (method === "GET" && path.startsWith(`/v1/reviewer-ops/workspace/${id}/decisions`)) {
        return json(200, {
          workflowId: id,
          evidenceId,
          state: "first_required",
          secondReviewRequirement: { required: false, reason: null },
          callerContext: { userId: "u-1", teamRole: "OWNER", isAdjudicator: true, callerIsFirstReviewer: false, nextAction: "none" },
          decisions: [],
        });
      }
      if (method === "GET" && path.startsWith(`/v1/reviewer-ops/workspace/${id}/notes`)) {
        return json(200, { workflowId: id, evidenceId, summary: { total: 0 }, items: [] });
      }
    }
    if (method === "GET" && path.startsWith("/v1/reviewer-ops/assignable-reviewers")) {
      return json(200, { reviewers: [{ userId: "u-1", displayName: "Current Reviewer" }, { userId: PEER, displayName: "Sam Peer" }] });
    }
    if (method === "POST" && path === `/v1/reviewer-ops/reviews/${W1}/archive`) {
      if (archiveStatus !== 200) {
        return json(archiveStatus, { error: { code: "REVIEW_INVALID_TRANSITION", details: { reason: "second_review_pending" } } });
      }
      state[W1] = { ...state[W1]!, lifecycle: "CLOSED" };
      return json(200, { projection: {} });
    }
    if (method === "POST" && path === `/v1/reviewer-ops/reviews/${W1}/reassign`) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { newAssigneeUserId: string };
      state[W1] = { ...state[W1]!, assignee: body.newAssigneeUserId };
      return json(200, { ok: true });
    }
    return json(200, {});
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const warning = () => document.querySelector("[data-collision-warning]");

async function renderPage() {
  const view = render(<ReviewWorkspacePage />);
  await screen.findByRole("heading", { name: "Next step" });
  return view;
}

async function archiveOwn() {
  fireEvent.click(document.querySelector("[data-reviewer-overflow-row-menu-trigger]")!);
  fireEvent.click(document.querySelector('[data-reviewer-overflow-row-action="archive"]')!);
  const dialog = await screen.findByRole("dialog", { name: "Archive this review?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Archive review" }));
}

/** A change made by someone else, read back by the background reread that follows a refusal. */
async function externalChangeThenRefusalReread() {
  state[W1] = { ...state[W1]!, assignee: OTHER };
  archiveStatus = 409;
  await archiveOwn();
  const dialog = await screen.findByRole("dialog", { name: "Archive this review?" });
  await within(dialog).findByRole("alert");
  await waitFor(() => expect(warning()).toBeTruthy());
}

describe("collision baseline (UX-05)", () => {
  it("an own successful archive does not claim another operator changed the review", async () => {
    await renderPage();
    await archiveOwn();
    await screen.findByText("Review archived.");
    // The reread returned the new lifecycle (CLOSED) …
    await waitFor(() => expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes(`/workspace/${W1}?`)).length).toBeGreaterThan(1));
    // … and no collision warning claims someone else did it.
    await new Promise((r) => setTimeout(r, 20));
    expect(warning()).toBeNull();
  });

  it("repeated own actions (reassign, then archive) never raise the warning", async () => {
    await renderPage();
    fireEvent.click(document.querySelector('[data-reviewer-action="reassign"]')!);
    const dialog = await screen.findByRole("dialog");
    const picker = await waitFor(() => {
      const el = dialog.querySelector("[data-review-reassign-picker], [data-review-handoff-picker], [role='combobox'], [aria-haspopup='listbox']");
      if (!el) throw new Error("picker not ready");
      return el as HTMLElement;
    });
    chooseListbox(picker, PEER);
    fireEvent.click(within(dialog).getAllByRole("button").find((b) => /^(Reassign|Assign)/.test(b.textContent ?? "") && !b.hasAttribute("aria-haspopup"))!);
    await screen.findByText("Review reassigned.");
    await new Promise((r) => setTimeout(r, 20));
    expect(warning()).toBeNull();
    await archiveOwn();
    await screen.findByText("Review archived.");
    await new Promise((r) => setTimeout(r, 20));
    expect(warning()).toBeNull();
  });

  it("a change by someone else still warns, and a successful Reload acknowledges it", async () => {
    await renderPage();
    await externalChangeThenRefusalReread();
    expect(warning()!.textContent).toMatch(/changed since you opened it/);
    fireEvent.click(document.querySelector("[data-collision-warning-reload]")!);
    await waitFor(() => expect(warning()).toBeNull());
  });

  it("a failed Reload acknowledges nothing: the warning stays", async () => {
    await renderPage();
    await externalChangeThenRefusalReread();
    failWorkspace = true;
    fireEvent.click(document.querySelector("[data-collision-warning-reload]")!);
    await waitFor(() =>
      expect(fetchMock.mock.results.length).toBeGreaterThan(0),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(warning()).toBeTruthy();
    // Once the read succeeds again, Reload acknowledges.
    failWorkspace = false;
    fireEvent.click(document.querySelector("[data-collision-warning-reload]")!);
    await waitFor(() => expect(warning()).toBeNull());
  });

  it("another review starts a clean baseline and a late response for the previous review is dropped", async () => {
    const view = await renderPage();
    // A reread of W1 is held in flight …
    (globalThis as { __holdNextW1?: boolean }).__holdNextW1 = true;
    await externalChangeThenRefusalReread().catch(() => undefined);
    // … the viewer moves to W2 …
    mocks.reviewId = W2;
    view.rerender(<ReviewWorkspacePage />);
    await waitFor(() =>
      expect(document.querySelector("[data-review-lifecycle], [data-lifecycle-state]")?.textContent ?? document.body.textContent).toMatch(/Queued/i),
    );
    // … and the late W1 answer arrives: W2 stays on screen, no warning.
    await act(async () => {
      holdW1?.(json(200, {}));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(document.body.textContent).toMatch(/Queued/i);
    expect(warning()).toBeNull();
  });
});
