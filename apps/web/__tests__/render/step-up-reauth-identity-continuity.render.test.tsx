/**
 * 2026-12-02 — R697-01: the sign-in continuation must never run an action
 * when the account that started it is unknown, and must run it only for that
 * exact account.
 *
 * On 69768d37b the account was read with GET /v1/auth/me only after the
 * sign-in window had been opened ("Sign in again instead"), errors were
 * swallowed, and Continue compared accounts only when one was known:
 * `if (current.userId && meId !== current.userId)`. An unknown starting account
 * therefore let Continue run the pending action as whoever was signed in now.
 *
 * Real useStepUpAction + real StepUpModal + real apiFetch over a stubbed
 * network; the sign-in window is observed through `reauthWindow`.
 */
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

import { apiFetch } from "../../lib/api";
import { StepUpModal, reauthWindow, useStepUpAction } from "../../components/identity-security/StepUpModal";

const T = "cccccccc-0000-4000-8000-00000000000c";
const CH = "dddddddd-0000-4000-8000-00000000000d";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type MeAnswer = { status: number; id?: string } | "hang";
let meAnswers: MeAnswer[] = [];
let meDefault: MeAnswer = { status: 200, id: A };
let writes = 0;
/** What the protected write answers next. */
let writeRefusal: "reauth" | "step_up" | null = "reauth";
let startStatus: "PENDING" | "APPROVED" = "PENDING";
let hung: Array<() => void> = [];
let outcome: string | null = null;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  meAnswers = [];
  meDefault = { status: 200, id: A };
  writes = 0;
  writeRefusal = "reauth";
  startStatus = "PENDING";
  hung = [];
  outcome = null;
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method ?? "GET";
    if (path === "/v1/auth/me") {
      const next = meAnswers.length ? meAnswers.shift()! : meDefault;
      if (next === "hang") {
        return new Promise<Response>((resolve) => {
          hung.push(() => resolve(json(200, { user: { id: A } })));
        });
      }
      return next.status === 200 ? json(200, { user: { id: next.id } }) : json(next.status, { error: { code: "unavailable" } });
    }
    if (path === "/v1/test/protected-write" && method === "POST") {
      const challenge = new Headers(init?.headers).get("x-proovra-step-up-challenge-id");
      if (writeRefusal === "reauth") {
        return json(401, {
          error: {
            code: "reauth_required",
            message: "Sign in again to perform this action.",
            details: { reason: "session_age_window", windowHours: 8 },
          },
        });
      }
      if (writeRefusal === "step_up" && challenge !== CH) {
        return json(401, {
          error: {
            code: "STEP_UP_REQUIRED",
            message: "Step-up verification required.",
            details: {
              purpose: "GOVERNANCE_POLICY_UPDATE",
              resourceKind: "workspace_reviewer_ops_policy",
              resourceId: T,
              teamId: T,
            },
          },
        });
      }
      writes += 1;
      return json(200, { ok: true });
    }
    if (path === "/v1/identity-security/step-up/start") {
      return json(200, {
        challenge: { id: CH, status: startStatus },
        method: "PRIMARY_REAUTH",
        destinationMask: null,
        availableMethods: [],
        passkeyOptions: null,
        reauthMethods: ["password", "sign_in_again"],
        handoffUrl: null,
      });
    }
    return json(404, { error: { code: "not_found" } });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Harness() {
  const control = useStepUpAction({ teamId: T });
  return (
    <div>
      <button
        type="button"
        data-run
        onClick={() => {
          control
            .runStepUpAction((headers?: Record<string, string>) =>
              apiFetch("/v1/test/protected-write", { method: "POST", headers: headers ?? {} }),
            )
            .then(() => {
              outcome = "done";
            })
            .catch((e: { code?: string }) => {
              outcome = `failed:${e?.code ?? "?"}`;
            });
        }}
      >
        Save
      </button>
      <textarea data-draft defaultValue="typed before the refusal" />
      <StepUpModal control={control} />
    </div>
  );
}

async function settle() {
  for (let i = 0; i < 14; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}
const q = <E extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as E | null;
async function click(sel: string) {
  await act(async () => {
    fireEvent.click(q(sel)!);
  });
  await settle();
}
function stubWindow(result = true) {
  const opened: string[] = [];
  vi.spyOn(reauthWindow, "open").mockImplementation((url: string) => {
    opened.push(url);
    return result;
  });
  return opened;
}

describe("R697-01 — reauth_required: the starting account is read before the window and must match", () => {
  it("starting account A, A signs in again → Continue runs the action exactly once", async () => {
    const opened = stubWindow();
    render(<Harness />);
    await click("[data-run]");
    expect(q<HTMLButtonElement>("[data-step-up-reauth-sign-in]")!.disabled).toBe(false);
    await click("[data-step-up-reauth-sign-in]");
    expect(opened).toHaveLength(1);
    writeRefusal = null;
    await click("[data-step-up-reauth-continue]");
    expect(writes).toBe(1);
    expect(outcome).toBe("done");
    expect(q("[data-step-up-modal]")).toBeNull();
  });

  it("starting account A, B signed in in the window → nothing runs, the draft stays", async () => {
    stubWindow();
    render(<Harness />);
    await click("[data-run]");
    await click("[data-step-up-reauth-sign-in]");
    writeRefusal = null;
    meDefault = { status: 200, id: B };
    await click("[data-step-up-reauth-continue]");
    expect(writes).toBe(0);
    expect(q("[data-step-up-reauth-notice]")!.textContent).toMatch(/different account/);
    expect(q<HTMLTextAreaElement>("[data-draft]")!.value).toBe("typed before the refusal");
    expect(outcome).toBeNull();
  });

  it("starting account unknown (lookup fails) → no window is offered or opened; Continue cannot run as B", async () => {
    const opened = stubWindow();
    meAnswers = [{ status: 503 }];
    render(<Harness />);
    await click("[data-run]");
    expect(q("[data-step-up-reauth-sign-in]")).toBeNull();
    expect(q("[data-step-up-reauth-continue]")).toBeNull();
    expect(q("[data-step-up-reauth-identity-failed]")!.textContent).toMatch(/couldn't confirm which account/);
    expect(opened).toHaveLength(0);
    // Whoever is signed in now (B) never gets the pending action.
    writeRefusal = null;
    meDefault = { status: 200, id: B };
    expect(writes).toBe(0);
    // Cancel keeps the draft and runs nothing.
    await click("[data-step-up-cancel]");
    expect(writes).toBe(0);
    expect(outcome).toBe("failed:STEP_UP_CANCEL");
    expect(q<HTMLTextAreaElement>("[data-draft]")!.value).toBe("typed before the refusal");
  });

  it("lookup fails, Retry succeeds (A) → Sign in again is offered, and A continues", async () => {
    const opened = stubWindow();
    meAnswers = [{ status: 503 }];
    render(<Harness />);
    await click("[data-run]");
    await click("[data-step-up-reauth-identity-retry]");
    expect(q("[data-step-up-reauth-identity-failed]")).toBeNull();
    await click("[data-step-up-reauth-sign-in]");
    expect(opened).toHaveLength(1);
    writeRefusal = null;
    await click("[data-step-up-reauth-continue]");
    expect(writes).toBe(1);
  });

  it("lookup still in flight → the button is disabled ('Checking your account…') and opens nothing", async () => {
    const opened = stubWindow();
    meAnswers = ["hang"];
    render(<Harness />);
    await click("[data-run]");
    const btn = q<HTMLButtonElement>("[data-step-up-reauth-sign-in]")!;
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe("Checking your account…");
    await click("[data-step-up-reauth-sign-in]");
    expect(opened).toHaveLength(0);
    expect(q("[data-step-up-reauth-continue]")).toBeNull();
  });

  it("a late lookup answer after Cancel changes nothing", async () => {
    stubWindow();
    meAnswers = ["hang"];
    render(<Harness />);
    await click("[data-run]");
    await click("[data-step-up-cancel]");
    await act(async () => {
      hung.forEach((r) => r());
    });
    await settle();
    expect(q("[data-step-up-modal]")).toBeNull();
    expect(writes).toBe(0);
  });

  it("popup blocked → the new-tab link is offered; Continue still requires the same account", async () => {
    const opened = stubWindow(false);
    render(<Harness />);
    await click("[data-run]");
    await click("[data-step-up-reauth-sign-in]");
    expect(opened).toHaveLength(1);
    expect(q("[data-step-up-reauth-notice]")!.textContent).toMatch(/blocked the sign-in window/);
    expect(q("[data-step-up-reauth-link]")).not.toBeNull();
    writeRefusal = null;
    meDefault = { status: 200, id: B };
    await click("[data-step-up-reauth-continue]");
    expect(writes).toBe(0);
    meDefault = { status: 200, id: A };
    await click("[data-step-up-reauth-continue]");
    expect(writes).toBe(1);
  });
});

describe("R697-01 — PRIMARY_REAUTH 'Sign in again instead' (the reviewed defect path)", () => {
  it("the starting account is read at challenge start, before the window; A → A runs once", async () => {
    writeRefusal = "step_up";
    const opened = stubWindow();
    render(<Harness />);
    await click("[data-run]");
    expect(q("[data-step-up-form='primary-reauth']")).not.toBeNull();
    const meBeforeWindow = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) =>
      String(c[0]).endsWith("/v1/auth/me"),
    ).length;
    expect(meBeforeWindow).toBe(1);
    await click("[data-step-up-reauth-sign-in-instead]");
    expect(opened).toHaveLength(1);
    startStatus = "APPROVED";
    await click("[data-step-up-reauth-continue]");
    expect(writes).toBe(1);
    expect(outcome).toBe("done");
  });

  it("starting account unknown → 'Sign in again' is not offered, no window opens, and B can never continue", async () => {
    writeRefusal = "step_up";
    const opened = stubWindow();
    meAnswers = [{ status: 503 }];
    render(<Harness />);
    await click("[data-run]");
    expect(q("[data-step-up-reauth-sign-in-instead]")).toBeNull();
    expect(q("[data-step-up-reauth-identity-failed]")!.textContent).toMatch(/couldn't confirm which account/);
    expect(opened).toHaveLength(0);
    expect(q("[data-step-up-reauth-continue]")).toBeNull();
    // The password path is unaffected (the server checks the session's own password).
    expect(q("[data-step-up-password-input]")).not.toBeNull();
    expect(writes).toBe(0);
  });

  it("starting account A, B signs in in the window → Continue refuses; nothing is written", async () => {
    writeRefusal = "step_up";
    stubWindow();
    render(<Harness />);
    await click("[data-run]");
    await click("[data-step-up-reauth-sign-in-instead]");
    meDefault = { status: 200, id: B };
    startStatus = "APPROVED";
    await click("[data-step-up-reauth-continue]");
    expect(writes).toBe(0);
    expect(q("[data-step-up-reauth-notice]")!.textContent).toMatch(/different account/);
    expect(outcome).toBeNull();
  });

  it("lookup in flight → 'Sign in again instead' is disabled and opens nothing", async () => {
    writeRefusal = "step_up";
    const opened = stubWindow();
    meAnswers = ["hang"];
    render(<Harness />);
    await click("[data-run]");
    const btn = q<HTMLButtonElement>("[data-step-up-reauth-sign-in-instead]")!;
    expect(btn.disabled).toBe(true);
    await click("[data-step-up-reauth-sign-in-instead]");
    expect(opened).toHaveLength(0);
  });

  it("the review's reproduction (starting account unknown, B continues): whatever the person clicks, nothing is written", async () => {
    writeRefusal = "step_up";
    stubWindow();
    // The only identity read fails (on 69768d37b it ran after the window opened).
    meAnswers = [{ status: 503 }];
    meDefault = { status: 200, id: B };
    render(<Harness />);
    await click("[data-run]");
    const instead = q<HTMLButtonElement>("[data-step-up-reauth-sign-in-instead]");
    if (instead && !instead.disabled) await click("[data-step-up-reauth-sign-in-instead]");
    startStatus = "APPROVED";
    if (q("[data-step-up-reauth-continue]")) await click("[data-step-up-reauth-continue]");
    expect(writes).toBe(0);
  });
});
