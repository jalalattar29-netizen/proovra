/**
 * Closure 2026-11-29 — settings and Monitoring journeys at component level.
 *
 *   UX-01 / S-2 / S-3 — the policy panel without a second factor: edits are
 *     allowed, Save becomes "Set up two-factor to save" (a link carrying
 *     returnTo), the draft is kept in sessionStorage and restored on the same
 *     version (and NOT onto a changed one); unchanged / invalid hours say why.
 *   UX-02 — step-up rules: short labels; exact actions behind a disclosure.
 *   UX-03 — reviewer criteria: labelled fields, inline errors on Create.
 *   UX-04 — the coding card: nothing published → setup link for a schema
 *     author (with returnTo) or an explanation; a finished review → closed.
 *   UX-09 — escalation analytics reconcile Active now with the reason rows.
 *   (E-2 — escalation Reassign picks a member — is in review-remediation-2026-11-27.)
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/review/settings",
  useParams: () => ({}),
}));
vi.mock("../../lib/platform-context", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform-context")>()),
  useActiveSpaceId: () => "aaaaaaaa-0000-4000-8000-00000000000a",
  useActiveWorkspaceId: () => "aaaaaaaa-0000-4000-8000-00000000000a",
  useOptionalPlatformContext: () => ({ envelope: { user: { id: "u-1" }, capabilities: {} } }),
}));

import { ReviewerSlaPolicyPanel } from "../../components/reviewer-experience/ReviewerSlaPolicyPanel";
import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import { CodingSchemaBindingPanel } from "../../app/(app)/reviewer-ops/components/CodingSchemaBindingPanel";
import { EscalationAnalyticsPanel } from "../../app/(app)/reviewer-ops/sla/_sections";

const A = "aaaaaaaa-0000-4000-8000-00000000000a";
const W = "22222222-2222-4222-8222-222222222222";

type Call = { path: string; method: string; body: unknown };
let calls: Call[] = [];
let routes: Record<string, () => { status: number; body: unknown }> = {};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function policy(version: number, workspace: Record<string, number> = {}) {
  return {
    policy: {
      policy: { assignmentHours: 4, firstReviewHours: 24, completionHours: 72, escalationHours: 48, dueSoonHours: 6, ...workspace },
      sources: { template: {}, workspace, env: {} },
    },
    flags: {
      requireStepUpForApprove: false,
      requireStepUpForReject: false,
      requireStepUpForEscalationResolve: false,
      requireStepUpForBulk: false,
      reviewerInactivityHours: null,
    },
    version,
    teamId: A,
  };
}

beforeEach(() => {
  calls = [];
  routes = {};
  try {
    window.sessionStorage.clear();
  } catch {
    /* ignore */
  }
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    const key = `${method} ${path}`;
    const hit = Object.keys(routes).find((k) => key.startsWith(k));
    if (hit) {
      const r = routes[hit]!();
      return json(r.status, r.body);
    }
    return json(200, {});
  }) as typeof fetch;
});
afterEach(() => {
  cleanup();
});
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe("UX-01 — policy save without a second factor", () => {
  it("keeps edits, offers a usable continuation, and restores the draft on the same version", async () => {
    // 2026-12-01 — what saving asks is the SERVER's answer (`viewer`), not a
    // client-side factor count: here a factor is required and none is held.
    const viewer = (verification: string) => ({
      canManage: true,
      reason: null,
      verification,
      acceptedFactors: ["TOTP", "SMS", "WHATSAPP"],
      reauthMethods: [],
      enrollReason: null,
    });
    routes[`GET /v1/reviewer-ops/sla-policy?teamId=${A}`] = () => ({ status: 200, body: { ...policy(3), viewer: viewer("enroll_required") } });
    const view = render(<ReviewerSlaPolicyPanel teamId={A} canEdit />);
    await screen.findByText("Review SLA policy");
    await settle();
    // Unchanged: Save is disabled with a reason.
    expect(document.querySelector("[data-review-sla-policy-save-reason]")!.textContent).toBe("No changes to save.");
    // Edit an hour field and a step-up rule (no longer disabled without a factor).
    fireEvent.change(document.querySelector('[data-review-sla-policy-field="assignmentHours"]')!, { target: { value: "8" } });
    const approve = document.querySelector('[data-review-sla-policy-flag-input="requireStepUpForApprove"]') as HTMLInputElement;
    expect(approve.disabled).toBe(false);
    fireEvent.click(approve);
    await settle();
    // The continuation, not a dead button.
    const save = document.querySelector("[data-review-sla-policy-save-needs-factor]") as HTMLAnchorElement;
    expect(save.tagName).toBe("A");
    expect(save.textContent).toBe("Set up two-factor to save");
    expect(decodeURIComponent(save.getAttribute("href")!)).toMatch(/returnTo=\/review\/settings\?section=policy/);
    // The draft is kept for the trip.
    const kept = JSON.parse(window.sessionStorage.getItem(`proovra:review-policy-draft:${A}`)!);
    expect(kept.version).toBe(3);
    expect(kept.overrides.assignmentHours).toBe(8);
    expect(kept.flagDraft.requireStepUpForApprove).toBe(true);
    view.unmount();

    // Coming back (same version, a factor now set up): the draft is restored and Save works.
    routes[`GET /v1/reviewer-ops/sla-policy?teamId=${A}`] = () => ({ status: 200, body: { ...policy(3), viewer: viewer("factor") } });
    routes["POST /v1/reviewer-ops/sla-policy"] = () => ({ status: 200, body: policy(4, { assignmentHours: 8 }) });
    render(<ReviewerSlaPolicyPanel teamId={A} canEdit />);
    await screen.findByText("Your unsaved changes were kept. Review them and save.");
    await settle();
    expect((document.querySelector('[data-review-sla-policy-field="assignmentHours"]') as HTMLInputElement).value).toBe("8");
    const submit = document.querySelector("button[data-review-sla-policy-save]") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await screen.findByText("Review settings saved.");
    const post = calls.find((c) => c.method === "POST" && c.path === "/v1/reviewer-ops/sla-policy")!;
    expect((post.body as { overrides: Record<string, number> }).overrides.assignmentHours).toBe(8);
    expect(window.sessionStorage.getItem(`proovra:review-policy-draft:${A}`)).toBeNull();
  });

  it("a draft made against an older version is not applied onto a changed policy", async () => {
    window.sessionStorage.setItem(
      `proovra:review-policy-draft:${A}`,
      JSON.stringify({ version: 2, overrides: { assignmentHours: 9 }, flagDraft: {} }),
    );
    routes["GET /v1/identity/mfa/factors"] = () => ({ status: 200, body: { hasMfa: true } });
    routes[`GET /v1/reviewer-ops/sla-policy?teamId=${A}`] = () => ({ status: 200, body: policy(5) });
    render(<ReviewerSlaPolicyPanel teamId={A} canEdit />);
    await screen.findByText("The policy changed while you were away, so your unsaved changes were not applied.");
    expect((document.querySelector('[data-review-sla-policy-field="assignmentHours"]') as HTMLInputElement).value).toBe("");
  });

  it("hours outside 1–720 are flagged inline and block Save (S-2); step-up details sit behind a disclosure (UX-02)", async () => {
    routes["GET /v1/identity/mfa/factors"] = () => ({ status: 200, body: { hasMfa: true } });
    routes[`GET /v1/reviewer-ops/sla-policy?teamId=${A}`] = () => ({ status: 200, body: policy(3) });
    render(<ReviewerSlaPolicyPanel teamId={A} canEdit />);
    await screen.findByText("Review SLA policy");
    fireEvent.change(document.querySelector('[data-review-sla-policy-field="completionHours"]')!, { target: { value: "900" } });
    await settle();
    expect(document.querySelector('[data-review-sla-policy-field-error="completionHours"]')).toBeTruthy();
    expect((document.querySelector("button[data-review-sla-policy-save]") as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector("[data-review-sla-policy-save-reason]")!.textContent).toBe("Hours must be whole numbers from 1 to 720.");
    const governs = document.querySelector('[data-review-sla-policy-governs="requireStepUpForApprove"]')!;
    expect(governs.closest("details")).toBeTruthy();
    expect(document.querySelector("[data-review-sla-policy-always-on]")!.tagName).toBe("DETAILS");
  });
});

describe("UX-04 — the coding card says what is missing and how to set it up", () => {
  const coding = (writableReason: string | null, binding: unknown = null) => ({
    status: 200,
    body: { values: [], otherSchemaValues: [], revisions: {}, coverage: {}, schemaBinding: binding, history: [], writable: { allowed: writableReason === null, reason: writableReason } },
  });

  it("nothing published + a schema author → a setup link that returns to this review; no Bind form", async () => {
    routes[`GET /v1/reviewer/work/${W}/coding`] = () => coding("no_schema");
    routes["GET /v1/coding/schemas"] = () => ({ status: 200, body: { schemas: [] } });
    routes["GET /v1/reviewer/workspace"] = () => ({ status: 200, body: { workspace: { capabilities: ["review.assign", "review.schema.author", "review.code"] } } });
    render(
      <ToastProvider>
        <ConfirmActionProvider>
          <CodingSchemaBindingPanel teamId={A} workflowId={W} />
        </ConfirmActionProvider>
      </ToastProvider>,
    );
    const link = (await waitFor(() => {
      const el = document.querySelector("[data-coding-schema-setup]");
      if (!el) throw new Error("not yet");
      return el;
    })) as HTMLAnchorElement;
    expect(link.textContent).toBe("Set up review templates");
    expect(decodeURIComponent(link.getAttribute("href")!)).toBe(`/review/settings?section=schemas&returnTo=/reviewer-ops/${W}`);
    expect(document.querySelector("[data-coding-schema-binding-toggle]")).toBeNull();
    expect(document.querySelector("[data-coding-schema-none-published]")!.textContent).toMatch(/An assessment is optional/);
  });

  it("nothing published + no authoring permission → an explanation, no link and no form", async () => {
    routes[`GET /v1/reviewer/work/${W}/coding`] = () => coding("no_schema");
    routes["GET /v1/coding/schemas"] = () => ({ status: 200, body: { schemas: [] } });
    routes["GET /v1/reviewer/workspace"] = () => ({ status: 200, body: { workspace: { capabilities: ["review.code"] } } });
    render(
      <ToastProvider>
        <ConfirmActionProvider>
          <CodingSchemaBindingPanel teamId={A} workflowId={W} />
        </ConfirmActionProvider>
      </ToastProvider>,
    );
    await waitFor(() => expect(document.querySelector("[data-coding-schema-none-published]")).toBeTruthy());
    expect(document.querySelector("[data-coding-schema-setup]")).toBeNull();
    // Coding templates (2026-12-01) — only a workspace OWNER holds
    // review.schema.author; an ADMIN cannot set schemas up, so the copy names the owner alone.
    const text = document.querySelector("[data-coding-schema-none-published]")!.textContent!;
    expect(text).toMatch(/A workspace owner can set one up\./);
    expect(text).not.toMatch(/admin/);
  });

  it("a finished review is closed: no binding control", async () => {
    routes[`GET /v1/reviewer/work/${W}/coding`] = () => coding("workflow_closed", { id: "s1", label: "Generic", version: 1, status: "PUBLISHED" });
    routes["GET /v1/coding/schemas"] = () => ({ status: 200, body: { schemas: [{ id: "s1", label: "Generic", version: 1 }] } });
    routes["GET /v1/reviewer/workspace"] = () => ({ status: 200, body: { workspace: { capabilities: ["review.assign"] } } });
    render(
      <ToastProvider>
        <ConfirmActionProvider>
          <CodingSchemaBindingPanel teamId={A} workflowId={W} />
        </ConfirmActionProvider>
      </ToastProvider>,
    );
    await waitFor(() => expect(document.querySelector("[data-coding-schema-closed]")).toBeTruthy());
    expect(document.querySelector("[data-coding-schema-binding-toggle]")).toBeNull();
  });
});

describe("UX-09 — escalation analytics reconcile", () => {
  it("the reason table closes with escalations raised before the range, summing to Active now", async () => {
    routes["GET /v1/reviewer-ops/analytics/escalations"] = () => ({
      status: 200,
      body: {
        range: { startUtc: "2026-11-15T00:00:00.000Z", endUtc: "2026-11-29T00:00:00.000Z" },
        totalOpen: 2,
        activeRaisedBeforeRange: 1,
        activeOtherReasonInRange: 0,
        totalOpenedInRange: 2,
        totalResolvedInRange: 1,
        meanResolutionMs: 37 * 3_600_000,
        byDay: [],
        hotspots: [
          { reason: "WORKFLOW_STALLED", openCount: 1, resolvedCount: 0, meanResolutionMs: null },
          { reason: "REVIEW_OVERDUE", openCount: 0, resolvedCount: 1, meanResolutionMs: 37 * 3_600_000 },
        ],
      },
    });
    render(<EscalationAnalyticsPanel teamId={A} />);
    const foot = await waitFor(() => {
      const el = document.querySelector("[data-monitoring-hotspot-reconcile]");
      if (!el) throw new Error("not yet");
      return el as HTMLElement;
    });
    expect(foot.textContent).toMatch(/Raised before this range, still active1/);
    expect(foot.textContent).toMatch(/Active now \(total\)2/);
    expect(document.querySelector("[data-monitoring-hotspot-scope]")!.textContent).toMatch(/raised in the selected range/);
    const cards = Array.from(document.querySelectorAll("[data-monitoring-card]")) as HTMLElement[];
    expect(cards.map((c) => c.getAttribute("data-app-metric-tone"))).toEqual(["warning", "info", "success", "accent"]);
  });
});

describe("UX-03 — reviewer criteria form", () => {
  it("every field has a persistent label; Create shows inline errors instead of one vague sentence", async () => {
    const { ReviewerCriteriaPanel } = await import("../../app/(app)/settings/reviewer-criteria/_panel");
    routes["GET /v1/reviewer-criteria"] = () => ({ status: 200, body: { sets: [], canManage: true } });
    routes["POST /v1/reviewer-criteria"] = () => ({ status: 201, body: { ok: true } });
    render(<ReviewerCriteriaPanel embedded />);
    fireEvent.click(await screen.findByRole("button", { name: "New criteria set" }));
    const form = document.querySelector("[data-criteria-create]") as HTMLElement;
    for (const label of ["Set name", "Version title", "Key", "What the reviewer checks"]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    const row = form.querySelector('[data-criterion-row="0"]') as HTMLElement;
    expect(row.tagName).toBe("FIELDSET");
    expect(row.querySelector("legend")!.textContent).toBe("Criterion 1");
    expect((row.querySelector('input[type="checkbox"]') as HTMLInputElement).className).toBe("app-checkbox");
    expect(form.querySelector("[data-criterion-remove]")!.textContent).toBe("Remove criterion 1");
    // Add an empty criterion and try to create: inline errors, nothing posted.
    fireEvent.click(screen.getByRole("button", { name: "Add criterion" }));
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await settle();
    expect(form.querySelector('[data-criterion-error="name"]')).toBeTruthy();
    expect(form.querySelector('[data-criterion-error="version"]')).toBeTruthy();
    expect(form.querySelectorAll('[data-criterion-error="key"]').length).toBe(1);
    expect(form.querySelectorAll('[data-criterion-error="title"]').length).toBe(1);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    // Fill everything: the draft is created with every criterion.
    fireEvent.change(screen.getByLabelText("Set name"), { target: { value: "Intake review" } });
    fireEvent.change(screen.getByLabelText("Version title"), { target: { value: "Baseline v1" } });
    fireEvent.change(document.getElementById("criteria-create-1-key")!, { target: { value: "source" } });
    fireEvent.change(document.getElementById("criteria-create-1-title")!, { target: { value: "The source is named" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await settle();
    const post = calls.find((c) => c.method === "POST" && c.path === "/v1/reviewer-criteria")!;
    expect((post.body as { criteria: Array<{ key: string }> }).criteria.map((c) => c.key)).toEqual(["completeness", "source"]);
  });
});
