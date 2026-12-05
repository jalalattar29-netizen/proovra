/**
 * Owner-administration remediation, agent R1 — the real components, the real
 * StepUpModal and the real apiFetch over a stubbed network.
 *
 * OA-01  Evidence credit grant and platform factor recovery rendered
 *        <StepUpModal> INSIDE their own <form>, so the dialog's code form was a
 *        nested form and Confirm submitted the page instead of the code: no
 *        step-up check was sent and the action never ran. The dialog is now a
 *        sibling. Proven here: the code form has no ancestor form; a valid
 *        confirmation sends exactly ONE mutation carrying the challenge; an
 *        invalid code sends none and can be started again; cancel sends none
 *        and keeps what was typed; a double submit and a double confirm each
 *        send one.
 *
 * OA-23 / OA-34  an administrator whose session is not currently verified sees
 *        "Verification required" with a way to verify — not the console; a
 *        lapse while the console is open keeps the page, verifies in place and
 *        repeats the refused request once.
 */
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/admin/users/u-1",
  useParams: () => ({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }),
}));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

import { PlatformContextProvider } from "../../lib/platform-context";
import {
  AUTHORITY_SCHEMA_VERSION,
  CAPABILITY_SCHEMA_VERSION,
  NAVIGATION_SCHEMA_VERSION,
} from "../../lib/platform-context/types";
import { apiFetch, setActiveWorkspaceId } from "../../lib/api";
import { resetPlatformReverificationForTests } from "../../lib/admin/platform-reverification";
import { EvidenceCreditGrant } from "../../app/(app)/admin/users/[id]/EvidenceCreditGrant";
import { PlatformFactorRecovery } from "../../app/(app)/admin/users/[id]/PlatformFactorRecovery";
import {
  platformAuthorityOf,
  platformAuthoritySourceLabel,
} from "../../app/(app)/admin/users/[id]/platformAuthority";
import { PlatformAdminVerificationGate } from "../../components/admin/PlatformAdminVerification";

const WS = "88888888-8888-4888-8888-888888888888";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TARGET = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHALLENGE = "c0000000-0000-4000-8000-000000000001";

type Call = { path: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null };
let calls: Call[] = [];
/** Per-path scripted answers; when a path's script is empty its default applies. */
let scripted: Record<string, Array<{ status: number; body: unknown }>> = {};
let defaults: Record<string, () => { status: number; body: unknown }> = {};
let pageLoads = 0;

const stepUpRequired = (purpose: string, resourceKind: string, resourceId: string) => ({
  status: 401,
  body: {
    error: {
      code: "STEP_UP_REQUIRED",
      message: "Step-up verification required.",
      details: { purpose, resourceKind, resourceId, teamId: WS },
    },
  },
});

const GRANT = "/v1/admin/billing/evidence-credits";
const RECOVERY = `/v1/admin/users/${TARGET}/mfa/platform-recovery`;
const CHECK = "/v1/identity-security/step-up/check";
const START = "/v1/identity-security/step-up/start";

beforeEach(() => {
  calls = [];
  scripted = {};
  pageLoads = 0;
  defaults = {
    [START]: () => ({ status: 200, body: { challenge: { id: CHALLENGE, status: "PENDING" }, method: "TOTP" } }),
    [CHECK]: () => ({ status: 200, body: { status: "approved" } }),
    [GRANT]: () => ({
      status: 200,
      body: { userId: TARGET, credits: 5, applied: true, previousBalance: 0, balanceAfter: 5, grantRef: "ref" },
    }),
    [RECOVERY]: () => ({ status: 200, body: { recovered: true, revokedFactors: 2 } }),
    "/v1/auth/me": () => ({ status: 200, body: { user: { id: ME } } }),
  };
  setActiveWorkspaceId(WS);
  resetPlatformReverificationForTests();
  // A nested form's submit that nobody prevented would navigate: jsdom reports
  // it as "not implemented". Counted, so a page load is an assertion, not noise.
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {
    pageLoads += 1;
  });
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    calls.push({
      path,
      method: init?.method ?? "GET",
      headers,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    });
    const key = path.split("?")[0]!;
    const next = scripted[key]?.shift() ?? defaults[key]?.() ?? { status: 404, body: { error: { code: "not_found" } } };
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetPlatformReverificationForTests();
});

function envelope(platform: Record<string, unknown>) {
  return {
    authoritySchemaVersion: AUTHORITY_SCHEMA_VERSION,
    capabilitySchemaVersion: CAPABILITY_SCHEMA_VERSION,
    navigationSchemaVersion: NAVIGATION_SCHEMA_VERSION,
    capabilities: { PLATFORM_ADMIN: true },
    diagnostics: { requestId: "oa-r1" },
    user: { id: ME, email: null, displayName: null, firstName: null, lastName: null, avatarUrl: null, locale: null, timezone: null },
    workspace: { id: WS, name: "Personal Space", status: "active", scope: "PERSONAL", membership: { role: "OWNER" } },
    activeSpace: { type: "PERSONAL", id: WS, displayName: "Personal Space", roleLabel: "Owner" },
    personalSpace: { id: WS, status: "active" },
    contextOptions: {
      personalSpace: null,
      ownedWorkspaces: [],
      organizations: [],
      activeContext: { workspaceId: WS, kind: "PERSONAL", organizationId: null, displayName: "Personal Space" },
    },
    account: { accountPlan: "FREE", accountStatus: "active" },
    flags: { isEnterpriseWorkspace: false },
    platform: { isPlatformAdmin: true, platformRole: "admin", ...platform },
    planFeatures: {},
  };
}

function mount(node: React.ReactNode, platform: Record<string, unknown> = { adminVerification: "verified" }) {
  return render(<PlatformContextProvider testEnvelope={envelope(platform) as never}>{node}</PlatformContextProvider>);
}

async function settle() {
  for (let i = 0; i < 14; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

const q = <T extends Element>(selector: string) => document.querySelector(selector) as T | null;
const sent = (path: string) => calls.filter((c) => c.path === path);
const type = (selector: string, value: string) =>
  fireEvent.change(q<HTMLInputElement>(selector)!, { target: { value } });

async function fillGrantAndSubmit() {
  type("[data-admin-credit-quantity]", "5");
  type("[data-admin-credit-reason]", "Goodwill after incident 4412");
  type("[data-admin-credit-reference]", "INC-4412");
  await act(async () => {
    fireEvent.submit(q("[data-admin-credit-grant]")!);
  });
  await settle();
}

async function answerCode(code = "123456") {
  type("[data-step-up-code-input]", code);
  await act(async () => {
    // The Confirm BUTTON, as a person presses it: a nested form mis-routes
    // exactly this click.
    fireEvent.click(q("[data-step-up-verify]")!);
  });
  await settle();
}

describe("OA-01 — Evidence credit grant: the step-up dialog is not inside the action form", () => {
  beforeEach(() => {
    scripted[GRANT] = [stepUpRequired("CAPABILITY_GRANT", "user", TARGET)];
  });

  it("the dialog's code form has no ancestor form", async () => {
    mount(<EvidenceCreditGrant userId={TARGET} plan="FREE" availableCredits={0} onGranted={() => {}} />);
    await fillGrantAndSubmit();
    const codeForm = q<HTMLFormElement>('[data-step-up-form="code"]');
    expect(codeForm).not.toBeNull();
    expect(codeForm!.parentElement!.closest("form")).toBeNull();
    expect(q("[data-admin-credit-grant]")!.contains(q("[data-step-up-modal]"))).toBe(false);
  });

  it("a valid confirmation checks the code and sends exactly one mutation carrying the challenge; the result is shown", async () => {
    const onGranted = vi.fn();
    mount(<EvidenceCreditGrant userId={TARGET} plan="FREE" availableCredits={0} onGranted={onGranted} />);
    await fillGrantAndSubmit();
    expect(sent(GRANT)).toHaveLength(1);
    expect(sent(START)).toHaveLength(1);
    expect(sent(START)[0]!.body).toMatchObject({ teamId: WS, purpose: "CAPABILITY_GRANT", resourceKind: "user", resourceId: TARGET });

    await answerCode();
    expect(sent(CHECK)).toHaveLength(1);
    expect(sent(CHECK)[0]!.body).toMatchObject({ teamId: WS, challengeId: CHALLENGE, code: "123456" });
    const grants = sent(GRANT);
    // The refused attempt, then ONE that carries the approved challenge.
    expect(grants).toHaveLength(2);
    expect(grants[0]!.headers["x-proovra-step-up-challenge-id"]).toBeUndefined();
    expect(grants[1]!.headers["x-proovra-step-up-challenge-id"]).toBe(CHALLENGE);
    expect(grants[1]!.body).toEqual({
      teamId: WS,
      userId: TARGET,
      credits: 5,
      reason: "Goodwill after incident 4412",
      idempotencyKey: "INC-4412",
    });
    expect(pageLoads).toBe(0);
    expect(q("[data-step-up-modal]")).toBeNull();
    expect(q("[data-admin-credit-result]")!.textContent).toMatch(/5 credits granted.*0 → 5/);
    expect(onGranted).toHaveBeenCalledTimes(1);
  });

  it("an invalid code sends no mutation, says so, and starting again completes with one", async () => {
    scripted[CHECK] = [{ status: 400, body: { error: { code: "denied", message: "denied" } } }];
    const onGranted = vi.fn();
    mount(<EvidenceCreditGrant userId={TARGET} plan="FREE" availableCredits={0} onGranted={onGranted} />);
    await fillGrantAndSubmit();
    await answerCode("000000");
    expect(q("[data-step-up-failed]")!.textContent).toMatch(/code was not accepted/);
    expect(sent(GRANT)).toHaveLength(1);
    expect(onGranted).not.toHaveBeenCalled();
    expect(q("[data-admin-credit-result]")).toBeNull();

    await act(async () => {
      fireEvent.click(q("[data-step-up-restart]")!);
    });
    await settle();
    expect(sent(START)).toHaveLength(2);
    await answerCode("654321");
    const grants = sent(GRANT);
    expect(grants).toHaveLength(2);
    expect(grants[1]!.headers["x-proovra-step-up-challenge-id"]).toBe(CHALLENGE);
    expect(onGranted).toHaveBeenCalledTimes(1);
  });

  it("cancel sends no mutation, reports no error and keeps what was typed; the form can be submitted again", async () => {
    const onGranted = vi.fn();
    mount(<EvidenceCreditGrant userId={TARGET} plan="FREE" availableCredits={0} onGranted={onGranted} />);
    await fillGrantAndSubmit();
    await act(async () => {
      fireEvent.click(q("[data-step-up-cancel]")!);
    });
    await settle();
    expect(q("[data-step-up-modal]")).toBeNull();
    expect(sent(GRANT)).toHaveLength(1);
    expect(sent(CHECK)).toHaveLength(0);
    expect(onGranted).not.toHaveBeenCalled();
    expect(q("[data-admin-credit-result]")).toBeNull();
    expect(document.querySelector(".app-alert--danger")).toBeNull();
    expect(q<HTMLInputElement>("[data-admin-credit-reason]")!.value).toBe("Goodwill after incident 4412");
    expect(q<HTMLInputElement>("[data-admin-credit-reference]")!.value).toBe("INC-4412");
    // Not stuck busy.
    expect(q<HTMLButtonElement>('[data-admin-credit-grant] button[type="submit"]')!.disabled).toBe(false);
  });

  it("a double submit sends one request, and a double confirm sends one mutation", async () => {
    mount(<EvidenceCreditGrant userId={TARGET} plan="FREE" availableCredits={0} onGranted={() => {}} />);
    type("[data-admin-credit-quantity]", "5");
    type("[data-admin-credit-reason]", "Goodwill after incident 4412");
    type("[data-admin-credit-reference]", "INC-4412");
    await act(async () => {
      const form = q("[data-admin-credit-grant]")!;
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    await settle();
    expect(sent(GRANT)).toHaveLength(1);
    expect(sent(START)).toHaveLength(1);

    type("[data-step-up-code-input]", "123456");
    await act(async () => {
      const codeForm = q('[data-step-up-form="code"]')!;
      fireEvent.submit(codeForm);
      fireEvent.submit(codeForm);
    });
    await settle();
    expect(sent(CHECK)).toHaveLength(1);
    expect(sent(GRANT)).toHaveLength(2);
    expect(sent(GRANT).filter((c) => c.headers["x-proovra-step-up-challenge-id"])).toHaveLength(1);
  });
});

describe("OA-01 — Platform factor recovery: the same structure, its safeguards kept", () => {
  const REASON = "Lost phone reported by the operator on a verified call";
  async function fillAndSubmit(reason = REASON) {
    type("[data-admin-platform-recovery-reason]", reason);
    await act(async () => {
      fireEvent.submit(q("[data-admin-platform-recovery]")!);
    });
    await settle();
  }

  it("the code form has no ancestor form, and a valid confirmation sends exactly one recovery carrying the challenge", async () => {
    scripted[RECOVERY] = [stepUpRequired("MFA_POLICY_UPDATE", "user", TARGET)];
    const onRecovered = vi.fn();
    mount(<PlatformFactorRecovery userId={TARGET} onRecovered={onRecovered} />);
    await fillAndSubmit();
    const codeForm = q<HTMLFormElement>('[data-step-up-form="code"]');
    expect(codeForm).not.toBeNull();
    expect(codeForm!.parentElement!.closest("form")).toBeNull();

    await answerCode();
    expect(sent(CHECK)).toHaveLength(1);
    const recoveries = sent(RECOVERY);
    expect(recoveries).toHaveLength(2);
    expect(recoveries[1]!.headers["x-proovra-step-up-challenge-id"]).toBe(CHALLENGE);
    expect(recoveries[1]!.body).toEqual({ teamId: WS, reason: REASON });
    expect(pageLoads).toBe(0);
    expect(q("[data-admin-platform-recovery-result]")!.textContent).toMatch(/Second factor recovered.*2 factors removed/);
    expect(onRecovered).toHaveBeenCalledTimes(1);
    // Done: the control cannot fire a second recovery.
    expect(q<HTMLButtonElement>('[data-admin-platform-recovery] button[type="submit"]')!.disabled).toBe(true);
  });

  it("a short reason sends nothing; cancel sends no recovery; the server's refusals keep their own sentences", async () => {
    const onRecovered = vi.fn();
    mount(<PlatformFactorRecovery userId={TARGET} onRecovered={onRecovered} />);
    await fillAndSubmit("too short");
    expect(calls).toHaveLength(0);
    expect(document.body.textContent).toMatch(/at least 10 characters/);

    scripted[RECOVERY] = [stepUpRequired("MFA_POLICY_UPDATE", "user", TARGET)];
    await fillAndSubmit();
    await act(async () => {
      fireEvent.click(q("[data-step-up-cancel]")!);
    });
    await settle();
    expect(sent(RECOVERY)).toHaveLength(1);
    expect(onRecovered).not.toHaveBeenCalled();
    expect(q("[data-admin-platform-recovery-result]")).toBeNull();

    // The operator's own account: refused by the server after the step-up.
    scripted[RECOVERY] = [
      stepUpRequired("MFA_POLICY_UPDATE", "user", TARGET),
      { status: 403, body: { error: { code: "FORBIDDEN", message: "refused", details: { reason: "self_recovery_forbidden" } } } },
    ];
    await fillAndSubmit();
    await answerCode();
    expect(document.body.textContent).toMatch(/Another platform administrator must recover your own second factor/);
    expect(onRecovered).not.toHaveBeenCalled();
  });
});

describe("OA-24 — effective platform authority and its source", () => {
  it("reads the API's statement, and falls back to the database role for an older API", () => {
    expect(platformAuthorityOf({ platformRole: null, platformAuthority: { effective: true, sources: ["environment"] } })).toEqual({
      effective: true,
      sources: ["environment"],
    });
    expect(platformAuthorityOf({ platformRole: "admin" })).toEqual({ effective: true, sources: ["database"] });
    expect(platformAuthorityOf({ platformRole: null })).toEqual({ effective: false, sources: [] });
    expect(platformAuthoritySourceLabel(["database"])).toBe("Source: database role");
    expect(platformAuthoritySourceLabel(["environment"])).toBe("Source: deployment configuration");
    expect(platformAuthoritySourceLabel(["database", "environment"])).toBe(
      "Source: database role and deployment configuration",
    );
  });
});

describe("OA-34 / OA-23 — verification required, with a way to verify", () => {
  const Console = () => {
    const [draft, setDraft] = React.useState("");
    const [answer, setAnswer] = React.useState<string>("");
    return (
      <div data-console>
        <input data-draft value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button
          data-load
          onClick={() => {
            void apiFetch("/v1/admin/overview")
              .then((r) => setAnswer(JSON.stringify(r)))
              .catch((e: { message?: string }) => setAnswer(`refused:${e?.message ?? ""}`));
          }}
        >
          load
        </button>
        <output data-answer>{answer}</output>
      </div>
    );
  };
  const reverificationRefusal = {
    status: 403,
    body: {
      error: {
        code: "FORBIDDEN",
        message: "Platform administration needs your second factor verified within the last 30 minutes.",
        details: { reason: "PLATFORM_ADMIN_REVERIFICATION_REQUIRED", purpose: "PLATFORM_ADMIN_REVERIFY", windowSeconds: 1800 },
      },
    },
  };

  it("a session that never verified a second factor is told so and is not shown the console", async () => {
    mount(
      <PlatformAdminVerificationGate>
        <Console />
      </PlatformAdminVerificationGate>,
      { adminVerification: "mfa_sign_in_required" },
    );
    await settle();
    expect(q("[data-console]")).toBeNull();
    const panel = q('[data-platform-admin-verification="mfa_sign_in_required"]')!;
    expect(panel.textContent).toMatch(/Verification required/);
    expect(panel.textContent).toMatch(/still signed in/);
    expect(q("[data-platform-admin-verification-sign-in]")!.textContent).toMatch(/sign in again with your second factor/);
    // Nothing to answer in place: no dialog is opened for this state.
    expect(q("[data-step-up-modal]")).toBeNull();
    expect(q<HTMLAnchorElement>("[data-platform-admin-verification-enrol]")!.getAttribute("href")).toBe("/settings#security");
    expect(calls).toHaveLength(0);
  });

  it("a lapsed session arrives at 'Verify to continue'; verifying with a code shows the console without signing out", async () => {
    mount(
      <PlatformAdminVerificationGate>
        <Console />
      </PlatformAdminVerificationGate>,
      { adminVerification: "reverification_required" },
    );
    await settle();
    expect(q("[data-console]")).toBeNull();
    expect(q('[data-platform-admin-verification="reverification_required"]')!.textContent).toMatch(/Verification required/);
    // OA-25 — arriving (from the account menu's entry, a bookmark) opens the
    // verification dialog at once: nothing has to be clicked first.
    expect(q("[data-step-up-modal]")).not.toBeNull();
    expect(sent(START)).toHaveLength(1);
    expect(sent(START)[0]!.body).toMatchObject({ teamId: WS, purpose: "PLATFORM_ADMIN_REVERIFY" });
    await answerCode();
    expect(sent(CHECK)).toHaveLength(1);
    expect(q("[data-console]")).not.toBeNull();
    expect(sent("/v1/auth/logout")).toHaveLength(0);
  });

  it("closing the dialog leaves administration locked, says so, and can be tried again", async () => {
    mount(
      <PlatformAdminVerificationGate>
        <Console />
      </PlatformAdminVerificationGate>,
      { adminVerification: "reverification_required" },
    );
    await settle();
    await act(async () => {
      fireEvent.click(q("[data-step-up-cancel]")!);
    });
    await settle();
    expect(q("[data-console]")).toBeNull();
    expect(q("[data-platform-admin-verification-notice]")!.textContent).toMatch(/still signed in/);
    expect(q<HTMLButtonElement>("[data-platform-admin-verify]")!.disabled).toBe(false);
    // The dialog opened by itself ONCE; it does not reopen on its own, and the
    // button asks again.
    expect(sent(START)).toHaveLength(1);
    expect(q("[data-step-up-modal]")).toBeNull();
    await act(async () => {
      fireEvent.click(q("[data-platform-admin-verify]")!);
    });
    await settle();
    expect(sent(START)).toHaveLength(2);
    expect(q("[data-step-up-modal]")).not.toBeNull();
  });

  it("a lapse while the console is open keeps the page and the draft, verifies in place and repeats the refused request once", async () => {
    scripted["/v1/admin/overview"] = [reverificationRefusal];
    defaults["/v1/admin/overview"] = () => ({ status: 200, body: { ok: true } });
    mount(
      <PlatformAdminVerificationGate>
        <Console />
      </PlatformAdminVerificationGate>,
    );
    await settle();
    type("[data-draft]", "half-written note");
    await act(async () => {
      fireEvent.click(q("[data-load]")!);
    });
    await settle();
    // The request is waiting on the dialog; the console and the draft are intact.
    expect(q("[data-step-up-modal]")).not.toBeNull();
    expect(q<HTMLInputElement>("[data-draft]")!.value).toBe("half-written note");
    expect(q("[data-answer]")!.textContent).toBe("");
    expect(sent("/v1/admin/overview")).toHaveLength(1);

    await answerCode();
    expect(sent("/v1/admin/overview")).toHaveLength(2);
    expect(q("[data-answer]")!.textContent).toBe('{"ok":true}');
    expect(q<HTMLInputElement>("[data-draft]")!.value).toBe("half-written note");
    expect(q("[data-step-up-modal]")).toBeNull();
  });

  it("when the person declines, the refused request fails with the server's own refusal and is not repeated", async () => {
    scripted["/v1/admin/overview"] = [reverificationRefusal];
    mount(
      <PlatformAdminVerificationGate>
        <Console />
      </PlatformAdminVerificationGate>,
    );
    await settle();
    await act(async () => {
      fireEvent.click(q("[data-load]")!);
    });
    await settle();
    await act(async () => {
      fireEvent.click(q("[data-step-up-cancel]")!);
    });
    await settle();
    expect(sent("/v1/admin/overview")).toHaveLength(1);
    expect(q("[data-answer]")!.textContent).toMatch(/^refused:Platform administration needs your second factor/);
    expect(q("[data-console]")).not.toBeNull();
  });

  it("outside the admin shell nothing intercepts: the refusal reaches the caller unchanged", async () => {
    scripted["/v1/admin/overview"] = [reverificationRefusal];
    let caught: { statusCode?: number; details?: { reason?: string } } | null = null;
    await apiFetch("/v1/admin/overview").catch((e) => {
      caught = e;
    });
    expect(caught!.statusCode).toBe(403);
    expect(caught!.details?.reason).toBe("PLATFORM_ADMIN_REVERIFICATION_REQUIRED");
    expect(sent("/v1/admin/overview")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// OA-31 — queuing a recovery from a platform incident takes a fresh step-up.
// The real Operations page, the real dialog, the real apiFetch.
// ---------------------------------------------------------------------------
import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import AdminOperationsPage from "../../app/(app)/admin/operations/page";

describe("OA-31 — Operations: Request recovery completes through the step-up dialog", () => {
  const INCIDENT = "1c000000-0000-4000-8000-000000000001";
  const REMEDIATE = `/v1/admin/incidents/${INCIDENT}/remediate`;
  const incident = {
    id: INCIDENT,
    teamId: WS,
    scope: "WORKSPACE",
    category: "PACKAGE",
    severity: "CRITICAL",
    status: "OPEN",
    title: "Verification package failed",
    safeSummary: "The verification package could not be published.",
    occurrenceCount: 1,
    firstSeenAtUtc: "2026-12-05T09:00:00.000Z",
    lastSeenAtUtc: "2026-12-05T11:00:00.000Z",
    acknowledgedAtUtc: null,
    resolvedAtUtc: null,
    assignedOperatorUserId: null,
    runbookSlug: null,
    target: { component: "VERIFICATION_PACKAGE", evidenceId: "e0000000-0000-4000-8000-000000000009", reportVersion: 1 },
    affected: null,
  };

  beforeEach(() => {
    defaults["/v1/admin/incidents"] = () => ({
      status: 200,
      body: {
        items: [incident],
        severityBreakdown: { CRITICAL: 1, HIGH: 0, WARNING: 0, INFO: 0 },
        statusBreakdown: { OPEN: 1 },
        unresolvedCount: 1,
        totalIncidents: 1,
      },
    });
    defaults[`/v1/admin/incidents/${INCIDENT}`] = () => ({
      status: 200,
      body: { sourceActivity: "ACTIVE", recordWorkspaceId: WS },
    });
    defaults[REMEDIATE] = () => ({ status: 200, body: { result: "QUEUED", message: "Recovery queued." } });
    scripted[REMEDIATE] = [stepUpRequired("QUEUE_JOB_REPLAY", "operational_incident", INCIDENT)];
  });

  async function openRecoveryAndSubmit() {
    mount(
      <ToastProvider>
        <ConfirmActionProvider>
          <AdminOperationsPage />
        </ConfirmActionProvider>
      </ToastProvider>,
    );
    await settle();
    await act(async () => {
      fireEvent.click(q(`[data-incident-recover="${INCIDENT}"]`)!);
    });
    await settle();
    type("#incident-recover-reason", "Storage checksum fix deployed");
    await act(async () => {
      const buttons = Array.from(document.querySelectorAll("button"));
      fireEvent.click(buttons.find((b) => b.textContent?.trim() === "Request recovery")!);
    });
    await settle();
  }

  it("sends the operator's workspace, opens the dialog outside any form, and repeats once with the approved challenge", async () => {
    await openRecoveryAndSubmit();
    expect(sent(REMEDIATE)).toHaveLength(1);
    expect(sent(REMEDIATE)[0]!.body).toEqual({ reason: "Storage checksum fix deployed", supersede: false, teamId: WS });
    const codeForm = q<HTMLFormElement>('[data-step-up-form="code"]');
    expect(codeForm).not.toBeNull();
    expect(codeForm!.parentElement!.closest("form")).toBeNull();
    expect(sent(START)[0]!.body).toMatchObject({
      teamId: WS,
      purpose: "QUEUE_JOB_REPLAY",
      resourceKind: "operational_incident",
      resourceId: INCIDENT,
    });
    // The typed reason is still on the page behind the dialog.
    expect(q<HTMLTextAreaElement>("#incident-recover-reason")!.value).toBe("Storage checksum fix deployed");

    await answerCode();
    const requests = sent(REMEDIATE);
    expect(requests).toHaveLength(2);
    expect(requests[1]!.headers["x-proovra-step-up-challenge-id"]).toBe(CHALLENGE);
    expect(requests[1]!.body).toEqual({ reason: "Storage checksum fix deployed", supersede: false, teamId: WS });
    expect(pageLoads).toBe(0);
    expect(document.body.textContent).toContain("Recovery queued.");
    expect(q("[data-step-up-modal]")).toBeNull();
  });

  it("cancelling the dialog requests no recovery and says so", async () => {
    await openRecoveryAndSubmit();
    await act(async () => {
      fireEvent.click(q("[data-step-up-cancel]")!);
    });
    await settle();
    expect(sent(REMEDIATE)).toHaveLength(1);
    expect(sent(CHECK)).toHaveLength(0);
    expect(document.body.textContent).toContain("Step-up cancelled — no recovery was requested.");
    expect(document.body.textContent).not.toContain("Recovery queued.");
    // The reason is kept for another attempt.
    expect(q<HTMLTextAreaElement>("#incident-recover-reason")!.value).toBe("Storage checksum fix deployed");
  });
});

// ---------------------------------------------------------------------------
// OA-01 (found in the browser) — the recovery's confirmation must survive the
// refresh that follows it. The real person page.
// ---------------------------------------------------------------------------
import AdminPersonDetailPage from "../../app/(app)/admin/users/[id]/page";

describe("OA-01 — the person page keeps 'Second factor recovered' after the refresh that removes the factor", () => {
  const detail = (mfaEnrolled: boolean) => ({
    id: TARGET,
    email: "admin-b@example.test",
    name: "Admin B",
    createdAt: "2026-11-01T10:00:00.000Z",
    provider: "EMAIL",
    platformRole: "admin",
    platformAuthority: { effective: true, sources: ["database"] },
    accountTier: "FREE",
    subscriptions: [],
    pendingCancellation: false,
    hasLiveSubscription: false,
    personalWorkspaceId: null,
    ownedWorkspaceCount: 0,
    workspaceMembershipsCount: 0,
    orgMembershipsCount: 0,
    mfaEnrolled,
    lastLoginAt: null,
    memberships: { active: 0, suspended: 0, revoked: 0 },
    country: null,
    timezone: null,
    riskStatus: null,
    commercial: null,
    commercialUnavailableReason: null,
    wallet: { availableCredits: 0, purchasedCredits: 0, grantedCredits: 0, consumedCredits: 0 },
    workspaces: [],
    organizations: [],
    payments: [],
    lifecycleRequests: { closure: [], dataExport: [] },
    evidenceCount: 0,
  });

  it("the section and its result stay for the account just recovered; the control is disabled", async () => {
    let enrolled = true;
    defaults[`/v1/admin/users/${TARGET}`] = () => ({ status: 200, body: detail(enrolled) });
    scripted[RECOVERY] = [stepUpRequired("MFA_POLICY_UPDATE", "user", TARGET)];
    defaults[RECOVERY] = () => {
      enrolled = false; // the recovery removes the factor; the next read says so
      return { status: 200, body: { recovered: true, revokedFactors: 1 } };
    };

    mount(
      <ToastProvider>
        <ConfirmActionProvider>
          <AdminPersonDetailPage />
        </ConfirmActionProvider>
      </ToastProvider>,
    );
    await settle();
    expect(q("[data-admin-platform-recovery]")).not.toBeNull();
    type("[data-admin-platform-recovery-reason]", "Lost phone reported on a verified call");
    await act(async () => {
      fireEvent.submit(q("[data-admin-platform-recovery]")!);
    });
    await settle();
    await answerCode();
    await settle();
    // The page re-read the person (no factor now) — and still says what happened.
    expect(sent(`/v1/admin/users/${TARGET}`).length).toBeGreaterThanOrEqual(2);
    expect(q("[data-admin-platform-recovery-result]")!.textContent).toMatch(/Second factor recovered/);
    expect(q<HTMLButtonElement>('[data-admin-platform-recovery] button[type="submit"]')!.disabled).toBe(true);
    expect(sent(RECOVERY).filter((c) => c.headers["x-proovra-step-up-challenge-id"])).toHaveLength(1);
  });

  it("an administrator with no factor, not recovered in this visit, is offered no recovery", async () => {
    defaults[`/v1/admin/users/${TARGET}`] = () => ({ status: 200, body: detail(false) });
    mount(
      <ToastProvider>
        <ConfirmActionProvider>
          <AdminPersonDetailPage />
        </ConfirmActionProvider>
      </ToastProvider>,
    );
    await settle();
    expect(q("[data-admin-platform-authority]")).not.toBeNull();
    expect(q("[data-admin-platform-recovery]")).toBeNull();
  });
});

describe("OA-01 (keyboard) — focus returns to the action's button when the step-up dialog closes", () => {
  it("after Cancel the Grant credits button holds focus again, not the page body", async () => {
    scripted[GRANT] = [stepUpRequired("CAPABILITY_GRANT", "user", TARGET)];
    mount(<EvidenceCreditGrant userId={TARGET} plan="FREE" availableCredits={0} onGranted={() => {}} />);
    await fillGrantAndSubmit();
    await act(async () => {
      fireEvent.click(q("[data-step-up-cancel]")!);
    });
    await settle();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    const submit = q<HTMLButtonElement>('[data-admin-credit-grant] button[type="submit"]')!;
    expect(submit.disabled).toBe(false);
    expect(document.activeElement).toBe(submit);
  });

  it("after Cancel on a recovery the Recover button holds focus again", async () => {
    scripted[RECOVERY] = [stepUpRequired("MFA_POLICY_UPDATE", "user", TARGET)];
    mount(<PlatformFactorRecovery userId={TARGET} onRecovered={() => {}} />);
    type("[data-admin-platform-recovery-reason]", "Lost phone reported by the operator on a verified call");
    await act(async () => {
      fireEvent.submit(q("[data-admin-platform-recovery]")!);
    });
    await settle();
    await act(async () => {
      fireEvent.click(q("[data-step-up-cancel]")!);
    });
    await settle();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(document.activeElement).toBe(q('[data-admin-platform-recovery] button[type="submit"]'));
  });
});
