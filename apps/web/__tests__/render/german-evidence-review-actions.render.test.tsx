import {expect, it} from "vitest";
import {evidenceText} from "../../lib/evidence-copy/text";
import {evidenceNextAction} from "../../lib/evidence-copy/next-action";
import {
  REVIEWER_STATUS_DISCLAIMER, REVIEWER_ROUTING_ACTION_LABELS, REVIEWER_DECISION_ACTIONS
} from "../../app/(app)/evidence/lib/reviewer-status";

it("localizes routing and decisions independently of their stored values", () => {
  const labels = [...Object.values(REVIEWER_ROUTING_ACTION_LABELS),
    ...REVIEWER_DECISION_ACTIONS.map(action => action.label), REVIEWER_STATUS_DISCLAIMER];
  for (const label of labels) {
    expect(evidenceText(label, "en")).toBe(label);
    expect(evidenceText(label, "de")).not.toBe(label);
  }
  expect(evidenceText("Close review", "de")).toBe("Prüfung schließen");
  expect(evidenceText("Decided", "de")).toBe("Entschieden");
  expect(evidenceText("Not accepted", "de")).toBe("Nicht angenommen");
});

it("translates only recognized next actions", () => {
  const share = "Share the verification link with external reviewers.";
  const report = "Provide the generated report as supporting evidence.";
  expect(evidenceNextAction(share, "de")).toContain("Verifizierungslink");
  expect(evidenceNextAction(report, "de")).toContain("Bericht");
  expect(evidenceNextAction(share, "en")).toBe(share);
  expect(evidenceNextAction("Photo for Alice.pdf", "de")).toBe("Photo for Alice.pdf");
});
