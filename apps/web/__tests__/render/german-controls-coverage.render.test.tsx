import { describe, expect, it } from "vitest";
import { businessText } from "../../lib/business-copy/text";
import { casesText } from "../../lib/cases-copy/text";
import { evidenceText } from "../../lib/evidence-copy/text";
import { intakeVerifyText } from "../../lib/intake-verify-copy/text";
import { collaborationText } from "../../lib/collaboration-copy/text";
import { expansionText } from "../../lib/expansion-copy/text";
import { filterOptionLabel } from "../../lib/filter-option-copy";

describe("German fixed interface labels", () => {
  const cases: Array<[(value: string, locale: string) => string, string, string]> = [
    [collaborationText, "Verify (OTP)", "Mit Einmalcode bestätigen"],
    [evidenceText, "Target case", "Zielfall"],
    [evidenceText, "Legal note type", "Art der rechtlichen Notiz"],
    [intakeVerifyText, "Link expires in", "Link läuft ab in"],
    [intakeVerifyText, "What are you asking for?", "Was möchten Sie anfordern?"],
    [businessText, "UI language", "Sprache der Oberfläche"],
    [casesText, "Remove access", "Zugriff entziehen"],
    [expansionText, "Source Device", "Quellgerät"],
    [filterOptionLabel, "Warning", "Warnung"],
    [filterOptionLabel, "High", "Hoch"],
    [filterOptionLabel, "Critical", "Kritisch"],
  ];
  const variants = new Set<string>(["UI language","Legal note type"]);
  for (const [translate, en, de] of cases) {
    it(en, () => {
      const localized = translate(en, "de");
      expect(localized.trim()).not.toBe("");
      expect(localized).not.toBe(en);
      if (!variants.has(en)) expect(localized).toBe(de);
      expect(translate(en, "en")).toBe(en);
    });
  }
});
