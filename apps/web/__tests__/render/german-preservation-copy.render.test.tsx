import { expect, it } from "vitest";
import { evidenceStatus, evidenceText } from "../../lib/evidence-copy/text";
import { monitoringMeta } from "../../lib/monitoring-meta-de";

it("keeps the entire preservation disclaimer in both languages", () => {
  const en = "PROOVRA verifies recorded preservation state only. It does not independently prove factual truth, authorship, context, intent, evidentiary weight, or legal admissibility.";
  expect(evidenceText(en, "en")).toBe(en);
  expect(evidenceText(en, "de")).toBe("PROOVRA prüft nur den dokumentierten Erhaltungszustand. Dies allein belegt weder den Wahrheitsgehalt noch die Urheberschaft, den Kontext, die Absicht, den Beweiswert oder die rechtliche Zulässigkeit.");
});

it("preserves counts and unknown status values", () => {
  expect(evidenceStatus("1 event", "de")).toBe("1 Ereignis");
  expect(evidenceStatus("23 parts", "de")).toBe("23 Teile");
  expect(evidenceStatus("23 parts.pdf", "de")).toBe("23 parts.pdf");
  expect(evidenceStatus("23 parts", "en")).toBe("23 parts");
  expect(monitoringMeta("Of 4 reviews · 7 days", "de")).toBe("Von 4 Prüfungen · 7 Tage");
  expect(monitoringMeta("Last 14 days", "en")).toBe("Last 14 days");
});
