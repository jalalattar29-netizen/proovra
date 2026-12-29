import {it, expect} from "vitest";
import {reviewText} from "../../lib/reviewer-workspace/review-hub-copy";
import {INBOX_VIEW_LABELS, INBOX_VIEW_HINTS, INBOX_EMPTY_COPY, MORE_INBOX_VIEW_GROUPS} from "../../lib/reviewer-workspace/inbox-views";

it("translates all inbox options, explanations and empty states in DE only", () => {
  for (const label of [
    ...Object.values(INBOX_VIEW_LABELS),
    ...Object.values(INBOX_VIEW_HINTS),
    ...Object.values(INBOX_EMPTY_COPY),
    ...MORE_INBOX_VIEW_GROUPS.map(group => group.label),
  ]) {
    expect(reviewText(label, "de")).not.toBe(label);
    expect(reviewText(label, "en")).toBe(label);
  }
});

it("preserves counts in German attention reasons", () => {
  expect(reviewText("Overdue 1 d", "de")).toBe("Seit 1 Tag überfällig");
  expect(reviewText("Overdue 42 d", "de")).toBe("Seit 42 Tagen überfällig");
  expect(reviewText("Escalation: High (2 active)", "de")).toBe("Eskalation: Hoch (2 aktiv)");
  expect(reviewText("Stalled", "de")).toBe("Ins Stocken geraten");
  expect(reviewText("Overdue 42 d", "en")).toBe("Overdue 42 d");
});
