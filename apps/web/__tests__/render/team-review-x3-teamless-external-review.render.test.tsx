/**
 * Team review closure (X-3) — the record External Review panel for a legacy
 * record with no owning workspace (`evidence.teamId` NULL, legal under the A1
 * tenancy constraint; EvidenceReviewTab passes `teamId={null}` when neither the
 * record nor the workspace names one).
 *
 * The server refuses such a grant (400 grant_issue_denied / invalid_scope,
 * pinned in services/api/test/team-review-d15-x3-gates.integration.test.ts).
 * The panel agrees: it says honestly why external review cannot be managed
 * here, offers no issue form and no revoke, and sends no request. A plan
 * without External Review shows no panel at all.
 *
 * Real apiFetch over a stubbed fetch, RTL cleanup().
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

const gates = { included: true as boolean | null };
vi.mock("../../lib/platform-context/useServerProjectionGates", () => ({
  usePlanFeature: () => gates.included,
}));
vi.mock("../../components/identity-security/StepUpModal", () => ({
  StepUpModal: () => null,
  useStepUpAction: () => ({
    runStepUpAction: async (fn: (headers?: Record<string, string>) => Promise<unknown>) => fn({}),
  }),
}));
vi.mock("../../components/ui/ConfirmActionModal", () => ({
  useConfirmAction: () => ({ confirm: async () => true }),
}));

import { ExternalReviewSubjectPanel } from "../../components/external-review/ExternalReviewSubjectPanel";

const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  gates.included = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ error: { code: "NOT_FOUND" } }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("X-3 — External Review on a record with no workspace", () => {
  it("explains honestly, offers no issue form and no revoke, and sends nothing", async () => {
    render(<ExternalReviewSubjectPanel teamId={null} subject={{ kind: "EVIDENCE", evidenceId: "legacy-ev-1" }} />);
    await waitFor(() => expect(document.querySelector("[data-external-review-other-workspace]")).not.toBeNull());
    expect(document.querySelector("[data-external-review-other-workspace]")!.textContent).toBe(
      "This isn't in a workspace you're working in, so external review can't be managed here.",
    );
    expect(document.querySelector("[data-external-review-issue]")).toBeNull();
    expect(document.querySelector("[data-external-review-email]")).toBeNull();
    expect(document.querySelector("[data-external-review-issue-not-permitted]")).toBeNull();
    expect(document.querySelector("[data-external-review-list-refused]")).toBeNull();
    expect(Array.from(document.querySelectorAll("button")).map((b) => b.textContent)).not.toContain("Send invitation");
    expect(Array.from(document.querySelectorAll("button")).some((b) => /revoke/i.test(b.textContent ?? ""))).toBe(false);
    // Not a role refusal, and no request was made for a workspace that does not exist.
    expect(document.body.textContent).not.toMatch(/Your role does not include/);
    expect(calls.filter((c) => c.includes("/v1/external-review/"))).toEqual([]);
  });

  it("a plan without External Review shows no panel at all", async () => {
    gates.included = false;
    const view = render(<ExternalReviewSubjectPanel teamId={null} subject={{ kind: "EVIDENCE", evidenceId: "legacy-ev-1" }} />);
    await waitFor(() => expect(view.container.querySelector("[data-external-review-panel]")).toBeNull());
    expect(calls).toEqual([]);
  });
});
