import { expect, it } from "vitest";
import { displayStatus, technicalValue } from "../../lib/evidence-copy/display-status";

it("translates evidence UI states without translating identifiers", () => {
  expect(displayStatus("2 events", "de")).toBe("2 Ereignisse");
  expect(displayStatus("1 part", "de")).toBe("1 Teil");
  expect(displayStatus("2 events", "en")).toBe("2 events");
  expect(displayStatus("Multipart package · 3 items", "de")).toBe("Mehrteiliges Paket · 3 Elemente");
  expect(displayStatus("Not recorded", "de")).toBe("Nicht erfasst");
  expect(displayStatus("No review workflow", "de")).toBe("Kein Prüfablauf");
  expect(technicalValue({ label: "Filename", value: "Active" }, "de")).toBe("Active");
  expect(technicalValue({ label: "Digital signature", value: "Recorded", copyable: true }, "de")).toBe("Recorded");
  expect(technicalValue({ label: "Bitcoin anchoring detail", value: "The proof names Bitcoin block 812345; PROOVRA has not checked it against the Bitcoin main chain." }, "de")).toContain("Bitcoin-Block 812345");
});

it("localizes integrity values without changing timestamps, block facts or English", () => {
  const date = "31 Dec 2034, 05:42:06 Europe/Berlin";
  for (const [en, de] of [
    ["Stored file rechecked", "Gespeicherte Datei erneut geprüft"],
    ["Signature verified", "Signatur verifiziert"],
    ["OpenTimestamps proof pending", "OpenTimestamps-Nachweis ausstehend"],
    ["Verified against the Bitcoin main chain by PROOVRA", "Von PROOVRA gegen die Bitcoin-Hauptkette geprüft"],
    ["Merkle root matches Bitcoin block 982406; 8 confirmations at 2026-12-31 07:48:21 UTC.", "Merkle-Wurzel stimmt mit Bitcoin-Block 982406 überein; 8 Bestätigungen am 2026-12-31 07:48:21 UTC."],
    [`Object Lock COMPLIANCE until ${date} (observed on the stored object)`, `Object Lock COMPLIANCE bis ${date} (am gespeicherten Objekt festgestellt)`],
    [`Retained until ${date} (storage lock until ${date})`, `Aufbewahrung bis ${date} (Speichersperre bis ${date})`],
    ["No active legal hold. A legal hold is a separate compliance action from storage protection.", "Keine aktive rechtliche Sperre. Eine rechtliche Sperre ist eine vom Speicherschutz unabhängige Compliance-Maßnahme."],
  ] as const) {
    expect(displayStatus(en, "de")).toBe(de);
    expect(displayStatus(en, "en")).toBe(en);
    expect(displayStatus(de, "de")).toBe(de);
  }
});

it("keeps revoked keys distinct from missing and invalid signatures", () => {
  const utc = "2026-12-31T07:48:21Z";
  const value = displayStatus(`Signing key revoked at ${utc}; the signature is mathematically valid but not presently trusted`, "de");
  expect(value).toContain(utc);
  expect(value).toContain("widerrufen");
  expect(value).toContain("nicht als vertrauenswürdig");
  expect(displayStatus("Signature missing", "de")).toBe("Signatur fehlt");
  expect(displayStatus("Signature did not verify", "de")).toBe("Die Signaturprüfung ist fehlgeschlagen");
});
