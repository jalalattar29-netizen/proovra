/**
 * OA-13 — the CUSTOMER's side of support access. Real `apiFetch` over a stubbed
 * network, so the refusal branches read the envelope the routes really send
 * (`{ error: { code, message } }`).
 *
 * What is proven here is what the customer is shown and what leaves the
 * browser: the request's exact terms are on screen before any answer, an
 * approval sends those terms and nothing else, nothing is sent before the
 * second, explicit confirmation, and an emergency start or a legacy grant is
 * never presented as something the customer approved.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const CURRENT_TEAM = "11111111-1111-4111-8111-111111111111";
const STEP_UP_TEAM = "55555555-5555-4555-8555-555555555555";
const CHALLENGE = "66666666-6666-4666-8666-666666666666";

/**
 * The step-up primitive is replaced by a spy with the real one's contract: it
 * records the workspace the challenge is bound to and runs the action ONCE
 * with the verified challenge header (the real primitive sends the request,
 * is answered STEP_UP_REQUIRED, and retries it once after the challenge). A
 * test can make it behave as a cancelled challenge instead.
 */
const stepUpCalls: Array<{ teamId: string | null | undefined; title?: string }> = [];
let stepUpCancels = false;
vi.mock("../../components/identity-security/StepUpModal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../components/identity-security/StepUpModal")>()),
  useStepUpAction: () => ({
    runStepUpAction: async (
      action: (h?: Record<string, string>) => Promise<unknown>,
      options?: { teamId?: string | null; title?: string },
    ) => {
      stepUpCalls.push({ teamId: options?.teamId, title: options?.title });
      if (stepUpCancels) {
        const err = new Error("cancelled") as Error & { code: string };
        err.code = "STEP_UP_CANCEL";
        throw err;
      }
      return action({ "x-proovra-step-up-challenge-id": CHALLENGE });
    },
  }),
  StepUpModal: () => <div data-step-up-modal-stub />,
}));
vi.mock("../../lib/platform-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/platform-context")>()),
  useTeamId: () => CURRENT_TEAM,
}));

import {
  SupportAccessRequestsPanel,
  type CustomerSupportAccessItem,
} from "../../components/identity-security/SupportAccessRequestsPanel";

const ORG = "22222222-2222-4222-8222-222222222222";
const WS = "44444444-4444-4444-8444-444444444444";
const REQ = "33333333-3333-4333-8333-333333333333";
const STAFF = "77777777-7777-4777-8777-7777779a1b2c";

function item(over: Partial<CustomerSupportAccessItem> = {}): CustomerSupportAccessItem {
  return {
    id: REQ,
    organizationId: ORG,
    organizationName: "Northwind Legal",
    organizationKind: "ORGANIZATION",
    workspace: null,
    accessLevel: "READ_ONLY",
    reason: "Ticket 9113: export stuck, need record names",
    status: "PENDING",
    approvalBasis: null,
    emergencyReason: null,
    requestedAtUtc: "2026-12-06T09:00:00.000Z",
    requestedDurationSeconds: 3600,
    requestExpiresAtUtc: "2026-12-09T09:00:00.000Z",
    approvedAtUtc: null,
    approvedBy: null,
    expiresAtUtc: null,
    endedAtUtc: null,
    endedBySide: null,
    supportStaffRef: STAFF.slice(-6),
    stepUpTeamId: STEP_UP_TEAM,
    ...over,
  };
}

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let list: () => Response = () => json({ items: [], organizations: [] });
let onWrite: (action: string) => Response = () => json({ status: "ACTIVE" });

const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    method: (init as RequestInit | undefined)?.method ?? "GET",
    headers: new Headers((init as RequestInit | undefined)?.headers),
    body: (init as RequestInit | undefined)?.body ? JSON.parse(String((init as RequestInit).body)) : undefined,
  }));
const writes = () => requests().filter((r) => r.method === "POST");
const reads = () => requests().filter((r) => r.method === "GET");

const orgs = [{ id: ORG, name: "Northwind Legal", kind: "ORGANIZATION" }];
const q = (selector: string) => document.querySelector(selector);

beforeEach(() => {
  stepUpCalls.length = 0;
  stepUpCancels = false;
  list = () => json({ items: [], organizations: [] });
  onWrite = () => json({ status: "ACTIVE" });
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/v1/support-access/customer/requests") && (init?.method ?? "GET") === "GET") return list();
    const m = /\/v1\/support-access\/customer\/requests\/[^/]+\/(approve|deny|revoke)$/.exec(path);
    if (m && init?.method === "POST") return onWrite(m[1]!);
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mount(organizationId: string | undefined = ORG) {
  render(<SupportAccessRequestsPanel organizationId={organizationId} />);
  await waitFor(() => expect(reads().length).toBeGreaterThan(0));
  await waitFor(() => expect(q("[data-support-access-customer]") !== null || reads().length > 0).toBe(true));
}

describe("customer support-access panel — who sees what", () => {
  it("reads only this organization's requests", async () => {
    list = () => json({ items: [], organizations: orgs });
    await mount();
    await screen.findByText("PROOVRA support access");
    expect(reads()[0]!.url).toContain(`/v1/support-access/customer/requests?organizationId=${ORG}`);
    expect(q("[data-support-access-none-pending]")).not.toBeNull();
    expect(q("[data-support-access-none-active]")).not.toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it("someone who cannot answer for the organization is told who does, and offered nothing", async () => {
    list = () => json({ items: [], organizations: [] });
    await mount();
    await waitFor(() => expect(q('[data-support-access-customer="not-approver"]')).not.toBeNull());
    expect(document.body.textContent).toContain("decided by its owners and administrators");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("on the account pane it stays out of the way when there is nothing the person answers for", async () => {
    list = () => json({ items: [], organizations: [] });
    render(<SupportAccessRequestsPanel />);
    await waitFor(() => expect(reads().length).toBe(1));
    expect(reads()[0]!.url).not.toContain("organizationId=");
    await waitFor(() => expect(q("[data-support-access-customer]")).toBeNull());
  });

  it("a failed read says so instead of looking like no request", async () => {
    list = () => json({ error: { code: "INTERNAL", message: "boom" } }, 500);
    await mount();
    await waitFor(() => expect(q("[data-support-access-load-failed]")).not.toBeNull());
    expect(q("[data-support-access-none-pending]")).not.toBeNull();
    expect(document.body.textContent).not.toContain("boom");
    list = () => json({ items: [item()], organizations: orgs });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(q(`[data-support-request="${REQ}"]`)).not.toBeNull());
    expect(q("[data-support-access-load-failed]")).toBeNull();
  });

  it("states what approving allows and what it never allows", async () => {
    list = () => json({ items: [], organizations: orgs });
    await mount();
    const permits = await waitFor(() => {
      const n = q("[data-support-access-permits]");
      expect(n).not.toBeNull();
      return n!;
    });
    expect(permits.textContent).toContain("See the titles of this customer's records");
    expect(permits.textContent).toContain("Sign in as a customer user, join a workspace");
  });
});

describe("customer support-access panel — approve", () => {
  beforeEach(() => {
    list = () => json({ items: [item()], organizations: orgs });
  });

  it("shows the exact request: who it covers, for how long, why, and when it lapses", async () => {
    await mount();
    const row = await waitFor(() => {
      const n = q(`[data-support-request="${REQ}"]`);
      expect(n).not.toBeNull();
      return n!;
    });
    expect(row.textContent).toContain("Access to every workspace of Northwind Legal for 1 hour");
    expect(row.textContent).toContain("Ticket 9113: export stuck, need record names");
    expect(row.textContent).toContain(`reference …${STAFF.slice(-6)}`);
    expect(row.textContent).toContain("If nobody answers, the request lapses on");
    // The staff member's account is not disclosed to the customer.
    expect(document.body.innerHTML).not.toContain(STAFF);
  });

  it("names the one workspace when the request is narrowed to it", async () => {
    list = () => json({ items: [item({ workspace: { id: WS, name: "Claims EU" }, requestedDurationSeconds: 1800 })], organizations: orgs });
    await mount();
    await screen.findByText("Access to the workspace Claims EU of Northwind Legal for 30 minutes");
  });

  it("Approve asks again with the terms and sends nothing until confirmed; Cancel sends nothing", async () => {
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const confirm = q('[data-support-confirm="approve"]');
    expect(confirm).not.toBeNull();
    expect(confirm!.textContent).toContain("Approve support access to every workspace of Northwind Legal for 1 hour?");
    expect(confirm!.textContent).toContain("you can revoke it sooner");
    expect(writes()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(q('[data-support-confirm="approve"]')).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it("confirming sends exactly the terms on screen, once, and re-reads", async () => {
    await mount();
    const readsBefore = reads().length;
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    list = () =>
      json({
        items: [item({ status: "ACTIVE", approvalBasis: "CUSTOMER_APPROVED", approvedBy: "Dana Owner", approvedAtUtc: "2026-12-06T09:05:00.000Z", expiresAtUtc: "2026-12-06T10:05:00.000Z" })],
        organizations: orgs,
      });
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));

    await waitFor(() => expect(q('[data-support-access-outcome="done"]')).not.toBeNull());
    // One confirm: the step-up primitive is asked once, in the workspace the
    // list named, and its one run of the action is the only write.
    // …and the dialog is told what is being confirmed: on the full stack it
    // read "Change the organization security policy" for this approval.
    expect(stepUpCalls).toEqual([{ teamId: STEP_UP_TEAM, title: "Approve PROOVRA support access" }]);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.url).toContain(`/v1/support-access/customer/requests/${REQ}/approve`);
    expect(writes()[0]!.headers.get("x-proovra-step-up-challenge-id")).toBe(CHALLENGE);
    expect(writes()[0]!.body).toEqual({
      organizationId: ORG,
      teamId: null,
      accessLevel: "READ_ONLY",
      durationSeconds: 3600,
    });
    expect(q('[data-support-access-outcome="done"]')!.textContent).toContain("active for 1 hour and ends by itself");
    await waitFor(() => expect(reads().length).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(q(`[data-support-request="${REQ}"][data-support-request-status="ACTIVE"]`)).not.toBeNull());
    expect(q(`[data-support-request="${REQ}"]`)!.textContent).toContain("Approved by Dana Owner");
    expect(screen.getByRole("button", { name: "Revoke" })).toBeTruthy();
  });

  it("a second press while the approval is in flight sends nothing more", async () => {
    let release!: (r: Response) => void;
    onWrite = () => new Promise<Response>((res) => (release = res)) as unknown as Response;
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const confirm = screen.getByRole("button", { name: "Approve for 1 hour" });
    fireEvent.click(confirm);
    await waitFor(() => expect(writes()).toHaveLength(1));
    // In flight: every decision control is disabled, and pressing again is inert.
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(stepUpCalls).toHaveLength(1);
    expect(writes()).toHaveLength(1);
    release(json({ status: "ACTIVE" }));
    await waitFor(() => expect(q('[data-support-access-outcome="done"]')).not.toBeNull());
    expect(writes()).toHaveLength(1);
  });

  it("the identity confirmation is one dialog, a sibling of the card and inside no form", async () => {
    await mount();
    await screen.findByRole("button", { name: "Approve" });
    const section = q('[data-support-access-customer="approver"]')!;
    const modal = section.querySelector("[data-step-up-modal-stub]")!;
    expect(section.querySelectorAll("[data-step-up-modal-stub]")).toHaveLength(1);
    // Directly under the section: not inside the card, a row or a confirmation group.
    expect(modal.parentElement).toBe(section);
    expect(modal.closest("form")).toBeNull();
    expect(section.querySelector("form")).toBeNull();
    // Opening the confirmation mounts no second dialog.
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(section.querySelectorAll("[data-step-up-modal-stub]")).toHaveLength(1);
  });

  it("closing the identity confirmation approves nothing and reports no failure", async () => {
    stepUpCancels = true;
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));
    await waitFor(() => expect(stepUpCalls).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy());
    expect(writes()).toHaveLength(0);
    expect(q("[data-support-access-outcome]")).toBeNull();
    expect(q(`[data-support-request="${REQ}"][data-support-request-status="PENDING"]`)).not.toBeNull();
  });

  it("with no workspace to confirm in, Approve is unavailable and says why; Deny still works without a step-up", async () => {
    list = () => json({ items: [item({ stepUpTeamId: null })], organizations: orgs });
    onWrite = () => json({ status: "DENIED" });
    await mount();
    const approve = await screen.findByRole("button", { name: "Approve" });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect(q(`[data-support-approve-unavailable="${REQ}"]`)!.textContent).toContain("Join a workspace of this organization");
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    fireEvent.click(screen.getByRole("button", { name: "Deny request" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.url).toContain("/deny");
    expect(writes()[0]!.headers.get("x-proovra-step-up-challenge-id")).toBeNull();
    expect(stepUpCalls).toHaveLength(0);
  });

  it("too many answers in a minute is said in words", async () => {
    onWrite = () => json({ error: { code: "rate_limited" } }, 429);
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));
    await waitFor(() => expect(q('[data-support-access-outcome="failed"]')).not.toBeNull());
    expect(q('[data-support-access-outcome="failed"]')!.textContent).toContain("Wait a minute, then try again");
  });

  it("a request that changed is not approved: the refusal is explained and the list reloaded", async () => {
    onWrite = () => json({ error: { code: "SUPPORT_REQUEST_TERMS_MISMATCH", message: "x" } }, 409);
    await mount();
    const readsBefore = reads().length;
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));
    await waitFor(() => expect(q('[data-support-access-outcome="failed"]')).not.toBeNull());
    expect(q('[data-support-access-outcome="failed"]')!.textContent).toContain("This request is not the one that was shown");
    expect(q('[data-support-access-outcome="done"]')).toBeNull();
    await waitFor(() => expect(reads().length).toBeGreaterThan(readsBefore));
  });

  it("a lapsed request and a member without the role are each told what happened", async () => {
    onWrite = () => json({ error: { code: "SUPPORT_REQUEST_EXPIRED", message: "x" } }, 409);
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));
    await waitFor(() => expect(q('[data-support-access-outcome="failed"]')!.textContent).toContain("lapsed before it was answered"));

    onWrite = () => json({ error: { code: "forbidden" } }, 403);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));
    await waitFor(() =>
      expect(q('[data-support-access-outcome="failed"]')!.textContent).toContain("Only an owner or administrator can decide support access."),
    );
  });
});

describe("customer support-access panel — deny and revoke", () => {
  it("Deny confirms first, then posts with no terms", async () => {
    list = () => json({ items: [item()], organizations: orgs });
    onWrite = () => json({ status: "DENIED" });
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Deny" }));
    expect(q('[data-support-confirm="deny"]')).not.toBeNull();
    expect(writes()).toHaveLength(0);
    list = () => json({ items: [item({ status: "DENIED" })], organizations: orgs });
    fireEvent.click(screen.getByRole("button", { name: "Deny request" }));
    await waitFor(() => expect(q('[data-support-access-outcome="done"]')).not.toBeNull());
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.url).toContain(`/v1/support-access/customer/requests/${REQ}/deny`);
    expect(writes()[0]!.body).toEqual({});
    expect(stepUpCalls, "denying is the containment direction and asks for no step-up").toHaveLength(0);
    expect(q('[data-support-access-outcome="done"]')!.textContent).toContain("Denied. Nothing was disclosed.");
    await waitFor(() => expect(q("[data-support-access-none-pending]")).not.toBeNull());
    expect(q("[data-support-access-history]")!.textContent).toContain("Denied; nothing was disclosed.");
  });

  it("active access can be revoked after a confirmation", async () => {
    list = () =>
      json({
        items: [item({ status: "ACTIVE", approvalBasis: "CUSTOMER_APPROVED", approvedBy: "Dana Owner", expiresAtUtc: "2026-12-06T10:05:00.000Z" })],
        organizations: orgs,
      });
    onWrite = () => json({ status: "REVOKED" });
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    expect(q('[data-support-confirm="revoke"]')!.textContent).toContain("Support stops seeing record names on their next request.");
    expect(writes()).toHaveLength(0);
    list = () => json({ items: [item({ status: "REVOKED", approvalBasis: "CUSTOMER_APPROVED", endedBySide: "CUSTOMER", expiresAtUtc: "2026-12-06T10:05:00.000Z" })], organizations: orgs });
    fireEvent.click(screen.getByRole("button", { name: "Revoke access" }));
    await waitFor(() => expect(q('[data-support-access-outcome="done"]')).not.toBeNull());
    expect(writes()[0]!.url).toContain(`/v1/support-access/customer/requests/${REQ}/revoke`);
    expect(writes()).toHaveLength(1);
    expect(stepUpCalls, "revoking is the containment direction and asks for no step-up").toHaveLength(0);
    await waitFor(() => expect(q("[data-support-access-none-active]")).not.toBeNull());
    expect(q("[data-support-access-history]")!.textContent).toContain("Revoked by your organization");
  });

  it("an emergency start is shown as started without the customer, with its reason, and can be revoked", async () => {
    list = () =>
      json({
        items: [
          item({
            status: "ACTIVE",
            approvalBasis: "EMERGENCY_NO_APPROVER",
            emergencyReason: "Customer identity provider outage",
            requestedDurationSeconds: null,
            requestExpiresAtUtc: null,
            expiresAtUtc: "2026-12-06T17:00:00.000Z",
          }),
        ],
        organizations: orgs,
      });
    await mount();
    const row = await waitFor(() => {
      const n = q(`[data-support-request="${REQ}"]`);
      expect(n).not.toBeNull();
      return n!;
    });
    expect(row.textContent).toContain("Started by PROOVRA support without your approval, as an emergency.");
    expect(q(`[data-support-emergency="${REQ}"]`)!.textContent).toContain("Customer identity provider outage");
    expect(row.textContent).not.toContain("Approved");
    expect(screen.getByRole("button", { name: "Revoke" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("a grant recorded before customer approval existed is not shown as approved", async () => {
    list = () =>
      json({
        items: [item({ status: "ACTIVE", approvalBasis: null, approvedBy: null, requestedDurationSeconds: null, requestExpiresAtUtc: null, expiresAtUtc: "2026-12-06T17:00:00.000Z" })],
        organizations: orgs,
      });
    await mount();
    const row = await waitFor(() => {
      const n = q(`[data-support-request="${REQ}"]`);
      expect(n).not.toBeNull();
      return n!;
    });
    expect(row.textContent).toContain("Started by PROOVRA support before customer approval was introduced.");
    expect(row.textContent).not.toContain("Approved");
  });

  it("a personal account reads as the person's own workspace", async () => {
    list = () =>
      json({
        items: [item({ organizationKind: "PERSONAL", organizationName: "Personal" })],
        organizations: [{ id: ORG, name: "Personal", kind: "PERSONAL" }],
      });
    render(<SupportAccessRequestsPanel />);
    await screen.findByText("Access to your account's workspace for 1 hour");
  });
});

describe("customer support-access panel — keyboard focus is never dropped (found in the browser)", () => {
  beforeEach(() => {
    list = () => json({ items: [item()], organizations: orgs });
  });

  it("opening a confirmation moves focus to it; Cancel returns focus to the button that opened it", async () => {
    await mount();
    const approve = await screen.findByRole("button", { name: "Approve" });
    approve.focus();
    fireEvent.click(approve);
    const group = q('[data-support-confirm="approve"]') as HTMLElement;
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-label")).toBe("Confirm approval");
    await waitFor(() => expect(document.activeElement).toBe(group));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(q(`[data-support-approve="${REQ}"]`)));
    expect(document.activeElement).not.toBe(document.body);

    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(document.activeElement).toBe(q('[data-support-confirm="deny"]')));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(q(`[data-support-deny="${REQ}"]`)));
  });

  it("after an answer, focus is on the outcome message", async () => {
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    list = () => json({ items: [item({ status: "ACTIVE", approvalBasis: "CUSTOMER_APPROVED", expiresAtUtc: "2026-12-06T10:05:00.000Z" })], organizations: orgs });
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));
    await waitFor(() => expect(q('[data-support-access-outcome="done"]')).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(q("[data-support-access-outcome]")));
  });

  it("after a refusal, focus is on the message that explains it", async () => {
    onWrite = () => json({ error: { code: "SUPPORT_REQUEST_EXPIRED", message: "x" } }, 409);
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));
    await waitFor(() => expect(q('[data-support-access-outcome="failed"]')).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(q("[data-support-access-outcome]")));
  });

  it("closing the identity confirmation returns focus to Approve", async () => {
    stepUpCancels = true;
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve for 1 hour" }));
    await waitFor(() => expect(stepUpCalls).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(q(`[data-support-approve="${REQ}"]`)));
  });
});
