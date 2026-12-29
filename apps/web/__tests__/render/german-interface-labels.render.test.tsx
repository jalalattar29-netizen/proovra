import { expect, it } from "vitest";
import { businessText } from "../../lib/business-copy/text";
import { casesText } from "../../lib/cases-copy/text";
import { evidenceText } from "../../lib/evidence-copy/text";
import { intakeVerifyText } from "../../lib/intake-verify-copy/text";

it("keeps English labels intact and renders German workflow labels", () => {
  const cases: Array<[(value: string, locale: string) => string, string, string]> = [
    [businessText, "UI language", "Oberflächensprache"],
    [businessText, "Retry scheduled", "Erneuter Versuch geplant"],
    [casesText, "Linked evidence", "Verknüpfte Beweismittel"],
    [evidenceText, "Queue selection", "Aktuelle Auswahl"],
    [evidenceText, "Review-ready markers", "Als prüfbereit markiert"],
    [intakeVerifyText, "Accepted file types", "Zulässige Dateitypen"],
  ];
  for (const [translate, en, de] of cases) {
    expect(translate(en, "de")).toBe(de);
    expect(translate(en, "en")).toBe(en);
  }
});
