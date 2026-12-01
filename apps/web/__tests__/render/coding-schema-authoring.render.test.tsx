/**
 * Coding templates (2026-12-01) — Review settings → Coding schemas: the
 * authoring UI (New template → draft editor → Validate / Save draft →
 * Publish; New version; conflicts) and the recovery states A–H on the
 * settings section and the review's schema card.
 *
 * The REAL apiFetch over a stubbed `fetch` (a small in-memory server), RTL
 * `cleanup()` after each test (document.body is never reset by hand).
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CODING_SCHEMA_DEFAULT_SLUGS } from "@proovra/shared";

import { chooseListbox } from "./_listbox";

const confirmMock = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("../../lib/platform-context", () => ({ useActiveSpaceId: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }));
vi.mock("../../components/ui/ConfirmActionModal", () => ({ useConfirmAction: () => ({ confirm: confirmMock }) }));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { CodingSchemasSection } from "../../app/(app)/review/schemas/_section";
import { CodingSchemaBindingPanel } from "../../app/(app)/reviewer-ops/components/CodingSchemaBindingPanel";
import { PLAN_REFUSAL_COPY } from "../../lib/feedback/plan-refusal";

const TEAM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WF = "22222222-2222-4222-8222-222222222222";
const NOT_AUTHOR = "Only a workspace owner can install, create or change templates.";

type Row = {
  id: string;
  slug: string;
  label: string;
  category: string;
  version: number;
  status: string;
  description: string | null;
  updatedAt: string;
  fields: Array<Record<string, unknown>>;
  _count?: { fields: number };
  interruptedInstall?: boolean;
};
type Call = { method: string; path: string; body: unknown };

let rows: Row[];
let capabilities: string[];
let calls: Call[];
/** Per-test overrides: return a [status, body] to answer instead of the fake server. */
let override: ((c: Call) => [number, unknown] | null) | null;
let idSeq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++idSeq).padStart(12, "0")}`;

function row(slug: string, status: string, version = 1, extra: Partial<Row> = {}): Row {
  return {
    id: newId(),
    slug,
    label: `Template ${slug}`,
    category: "GENERAL_EVIDENCE",
    version,
    status,
    description: null,
    updatedAt: "2026-12-01T10:00:00.000Z",
    fields: [{ id: newId(), slug: "notes", label: "Notes", fieldType: "TEXT", required: false, orderIndex: 0, helpText: null, options: null }],
    _count: { fields: 1 },
    ...extra,
  };
}

function server(c: Call): [number, unknown] {
  const p = c.path.split("?")[0]!;
  if (p === "/v1/reviewer/workspace") return [200, { workspace: { capabilities } }];
  if (c.method === "GET" && p === "/v1/coding/schemas") return [200, { schemas: rows }];
  if (c.method === "POST" && p === "/v1/coding/schemas/seed-defaults") return [200, { created: 0, restored: 0, completed: 0, updated: 6, existing: 6, failed: 0 }];
  if (c.method === "POST" && p === "/v1/coding/schemas") {
    const body = c.body as Record<string, unknown>;
    if (typeof body.fromSchemaId === "string") {
      const from = rows.find((r) => r.id === body.fromSchemaId)!;
      const draft = { ...from, id: newId(), version: from.version + 1, status: "DRAFT", updatedAt: "2026-12-01T11:00:00.000Z" };
      rows = [...rows, draft];
      return [201, { schema: { id: draft.id, slug: draft.slug, version: draft.version, status: "DRAFT", updatedAt: draft.updatedAt } }];
    }
    const created = row(String(body.slug), "DRAFT", 1, {
      label: String(body.label),
      category: String(body.category),
      fields: (body.fields as Array<Record<string, unknown>>).map((f, i) => ({ id: newId(), orderIndex: i, ...f })),
      updatedAt: "2026-12-01T12:00:00.000Z",
    });
    rows = [...rows, created];
    return [201, { schema: { id: created.id, slug: created.slug, version: 1, status: "DRAFT", updatedAt: created.updatedAt } }];
  }
  const one = /^\/v1\/coding\/schemas\/([^/]+)(\/publish|\/archive)?$/.exec(p);
  if (one) {
    const r = rows.find((x) => x.id === one[1]);
    if (!r) return [404, { denial: "SCHEMA_NOT_FOUND" }];
    if (c.method === "GET") return [200, { schema: r }];
    if (c.method === "PATCH") {
      Object.assign(r, { updatedAt: "2026-12-01T13:00:00.000Z" });
      return [200, { schema: { id: r.id, slug: r.slug, version: r.version, status: r.status, updatedAt: r.updatedAt } }];
    }
    if (one[2] === "/publish") {
      r.status = "PUBLISHED";
      return [200, { schemaId: r.id, publishedVersion: r.version, archivedPreviousSchemaId: null }];
    }
    if (one[2] === "/archive") {
      r.status = "ARCHIVED";
      return [200, { ok: true, boundOpenReviews: 2 }];
    }
  }
  return [200, {}];
}

beforeEach(() => {
  rows = [];
  capabilities = ["review.code", "review.assign", "review.schema.author"];
  calls = [];
  override = null;
  confirmMock.mockReset();
  confirmMock.mockResolvedValue(true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, "");
      const c: Call = { method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(String(init.body)) : null };
      calls.push(c);
      const [status, body] = override?.(c) ?? server(c);
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const flush = async () => {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T | null;
const writes = (method: string, pathStart: string) => calls.filter((c) => c.method === method && c.path.startsWith(pathStart));
const type = (el: Element | null, value: string) => {
  if (!el) throw new Error("input not found");
  fireEvent.change(el, { target: { value } });
};

async function openNewTemplate() {
  render(<CodingSchemasSection />);
  await flush();
  const button = q<HTMLButtonElement>("[data-coding-template-new]")!;
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  await flush();
  expect(q("[data-coding-template-editor]")).not.toBeNull();
}

// =============================================================================
describe("authoring — New template → Validate → Save draft → Publish", () => {
  it("creates a draft with the typed definition, then publishes it with the revision it saved", async () => {
    await openNewTemplate();
    type(screen.getByLabelText("Template name"), "Claims photo coding");
    expect((screen.getByLabelText("Identifier", { selector: "[data-template-input=slug]" }) as HTMLInputElement).value).toBe("claims-photo-coding");
    chooseListbox(screen.getByLabelText("Category"), "INSURANCE_REVIEW");
    type(q("[data-template-input='fields.0.label']"), "Damage summary");
    expect(q<HTMLInputElement>("[data-template-input='fields.0.slug']")!.value).toBe("damage-summary");
    type(q("[data-template-input='fields.0.maxLength']"), "500");
    fireEvent.click(q("[data-template-required='0']")!);

    // Validate runs the shared check: nothing to fix.
    fireEvent.click(q("[data-coding-template-validate]")!);
    await flush();
    expect(q("[data-coding-template-valid]")!.textContent).toMatch(/No problems found/);
    // Publish needs a saved draft first, and says so.
    expect(q<HTMLButtonElement>("[data-coding-template-publish]")!.disabled).toBe(true);
    expect(q("[data-coding-template-publish-reason]")!.textContent).toBe("Save the draft before publishing it.");

    await act(async () => {
      fireEvent.click(q("[data-coding-template-save]")!);
    });
    await flush();
    const post = writes("POST", "/v1/coding/schemas?")[0]!;
    expect(post.body).toEqual({
      slug: "claims-photo-coding",
      label: "Claims photo coding",
      category: "INSURANCE_REVIEW",
      description: null,
      fields: [{ slug: "damage-summary", label: "Damage summary", fieldType: "TEXT", required: true, helpText: null, options: { maxLength: 500 } }],
    });
    expect(q("[data-coding-template-notice]")!.textContent).toBe("Draft saved. It can be published.");

    const publish = q<HTMLButtonElement>("[data-coding-template-publish]")!;
    expect(publish.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(publish);
    });
    await flush();
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Publish "Claims photo coding" version 1?', confirmLabel: "Publish" }));
    const pub = writes("POST", "/v1/coding/schemas/")
      .filter((c) => c.path.includes("/publish"))[0]!;
    expect(pub.body).toEqual({ expectedUpdatedAt: "2026-12-01T12:00:00.000Z" });
    // The editor closes and the page says what happened, after the list re-read.
    expect(q("[data-coding-template-editor]")).toBeNull();
    expect(q("[data-coding-seed-banner]")!.textContent).toMatch(/"Claims photo coding" version 1 is published and can be chosen on a review\./);
  });

  it("shows each problem under its control (aria-invalid + aria-describedby) and saves nothing", async () => {
    await openNewTemplate();
    type(screen.getByLabelText("Template name"), "Dupes");
    chooseListbox(screen.getByLabelText("Category"), "GENERAL_EVIDENCE");
    type(q("[data-template-input='fields.0.label']"), "Amount");
    chooseListbox(document.getElementById(q("[data-template-field='0'] [role=combobox]")!.id), "NUMERIC");
    type(q("[data-template-input='fields.0.min']"), "10");
    type(q("[data-template-input='fields.0.max']"), "1");
    fireEvent.click(q("[data-template-field-add]")!);
    type(q("[data-template-input='fields.1.label']"), "Amount");
    await act(async () => {
      fireEvent.click(q("[data-coding-template-save]")!);
    });
    await flush();
    expect(writes("POST", "/v1/coding/schemas?")).toHaveLength(0);
    const dup = q<HTMLInputElement>("[data-template-input='fields.1.slug']")!;
    expect(dup.getAttribute("aria-invalid")).toBe("true");
    const dupHelp = document.getElementById(dup.getAttribute("aria-describedby")!)!;
    expect(dupHelp.textContent).toBe("Another field already uses this identifier.");
    expect(dupHelp.className).toBe("app-field-error");
    const max = q<HTMLInputElement>("[data-template-input='fields.0.max']")!;
    expect(document.getElementById(max.getAttribute("aria-describedby")!)!.textContent).toBe("The maximum must be at least the minimum.");
    expect(q("[data-coding-template-issues]")!.getAttribute("role")).toBe("alert");
    expect(q("[data-coding-template-failure]")!.textContent).toMatch(/The draft was not saved: 2 problems to fix\./);
  });

  it("a choice field needs its choices before publishing, but an incomplete draft can be saved", async () => {
    await openNewTemplate();
    type(screen.getByLabelText("Template name"), "Choices");
    chooseListbox(screen.getByLabelText("Category"), "GENERAL_EVIDENCE");
    type(q("[data-template-input='fields.0.label']"), "Kind");
    chooseListbox(document.getElementById(q("[data-template-field='0'] [role=combobox]")!.id), "SINGLE_SELECT");
    // Layout fix 12 (2026-12-01): the remove controls are real buttons with the
    // shared secondary style and a name that says what they remove.
    const removeChoice = q<HTMLButtonElement>("[data-template-choice-remove='0.0']")!;
    expect(removeChoice.className).toBe("app-secondary-action app-secondary-action--danger");
    expect(screen.getByRole("button", { name: "Remove choice 1" })).toBe(removeChoice);
    const removeField = q<HTMLButtonElement>("[data-template-field-remove='0']")!;
    expect(removeField.className).toBe("app-secondary-action app-secondary-action--danger");
    expect(screen.getByRole("button", { name: "Remove field 1" })).toBe(removeField);
    fireEvent.click(removeChoice);
    await act(async () => {
      fireEvent.click(q("[data-coding-template-save]")!);
    });
    await flush();
    expect(writes("POST", "/v1/coding/schemas?")).toHaveLength(1);
    expect(q("[data-coding-template-notice]")!.textContent).toBe("Draft saved. It still needs 1 change before it can be published.");
    await act(async () => {
      fireEvent.click(q("[data-coding-template-publish]")!);
    });
    await flush();
    expect(writes("POST", "/v1/coding/schemas/").filter((c) => c.path.includes("/publish"))).toHaveLength(0);
    expect(q("[data-template-error='fields.0.options']")!.textContent).toBe("Add at least one choice.");
    // Adding a choice: its value follows its label until edited.
    fireEvent.click(q("[data-template-choice-add='0']")!);
    type(q("[data-template-input='fields.0.options.0.label']"), "Water damage");
    expect(q<HTMLInputElement>("[data-template-input='fields.0.options.0.value']")!.value).toBe("water_damage");
  });

  it("a taken identifier from the server is shown on the identifier field", async () => {
    await openNewTemplate();
    override = (c) =>
      c.method === "POST" && c.path.startsWith("/v1/coding/schemas?")
        ? [409, { denial: "SCHEMA_VERSION_MISMATCH", error: { code: "CODING_SCHEMA_SLUG_TAKEN", message: "taken", details: { slug: "x" } } }]
        : null;
    type(screen.getByLabelText("Template name"), "Taken");
    chooseListbox(screen.getByLabelText("Category"), "GENERAL_EVIDENCE");
    type(q("[data-template-input='fields.0.label']"), "Notes");
    await act(async () => {
      fireEvent.click(q("[data-coding-template-save]")!);
    });
    await flush();
    expect(q("[data-template-error='slug']")!.textContent).toBe("A template with this identifier already exists. Choose another.");
    expect(q("[data-coding-template-failure]")!.getAttribute("data-coding-template-failure")).toBe("CODING_SCHEMA_SLUG_TAKEN");
  });
});

// =============================================================================
describe("authoring — drafts, versions and conflicts", () => {
  it("Edit draft sends the revision it loaded; a stale save is a conflict with Reload draft, never an overwrite", async () => {
    const draft = row("claims", "DRAFT", 1, { updatedAt: "2026-12-01T09:00:00.000Z" });
    rows = [draft];
    render(<CodingSchemasSection />);
    await flush();
    fireEvent.click(q(`[data-coding-schema-edit="${draft.id}"]`)!);
    await flush();
    expect(q<HTMLInputElement>("[data-template-input=slug]")!.disabled).toBe(true);
    override = (c) =>
      c.method === "PATCH"
        ? [409, { denial: "SCHEMA_VERSION_MISMATCH", error: { code: "CODING_SCHEMA_DRAFT_CONFLICT", message: "x", details: { current: { updatedAt: "2026-12-01T09:30:00.000Z" } } } }]
        : null;
    type(screen.getByLabelText("Template name"), "Claims (edited)");
    await act(async () => {
      fireEvent.click(q("[data-coding-template-save]")!);
    });
    await flush();
    const patch = writes("PATCH", `/v1/coding/schemas/${draft.id}`)[0]!;
    expect((patch.body as { expectedUpdatedAt: string }).expectedUpdatedAt).toBe("2026-12-01T09:00:00.000Z");
    const failure = q("[data-coding-template-failure]")!;
    expect(failure.getAttribute("role")).toBe("alert");
    expect(failure.textContent).toMatch(/changed elsewhere since you opened it/);
    override = null;
    draft.label = "Changed by someone else";
    draft.updatedAt = "2026-12-01T09:30:00.000Z";
    await act(async () => {
      fireEvent.click(q("[data-coding-template-reload]")!);
    });
    await flush();
    expect((screen.getByLabelText("Template name") as HTMLInputElement).value).toBe("Changed by someone else");
    expect(q("[data-coding-template-failure]")).toBeNull();
  });

  it("New version on a published template creates a draft copy and opens it; an existing draft is opened instead of a second one", async () => {
    const v1 = row("claims", "PUBLISHED", 1);
    rows = [v1];
    render(<CodingSchemasSection />);
    await flush();
    await act(async () => {
      fireEvent.click(q(`[data-coding-schema-new-version="${v1.id}"]`)!);
    });
    await flush();
    expect(writes("POST", "/v1/coding/schemas?")[0]!.body).toEqual({ fromSchemaId: v1.id });
    expect(q("[data-coding-template-editor] h2")!.textContent).toBe("Edit draft — version 2");
    expect(q("[data-coding-template-notice]")!.textContent).toMatch(/Version 2 is a draft copy of version 1/);
    // The published row now says a draft exists.
    const nv = q<HTMLButtonElement>(`[data-coding-schema-new-version="${v1.id}"]`)!;
    expect(nv.disabled).toBe(true);
    expect(nv.getAttribute("data-disabled-reason")).toBe("Version 2 is already a draft. Edit that draft.");
  });

  it("a concurrent new-version request answered DRAFT_EXISTS opens that draft", async () => {
    const v1 = row("claims", "PUBLISHED", 1);
    const other = row("claims", "DRAFT", 2);
    rows = [v1];
    override = (c) =>
      c.method === "POST" && c.path.startsWith("/v1/coding/schemas?")
        ? (rows.push(other), [409, { denial: "SCHEMA_VERSION_MISMATCH", error: { code: "CODING_SCHEMA_DRAFT_EXISTS", message: "x", details: { draftSchemaId: other.id, draftVersion: 2 } } }])
        : null;
    render(<CodingSchemasSection />);
    await flush();
    await act(async () => {
      fireEvent.click(q(`[data-coding-schema-new-version="${v1.id}"]`)!);
    });
    await flush();
    expect(q("[data-coding-template-notice]")!.textContent).toBe("This template already had a draft version, opened here.");
    expect(calls.some((c) => c.method === "GET" && c.path.startsWith(`/v1/coding/schemas/${other.id}`))).toBe(true);
  });

  it("Archive confirms, then says how many open reviews keep the version", async () => {
    const v1 = row("claims", "PUBLISHED", 1);
    rows = [v1];
    render(<CodingSchemasSection />);
    await flush();
    await act(async () => {
      fireEvent.click(q(`[data-coding-schema-archive="${v1.id}"]`)!);
    });
    await flush();
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ tone: "danger" }));
    expect(q("[data-coding-seed-banner]")!.textContent).toBe(
      'Schema "Template claims" archived. The saved list shows it as archived. 2 open reviews still use this version and keep it.',
    );
    expect(q(`[data-coding-schema-row="${v1.id}"]`)!.closest("tr")!.textContent).toMatch(/Archived version/);
  });
});

// =============================================================================
describe("settings section — states A to G", () => {
  it("A — none installed (author): empty state; Install default templates and New template are offered", async () => {
    render(<CodingSchemasSection />);
    await flush();
    expect(q("[data-coding-schemas-empty]")).not.toBeNull();
    expect(q<HTMLButtonElement>("[data-coding-seed-defaults]")!.disabled).toBe(false);
    expect(q("[data-coding-seed-plan]")!.textContent).toBe("Installs the 6 default templates, published and ready to choose on a review.");
    expect(q<HTMLButtonElement>("[data-coding-template-new]")!.disabled).toBe(false);
    expect(q("[data-coding-schemas-author-note]")).toBeNull();
  });

  it("B — published available: install is off with the reason; rows offer New version and Archive", async () => {
    rows = CODING_SCHEMA_DEFAULT_SLUGS.map((s) => row(s, "PUBLISHED"));
    render(<CodingSchemasSection />);
    await flush();
    expect(q("[data-coding-seed-defaults]")!.getAttribute("data-disabled-reason")).toBe("Every default template is installed.");
    // Layout fix 9 (2026-12-01): the reason is VISIBLE text the button is
    // described by — not only a hover title or a visually hidden copy.
    const seed = q<HTMLButtonElement>("[data-coding-seed-defaults]")!;
    const reason = q("[data-coding-seed-reason]")!;
    expect(reason.textContent).toBe("Every default template is installed.");
    expect(reason.className).not.toMatch(/visually-hidden/);
    expect(seed.getAttribute("aria-describedby")).toBe(reason.id);
    expect(seed.parentElement!.querySelector(".app-visually-hidden")).toBeNull();
    expect(q(`[data-coding-schema-new-version="${rows[0]!.id}"]`)).not.toBeNull();
    expect(q(`[data-coding-schema-archive="${rows[0]!.id}"]`)).not.toBeNull();
  });

  it("C — all defaults archived: install creates new published versions and says so; each row offers Install again", async () => {
    rows = CODING_SCHEMA_DEFAULT_SLUGS.map((s) => row(s, "ARCHIVED"));
    render(<CodingSchemasSection />);
    await flush();
    expect(q<HTMLButtonElement>("[data-coding-seed-defaults]")!.disabled).toBe(false);
    expect(q("[data-coding-seed-plan]")!.textContent).toMatch(/^Nothing here is published\./);
    expect(document.querySelectorAll("[data-coding-schema-install-again]")).toHaveLength(6);
    expect(q(`[data-coding-schema-row="${rows[0]!.id}"]`)!.closest("tr")!.textContent).toMatch(/Archived version/);
  });

  it("D — mixed with an unfinished default draft: Complete install on its row, and the bulk install completes it too", async () => {
    rows = [
      ...CODING_SCHEMA_DEFAULT_SLUGS.slice(1).map((s) => row(s, "PUBLISHED")),
      row(CODING_SCHEMA_DEFAULT_SLUGS[0]!, "DRAFT", 1, { interruptedInstall: true }),
    ];
    render(<CodingSchemasSection />);
    await flush();
    const bulk = q<HTMLButtonElement>("[data-coding-seed-defaults]")!;
    expect(bulk.disabled).toBe(false);
    expect(q("[data-coding-seed-plan]")!.textContent).toBe("Completes 1 unfinished install by publishing the draft version.");
    const complete = q<HTMLButtonElement>(`[data-coding-schema-complete="${CODING_SCHEMA_DEFAULT_SLUGS[0]}"]`)!;
    expect(complete.textContent).toBe("Complete install");
    override = (c) =>
      c.method === "POST" && c.path.startsWith("/v1/coding/schemas/seed-defaults")
        ? (rows.find((r) => r.status === "DRAFT")!.status = "PUBLISHED", [200, { created: 0, restored: 0, completed: 1, updated: 0, existing: 0, failed: 0 }])
        : null;
    await act(async () => {
      fireEvent.click(complete);
    });
    await flush();
    expect(writes("POST", "/v1/coding/schemas/seed-defaults")[0]!.body).toEqual({ slugs: [CODING_SCHEMA_DEFAULT_SLUGS[0]] });
    expect(q("[data-coding-seed-banner]")!.textContent).toMatch(/is published as version 1 and can be chosen on a review\./);
    expect((confirmMock.mock.calls as unknown as Array<[unknown]>)[0]![0]).toMatchObject({ description: expect.stringMatching(/^An earlier install stopped before publishing\./) });
  });

  it("D — review L-1: an author's draft of a default with nothing published is not an unfinished install", async () => {
    const slug = CODING_SCHEMA_DEFAULT_SLUGS[0]!;
    const authorDraft = row(slug, "DRAFT", 2, { interruptedInstall: false });
    rows = [
      ...CODING_SCHEMA_DEFAULT_SLUGS.slice(1).map((s) => row(s, "PUBLISHED")),
      row(slug, "ARCHIVED", 1),
      authorDraft,
      // A row without the flag (an older API) is never treated as an install's draft.
      row("custom-x", "DRAFT", 1),
    ];
    render(<CodingSchemasSection />);
    await flush();
    expect(document.querySelectorAll("[data-coding-schema-complete]")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/unfinished install|stopped before publishing/);
    expect(q<HTMLButtonElement>("[data-coding-seed-defaults]")!.disabled).toBe(true);
    expect(q("[data-coding-seed-plan]")).toBeNull();
    // The author publishes it from the editor instead.
    expect(q(`[data-coding-schema-edit="${authorDraft.id}"]`)!.textContent).toBe("Edit draft");
  });

  it("D — review L-1: an install that left an author's draft alone says so", async () => {
    rows = [row("compliance-audit", "ARCHIVED", 1)];
    override = (c) =>
      c.method === "POST" && c.path.startsWith("/v1/coding/schemas/seed-defaults")
        ? [200, { created: 5, restored: 0, completed: 0, incomplete: 0, authorDrafts: 1, updated: 0, existing: 0, failed: 0 }]
        : null;
    render(<CodingSchemasSection />);
    await flush();
    await act(async () => {
      fireEvent.click(q("[data-coding-seed-defaults]")!);
    });
    await flush();
    expect(q("[data-coding-seed-banner]")!.textContent).toBe(
      "5 default templates installed; 1 default template has a draft version being edited, left for its author to publish from Edit draft.",
    );
  });

  it("D — a concurrent Install again that found the template already published says nothing more was installed", async () => {
    const archived = row("compliance-audit", "ARCHIVED", 1);
    rows = [archived, row("general-evidence", "PUBLISHED")];
    override = (c) =>
      c.method === "POST" && c.path.startsWith("/v1/coding/schemas/seed-defaults")
        ? (rows.push(row("compliance-audit", "PUBLISHED", 2)), [200, { created: 0, restored: 0, completed: 0, updated: 1, existing: 1, failed: 0 }])
        : null;
    render(<CodingSchemasSection />);
    await flush();
    await act(async () => {
      fireEvent.click(q('[data-coding-schema-install-again="compliance-audit"]')!);
    });
    await flush();
    expect(q("[data-coding-seed-banner]")!.textContent).toBe(
      '"Template compliance-audit" was already published as version 2; nothing more was installed.',
    );
  });

  it("E — no permission: every write control is disabled with the reason, and clicking Install posts nothing", async () => {
    capabilities = ["review.code", "review.assign"];
    rows = [row("claims", "PUBLISHED"), row("general-evidence", "DRAFT", 1, { interruptedInstall: true })];
    render(<CodingSchemasSection />);
    await flush();
    const bulk = q<HTMLButtonElement>("[data-coding-seed-defaults]")!;
    expect(bulk.disabled).toBe(true);
    expect(bulk.getAttribute("data-disabled-reason")).toBe(NOT_AUTHOR);
    fireEvent.click(bulk);
    await flush();
    expect(writes("POST", "/v1/coding/schemas/seed-defaults")).toHaveLength(0);
    const create = q<HTMLButtonElement>("[data-coding-template-new]")!;
    expect(create.disabled).toBe(true);
    expect(create.getAttribute("data-disabled-reason")).toBe(NOT_AUTHOR);
    for (const sel of ["[data-coding-schema-new-version]", "[data-coding-schema-archive]", "[data-coding-schema-edit]", "[data-coding-schema-complete]"]) {
      const b = q<HTMLButtonElement>(sel)!;
      expect(b.disabled, sel).toBe(true);
      expect(b.getAttribute("data-disabled-reason"), sel).toBe(NOT_AUTHOR);
    }
    expect(q("[data-coding-schemas-author-note]")!.textContent).toMatch(/^Only a workspace owner can install, create or change templates\./);
  });

  it("F — unsupported plan: the plan sentence, no empty state and no Retry", async () => {
    override = (c) =>
      c.path.startsWith("/v1/coding/schemas")
        ? [403, { denial: "ENTITLEMENT_REQUIRED", entitlement: "REVIEWER_OPERATIONS", error: { code: "ENTITLEMENT_REQUIRED", reason: "reviewer_operations_not_included" } }]
        : null;
    render(<CodingSchemasSection />);
    await flush();
    expect(q("[data-coding-schemas-error] [role=alert]")!.textContent).toBe(PLAN_REFUSAL_COPY);
    expect(q("[data-coding-schemas-retry]")).toBeNull();
    expect(q("[data-coding-schemas-empty]")).toBeNull();
  });

  it("G — loading, then a failed read with Retry that reads again", async () => {
    let fail = true;
    override = (c) => (c.method === "GET" && c.path.startsWith("/v1/coding/schemas?") && fail ? [500, { error: { code: "INTERNAL_ERROR" } }] : null);
    render(<CodingSchemasSection />);
    expect(q("[data-coding-schemas-loading]")).not.toBeNull();
    await flush();
    expect(q("[data-coding-schemas-error]")).not.toBeNull();
    fail = false;
    await act(async () => {
      fireEvent.click(q("[data-coding-schemas-retry]")!);
    });
    await flush();
    expect(q("[data-coding-schemas-error]")).toBeNull();
    expect(q("[data-coding-schemas-empty]")).not.toBeNull();
  });
});

// =============================================================================
describe("the review's schema card — states A, E, F, H and an archived binding", () => {
  function coding(reason: string | null, binding: Record<string, unknown> | null) {
    return [200, { values: [], coverage: { totalRequired: 0, fulfilled: 0, unfulfilledFieldIds: [] }, schemaBinding: binding, writable: { allowed: reason === null, reason } }] as [number, unknown];
  }

  it("A without authoring rights: says a workspace OWNER sets coding up (not an admin)", async () => {
    capabilities = ["review.code", "review.assign"];
    override = (c) => (c.path.startsWith(`/v1/reviewer/work/${WF}/coding`) ? coding("no_schema", null) : null);
    render(<CodingSchemaBindingPanel teamId={TEAM} workflowId={WF} />);
    await waitFor(() => expect(q("[data-coding-schema-none-published]")).not.toBeNull());
    const text = q("[data-coding-schema-none-published]")!.textContent!;
    expect(text).toMatch(/A workspace owner can set one up\./);
    expect(text).not.toMatch(/admin/);
    expect(q("[data-coding-schema-setup]")).toBeNull();
  });

  it("a review bound to an archived version shows the marker and keeps it", async () => {
    override = (c) =>
      c.path.startsWith(`/v1/reviewer/work/${WF}/coding`)
        ? coding(null, { id: "s1", label: "Claims photo coding", version: 1, status: "ARCHIVED" })
        : c.path.startsWith("/v1/coding/schemas")
          ? [200, { schemas: [{ id: "s2", label: "Claims photo coding", version: 2 }] }]
          : null;
    render(<CodingSchemaBindingPanel teamId={TEAM} workflowId={WF} />);
    await waitFor(() => expect(q("[data-coding-schema-archived-version]")).not.toBeNull());
    expect(q("[data-coding-schema-current]")!.textContent).toBe("Claims photo coding (version 1) Archived version");
    expect(q("[data-coding-schema-archived-note]")!.textContent).toMatch(/The review keeps it and its coded values/);
  });

  it("F — a plan refusal states the plan, not a permission problem or a load failure", async () => {
    override = (c) =>
      c.path.startsWith("/v1/reviewer/work/") || c.path.startsWith("/v1/coding/schemas")
        ? [403, { denial: "ENTITLEMENT_REQUIRED", entitlement: "REVIEWER_OPERATIONS", error: { code: "ENTITLEMENT_REQUIRED", reason: "reviewer_operations_not_included" } }]
        : null;
    render(<CodingSchemaBindingPanel teamId={TEAM} workflowId={WF} />);
    await waitFor(() => expect(q("[data-coding-schema-denied]")).not.toBeNull());
    expect(q("[data-coding-schema-denied]")!.getAttribute("data-coding-schema-denied")).toBe("plan");
    expect(q("[data-coding-schema-denied]")!.textContent).toBe(PLAN_REFUSAL_COPY);
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it("E — a permission refusal says the schema is not available to this person", async () => {
    override = (c) => (c.path.startsWith("/v1/reviewer/work/") ? [403, { denial: "NOT_PERMITTED" }] : null);
    render(<CodingSchemaBindingPanel teamId={TEAM} workflowId={WF} />);
    await waitFor(() => expect(q("[data-coding-schema-denied]")).not.toBeNull());
    expect(q("[data-coding-schema-denied]")!.getAttribute("data-coding-schema-denied")).toBe("permission");
  });

  it("H — a finished review keeps its schema: no change control", async () => {
    override = (c) =>
      c.path.startsWith(`/v1/reviewer/work/${WF}/coding`) ? coding("workflow_closed", { id: "s1", label: "Generic", version: 1, status: "PUBLISHED" }) : null;
    render(<CodingSchemaBindingPanel teamId={TEAM} workflowId={WF} />);
    await waitFor(() => expect(q("[data-coding-schema-closed]")).not.toBeNull());
    expect(q("[data-coding-schema-binding-toggle]")).toBeNull();
  });
});
