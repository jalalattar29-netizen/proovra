/**
 * Team review experience (2026-12-01) — the coding panel's save state is
 * understandable and never claims more than the server confirmed.
 *
 *   * a permanent "Saves automatically" line, and the rule that text
 *     and numbers save when the reviewer leaves the field;
 *   * ONE panel-level state: Unsaved changes / Saving… / All changes saved /
 *     Could not save — "All changes saved" only after the server confirmed
 *     every entry and while no draft, request, failure or conflict remains;
 *   * "Save now" (and Mod+S inside the panel) uses the same save lanes,
 *     validation, revisions and conflict handling as autosave;
 *   * field-level validation (length, bounds, required) shown inline;
 *   * a conflict names that someone else changed the field and shows their
 *     value, with Reload / Keep mine;
 *   * the misreports found in diagnosis D: a re-typed field kept a green
 *     "Saved"; a failed refresh unmounted the panel (drafts lost, a decision
 *     flush then found nothing to save); a schema change in another tab
 *     silently discarded drafts.
 *
 * Real ReviewCodingSection → reviewer-api → apiFetch over a stubbed fetch with
 * the API's revision rule; every POST is held until the test releases it.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { chooseListbox } from "./_listbox";

vi.mock("../../app/(app)/reviewer-ops/components/CodingSchemaBindingPanel", () => ({
  CodingSchemaBindingPanel: () => null,
}));

import { ReviewCodingSection } from "../../components/reviewer-experience/ReviewCodingSection";
import {
  CodingPanel,
  beginCodingSubmission as beginCodingSubmissionRaw,
  codingHoldMessage,
  flushPendingCoding,
  hasUnsavedCoding,
} from "../../components/reviewer-workspace/CodingPanel";
import type { CodingFieldRow } from "../../lib/reviewer-workspace/reviewer-api";
import { DecisionCodingSnapshot } from "../../app/(app)/reviewer-ops/[reviewId]/_components/DecisionLineagePanel";

const openSubmissions: Array<{ release(): void }> = [];
function beginCodingSubmission(): ReturnType<typeof beginCodingSubmissionRaw> {
  const sub = beginCodingSubmissionRaw();
  if (sub) openSubmissions.push(sub);
  return sub;
}

const TEAM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WF = "22222222-2222-4222-8222-222222222222";
const SCHEMA = "11111111-1111-4111-8111-111111111111";
const SCHEMA_B = "33333333-3333-4333-8333-333333333333";

const FIELDS: CodingFieldRow[] = [
  { id: "f-notes", slug: "notes", label: "Notes", fieldType: "TEXT", required: false, orderIndex: 0, helpText: null, options: { maxLength: 80 } },
  { id: "f-risk", slug: "risk", label: "Risk level", fieldType: "RISK_LEVEL", required: false, orderIndex: 1, helpText: null, options: null },
  { id: "f-count", slug: "count", label: "Count", fieldType: "NUMERIC", required: true, orderIndex: 2, helpText: null, options: { min: 0, max: 10 } },
];
const FIELDS_B: CodingFieldRow[] = [
  { id: "f-b-summary", slug: "summary", label: "Summary", fieldType: "TEXT", required: false, orderIndex: 0, helpText: null, options: null },
];

type Store = {
  schemaId: string;
  values: Map<string, Record<string, unknown>>;
  revisions: Map<string, number>;
};
type HeldWrite = {
  url: URL;
  body: { fieldId: string; value?: Record<string, unknown>; clear?: true; expectedRevision?: number };
  respond: () => void;
  fail: () => void;
};

let s: Store;
let writes: HeldWrite[];
let failReads: boolean;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function codingRead() {
  return {
    schemaBinding:
      s.schemaId === SCHEMA
        ? { id: SCHEMA, label: "General Evidence Review", version: 1, status: "PUBLISHED" }
        : { id: SCHEMA_B, label: "Media Review", version: 2, status: "PUBLISHED" },
    values: [...s.values.entries()].map(([fieldId, value]) => ({
      id: `v-${fieldId}`,
      fieldId,
      value,
      rationale: null,
      authorUserId: "u",
      updatedAt: "2026-12-01T00:00:00Z",
      revision: s.revisions.get(fieldId) ?? 0,
    })),
    revisions: Object.fromEntries(s.revisions),
    otherSchemaValues: [],
    // The server's coverage: required fields with no stored value.
    coverage: {
      unfulfilledFieldIds: (s.schemaId === SCHEMA_B ? FIELDS_B : FIELDS).filter((f) => f.required && !s.values.has(f.id)).map((f) => f.id),
    },
    writable: { allowed: true, reason: null },
  };
}

function apply(w: HeldWrite): Response {
  const { fieldId, expectedRevision } = w.body;
  const rev = s.revisions.get(fieldId) ?? 0;
  if (expectedRevision !== undefined && expectedRevision !== rev) {
    return json(409, {
      code: "CODING_VALUE_CONFLICT",
      denial: "CODING_VALUE_CONFLICT",
      message: "This field was changed in another tab or by another reviewer.",
      current: { revision: rev, value: s.values.get(fieldId) ?? null },
    });
  }
  if (w.body.clear) {
    if (!s.values.has(fieldId)) return json(200, { cleared: false, codingValueId: null, revision: rev });
    s.values.delete(fieldId);
    s.revisions.set(fieldId, rev + 1);
    return json(200, { cleared: true, codingValueId: `v-${fieldId}`, revision: rev + 1 });
  }
  s.values.set(fieldId, w.body.value!);
  s.revisions.set(fieldId, rev + 1);
  return json(200, { codingValueId: `v-${fieldId}`, revision: rev + 1 });
}

beforeEach(() => {
  s = { schemaId: SCHEMA, values: new Map(), revisions: new Map() };
  writes = [];
  failReads = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url.pathname.endsWith("/coding")) {
        if (failReads) throw new TypeError("Failed to fetch");
        return json(200, codingRead());
      }
      if (method === "GET" && url.pathname.startsWith("/v1/coding/schemas/")) {
        if (failReads) throw new TypeError("Failed to fetch");
        const id = url.pathname.split("/")[4];
        return json(200, { schema: { id, fields: id === SCHEMA_B ? FIELDS_B : FIELDS } });
      }
      if (method === "POST" && url.pathname.endsWith("/code")) {
        return new Promise<Response>((resolve, reject) => {
          const w: HeldWrite = {
            url,
            body: JSON.parse(String(init?.body)),
            respond: () => resolve(apply(w)),
            fail: () => reject(new TypeError("Failed to fetch")),
          };
          writes.push(w);
        });
      }
      return json(200, {});
    }),
  );
});

afterEach(() => {
  for (const sub of openSubmissions.splice(0)) sub.release();
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const notes = () => screen.getByLabelText("Notes") as HTMLTextAreaElement;
// "Count" is required: its label reads "Count *", so it is found by its row.
const count = () => document.querySelector('[data-coding-field-id="f-count"] input') as HTMLInputElement;
const riskTrigger = () =>
  document.querySelector('[data-coding-field-id="f-risk"] [aria-labelledby="coding-field-label-f-risk"]');
const statusOf = (fieldId: string) =>
  document.querySelector(`[data-coding-field-id="${fieldId}"] [data-coding-field-status]`)?.textContent ?? null;
const panelState = () => document.querySelector("[data-coding-panel-state]")?.getAttribute("data-coding-panel-state") ?? null;
const panelStateText = () => document.querySelector("[data-coding-panel-state]")?.textContent ?? "";
const saveNow = () => document.querySelector("[data-coding-save-now]") as HTMLButtonElement | null;

function Harness({ refreshKey }: { refreshKey: number }) {
  return <ReviewCodingSection teamId={TEAM} workflowId={WF} refreshKey={refreshKey} />;
}
async function mount() {
  const view = render(<Harness refreshKey={0} />);
  await screen.findByLabelText("Notes");
  let key = 0;
  const reread = async () => {
    key += 1;
    view.rerender(<Harness refreshKey={key} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  };
  return { view, reread };
}
/** Type without leaving the field (the reviewer is still in it). */
function typeOnly(el: HTMLElement, text: string) {
  fireEvent.focus(el);
  fireEvent.change(el, { target: { value: text } });
}
function typeInto(el: HTMLElement, text: string) {
  typeOnly(el, text);
  fireEvent.blur(el);
}
async function release(i: number) {
  await act(async () => {
    writes[i]!.respond();
  });
}
async function failWrite(i: number) {
  await act(async () => {
    writes[i]!.fail();
  });
}
function otherTabWrites(fieldId: string, value: Record<string, unknown> | null) {
  const rev = s.revisions.get(fieldId) ?? 0;
  if (value === null) s.values.delete(fieldId);
  else s.values.set(fieldId, value);
  s.revisions.set(fieldId, rev + 1);
}

// ---------------------------------------------------------------------------
// Diagnosis D — the misreports.
// ---------------------------------------------------------------------------

describe("D-1 — a re-typed field never keeps a green 'Saved'", () => {
  it("save A; typing again (still in the field) shows Unsaved at field and panel level", async () => {
    await mount();
    typeInto(notes(), "A");
    await release(0);
    await waitFor(() => expect(statusOf("f-notes")).toBe("Saved"));
    typeOnly(notes(), "AB");
    expect(statusOf("f-notes")).not.toBe("Saved");
    expect(statusOf("f-notes")).toContain("Unsaved");
    expect(panelState()).toBe("unsaved");
    expect(hasUnsavedCoding()).toBe(true);
  });
});

describe("D-2 — a failed refresh keeps the panel and every draft", () => {
  it("the refresh after a save fails: the panel stays, the other draft stays, and a decision flush still saves it", async () => {
    await mount();
    typeInto(notes(), "first");
    typeOnly(count(), "5");
    failReads = true;
    await release(0);
    // The write's follow-up read failed (settled).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(document.querySelector("[data-coding-panel]")).not.toBeNull();
    expect(count().value).toBe("5");
    expect(document.querySelector("[data-review-coding-refresh-failed]")).not.toBeNull();
    // The decision boundary still finds the panel and saves the draft.
    const sub = beginCodingSubmission()!;
    const flushing = sub.flush();
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.body).toEqual({ fieldId: "f-count", value: { number: 5 }, expectedRevision: 0 });
    await release(1);
    expect(await flushing).toEqual({ ok: true });
    expect(s.values.get("f-count")).toEqual({ number: 5 });
  });

  it("a failed refresh with a failed save: the decision is held, never silently recorded", async () => {
    await mount();
    typeOnly(count(), "4");
    failReads = true;
    typeInto(notes(), "x");
    await release(0);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const sub = beginCodingSubmission()!;
    const flushing = sub.flush();
    // Before the fix the panel had unmounted: the flush found nothing and said ok.
    await waitFor(() => expect(writes.length).toBeGreaterThanOrEqual(2), { timeout: 500 }).catch(() => undefined);
    if (writes[1]) await failWrite(1);
    expect(await flushing).toEqual({ ok: false, fields: ["Count"] });
    expect(codingHoldMessage(["Count"])).toContain("Not recorded yet");
    expect(count().value).toBe("4");
  });
});

describe("D-3 — a schema change in another tab never silently discards a draft", () => {
  it("unsaved text is kept visible with a notice; switching is the reviewer's choice", async () => {
    const { reread } = await mount();
    typeOnly(notes(), "my unsaved assessment");
    s.schemaId = SCHEMA_B;
    await reread();
    await waitFor(() => expect(document.querySelector("[data-review-coding-schema-changed]")).not.toBeNull());
    expect(notes().value).toBe("my unsaved assessment");
    expect(document.querySelector("[data-review-coding-schema-changed]")!.textContent).toContain("Media Review");
    // Leaving the field: the old schema's field is still saved through the same lane (the server decides).
    fireEvent.click(document.querySelector("[data-review-coding-switch-schema]")!);
    await screen.findByLabelText("Summary");
    expect(screen.queryByLabelText("Notes")).toBeNull();
  });

  it("with nothing unsaved the new schema is shown at once, and the change is said", async () => {
    const { reread } = await mount();
    s.schemaId = SCHEMA_B;
    await reread();
    await screen.findByLabelText("Summary");
    expect(document.querySelector("[data-review-coding-schema-note]")?.textContent).toContain("Media Review");
  });
});

// ---------------------------------------------------------------------------
// The panel-level state and the explanations.
// ---------------------------------------------------------------------------

describe("panel-level save state", () => {
  it("says changes save automatically, and that text and numbers save when leaving the field", async () => {
    await mount();
    const help = document.querySelector("[data-coding-autosave-help]")!.textContent!;
    expect(help).toContain("Saves automatically.");
    expect(help).toContain("when you leave the field");
    expect(panelState()).toBe("idle");
  });

  it("Unsaved → Saving… → All changes saved, only after the server confirmed", async () => {
    await mount();
    typeOnly(notes(), "draft");
    expect(panelState()).toBe("unsaved");
    expect(panelStateText()).toBe("Unsaved changes");
    fireEvent.blur(notes());
    expect(panelState()).toBe("saving");
    expect(panelStateText()).toBe("Saving…");
    await release(0);
    await waitFor(() => expect(panelState()).toBe("saved"));
    // 2026-12-02 — saved is not complete: the required Count is still empty.
    await waitFor(() => expect(panelStateText()).toBe("Saved · 1 required field remaining"));
    expect(panelStateText()).not.toBe("All changes saved");
  });

  it("2026-12-02 — 'All changes saved' only once nothing is pending AND no required field is empty", async () => {
    await mount();
    typeInto(count(), "4");
    await release(0);
    await waitFor(() => expect(panelState()).toBe("saved"));
    await waitFor(() => expect(panelStateText()).toBe("All changes saved"));
    expect(document.querySelector("[data-coding-completion]")!.textContent).toBe("All required fields filled");
  });

  it("text still focused after another field saved: never 'All changes saved'", async () => {
    await mount();
    chooseListbox(riskTrigger(), "LOW");
    typeOnly(notes(), "typing…");
    await release(0);
    await waitFor(() => expect(statusOf("f-risk")).toBe("Saved"));
    expect(panelState()).toBe("unsaved");
  });

  it("several fields: Saving… until every lane settled", async () => {
    await mount();
    typeInto(notes(), "n");
    chooseListbox(riskTrigger(), "HIGH");
    typeInto(count(), "3");
    expect(writes).toHaveLength(3);
    await release(0);
    await release(2);
    expect(panelState()).toBe("saving");
    await release(1);
    await waitFor(() => expect(panelState()).toBe("saved"));
    expect(s.values.get("f-notes")).toEqual({ text: "n" });
    expect(s.values.get("f-risk")).toEqual({ risk: "HIGH" });
    expect(s.values.get("f-count")).toEqual({ number: 3 });
  });

  it("rapid edits to the same field: one request in flight, the last intent stored, saved only at the end", async () => {
    await mount();
    typeInto(notes(), "a");
    typeInto(notes(), "ab");
    typeInto(notes(), "abc");
    expect(writes).toHaveLength(1);
    await release(0);
    expect(panelState()).toBe("saving");
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.body).toEqual({ fieldId: "f-notes", value: { text: "abc" }, expectedRevision: 1 });
    await release(1);
    await waitFor(() => expect(panelState()).toBe("saved"));
    expect(s.values.get("f-notes")).toEqual({ text: "abc" });
  });

  it("clearing a stored value sends a clear and ends saved", async () => {
    s.values.set("f-notes", { text: "stored" });
    s.revisions.set("f-notes", 1);
    await mount();
    expect(notes().value).toBe("stored");
    typeInto(notes(), "");
    expect(writes[0]!.body).toEqual({ fieldId: "f-notes", clear: true, expectedRevision: 1 });
    await release(0);
    await waitFor(() => expect(panelState()).toBe("saved"));
    expect(s.values.has("f-notes")).toBe(false);
  });

  it("Arabic, multiline and emoji text round-trip exactly", async () => {
    const { reread } = await mount();
    const text = "مراجعة الأدلة\nسطر ثانٍ 🔍✅ — done";
    typeInto(notes(), text);
    expect(writes[0]!.body.value).toEqual({ text });
    await release(0);
    await reread();
    await waitFor(() => expect(panelState()).toBe("saved"));
    expect(notes().value).toBe(text);
    expect(s.values.get("f-notes")).toEqual({ text });
  });
});

// ---------------------------------------------------------------------------
// Validation.
// ---------------------------------------------------------------------------

describe("field-level validation", () => {
  it("text over the limit: inline error, nothing sent, never saved", async () => {
    await mount();
    typeOnly(notes(), "x".repeat(81));
    expect(notes().getAttribute("aria-invalid")).toBe("true");
    const err = document.getElementById(notes().getAttribute("aria-describedby")!.split(" ")[0]!)!;
    expect(err.textContent).toContain("80");
    fireEvent.blur(notes());
    expect(writes).toHaveLength(0);
    expect(panelState()).toBe("failed");
    expect(panelStateText()).toContain("Could not save");
  });

  it("number out of bounds: inline error, nothing sent; a valid number then saves", async () => {
    await mount();
    typeOnly(count(), "11");
    expect(count().getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector('[data-coding-field-error="f-count"]')!.textContent).toBe("Enter a number from 0 to 10.");
    fireEvent.blur(count());
    expect(writes).toHaveLength(0);
    expect(panelState()).toBe("failed");
    typeInto(count(), "10");
    expect(writes[0]!.body).toEqual({ fieldId: "f-count", value: { number: 10 }, expectedRevision: 0 });
    await release(0);
    await waitFor(() => expect(panelState()).toBe("saved"));
  });

  it("a required field emptied says it is required", async () => {
    s.values.set("f-count", { number: 2 });
    s.revisions.set("f-count", 1);
    await mount();
    typeOnly(count(), "");
    expect(document.querySelector('[data-coding-field-required-empty="f-count"]')!.textContent).toContain("Required");
  });
});

// ---------------------------------------------------------------------------
// Save now (same lanes) and Mod+S.
// ---------------------------------------------------------------------------

describe("Save now", () => {
  it("disabled with nothing to save; saves a focused draft through the same lane and revision", async () => {
    await mount();
    expect(saveNow()!.disabled).toBe(true);
    typeOnly(notes(), "now");
    expect(saveNow()!.disabled).toBe(false);
    fireEvent.click(saveNow()!);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toEqual({ fieldId: "f-notes", value: { text: "now" }, expectedRevision: 0 });
    // The reviewer keeps typing while it saves: the lane holds the newest intent.
    typeOnly(notes(), "now more");
    fireEvent.click(saveNow()!);
    expect(writes).toHaveLength(1);
    await release(0);
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.body).toEqual({ fieldId: "f-notes", value: { text: "now more" }, expectedRevision: 1 });
    await release(1);
    await waitFor(() => expect(panelState()).toBe("saved"));
  });

  it("network failure → Could not save; Save now retries the reviewer's entry", async () => {
    await mount();
    typeInto(notes(), "lost once");
    await failWrite(0);
    await waitFor(() => expect(panelState()).toBe("failed"));
    expect(statusOf("f-notes")).toContain("no connection");
    expect(saveNow()!.disabled).toBe(false);
    fireEvent.click(saveNow()!);
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.body).toEqual({ fieldId: "f-notes", value: { text: "lost once" }, expectedRevision: 0 });
    await release(1);
    await waitFor(() => expect(panelState()).toBe("saved"));
  });

  it("Mod+S inside the panel saves what is entered", async () => {
    await mount();
    typeOnly(count(), "7");
    fireEvent.keyDown(count(), { key: "s", ctrlKey: true });
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toEqual({ fieldId: "f-count", value: { number: 7 }, expectedRevision: 0 });
  });

  it("never offered when the coding is read-only", () => {
    render(
      <CodingPanel
        fields={FIELDS}
        values={[]}
        unfulfilledFieldIds={new Set()}
        onWrite={vi.fn()}
        writable={{ allowed: false, reason: "workflow_closed" }}
      />,
    );
    expect(saveNow()).toBeNull();
    expect(document.querySelector("[data-coding-autosave-help]")).toBeNull();
    expect(document.querySelector("textarea, input")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Conflict.
// ---------------------------------------------------------------------------

describe("conflict from another session", () => {
  it("says someone else changed it, shows their value; Keep mine overwrites on the current revision", async () => {
    await mount();
    otherTabWrites("f-notes", { text: "their text" });
    typeInto(notes(), "my text");
    await release(0);
    await waitFor(() => expect(panelState()).toBe("failed"));
    expect(statusOf("f-notes")).toContain("their text");
    expect(statusOf("f-notes")).toMatch(/someone else|another reviewer/i);
    expect(notes().value).toBe("my text");
    // Save now never overwrites a conflict.
    expect(saveNow()!.disabled).toBe(true);
    fireEvent.click(document.querySelector("[data-coding-field-keep-mine]")!);
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.body).toEqual({ fieldId: "f-notes", value: { text: "my text" }, expectedRevision: 1 });
    await release(1);
    await waitFor(() => expect(panelState()).toBe("saved"));
    expect(s.values.get("f-notes")).toEqual({ text: "my text" });
  });

  it("Reload shows their value and the panel is no longer failed", async () => {
    await mount();
    otherTabWrites("f-notes", { text: "theirs" });
    typeInto(notes(), "mine");
    await release(0);
    await waitFor(() => expect(panelState()).toBe("failed"));
    fireEvent.click(document.querySelector("[data-coding-field-reload]")!);
    await waitFor(() => expect(notes().value).toBe("theirs"));
    expect(panelState()).not.toBe("failed");
  });
});

// ---------------------------------------------------------------------------
// Leaving and deciding.
// ---------------------------------------------------------------------------

describe("navigation and the decision boundary", () => {
  it("a focused unsaved draft guards leaving (beforeunload)", async () => {
    await mount();
    typeOnly(notes(), "unsaved");
    const ev = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(hasUnsavedCoding()).toBe(true);
  });

  it("a decision right after typing: the draft is flushed first, then the decision may proceed", async () => {
    await mount();
    typeOnly(notes(), "typed just now");
    const flushing = flushPendingCoding();
    await waitFor(() => expect(writes).toHaveLength(1));
    await release(0);
    expect(await flushing).toEqual({ ok: true });
    expect(s.values.get("f-notes")).toEqual({ text: "typed just now" });
  });

  it("a decision with an invalid draft is held (never recorded without it)", async () => {
    await mount();
    typeOnly(count(), "99");
    const res = await flushPendingCoding();
    expect(res).toEqual({ ok: false, fields: ["Count"] });
    expect(writes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Decision history: each decision's own coding, read-only.
// ---------------------------------------------------------------------------

describe("decision history shows the coding each decision was recorded with", () => {
  it("lists the snapshot values read-only (no inputs); nothing for a decision without one", () => {
    const snap = {
      schemaId: SCHEMA,
      schemaVersion: 1,
      capturedAtUtc: "2026-12-01T10:00:00.000Z",
      values: [
        { fieldId: "f-v", slug: "verdict", label: "Verdict", fieldType: "REVIEWER_VERDICT", value: { verdict: "APPROVE" } },
        { fieldId: "f-n", slug: "notes", label: "Notes", fieldType: "TEXT", value: { text: "مراجعة 🔍\nline 2" } },
        { fieldId: "f-c", slug: "count", label: "Count", fieldType: "NUMERIC", value: null },
      ],
    };
    const view = render(<DecisionCodingSnapshot snapshot={snap} />);
    const box = document.querySelector("[data-decision-coding-snapshot]")!;
    expect(box.textContent).toContain("Coding when this decision was recorded");
    expect(document.querySelector('[data-decision-coding-snapshot-value="verdict"]')!.textContent).toContain("Approve");
    expect(document.querySelector('[data-decision-coding-snapshot-value="notes"] dd')!.textContent).toBe("مراجعة 🔍\nline 2");
    expect(document.querySelector('[data-decision-coding-snapshot-value="count"] dd')!.textContent).toBe("Not set");
    expect(box.querySelector("input, textarea, button")).toBeNull();
    view.rerender(<DecisionCodingSnapshot snapshot={null} />);
    expect(document.querySelector("[data-decision-coding-snapshot]")).toBeNull();
  });
});
