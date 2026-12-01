/**
 * Layout fixes (2026-12-01) found in real-browser captures of the Team review
 * experience. Behavioural checks for the fixes that live in component logic
 * (the CSS-only ones are verified by the real-browser captures):
 *
 *   1  read-only coding values keep their line breaks and pick their own
 *      direction (Arabic reads right-to-left);
 *   2  "Required" is draft-aware: not shown under a field holding an unsaved
 *      entry, shown again (once) when the entry is emptied;
 *   6  the row menu opens downward and never under the sticky header: it
 *      scrolls the page to make room, and caps itself when it still cannot fit;
 *  10  the multi-stage preview names a review and a worded priority, never a
 *      raw id fragment and an enum.
 */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CodingPanel } from "../../components/reviewer-workspace/CodingPanel";
import type { CodingFieldRow, CodingValueRow } from "../../lib/reviewer-workspace/reviewer-api";
import { AppRowMenu } from "../../components/app-primitives/AppRowMenu";
import { multiStagePreviewLabel } from "../../components/reviewer-experience/MultiStageReviewSummaryCard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.style.scrollPaddingTop = "";
});

function field(id: string, fieldType: CodingFieldRow["fieldType"], label: string, extra: Partial<CodingFieldRow> = {}): CodingFieldRow {
  return { id, slug: id, label, fieldType, required: false, orderIndex: 0, helpText: null, options: null, ...extra };
}
function value(fieldId: string, v: Record<string, unknown>): CodingValueRow {
  return { id: `v-${fieldId}`, fieldId, value: v, rationale: null, authorUserId: "u1", updatedAt: "2026-12-01T00:00:00Z" };
}

describe("fix 1 — read-only coding values", () => {
  it("keep line breaks (pre-wrap) and let each value choose its direction (dir=auto)", () => {
    const arabic = "مراجعة الأدلة — السطر الأول\nسطر ثانٍ مع رمز 🔍";
    render(
      <CodingPanel
        fields={[field("f-sum", "TEXT", "Summary"), field("f-notes", "TEXT", "Notes")]}
        values={[value("f-sum", { text: arabic }), value("f-notes", { text: "Line one\nLine two" })]}
        unfulfilledFieldIds={new Set()}
        onWrite={vi.fn()}
        writable={{ allowed: false, reason: "workflow_closed" }}
      />,
    );
    const shown = Array.from(document.querySelectorAll<HTMLElement>("[data-coding-read-only-value]"));
    expect(shown.map((e) => e.textContent)).toEqual([arabic, "Line one\nLine two"]);
    for (const el of shown) {
      expect(el.getAttribute("dir")).toBe("auto");
      expect(el.style.whiteSpace).toBe("pre-wrap");
      expect(el.style.textAlign).toBe("start");
    }
  });
});

describe("fix 2 — Required is draft-aware", () => {
  const SUMMARY = field("f-sum", "TEXT", "Summary", { required: true });
  const required = () =>
    Array.from(document.querySelectorAll("[data-coding-required-warning], [data-coding-field-required-empty]")).filter((e) =>
      /Required/.test(e.textContent ?? ""),
    );

  it("the server's missing warning shows on an empty field, hides while a draft is held, and returns once when emptied", () => {
    render(<CodingPanel fields={[SUMMARY]} values={[]} unfulfilledFieldIds={new Set(["f-sum"])} onWrite={vi.fn()} onClear={vi.fn()} />);
    const box = screen.getByLabelText(/Summary/) as HTMLTextAreaElement;
    expect(required()).toHaveLength(1);

    // Typing (still focused, nothing sent): the field is not empty, so no "Required".
    fireEvent.change(box, { target: { value: "مراجعة\nsecond line" } });
    expect(required()).toHaveLength(0);
    expect(box.getAttribute("aria-describedby") ?? "").not.toMatch(/coding-field-required-/);

    // Emptied again while editing: exactly one "Required", tied to the entry.
    fireEvent.change(box, { target: { value: "" } });
    const shown = required();
    expect(shown).toHaveLength(1);
    expect(box.getAttribute("aria-describedby")).toContain(shown[0]!.id);
  });

  it("an unchanged required field the server reports missing keeps its warning", () => {
    render(<CodingPanel fields={[SUMMARY]} values={[]} unfulfilledFieldIds={new Set(["f-sum"])} onWrite={vi.fn()} />);
    expect(document.querySelector("[data-coding-required-warning]")!.textContent).toBe("Required — the assessment is incomplete without it.");
  });
});

describe("fix 6 — the row menu stays below the sticky header", () => {
  function rect(top: number, height: number, left = 600, width = 100): DOMRect {
    return { top, bottom: top + height, left, right: left + width, width, height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
  }

  it("opens downward, scrolls the page to make room, and never above the header", async () => {
    // The app shell declares the header's height as the document's scroll padding.
    document.documentElement.style.scrollPaddingTop = "84px";
    expect(window.getComputedStyle(document.documentElement).scrollPaddingTop).toBe("84px");
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(400);
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(700);
    let scrolled = 0;
    const scrollBy = vi.fn((opts: ScrollToOptions) => {
      scrolled += opts.top ?? 0;
    });
    Object.defineProperty(window, "scrollBy", { value: scrollBy, configurable: true, writable: true });
    const proto = HTMLElement.prototype;
    vi.spyOn(proto, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("data-t-row-menu-trigger") === "true") return rect(220 - scrolled, 36);
      if (this.getAttribute("role") === "menu") return rect(0, 250, 0, 220);
      return rect(0, 0);
    });

    render(
      <AppRowMenu
        label="Actions for Evidence ref 000001"
        dataPrefix="t"
        icon={<span aria-hidden="true">…</span>}
        actions={[
          { key: "open", label: "Open review", onSelect: vi.fn() },
          { key: "ack", label: "Acknowledge", onSelect: vi.fn() },
          { key: "reassign", label: "Reassign", onSelect: vi.fn() },
          { key: "resolve", label: "Resolve", onSelect: vi.fn() },
          { key: "suppress", label: "Suppress", onSelect: vi.fn(), danger: true, separated: true },
          { key: "details", label: "Show details", onSelect: vi.fn() },
        ]}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actions for Evidence ref 000001" }));
    });
    const overlay = document.querySelector<HTMLElement>(".app-anchored-overlay")!;
    expect(overlay).not.toBeNull();
    // Opened DOWNWARD (top set, no bottom), after scrolling the page once.
    expect(overlay.style.bottom).toBe("");
    expect(scrollBy).toHaveBeenCalledTimes(1);
    const top = Number.parseFloat(overlay.style.top);
    // The first item can never sit under the 84 px header.
    expect(top).toBeGreaterThan(84);
    // Room below after the scroll: everything that does not fit scrolls inside the menu.
    const maxHeight = overlay.style.maxHeight ? Number.parseFloat(overlay.style.maxHeight) : Infinity;
    expect(top + Math.min(250, maxHeight)).toBeLessThanOrEqual(400);
    expect(screen.getByRole("menuitem", { name: "Open review" })).toBeTruthy();
  });
});

describe("fix 10 — multi-stage preview names", () => {
  it("reads as a review reference and a worded priority", () => {
    const label = multiStagePreviewLabel({ workflowId: "54c2575a-1111-4222-8333-44449c0ffee1", priority: "NORMAL" });
    expect(label).toBe("Review ref 0FFEE1 · Normal priority");
    expect(label).not.toMatch(/NORMAL|54c2575a/);
    expect(multiStagePreviewLabel({ workflowId: "x-1", priority: "URGENT" })).toMatch(/Urgent priority$/);
    expect(multiStagePreviewLabel({ workflowId: "x-1", priority: null })).toMatch(/Normal priority$/);
  });
});
