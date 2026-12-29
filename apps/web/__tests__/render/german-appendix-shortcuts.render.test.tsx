import { expect, it } from "vitest";
import { evidenceText } from "../../lib/evidence-copy/text";
import { closureText } from "../../lib/closure-copy/text";

it("localizes technical labels and review shortcuts while keeping English intact", () => {
  expect(evidenceText("Masked IP", "de")).toBe("Maskierte IP-Adresse");
  expect(evidenceText("Masked IP", "en")).toBe("Masked IP");
  expect(evidenceText("Focal length", "de")).toBe("Brennweite");
  expect(closureText("Move to the next review", "de")).toBe("Zur nächsten Prüfung wechseln");
  expect(closureText("Move to the next review", "en")).toBe("Move to the next review");
});
