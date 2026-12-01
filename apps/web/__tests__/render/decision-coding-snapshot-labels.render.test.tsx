/**
 * Review follow-up (2026-12-01) — the decision history's coding snapshot shows
 * each choice by its OPTION LABEL, not the stored value. The snapshot itself
 * stores values only; the decisions answer adds the choice fields' options at
 * read time. A value whose option no longer exists (or a field with no options
 * in the answer, e.g. an older API) is shown as stored.
 *
 * RTL `cleanup()` after each test (document.body is never reset by hand).
 */
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";

import {
  DecisionCodingSnapshot,
  type DecisionCodingSnapshotData,
} from "../../app/(app)/reviewer-ops/[reviewId]/_components/DecisionLineagePanel";

afterEach(() => {
  cleanup();
});

const OPTIONS = {
  options: [
    { value: "auto", label: "Auto claim" },
    { value: "property", label: "Property claim" },
    { value: "theft", label: "Theft" },
  ],
};

const dd = (slug: string) =>
  document.querySelector(`[data-decision-coding-snapshot-value="${slug}"] dd`)!.textContent;

describe("Decision history — coding snapshot choice labels", () => {
  it("single and multi choices read as their option labels", () => {
    const snap: DecisionCodingSnapshotData = {
      schemaId: "s1",
      schemaVersion: 2,
      capturedAtUtc: "2026-12-01T10:00:00.000Z",
      values: [
        { fieldId: "f1", slug: "claim-kind", label: "Claim kind", fieldType: "SINGLE_SELECT", value: { single: "property" }, options: OPTIONS },
        { fieldId: "f2", slug: "tags", label: "Tags", fieldType: "MULTI_SELECT", value: { multi: ["auto", "theft"] }, options: OPTIONS },
      ],
    };
    render(<DecisionCodingSnapshot snapshot={snap} />);
    expect(dd("claim-kind")).toBe("Property claim");
    expect(dd("tags")).toBe("Auto claim, Theft");
    expect(document.body.textContent).not.toMatch(/\bproperty\b|\btheft\b/);
  });

  it("falls back to the stored value when the option no longer exists or no options came with the answer", () => {
    const snap: DecisionCodingSnapshotData = {
      schemaId: "s1",
      schemaVersion: 1,
      capturedAtUtc: "2026-12-01T10:00:00.000Z",
      values: [
        { fieldId: "f1", slug: "claim-kind", label: "Claim kind", fieldType: "SINGLE_SELECT", value: { single: "marine" }, options: OPTIONS },
        { fieldId: "f2", slug: "tags", label: "Tags", fieldType: "MULTI_SELECT", value: { multi: ["auto", "retired-tag"] }, options: OPTIONS },
        // An older API answer: no options at all.
        { fieldId: "f3", slug: "legacy", label: "Legacy", fieldType: "SINGLE_SELECT", value: { single: "kept-value" } },
      ],
    };
    render(<DecisionCodingSnapshot snapshot={snap} />);
    expect(dd("claim-kind")).toBe("marine");
    expect(dd("tags")).toBe("Auto claim, retired-tag");
    expect(dd("legacy")).toBe("kept-value");
  });
});
