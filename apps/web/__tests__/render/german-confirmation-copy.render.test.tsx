import { expect, it } from "vitest";
import { confirmationText } from "../../lib/confirmation-copy";

it("keeps the distinction between approving deletion, carrying it out and withdrawing approval", () => {
  expect(confirmationText("Approve permanent deletion", "de")).toBe("Endgültige Löschung genehmigen");
  expect(confirmationText("Execute destruction", "de")).toBe("Vernichtung ausführen");
  expect(confirmationText("Withdraw approval", "de")).toBe("Genehmigung zurückziehen");
});

it("keeps billing choices distinct and leaves English and unknown strings alone", () => {
  expect(confirmationText("Cancel subscription", "de")).toBe("Abo kündigen");
  expect(confirmationText("Keep subscription", "de")).toBe("Abo behalten");
  expect(confirmationText("Cancel subscription", "en")).toBe("Cancel subscription");
  expect(confirmationText("DELETE-123", "de")).toBe("DELETE-123");
});
