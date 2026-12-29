import { expect, it } from "vitest";
import { controlText, settingsScopeLabel, settingsDeviceLabel } from "../../lib/customer-control-labels";

it("keeps English labels intact and localizes the corresponding German controls", () => {
  for (const [en, de] of [
    ["On hold", "Zurückgestellt"], ["Member", "Mitglied"], ["Email & password", "E-Mail und Passwort"],
    ["All scan results", "Alle Scanergebnisse"], ["Suspicious", "Verdächtig"],
    ["Actions", "Aktionen"], ["Paid", "Bezahlt"], ["Review not started", "Prüfung noch nicht begonnen"],
    ["Due", "Fällig"], ["View submissions", "Einreichungen anzeigen"],
  ] as const) {
    expect(controlText(en, "de")).toBe(de);
    expect(controlText(en, "en")).toBe(en);
  }
});
it("keeps unknown labels and identifiers unchanged", () => {
  for (const value of ["ON_HOLD", "ADMIN_ONLY", "Paid report.pdf", "Müller GmbH", ""]) {
    expect(controlText(value, "de")).toBe(value);
  }
});

it("translates overview values without changing plan identifiers", () => {
  expect(settingsScopeLabel("Personal plan", "de")).toBe("Persönlicher Tarif");
  expect(settingsScopeLabel("TEAM plan on your workspace", "de")).toBe("Tarif im Arbeitsbereich: TEAM");
  expect(settingsDeviceLabel("Browser on Windows", "de")).toBe("Browser auf Windows");
  expect(settingsDeviceLabel("Firefox on Linux", "en")).toBe("Firefox on Linux");
  expect(controlText("Personal Workspace", "de")).toBe("Persönlicher Arbeitsbereich");
});
