import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * OA-13 (browser verification) — the step-up dialog names the action being
 * confirmed.
 *
 * One purpose gates several actions. ORG_SECURITY_POLICY_UPDATE gates the
 * organization security policy, a support-access request, its approval by the
 * customer and the emergency start, so its one label was wrong for all but the
 * first: on the full stack a customer approving PROOVRA support access was
 * asked to confirm "Change the organization security policy".
 *
 * The real `useStepUpAction` + `StepUpModal` + `apiFetch` over a stubbed
 * network. The title is presentation only: the challenge the modal starts
 * still carries the purpose and resource the server named, nothing else.
 */

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

import { StepUpModal, useStepUpAction } from "../../components/identity-security/StepUpModal";
import { apiFetch } from "../../lib/api";

let starts: Array<Record<string, unknown>> = [];
const DETAILS = { purpose: "ORG_SECURITY_POLICY_UPDATE", resourceKind: "support_access_grant", resourceId: "g-1", teamId: "team-org" };

beforeEach(() => {
  starts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/v1/identity-security/step-up/start")) {
        starts.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(JSON.stringify({ challenge: { id: "ch-1", status: "PENDING" }, method: "TOTP" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (u.includes("/v1/protected")) {
        return new Response(JSON.stringify({ error: { code: "STEP_UP_REQUIRED", message: "step up", details: DETAILS } }), {
          status: 401,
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

function Harness({ title }: { title?: string }) {
  const control = useStepUpAction({ teamId: "team-page" });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void control
            .runStepUpAction((headers) => apiFetch("/v1/protected", { method: "POST", headers }), title ? { title } : undefined)
            .catch(() => undefined);
        }}
      >
        Run protected action
      </button>
      <StepUpModal control={control} />
    </>
  );
}

async function open(title?: string) {
  render(<Harness title={title} />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Run protected action" }));
  });
  await waitFor(() => expect(starts).toHaveLength(1));
  return waitFor(() => {
    const dialog = document.querySelector("[data-step-up-modal]");
    expect(dialog).not.toBeNull();
    return dialog!;
  });
}

describe("OA-13 — the step-up dialog names the action", () => {
  it("shows the caller's title instead of the purpose's shared label", async () => {
    const dialog = await open("Approve PROOVRA support access");
    const heading = dialog.querySelector("header strong")!;
    expect(heading.textContent).toBe("Approve PROOVRA support access");
    expect(dialog.textContent).not.toContain("Change the organization security policy");
  });

  it("the title changes nothing that is sent: the challenge carries the server's purpose and resource", async () => {
    await open("Approve PROOVRA support access");
    expect(starts[0]).toMatchObject({
      teamId: "team-org",
      purpose: "ORG_SECURITY_POLICY_UPDATE",
      resourceKind: "support_access_grant",
      resourceId: "g-1",
    });
    expect(JSON.stringify(starts[0])).not.toContain("Approve PROOVRA support access");
  });

  it("control: with no title the purpose's label is shown, as before", async () => {
    const dialog = await open();
    expect(dialog.querySelector("header strong")!.textContent).toBe("Change the organization security policy");
  });
});
