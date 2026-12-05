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
    body: (init as RequestInit | undefined)?.body ? JSON.parse(String((init as RequestInit).body)) : undefined,
  }));
const writes = () => requests().filter((r) => r.method === "POST");
const reads = () => requests().filter((r) => r.method === "GET");

const orgs = [{ id: ORG, name: "Northwind Legal", kind: "ORGANIZATION" }];
const q = (selector: string) => document.querySelector(selector);

beforeEach(() => {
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
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.url).toContain(`/v1/support-access/customer/requests/${REQ}/approve`);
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
