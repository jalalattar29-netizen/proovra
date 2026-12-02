/**
 * 2026-12-01 — Review settings for a Team policy manager without a second
 * factor: the save is confirmed with a fresh primary reauthentication
 * ("Confirm it's you"), with the real apiFetch over a stubbed network and the
 * real StepUpModal.
 *
 * Covered: the reauth path end to end (password → retry with the challenge id
 * → server readback), the draft surviving cancel and a refused password, the
 * sign-in-again path in a separate window (no logout), saved vs unsaved state,
 * a viewer the server says cannot manage (read-only with the reason), a
 * passkey-only owner (routed to reauth, never to a Save the server refuses),
 * and the readiness consequence when a step-up checkbox is turned on.
 */
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

import { ReviewerSlaPolicyPanel } from "../../components/reviewer-experience/ReviewerSlaPolicyPanel";
import { reauthWindow, safeSameOriginPath, stepUpEnrollmentHref } from "../../components/identity-security/StepUpModal";

const T = "cccccccc-0000-4000-8000-00000000000c";
const CH = "dddddddd-0000-4000-8000-00000000000d";
const CH2 = "eeeeeeee-0000-4000-8000-00000000000e";
const USER = "ffffffff-0000-4000-8000-00000000000f";

type Call = { path: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null };
let calls: Call[] = [];
let version = 5;
let storedFirstReview = 24;
let storedApprove = false;
let viewer: Record<string, unknown> | undefined;
let readiness: Record<string, unknown> | null = null;
let passwordOk = true;
/** 2026-12-02 — the next accepted save fails as the production insert did (500, a request id). */
let persistFails = false;
/** The next /step-up/start answer: PENDING (password) or APPROVED (fresh sign-in). */
let startStatus: "PENDING" | "APPROVED" = "PENDING";

const REAUTH_VIEWER = {
  canManage: true,
  reason: null,
  verification: "reauth",
  acceptedFactors: ["TOTP", "SMS", "WHATSAPP"],
  reauthMethods: ["password", "sign_in_again"],
  enrollReason: null,
};

function policyBody() {
  return {
    policy: {
      policy: { assignmentHours: 4, firstReviewHours: storedFirstReview, completionHours: 72, escalationHours: 48, dueSoonHours: 8 },
      sources: { template: {}, workspace: { firstReviewHours: storedFirstReview }, env: {} },
    },
    flags: {
      requireStepUpForApprove: storedApprove,
      requireStepUpForReject: false,
      requireStepUpForEscalationResolve: false,
      requireStepUpForBulk: false,
      reviewerInactivityHours: null,
    },
    version,
    teamId: T,
    ...(viewer ? { viewer } : {}),
    stepUpReadiness: readiness,
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  calls = [];
  version = 5;
  storedFirstReview = 24;
  storedApprove = false;
  viewer = REAUTH_VIEWER;
  readiness = null;
  passwordOk = true;
  persistFails = false;
  startStatus = "PENDING";
  try {
    window.sessionStorage.clear();
  } catch {
    /* ignore */
  }
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const method = init?.method ?? "GET";
    calls.push({ path, method, headers, body });
    if (path === `/v1/reviewer-ops/sla-policy?teamId=${T}`) return json(200, policyBody());
    if (path === "/v1/reviewer-ops/sla-policy" && method === "POST") {
      const challenge = headers["x-proovra-step-up-challenge-id"];
      if (challenge !== CH && challenge !== CH2) {
        return json(401, {
          error: {
            code: "STEP_UP_REQUIRED",
            message: "Step-up verification required.",
            details: {
              purpose: "GOVERNANCE_POLICY_UPDATE",
              resourceKind: "workspace_reviewer_ops_policy",
              resourceId: T,
              teamId: T,
              reason: "save_policy_requires_reauth",
            },
          },
        });
      }
      if (persistFails) {
        return json(500, { error: { code: "INTERNAL_ERROR", message: "Internal Server Error", requestId: "req-7f3a" } });
      }
      const flags = (body?.flags ?? {}) as Record<string, unknown>;
      const overrides = (body?.overrides ?? {}) as Record<string, unknown>;
      if (typeof overrides.firstReviewHours === "number") storedFirstReview = overrides.firstReviewHours;
      if (typeof flags.requireStepUpForApprove === "boolean") storedApprove = flags.requireStepUpForApprove;
      version += 1;
      const b = policyBody();
      return json(200, { policy: b.policy, flags: b.flags, version: b.version, teamId: T });
    }
    if (path === "/v1/identity-security/step-up/start") {
      return json(200, {
        challenge: { id: startStatus === "APPROVED" ? CH2 : CH, status: startStatus },
        method: "PRIMARY_REAUTH",
        destinationMask: null,
        availableMethods: [],
        passkeyOptions: null,
        reauthMethods: (viewer?.reauthMethods as string[] | undefined) ?? ["password", "sign_in_again"],
        handoffUrl: null,
      });
    }
    if (path === "/v1/identity-security/step-up/check") {
      return passwordOk && body?.password === "right-password"
        ? json(200, { status: "approved", challenge: { id: CH, status: "APPROVED" } })
        : json(400, { status: "denied" });
    }
    if (path === "/v1/auth/me") return json(200, { user: { id: USER } });
    return json(404, { error: { code: "not_found", message: "not found" } });
  }) as unknown as typeof fetch;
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

const q = <E extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as E | null;

async function editFirstReview(value: string) {
  await act(async () => {
    fireEvent.change(q('[data-review-sla-policy-field="firstReviewHours"]')!, { target: { value } });
  });
  await settle();
}

async function clickSave() {
  await act(async () => {
    q<HTMLButtonElement>("[data-review-sla-policy-save]")!.click();
  });
  await settle();
}

describe("a Team owner without a second factor confirms it's them to save", () => {
  it("Save → 'Confirm it's you' with a password → the save is retried with the proof → the stored values are read back", async () => {
    render(<ReviewerSlaPolicyPanel teamId={T} canEdit />);
    await settle();
    // What saving asks is the server's answer, not a factor count.
    expect(q("[data-review-sla-policy-needs-factor]")).toBeNull();
    expect(calls.some((c) => c.path === "/v1/identity/mfa/factors")).toBe(false);
    expect(document.body.textContent).toMatch(/Saving asks you to confirm it's you with your password or a fresh sign-in/);
    expect(document.body.textContent).not.toMatch(/Saving always asks for a second factor/);
    expect(q("[data-review-sla-policy-draft-state]")!.getAttribute("data-review-sla-policy-draft-state")).toBe("saved");

    await editFirstReview("30");
    expect(q("[data-review-sla-policy-draft-state]")!.textContent).toBe("Unsaved changes");
    // The draft is distinct from what is stored.
    expect(q('[data-review-sla-policy-saved-value="firstReviewHours"]')!.textContent).toMatch(/Saved: 24 h/);

    await clickSave();
    const modal = q("[data-step-up-modal]")!;
    expect(modal.getAttribute("data-step-up-state")).toBe("verifying");
    expect(modal.textContent).toMatch(/Confirm it's you/);
    expect(modal.textContent).not.toMatch(/Set up two-factor/);
    // Layout fix 3 (2026-12-01): nothing is being saved while the dialog asks,
    // so Save behind it says it is waiting, never "Saving…".
    const saveBehind = q<HTMLButtonElement>("button[data-review-sla-policy-save]")!;
    expect(saveBehind.textContent).toBe("Waiting for confirmation…");
    expect(saveBehind.textContent).not.toMatch(/Saving/);
    const pw = q<HTMLInputElement>("[data-step-up-password-input]")!;
    expect(pw.getAttribute("autocomplete")).toBe("current-password");
    await act(async () => {
      fireEvent.change(pw, { target: { value: "right-password" } });
    });
    await act(async () => {
      fireEvent.submit(q("[data-step-up-form='primary-reauth']")!);
    });
    await settle();

    const check = calls.find((c) => c.path === "/v1/identity-security/step-up/check")!;
    expect(check.body).toEqual({ teamId: T, challengeId: CH, password: "right-password" });
    const posts = calls.filter((c) => c.path === "/v1/reviewer-ops/sla-policy" && c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1]!.headers["x-proovra-step-up-challenge-id"]).toBe(CH);
    expect(posts[1]!.body).toMatchObject({ teamId: T, expectedVersion: 5, overrides: { firstReviewHours: 30 } });
    // Server readback after the save.
    const lastGet = calls.filter((c) => c.path === `/v1/reviewer-ops/sla-policy?teamId=${T}`);
    expect(lastGet.length).toBeGreaterThanOrEqual(2);
    expect(q("[data-step-up-modal]")).toBeNull();
    expect(q<HTMLInputElement>('[data-review-sla-policy-field="firstReviewHours"]')!.value).toBe("30");
    expect(q('[data-review-sla-policy-saved-value="firstReviewHours"]')!.textContent).toMatch(/Saved: 30 h/);
    expect(q("[data-review-sla-policy-draft-state]")!.textContent).toBe("Saved. Showing the stored values.");
    expect(document.body.textContent).toMatch(/Review settings saved/);
  });

  it("2026-12-02 — a save the server fails to store says so for these settings, keeps the draft, shows no success and names a reference", async () => {
    render(<ReviewerSlaPolicyPanel teamId={T} canEdit />);
    await settle();
    await editFirstReview("31");
    persistFails = true;
    await clickSave();
    await act(async () => {
      fireEvent.change(q<HTMLInputElement>("[data-step-up-password-input]")!, { target: { value: "right-password" } });
    });
    await act(async () => {
      fireEvent.submit(q("[data-step-up-form='primary-reauth']")!);
    });
    await settle();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Couldn't save these settings. Your changes are kept. Reference: req-7f3a");
    expect(text).not.toMatch(/evidence data/);
    expect(text).not.toMatch(/Review settings saved/);
    expect(q<HTMLInputElement>('[data-review-sla-policy-field="firstReviewHours"]')!.value).toBe("31");
    expect(q("[data-review-sla-policy-draft-state]")!.getAttribute("data-review-sla-policy-draft-state")).toBe("unsaved");
    expect(storedFirstReview).toBe(24);
  });

  it("cancelling the confirmation keeps the draft and saves nothing; no navigation away", async () => {
    render(<ReviewerSlaPolicyPanel teamId={T} canEdit />);
    await settle();
    await editFirstReview("31");
    await clickSave();
    expect(q("[data-step-up-modal]")!.textContent).toMatch(/Confirm it's you/);
    await act(async () => {
      q<HTMLButtonElement>("[data-step-up-cancel]")!.click();
    });
    await settle();
    expect(q("[data-step-up-modal]")).toBeNull();
    expect(q<HTMLInputElement>('[data-review-sla-policy-field="firstReviewHours"]')!.value).toBe("31");
    expect(q("[data-review-sla-policy-draft-state]")!.textContent).toBe("Unsaved changes");
    expect(calls.filter((c) => c.method === "POST" && c.headers["x-proovra-step-up-challenge-id"])).toHaveLength(0);
    expect(storedFirstReview).toBe(24);
  });

  it("a refused password keeps the draft, says so, and nothing is stored", async () => {
    passwordOk = false;
    render(<ReviewerSlaPolicyPanel teamId={T} canEdit />);
    await settle();
    await editFirstReview("32");
    await clickSave();
    await act(async () => {
      fireEvent.change(q("[data-step-up-password-input]")!, { target: { value: "wrong" } });
    });
    await act(async () => {
      fireEvent.submit(q("[data-step-up-form='primary-reauth']")!);
    });
    await settle();
    expect(q("[data-step-up-failed]")!.textContent).toMatch(/That password was not accepted/);
    expect(q("[data-step-up-restart]")).not.toBeNull();
    await act(async () => {
      q<HTMLButtonElement>("[data-step-up-cancel]")!.click();
    });
    await settle();
    expect(q<HTMLInputElement>('[data-review-sla-policy-field="firstReviewHours"]')!.value).toBe("32");
    expect(storedFirstReview).toBe(24);
  });

  it("'Sign in again instead' opens a separate window (no logout); Continue re-runs the save and a fresh-session approval saves", async () => {
    const opened: string[] = [];
    vi.spyOn(reauthWindow, "open").mockImplementation((url: string) => {
      opened.push(url);
      return true;
    });
    render(<ReviewerSlaPolicyPanel teamId={T} canEdit />);
    await settle();
    await editFirstReview("33");
    await clickSave();
    await act(async () => {
      q<HTMLButtonElement>("[data-step-up-reauth-sign-in-instead]")!.click();
    });
    await settle();
    expect(opened).toEqual(["/login?reauth=1&next=%2Fauth%2Freauth-complete"]);
    expect(q("[data-step-up-modal]")!.getAttribute("data-step-up-state")).toBe("reauth_required");
    // The fresh session's challenge is approved at start by the server.
    startStatus = "APPROVED";
    await act(async () => {
      q<HTMLButtonElement>("[data-step-up-reauth-continue]")!.click();
    });
    await settle();
    const posts = calls.filter((c) => c.path === "/v1/reviewer-ops/sla-policy" && c.method === "POST");
    expect(posts[posts.length - 1]!.headers["x-proovra-step-up-challenge-id"]).toBe(CH2);
    expect(storedFirstReview).toBe(33);
    expect(q("[data-step-up-modal]")).toBeNull();
  });
});

describe("what the server says the viewer may do", () => {
  it("viewer.canManage = false: read-only with the reason, even when the role would allow editing", async () => {
    viewer = { canManage: false, reason: "governance_policy_manage_required", verification: "refused", acceptedFactors: [], reauthMethods: [], enrollReason: null };
    render(<ReviewerSlaPolicyPanel teamId={T} canEdit />);
    await settle();
    expect(q("[data-review-sla-policy]")!.getAttribute("data-review-sla-policy-mode")).toBe("read");
    expect(q("[data-review-sla-policy-read-only]")!.textContent).toMatch(/Changing them needs permission to manage/);
    expect(q("[data-review-sla-policy-save]")).toBeNull();
    expect(q('[data-review-sla-policy-field="firstReviewHours"]')).toBeNull();
  });

  it("a passkey-only owner (no factor this save accepts) is routed to reauth, never to a Save that fails or to enrolment", async () => {
    // The server counts only factors the purpose accepts: a passkey does not
    // answer this save, so the projection is `reauth`.
    viewer = { ...REAUTH_VIEWER };
    render(<ReviewerSlaPolicyPanel teamId={T} canEdit />);
    await settle();
    expect(q("[data-review-sla-policy-save-needs-factor]")).toBeNull();
    expect(q("[data-review-sla-policy-accepted-factors]")!.textContent).toMatch(/an authenticator app or a verified phone/);
    expect(q("[data-review-sla-policy-accepted-factors]")!.textContent).not.toMatch(/passkey|organization/);
    await editFirstReview("34");
    await clickSave();
    expect(q("[data-step-up-modal]")!.textContent).toMatch(/Confirm it's you/);
  });

  it("turning a step-up checkbox on states how many members cannot do the action until they add a factor", async () => {
    readiness = {
      requireStepUpForApprove: { affectedMembers: 3, withoutAcceptedFactor: 2, acceptedFactors: ["TOTP", "SMS", "WHATSAPP"] },
      requireStepUpForReject: { affectedMembers: 3, withoutAcceptedFactor: 0, acceptedFactors: ["TOTP", "SMS", "WHATSAPP"] },
    };
    render(<ReviewerSlaPolicyPanel teamId={T} canEdit />);
    await settle();
    expect(q('[data-review-sla-policy-readiness="requireStepUpForApprove"]')).toBeNull();
    const label = q('[data-review-sla-policy-flag-input="requireStepUpForApprove"]')!.closest("label")!;
    expect(label.textContent).toMatch(/Approving, or upholding a decision when adjudicating/);
    await act(async () => {
      fireEvent.click(q('[data-review-sla-policy-flag-input="requireStepUpForApprove"]')!);
      fireEvent.click(q('[data-review-sla-policy-flag-input="requireStepUpForReject"]')!);
    });
    await settle();
    expect(q('[data-review-sla-policy-readiness="requireStepUpForApprove"]')!.textContent).toBe(
      "2 of 3 members who can approve have no accepted second factor (an authenticator app or a verified phone). They will not be able to approve reviews or uphold decisions until they add one. Saving is not blocked.",
    );
    expect(q('[data-review-sla-policy-readiness="requireStepUpForReject"]')).toBeNull();
    expect(q('[data-review-sla-policy-flag-saved="requireStepUpForApprove"]')!.textContent).toMatch(/unsaved; saved: Off/);
  });
});

describe("return destinations are same-origin paths only", () => {
  it("keeps a path, refuses anything that could leave the site", () => {
    expect(safeSameOriginPath("/review/settings?section=policy")).toBe("/review/settings?section=policy");
    for (const bad of ["https://evil.example/x", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", "/a\nb"]) {
      expect(safeSameOriginPath(bad)).toBe("/");
    }
    expect(stepUpEnrollmentHref("//evil.example")).toBe("/settings?returnTo=%2F#security");
  });
});
