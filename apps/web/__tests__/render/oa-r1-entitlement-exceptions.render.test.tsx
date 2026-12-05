/**
 * OA-17 — the customer's entitlement exceptions are listed (workspace, value,
 * who, why, when it ends) and can be revoked; a new exception names the
 * customer being administered and its reason.
 *
 * Before: "Entitlement exception recorded." and then nowhere to see or withdraw
 * it, and the request named a workspace without saying whose customer page it
 * was sent from.
 */
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sent = { path: string; method: string; body: Record<string, unknown> | null };
let sentLog: Sent[] = [];
let grantsReply: () => unknown = () => ({ grants: [] });

vi.mock("../../lib/api", () => ({
  apiFetch: async (path: string, init?: { method?: string; body?: string }) => {
    sentLog.push({
      path,
      method: init?.method ?? "GET",
      body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    });
    if (path.startsWith("/v1/packaging/entitlements/grants")) {
      const reply = grantsReply();
      if (reply instanceof Error) throw reply;
      return reply;
    }
    if (path === "/v1/packaging/entitlements/revoke") return { revoked: true };
    if (path === "/v1/packaging/entitlements/grant") return { grantId: "g-new" };
    throw new Error(`unrouted request in test: ${path}`);
  },
  apiBaseUrl: () => "https://api.test.invalid",
  readApiToken: () => null,
  ApiError: class ApiError extends Error {},
}));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/admin/customers/org-1",
  useParams: () => ({ id: "org-1" }),
}));

import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import { CustomerContractPanel } from "../../app/(app)/admin/customers/[id]/CustomerContractPanel";

const ORG = "0a000000-0000-4000-8000-000000000001";
const WS_A = "0b000000-0000-4000-8000-00000000000a";
const OPERATOR_WS = "0c000000-0000-4000-8000-000000000001";

const heldGrant = {
  id: "g-1",
  workspaceId: WS_A,
  workspaceName: "Claims EU",
  key: "FEATURE_WEBHOOKS",
  kind: "FEATURE",
  value: true,
  source: "CUSTOM",
  grantedAtUtc: "2026-11-20T10:00:00.000Z",
  expiresAtUtc: "2027-01-31T23:59:59.000Z",
  expired: false,
  reason: "Pilot agreed with the account team",
  grantedBy: { userId: "u-op", display: "Olivia Operator" },
};

beforeEach(() => {
  sentLog = [];
  grantsReply = () => ({ grants: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function settle() {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}
async function mountPanel() {
  const onChanged = vi.fn(async () => {});
  render(
    <ToastProvider>
      <ConfirmActionProvider>
        <CustomerContractPanel
          organizationId={ORG}
          organizationName="Northgate Insurance"
          teamId={OPERATOR_WS}
          contract={null}
          lifecycleState="ACTIVE"
          pendingOwnerInvite={null}
          workspaces={[{ id: WS_A, name: "Claims EU" }]}
          onChanged={onChanged}
        />
      </ConfirmActionProvider>
    </ToastProvider>,
  );
  await settle();
  return { onChanged };
}
const q = <T extends Element>(selector: string) => document.querySelector(selector) as T | null;
const click = async (el: Element | null) => {
  await act(async () => {
    fireEvent.click(el!);
  });
  await settle();
};
const type = async (el: Element | null, value: string) => {
  await act(async () => {
    fireEvent.change(el!, { target: { value } });
  });
};
const writes = () => sentLog.filter((r) => r.method !== "GET");
const listReads = () => sentLog.filter((r) => r.path.startsWith("/v1/packaging/entitlements/grants"));

describe("OA-17 — the exceptions a customer holds", () => {
  it("reads the list for THIS organization and shows workspace, value, who, why and when it ends", async () => {
    grantsReply = () => ({ grants: [heldGrant] });
    await mountPanel();
    expect(listReads()).toHaveLength(1);
    expect(listReads()[0]!.path).toBe(`/v1/packaging/entitlements/grants?organizationId=${ORG}`);
    const row = q('[data-testid="customer-exception"]')!;
    expect(row.getAttribute("data-exception-id")).toBe("g-1");
    expect(row.textContent).toContain("Claims EU");
    expect(row.textContent).toContain("Olivia Operator");
    expect(row.textContent).toContain("Pilot agreed with the account team");
    expect(row.textContent).toContain("ends 2027-01-31");
    expect(q('[data-testid="customer-exception-expired"]')).toBeNull();
  });

  it("says 'none' only when the server said none; a failed read says it could not be read", async () => {
    await mountPanel();
    expect(q('[data-testid="customer-exceptions-empty"]')).not.toBeNull();
    cleanup();

    grantsReply = () => new Error("down");
    await mountPanel();
    expect(q('[data-testid="customer-exceptions-empty"]')).toBeNull();
    expect(q('[data-testid="customer-exceptions-failed"]')!.textContent).toMatch(/could not be read/);
  });

  it("an expired exception is shown as expired, not hidden", async () => {
    grantsReply = () => ({ grants: [{ ...heldGrant, expired: true, expiresAtUtc: "2026-11-30T23:59:59.000Z" }] });
    await mountPanel();
    expect(q('[data-testid="customer-exception-expired"]')!.textContent).toMatch(/expired/);
  });

  it("revoke needs a reason, asks first, then posts the grant, its workspace and THIS customer once, and re-reads the list", async () => {
    grantsReply = () => ({ grants: [heldGrant] });
    const { onChanged } = await mountPanel();

    // No reason: no dialog, no request.
    await click(q('[data-testid="customer-exception-revoke"]'));
    expect(q('[data-confirm-action="customer-exception-revoke"]') ?? q('[role="dialog"]')).toBeNull();
    expect(writes()).toHaveLength(0);

    await type(q('[data-testid="customer-exception-revoke-reason"]'), "Pilot ended at the customer's request");
    await click(q('[data-testid="customer-exception-revoke"]'));
    const dialog = q('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Northgate Insurance");
    expect(dialog.textContent).toContain("Claims EU");
    expect(writes()).toHaveLength(0);

    grantsReply = () => ({ grants: [] });
    await click(dialog.querySelector("[data-confirm-action-submit]"));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.path).toBe("/v1/packaging/entitlements/revoke");
    expect(writes()[0]!.body).toEqual({
      teamId: OPERATOR_WS,
      targetWorkspaceId: WS_A,
      organizationId: ORG,
      grantId: "g-1",
      reason: "Pilot ended at the customer's request",
    });
    // Readback: the list is asked again, and now shows none.
    expect(listReads().length).toBeGreaterThanOrEqual(2);
    expect(q('[data-testid="customer-exception"]')).toBeNull();
    expect(q('[data-testid="customer-exceptions-empty"]')).not.toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("Entitlement exception revoked.");
  });

  it("cancelling the revoke sends nothing and keeps the exception listed", async () => {
    grantsReply = () => ({ grants: [heldGrant] });
    await mountPanel();
    await type(q('[data-testid="customer-exception-revoke-reason"]'), "Pilot ended at the customer's request");
    await click(q('[data-testid="customer-exception-revoke"]'));
    await click(q('[role="dialog"]')!.querySelector("[data-confirm-action-cancel]"));
    expect(writes()).toHaveLength(0);
    expect(q('[data-testid="customer-exception"]')).not.toBeNull();
  });
});
