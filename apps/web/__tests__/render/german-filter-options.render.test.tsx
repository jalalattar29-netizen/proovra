import {it, expect} from "vitest";
import {filterOptionLabel} from "../../lib/filter-option-copy";
import {expansionText} from "../../lib/expansion-copy/text";
import {assuranceText} from "../../lib/assurance-copy/text";

it("keeps numbers localized and does not splice German connectors into unknown prose", () => {
  for (const translate of [expansionText, assuranceText]) {
    expect(translate("2 of 12", "de")).toBe("2 von 12");
    expect(translate("2 of 12", "en")).toBe("2 of 12");
    for (const value of ["Matter of Reed", "Photo for Alice.pdf"]) {
      expect(translate(value, "de")).toBe(value);
    }
  }
});
it("localizes fixed option labels and preserves EN", () => {
  for (const [en,de] of [["All cases","Alle Fälle"],["Newest first","Neueste zuerst"],["Time & urgency","Zeit & Dringlichkeit"],["On hold","Zurückgestellt"]] as const) {
    expect(filterOptionLabel(en,"de")).toBe(de);
    expect(filterOptionLabel(en,"en")).toBe(en);
  }
});

it("keeps English options and localizes fixed evidence, sharing and notification choices", () => {
  for (const [source, german] of [
    ["DUPLICATE OF", "Duplikat von"],
    ["Tag: proposed reject", "Markierung: Ablehnung vorgeschlagen"],
    ["Hourly digest", "Stündliche Übersicht"],
    ["30 days (maximum)", "30 Tage (maximal)"],
    ["The verification result only. No title, preview or details.", "Nur das Verifizierungsergebnis, ohne Titel, Vorschau oder Details."],
  ] as const) {
    expect(filterOptionLabel(source, "de")).toBe(german);
    expect(filterOptionLabel(source, "en")).toBe(source);
  }
  expect(filterOptionLabel("Case 94 / Team X", "de")).toBe("Case 94 / Team X");
});

it("translates governance, automation and identity filter choices without rewriting custom names", () => {
  for (const [en, de] of [
    ["All outcomes", "Alle Ergebnisse"],
    ["Last 24 hours", "Letzte 24 Stunden"],
    ["All failure types", "Alle Fehlerarten"],
    ["Show expired", "Abgelaufene anzeigen"],
    ["Running", "Läuft"],
    ["Northwind Finance", "Northwind Finance"],
  ] as const) {
    expect(filterOptionLabel(en, "de")).toBe(de);
    expect(filterOptionLabel(en, "en")).toBe(en);
  }
});
