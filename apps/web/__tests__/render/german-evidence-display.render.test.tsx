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
