/**
 * Monitoring → Escalations (2026-12-01) — the compact row, one Actions menu,
 * honest restriction wording, dialogs that keep their text, and deep links.
 *
 * Real page, real apiFetch over a stubbed fetch, RTL cleanup() (never a body
 * reset).
 *
 *  - An OWNER reading a RESOLVED escalation is never told their role cannot act
 *    (the old view-only sentence fired for every terminal row); the row says
 *    there is nothing further to do and the details show who resolved it, when
 *    and why.
 *  - A VIEWER on an active escalation reads the short view-only indicator.
 *  - The Actions menu (AppRowMenu): Enter opens, arrows move, Escape closes and
 *    focus returns to the trigger; items follow the server projection; a
 *    refused move is listed disabled with its reason as an accessible
 *    description.
 *  - A refusal is shown INSIDE the dialog with the typed note kept; success
 *    names the escalation.
 *  - `?escalationId=` beyond the first page is fetched, scrolled to, focused
 *    and its details opened; a failed fetch says it could not be loaded and
 *    offers Retry (never "not visible to you").
 */
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let searchParams = new URLSearchParams("");
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => searchParams,
  usePathname: () => "/reviewer-ops/sla",
  useParams: () => ({}),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

import { PlatformContextProvider } from "../../lib/platform-context";
import {
  AUTHORITY_SCHEMA_VERSION,
  CAPABILITY_SCHEMA_VERSION,
  NAVIGATION_SCHEMA_VERSION,
} from "../../lib/platform-context/types";
import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import { EscalationsSection } from "../../app/(app)/reviewer-ops/escalations/_section";
import { setActiveWorkspaceId } from "../../lib/api";

const WS = "88888888-8888-4888-8888-888888888888";
const ESC = "e0000000-0000-4000-8000-000000000001";
const FAR = "e0000000-0000-4000-8000-0000000000ff";
const INC = "c1000000-0000-4000-8000-000000000001";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Verdict = { action: string; allowed: boolean; reason?: string; class?: string; permissionReason?: string };
type Row = Record<string, unknown> & { id: string; viewerActions?: Verdict[] };
type Answer = { status: number; body: unknown } | "network";

let calls: Array<{ path: string; method: string; body: unknown }> = [];
let listRows: Row[] = [];
let byIdAnswers: Answer[] = [];
let moveAnswers: Answer[] = [];
let role: "OWNER" | "VIEWER" = "OWNER";

const all = (allowed: boolean, extra: Partial<Verdict> = {}): Verdict[] =>
  (["acknowledge", "reassign", "resolve", "suppress"] as const).map((action) => ({ action, allowed, ...extra }));

function escalation(over: Partial<Row> = {}): Row {
  return {
    id: ESC,
    teamId: WS,
    workflowId: "11111111-2222-4333-8444-555555555555",
    evidenceId: null,
    reason: "REVIEW_OVERDUE",
    severity: "HIGH",
    status: "OPEN",
    safeSummary: "Review passed its deadline",
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-20T10:00:00.000Z",
    acknowledgedAtUtc: null,
    resolvedAtUtc: null,
    resolutionNote: null,
    suppressedAtUtc: null,
    suppressionReason: null,
    assignedToUserId: null,
    incidentId: null,
    incident: null,
    createdByName: null,
    viewerCanAct: true,
    viewerActions: all(true),
    independenceCause: null,
    independenceNote: null,
    forcesIndependentReview: false,
    history: [{ event: "raised", atUtc: "2026-11-20T10:00:00.000Z", actorName: null }],
    ...over,
  };
}

const RESOLVED = (): Row =>
  escalation({
    status: "RESOLVED",
    resolvedAtUtc: "2026-11-21T09:30:00.000Z",
    resolvedByName: "Dana Owner",
    resolutionNote: "Client answered; review can proceed.",
    incidentId: INC,
    incident: { id: INC, status: "RESOLVED" },
    viewerCanAct: true,
    viewerActions: all(false, { reason: "escalation_not_active", class: "state" }),
    history: [
      { event: "raised", atUtc: "2026-11-20T10:00:00.000Z", actorName: null },
      { event: "resolved", atUtc: "2026-11-21T09:30:00.000Z", actorName: "Dana Owner" },
    ],
  });

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  calls = [];
  listRows = [];
  byIdAnswers = [];
  moveAnswers = [];
  role = "OWNER";
  searchParams = new URLSearchParams("");
  setActiveWorkspaceId(WS);
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path.startsWith("/v1/reviewer-ops/escalations?")) {
      const qs = new URLSearchParams(path.split("?")[1]);
      if (qs.get("id")) {
        const next = byIdAnswers.shift() ?? { status: 200, body: { escalations: [], total: 0 } };
        if (next === "network") throw new TypeError("Failed to fetch");
        return json(next.status, next.body);
      }
      return json(200, { escalations: listRows, total: 140 });
    }
    if (/^\/v1\/reviewer-ops\/escalations\/[^/]+\/(acknowledge|resolve|suppress|reassign)/.test(path)) {
      const next = moveAnswers.shift() ?? { status: 200, body: { escalation: escalation() } };
      if (next === "network") throw new TypeError("Failed to fetch");
      return json(next.status, next.body);
    }
    if (path === "/v1/auth/me") return json(200, { user: { id: ME } });
    return json(404, { error: { code: "not_found" } });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function envelope() {
  return {
    authoritySchemaVersion: AUTHORITY_SCHEMA_VERSION,
    capabilitySchemaVersion: CAPABILITY_SCHEMA_VERSION,
    navigationSchemaVersion: NAVIGATION_SCHEMA_VERSION,
    capabilities: {
      EVIDENCE_VIEW: true,
      REVIEWER_OPS_VIEW: true,
      REVIEWER_OPS_ACT: role === "OWNER",
      ESCALATIONS_VIEW: true,
      REVIEW_ASSIGN: role === "OWNER",
      OPERATIONS_VIEW: true,
    },
    diagnostics: { requestId: "escalations-actions-menu" },
    user: { id: ME, email: null, displayName: null, firstName: null, lastName: null, avatarUrl: null, locale: null, timezone: null },
    workspace: { id: WS, name: "Personal Space", status: "active", scope: "PERSONAL", membership: { role } },
    activeSpace: { type: "PERSONAL", id: WS, displayName: "Personal Space", roleLabel: role === "OWNER" ? "Owner" : "Viewer" },
    personalSpace: { id: WS, status: "active" },
    contextOptions: {
      personalSpace: null,
      ownedWorkspaces: [],
      organizations: [],
      activeContext: { workspaceId: WS, kind: "PERSONAL", organizationId: null, displayName: "Personal Space" },
    },
    account: { accountPlan: "TEAM", accountStatus: "active" },
    flags: { isEnterpriseWorkspace: false },
    platform: { isPlatformAdmin: false },
    planFeatures: { reviewerOperationsIncluded: true, reviewQueuesIncluded: true },
  };
}

async function settle() {
  for (let i = 0; i < 14; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

async function mount() {
  render(
    <PlatformContextProvider testEnvelope={envelope() as never}>
      <ToastProvider>
        <ConfirmActionProvider>
          <EscalationsSection />
        </ConfirmActionProvider>
      </ToastProvider>
    </PlatformContextProvider>,
  );
  await settle();
}

const row = (id = ESC) => document.querySelector(`[data-escalation-row="${id}"]`) as HTMLElement;
const trigger = (id = ESC) => row(id).querySelector("[data-escalation-row-menu-trigger]") as HTMLButtonElement;
const item = (key: string) => document.querySelector(`[data-escalation-row-action="${key}"]`) as HTMLButtonElement | null;

async function openMenu(id = ESC) {
  const t = trigger(id);
  t.focus();
  await act(async () => {
    fireEvent.keyDown(t, { key: "Enter" });
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
}

async function choose(key: string) {
  await act(async () => {
    fireEvent.click(item(key)!);
  });
  await settle();
}

describe("restriction wording follows the class, not the state", () => {
  it("an OWNER on a RESOLVED row is never told their role cannot act; details show who, when, why and the incident", async () => {
    listRows = [RESOLVED()];
    await mount();
    const r = row();
    expect(document.body.textContent).not.toMatch(/role can view|can view escalations but not act|cannot act/i);
    expect(r.querySelector("[data-escalation-view-only]")).toBeNull();
    expect(r.querySelector("[data-escalation-terminal]")!.textContent).toMatch(/no further actions/i);
    // The menu holds no move at all for a closed escalation.
    await openMenu();
    for (const m of ["acknowledge", "reassign", "resolve", "suppress"]) expect(item(m), m).toBeNull();
    await choose("details");
    const details = document.querySelector(`[data-escalation-details="${ESC}"]`) as HTMLElement;
    expect(details).not.toBeNull();
    expect(details.textContent).toContain("Client answered; review can proceed.");
    expect(details.textContent).toContain("Dana Owner");
    const history = details.querySelectorAll("[data-escalation-history-event]");
    expect(Array.from(history).map((h) => h.getAttribute("data-escalation-history-event"))).toEqual(["raised", "resolved"]);
    const link = details.querySelector("[data-escalation-incident-link]") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(`/operations?incident=${INC}`);
    expect(details.querySelector("[data-escalation-incident-status]")!.textContent).toMatch(/resolved/i);
    // Exact timestamps carry a machine-readable instant.
    expect(details.querySelector('time[datetime="2026-11-21T09:30:00.000Z"]')).not.toBeNull();
  });

  it("a VIEWER on an ACTIVE row sees the short view-only indicator and no move in the menu", async () => {
    role = "VIEWER";
    listRows = [escalation({ viewerCanAct: false, viewerActions: all(false, { reason: "reviewer_required", class: "permission" }) })];
    await mount();
    const indicator = row().querySelector("[data-escalation-view-only]") as HTMLElement;
    expect(indicator).not.toBeNull();
    expect(indicator.textContent).toMatch(/view only/i);
    await openMenu();
    for (const m of ["acknowledge", "reassign", "resolve", "suppress"]) expect(item(m), m).toBeNull();
    expect(item("open")).not.toBeNull();
  });

  it("a VIEWER on a RESOLVED row reads the state, not an accusation", async () => {
    role = "VIEWER";
    listRows = [
      {
        ...RESOLVED(),
        viewerCanAct: false,
        viewerActions: all(false, { reason: "escalation_not_active", class: "state", permissionReason: "reviewer_required" }),
      },
    ];
    await mount();
    expect(row().querySelector("[data-escalation-terminal]")!.textContent).toMatch(/no further actions/i);
    expect(row().querySelector("[data-escalation-view-only]")).toBeNull();
  });

  it("an INDEPENDENCE refusal is a disabled item with its escalation-specific reason as the accessible description", async () => {
    listRows = [
      escalation({
        independenceCause: "integrity_escalation",
        forcesIndependentReview: true,
        viewerActions: [
          { action: "acknowledge", allowed: true },
          { action: "reassign", allowed: false, reason: "review_assign_required", class: "permission" },
          { action: "resolve", allowed: false, reason: "resolver_is_assignee", class: "independence" },
          { action: "suppress", allowed: false, reason: "resolver_is_assignee", class: "independence" },
        ],
      }),
    ];
    await mount();
    expect(row().querySelector('[data-escalation-restriction="independence"]')).not.toBeNull();
    await openMenu();
    const resolve = item("resolve")!;
    expect(resolve.disabled).toBe(true);
    const descId = resolve.getAttribute("aria-describedby")!;
    expect(document.getElementById(descId)!.textContent).toMatch(/independent/i);
    // Escalation copy wins over the generic review copy for an escalation move.
    const reassign = item("reassign")!;
    const reassignDesc = document.getElementById(reassign.getAttribute("aria-describedby")!)!.textContent!;
    expect(reassignDesc).not.toMatch(/Only the assigned reviewer or an assignment manager/);
    expect(reassignDesc).toMatch(/assign/i);
    expect(item("acknowledge")!.disabled).toBe(false);
  });
});

describe("the Actions menu", () => {
  it("keyboard: Enter opens, ArrowDown moves, Escape closes and returns focus to the trigger", async () => {
    listRows = [escalation()];
    await mount();
    const t = trigger();
    expect(t.getAttribute("aria-label")).toMatch(/escalation/i);
    await openMenu();
    expect(t.getAttribute("aria-expanded")).toBe("true");
    const first = document.activeElement as HTMLElement;
    expect(first.getAttribute("role")).toBe("menuitem");
    await act(async () => {
      fireEvent.keyDown(first, { key: "ArrowDown" });
    });
    expect(document.activeElement).not.toBe(first);
    expect((document.activeElement as HTMLElement).getAttribute("role")).toBe("menuitem");
    await act(async () => {
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    });
    expect(t.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(t);
  });

  it("the items follow the server projection (allowed moves enabled, Suppress marked danger)", async () => {
    listRows = [escalation()];
    await mount();
    await openMenu();
    for (const m of ["acknowledge", "reassign", "resolve", "suppress"]) expect(item(m)!.disabled, m).toBe(false);
    expect(item("suppress")!.className).toContain("app-menu__item--danger");
  });
});

describe("dialogs", () => {
  it("a refused resolve is shown INSIDE the dialog with the note kept (flat route-guard reason read too)", async () => {
    listRows = [escalation()];
    moveAnswers = [{ status: 403, body: { error: { code: "REVIEW_PERMISSION_DENIED", reason: "reviewer_required" } } }];
    await mount();
    await openMenu();
    await choose("resolve");
    const input = document.querySelector("[data-reviewer-reason-input]") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Handled with the client" } });
    await act(async () => {
      fireEvent.click(document.querySelector("[data-reviewer-reason-submit]") as HTMLElement);
    });
    await settle();
    const dialogError = document.querySelector("[data-reviewer-reason-error]") as HTMLElement;
    expect(dialogError).not.toBeNull();
    expect(dialogError.textContent).toMatch(/role/i);
    expect((document.querySelector("[data-reviewer-reason-input]") as HTMLTextAreaElement).value).toBe("Handled with the client");
    expect(document.querySelector("[data-escalation-notice]")).toBeNull();
  });

  it("a terminal race (409 review_escalation_terminal) says it was already closed, not a permission sentence", async () => {
    listRows = [escalation()];
    moveAnswers = [{ status: 409, body: { error: { code: "REVIEW_ESCALATION_TERMINAL", details: { reason: "review_escalation_terminal" } } } }];
    await mount();
    await openMenu();
    await choose("suppress");
    fireEvent.change(document.querySelector("[data-reviewer-reason-input]") as HTMLTextAreaElement, { target: { value: "dup" } });
    await act(async () => {
      fireEvent.click(document.querySelector("[data-reviewer-reason-submit]") as HTMLElement);
    });
    await settle();
    const msg = (document.querySelector("[data-reviewer-reason-error]") as HTMLElement).textContent!;
    expect(msg).toMatch(/already (closed|resolved or suppressed)/i);
    expect(msg).not.toMatch(/cannot do this|permission/i);
  });

  it("resolving an escalation that forces independence says the requirement is lifted", async () => {
    listRows = [escalation({ independenceCause: "integrity_escalation", forcesIndependentReview: true })];
    await mount();
    await openMenu();
    await choose("resolve");
    const warn = document.querySelector("[data-escalation-dialog-independence]") as HTMLElement;
    expect(warn).not.toBeNull();
    expect(warn.textContent).toMatch(/independent second decision/i);
    expect(warn.textContent).toMatch(/no longer/i);
  });

  it("success names the escalation", async () => {
    listRows = [escalation()];
    await mount();
    await openMenu();
    await choose("acknowledge");
    const notice = document.querySelector("[data-escalation-notice]") as HTMLElement;
    expect(notice.textContent).toMatch(/Escalation .*acknowledged/);
    expect(notice.textContent).toContain("Review"); // the reference names the review
  });
});

describe("deep links", () => {
  it("?escalationId= beyond the first page: fetched by id, rendered, scrolled into view, focused and its details opened", async () => {
    const spy = vi.fn();
    (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = spy;
    searchParams = new URLSearchParams(`escalationId=${FAR}`);
    listRows = [escalation()];
    byIdAnswers = [{ status: 200, body: { escalations: [escalation({ id: FAR, status: "ACKNOWLEDGED" })], total: 1 } }];
    await mount();
    await settle();
    expect(calls.some((c) => c.path.includes(`id=${FAR}`))).toBe(true);
    const far = row(FAR);
    expect(far).not.toBeNull();
    expect(far.getAttribute("data-escalation-highlighted")).toBe("true");
    expect(spy).toHaveBeenCalled();
    expect(far.contains(document.activeElement)).toBe(true);
    expect(document.querySelector(`[data-escalation-details="${FAR}"]`)).not.toBeNull();
    expect(document.querySelector("[data-escalations-count]")!.textContent).toMatch(/linked escalation/i);
  });

  it("a failed by-id read says it could not be loaded and offers Retry — never 'not visible to you'", async () => {
    searchParams = new URLSearchParams(`escalationId=${FAR}`);
    listRows = [escalation()];
    byIdAnswers = ["network", { status: 200, body: { escalations: [escalation({ id: FAR })], total: 1 } }];
    await mount();
    await settle();
    const failed = document.querySelector("[data-escalation-link-failed]") as HTMLElement;
    expect(failed).not.toBeNull();
    expect(failed.textContent).toMatch(/could not be loaded/i);
    expect(document.body.textContent).not.toMatch(/not visible to you/i);
    await act(async () => {
      fireEvent.click(failed.querySelector("[data-escalation-link-retry]") as HTMLElement);
    });
    await settle();
    expect(row(FAR)).not.toBeNull();
    expect(document.querySelector("[data-escalation-link-failed]")).toBeNull();
  });

  it("an empty by-id answer (not found or out of reach) still says it is not visible here", async () => {
    searchParams = new URLSearchParams(`escalationId=${FAR}`);
    listRows = [escalation()];
    byIdAnswers = [{ status: 200, body: { escalations: [], total: 0 } }];
    await mount();
    await settle();
    expect(document.querySelector("[data-escalation-link-missing]")).not.toBeNull();
  });
});

describe("compact and stacked layout", () => {
  it("one Actions control per row, labelled cells for the narrow (stacked) layout, no paragraph in the main row", async () => {
    listRows = [escalation(), escalation({ id: FAR, status: "ACKNOWLEDGED" })];
    await mount();
    const table = row().closest("table")!;
    expect(table.getAttribute("data-responsive")).toBe("stacked");
    for (const tr of [row(), row(FAR)]) {
      expect(tr.querySelectorAll("button").length, "one menu trigger, nothing else").toBe(1);
      expect(tr.querySelectorAll("p").length).toBe(0);
      for (const cell of tr.querySelectorAll("td")) expect(cell.hasAttribute("data-label")).toBe(true);
      expect(tr.querySelector("[data-escalation-open-review]")).not.toBeNull();
    }
  });
});
