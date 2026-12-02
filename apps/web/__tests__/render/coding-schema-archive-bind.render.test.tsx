import { chooseListbox } from "./_listbox";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), confirm: vi.fn(), state: { archived: false, bound: null as string | null } }));
vi.mock("../../lib/api", () => ({ apiFetch: mocks.fetch }));
vi.mock("../../lib/platform-context", () => ({ useActiveSpaceId: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }));
vi.mock("../../components/ui/ConfirmActionModal", () => ({ useConfirmAction: () => ({ confirm: mocks.confirm }) }));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { CodingSchemasSection as CodingSchemasPage } from "../../app/(app)/review/schemas/_section";
import { CodingSchemaBindingPanel } from "../../app/(app)/reviewer-ops/components/CodingSchemaBindingPanel";

const teamId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const schemaId = "11111111-1111-4111-8111-111111111111";
const otherId = "11111111-1111-4111-8111-111111111112";
const workflowId = "22222222-2222-4222-8222-222222222222";
const listUrl = `/v1/coding/schemas?teamId=${teamId}`;
const archiveUrl = `/v1/coding/schemas/${schemaId}/archive?teamId=${teamId}`;
const codingUrl = `/v1/reviewer/work/${workflowId}/coding?teamId=${teamId}`;
const publishedUrl = `/v1/coding/schemas?teamId=${teamId}&status=PUBLISHED`;
const bindUrl = `/v1/reviewer/work/${workflowId}/bind-schema?teamId=${teamId}`;
const ARCHIVED = 'Template "Privilege review" archived. The saved list shows it as archived.';
const BOUND = 'Template set to "Privilege review". Its assessment fields are shown below.';

function schema(status: string) {
  return { id: schemaId, slug: "privilege_review", label: "Privilege review", category: "PRIVILEGE", version: 1, status, description: null, fields: [] };
}
const labels: Record<string, string> = { [schemaId]: "Privilege review", [otherId]: "Relevance" };
function workspace(capabilities: string[]) {
  return { workspace: { capabilities } };
}
let capabilities: string[] = ["review.schema.author", "review.assign"];

function writes(url: string) {
  return mocks.fetch.mock.calls.filter(([path, init]) => path === url && init?.method === "POST");
}

beforeEach(() => {
  capabilities = ["review.schema.author", "review.assign"];
  mocks.state.archived = false;
  mocks.state.bound = null;
  mocks.fetch.mockReset();
  mocks.fetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.startsWith("/v1/reviewer/workspace")) return workspace(capabilities);
    if (path === archiveUrl && init?.method === "POST") { mocks.state.archived = true; return { ok: true }; }
    if (path === listUrl) return { schemas: [schema(mocks.state.archived ? "ARCHIVED" : "PUBLISHED")] };
    if (path === publishedUrl) return { schemas: [{ id: schemaId, label: "Privilege review", version: 1 }, { id: otherId, label: "Relevance", version: 2 }] };
    if (path === bindUrl && init?.method === "POST") { mocks.state.bound = JSON.parse(String(init.body)).schemaId; return { ok: true }; }
    if (path === codingUrl) {
      const id = mocks.state.bound;
      return { values: [], coverage: { totalRequired: 0, fulfilled: 0, unfulfilledFieldIds: [] }, schemaBinding: id ? { id, label: labels[id], version: 1, status: "PUBLISHED" } : null };
    }
    return {};
  });
  mocks.confirm.mockReset();
  mocks.confirm.mockResolvedValue(true);
});
afterEach(cleanup);

async function archiveButton() {
  const button = await screen.findByRole("button", { name: "Archive Privilege review" });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  return button;
}

describe("coding schema archive", () => {
  it("confirms, archives, rereads the list and only then announces success", async () => {
    render(<CodingSchemasPage />);
    fireEvent.click(await archiveButton());
    await screen.findByText(ARCHIVED);
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Archive the template "Privilege review"?', tone: "danger" }));
    expect(writes(archiveUrl)).toHaveLength(1);
    const calls = mocks.fetch.mock.calls.map((c) => c[0] as string);
    expect(calls.lastIndexOf(listUrl)).toBeGreaterThan(calls.indexOf(archiveUrl));
    // T-134 (stage F) — an archived schema offers no Archive at all.
    expect(screen.queryByRole("button", { name: "Archive Privilege review" })).toBeNull();
    expect(document.querySelector(`[data-coding-schema-archived="${schemaId}"]`)).not.toBeNull();
    expect(screen.getAllByText("Archived").length).toBeGreaterThan(0);
    expect(screen.queryByText("PUBLISHED")).toBeNull();
  });

  it("cancellation makes no write", async () => {
    mocks.confirm.mockResolvedValue(false);
    render(<CodingSchemasPage />);
    fireEvent.click(await archiveButton());
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Archive Privilege review" }).hasAttribute("disabled")).toBe(false));
    expect(writes(archiveUrl)).toHaveLength(0);
  });

  it("explains why a non-author cannot archive", async () => {
    capabilities = ["review.code"];
    render(<CodingSchemasPage />);
    const button = await screen.findByRole("button", { name: "Archive Privilege review" });
    await waitFor(() => expect(button.getAttribute("data-disabled-reason")).toBe("Only a workspace owner can install, create or change templates."));
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("renders a refused archive without claiming success", async () => {
    mocks.fetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/v1/reviewer/workspace")) return workspace(capabilities);
      if (path === archiveUrl) throw { statusCode: 403, code: "NOT_PERMITTED" };
      return { schemas: [schema("PUBLISHED")] };
    });
    render(<CodingSchemasPage />);
    fireEvent.click(await archiveButton());
    await screen.findByText("Only a workspace owner can install, create or change templates.", { selector: "[role=alert]" });
    expect(screen.queryByText(ARCHIVED)).toBeNull();
  });

  it("never renders a failed or refused list as empty", async () => {
    mocks.fetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/v1/reviewer/workspace")) return workspace(capabilities);
      throw { statusCode: 403 };
    });
    render(<CodingSchemasPage />);
    await screen.findByText("You do not have access to review templates in this workspace.");
    expect(screen.queryByText("No review templates are available in this workspace yet.")).toBeNull();
  });
});

describe("coding schema binding on a review", () => {
  async function openBinding(onBound?: () => void) {
    render(<CodingSchemaBindingPanel teamId={teamId} workflowId={workflowId} onBound={onBound} />);
    await screen.findByText("No template is in use, so this review has no assessment fields.");
    const toggle = screen.getByRole("button", { name: "Use a template" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
    const select = await screen.findByLabelText("Published template");
    await waitFor(() => expect(document.activeElement).toBe(select));
    return { toggle, select };
  }

  it("binds the chosen published schema and announces only after the reread shows it", async () => {
    const { select } = await openBinding();
    const submit = screen.getByRole("button", { name: "Use template" });
    expect(submit.getAttribute("data-disabled-reason")).toBe("Choose a published template.");
    chooseListbox(select, schemaId);
    fireEvent.click(submit);
    await screen.findByText(BOUND);
    expect(writes(bindUrl)).toHaveLength(1);
    expect(JSON.parse(writes(bindUrl)[0][1].body)).toEqual({ schemaId });
    const calls = mocks.fetch.mock.calls.map((c) => c[0] as string);
    expect(calls.lastIndexOf(codingUrl)).toBeGreaterThan(calls.indexOf(bindUrl));
    expect(screen.getByText("Privilege review (version 1)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change template" })).toBeTruthy();
  });

  it("calls onBound once the reread confirms the bind (Review remediation F-19)", async () => {
    const onBound = vi.fn();
    const { select } = await openBinding(onBound);
    chooseListbox(select, schemaId);
    fireEvent.click(screen.getByRole("button", { name: "Use template" }));
    await screen.findByText(BOUND);
    expect(onBound).toHaveBeenCalledTimes(1);
  });

  it("does not call onBound when the confirmation is cancelled", async () => {
    mocks.confirm.mockResolvedValue(false);
    const onBound = vi.fn();
    const { select } = await openBinding(onBound);
    chooseListbox(select, schemaId);
    fireEvent.click(screen.getByRole("button", { name: "Use template" }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect(writes(bindUrl)).toHaveLength(0);
    expect(onBound).not.toHaveBeenCalled();
  });

  it("cancelling the confirmation makes no write", async () => {
    mocks.confirm.mockResolvedValue(false);
    const { select } = await openBinding();
    chooseListbox(select, schemaId);
    fireEvent.click(screen.getByRole("button", { name: "Use template" }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect(writes(bindUrl)).toHaveLength(0);
    expect(screen.queryByText(BOUND)).toBeNull();
  });

  it("2026-12-02 — Cancel is a visible secondary button; Escape anywhere in the open picker closes it; neither sends anything", async () => {
    mocks.state.bound = otherId;
    render(<CodingSchemaBindingPanel teamId={teamId} workflowId={workflowId} />);
    const toggle = await screen.findByRole("button", { name: "Change template" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    const before = mocks.fetch.mock.calls.length;
    fireEvent.click(toggle);
    const select = await screen.findByLabelText("Published template");
    const cancel = document.querySelector("[data-coding-schema-binding-cancel]") as HTMLButtonElement;
    expect(cancel.className).toContain("app-secondary-action");
    expect(cancel.textContent).toBe("Cancel");
    // Escape from the submit button (not only from the listbox trigger) closes the picker.
    chooseListbox(select, schemaId);
    const submit = screen.getByRole("button", { name: "Use template" });
    submit.focus();
    fireEvent.keyDown(submit, { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("Published template")).toBeNull());
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    // Nothing was bound, nothing confirmed; the current template is unchanged.
    expect(writes(bindUrl)).toHaveLength(0);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.fetch.mock.calls.slice(before).some(([, init]) => init?.method === "POST")).toBe(false);
    expect(screen.getByText("Relevance (version 1)")).toBeTruthy();
  });

  it("cancelling the form restores focus to its toggle", async () => {
    const { toggle } = await openBinding();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(toggle);
    expect(screen.queryByLabelText("Published template")).toBeNull();
  });

  it("warns before replacing an existing binding", async () => {
    mocks.state.bound = otherId;
    render(<CodingSchemaBindingPanel teamId={teamId} workflowId={workflowId} />);
    const toggle = await screen.findByRole("button", { name: "Change template" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    fireEvent.click(toggle);
    const select = await screen.findByLabelText("Published template");
    chooseListbox(select, otherId);
    expect(screen.getByRole("button", { name: "Use template" }).getAttribute("data-disabled-reason")).toBe("This review already uses that template.");
    chooseListbox(select, schemaId);
    fireEvent.click(screen.getByRole("button", { name: "Use template" }));
    await screen.findByText(BOUND);
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Change this review's template?", tone: "warning" }));
  });

  it.each([
    ["SCHEMA_NOT_FOUND", 409, "That template is no longer published in this workspace. Choose another."],
    ["WORKFLOW_NOT_FOUND", 409, "This review no longer exists in this workspace."],
    ["NOT_PERMITTED", 403, "Only reviewers who can assign reviews can change the template."],
  ])("maps %s to operator language", async (code, statusCode, text) => {
    mocks.fetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === bindUrl && init?.method === "POST") throw { statusCode, code };
      if (path.startsWith("/v1/reviewer/workspace")) return workspace(capabilities);
      if (path === publishedUrl) return { schemas: [{ id: schemaId, label: "Privilege review", version: 1 }] };
      return { values: [], coverage: {}, schemaBinding: null };
    });
    const { select } = await openBinding();
    chooseListbox(select, schemaId);
    fireEvent.click(screen.getByRole("button", { name: "Use template" }));
    expect((await screen.findByText(text)).getAttribute("role")).toBe("alert");
    expect(screen.queryByText(BOUND)).toBeNull();
  });

  it("does not announce success when the reread does not show the new schema", async () => {
    mocks.fetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/v1/reviewer/workspace")) return workspace(capabilities);
      if (path === publishedUrl) return { schemas: [{ id: schemaId, label: "Privilege review", version: 1 }] };
      return { values: [], coverage: {}, schemaBinding: null };
    });
    const { select } = await openBinding();
    chooseListbox(select, schemaId);
    fireEvent.click(screen.getByRole("button", { name: "Use template" }));
    await screen.findByText(/does not show it yet/);
    expect(screen.queryByText(BOUND)).toBeNull();
  });

  it("explains why a reviewer without assign rights cannot bind", async () => {
    capabilities = ["review.code"];
    render(<CodingSchemaBindingPanel teamId={teamId} workflowId={workflowId} />);
    const toggle = await screen.findByRole("button", { name: "Use a template" });
    await waitFor(() => expect(toggle.getAttribute("data-disabled-reason")).toBe("Only reviewers who can assign reviews can change the template."));
  });

  it("never renders a refused or failed binding read as unbound", async () => {
    mocks.fetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/v1/reviewer/workspace")) return workspace(capabilities);
      throw { statusCode: 403 };
    });
    render(<CodingSchemaBindingPanel teamId={teamId} workflowId={workflowId} />);
    await screen.findByText(/template is not available to you/);
    expect(screen.queryByText(/No coding schema is bound/)).toBeNull();
  });

  it("states an empty published list with a way forward", async () => {
    mocks.fetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/v1/reviewer/workspace")) return workspace(capabilities);
      if (path === publishedUrl) return { schemas: [] };
      return { values: [], coverage: {}, schemaBinding: null };
    });
    render(<CodingSchemaBindingPanel teamId={teamId} workflowId={workflowId} />);
    // Closure 2026-11-29 (UX-04) — no Bind form that can never work: a schema
    // author gets a setup link that returns to this review; coding is optional.
    const link = await screen.findByRole("link", { name: "Set up review templates" });
    expect(decodeURIComponent(link.getAttribute("href")!)).toBe(`/review/settings?section=schemas&returnTo=/reviewer-ops/${workflowId}`);
    expect(screen.queryByRole("button", { name: "Use a template" })).toBeNull();
    expect(document.querySelector("[data-coding-schema-none-published]")!.textContent).toMatch(/An assessment is optional/);
  });

  it("the review page mounts the binding panel (inside the shared coding section, T-082)", () => {
    const src = readFileSync(join(__dirname, "../../app/(app)/reviewer-ops/[reviewId]/page.tsx"), "utf8");
    expect(src).toMatch(/<ReviewCodingSection teamId=\{teamId\} workflowId=\{workflowId\}/);
    const section = readFileSync(join(__dirname, "../../components/reviewer-experience/ReviewCodingSection.tsx"), "utf8");
    // Review remediation F-19 — a bind re-reads the coding section at once.
    // Closure 2026-11-29 — it also rereads after every page action (refreshKey).
    expect(section).toMatch(/<CodingSchemaBindingPanel teamId=\{teamId\} workflowId=\{workflowId\} onBound=\{onBound\} refreshKey=\{refreshKey\} \/>/);
  });
});
