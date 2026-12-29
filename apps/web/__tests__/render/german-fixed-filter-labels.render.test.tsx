import { expect, it } from "vitest";
import { fixedFilterLabel } from "../../lib/fixed-filter-label";

it("keeps assignment values distinct from their display labels", () => {
  const options = [
    { value: "IN_PROGRESS", label: "In progress" },
    { value: "REASSIGNED", label: "Reassigned" },
    { value: "URGENT", label: "Urgent" },
  ];
  const localized = options.map(o => ({ ...o, label: fixedFilterLabel(o.label, "de") }));
  expect(localized.map(o => o.value)).toEqual(["IN_PROGRESS", "REASSIGNED", "URGENT"]);
  expect(localized.map(o => o.label)).toEqual(["In Bearbeitung", "Neu zugewiesen", "Dringend"]);
});
it("translates fixed relationship, role and scope labels only in German", () => {
  for (const [label, expected] of [
    ["All relationships", "Alle Beziehungen"], ["SAME_HASH_AS", "Gleicher Hash wie"],
    ["LEAD", "Teamleitung"], ["VIEWER", "Betrachter"], ["Whole organization", "Gesamte Organisation"],
    ["All priorities", "Alle Prioritäten"], ["Report A-12", "Report A-12"],
  ] as const) {
    expect(fixedFilterLabel(label, "en")).toBe(label);
    expect(fixedFilterLabel(label, "de")).toBe(expected);
  }
});
