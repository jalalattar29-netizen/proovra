import { it, expect } from "vitest";
import { germanFactors, germanSaveHint } from "../../lib/reviewer-workspace/german-policy-copy";
import { technicalValue } from "../../lib/evidence-copy/display-status";

it("keeps the offered methods and the difference between password and sign-in", () => {
  expect(germanFactors("an authenticator app or a verified phone")).toBe("eine Authentifizierungs-App oder eine bestätigte Telefonnummer");
  expect(germanFactors("a passkey or security key")).toBe("ein Passkey oder Sicherheitsschlüssel");
  expect(germanSaveHint("Saving asks you to confirm it's you with a fresh sign-in.")).not.toContain("Passwort");
  expect(germanSaveHint("Saving asks you to confirm it's you with your password or a fresh sign-in.")).toContain("Passwort");
});
it("translates record state only in the status row", () => {
  const row = {label: "Current evidence status", value: "REPORTED"};
  expect(technicalValue(row, "de")).toBe("Bericht erstellt");
  expect(technicalValue(row, "en")).toBe("REPORTED");
  expect(technicalValue({...row, label: "Filename"}, "de")).toBe("REPORTED");
  expect(technicalValue({...row, copyable: true}, "de")).toBe("REPORTED");
});
