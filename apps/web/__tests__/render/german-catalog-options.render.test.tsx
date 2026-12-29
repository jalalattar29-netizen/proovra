import { expect, it } from "vitest";
import { catalogOptionLabel } from "../../lib/catalog-option-copy";

it("localizes catalogue options without replacing unknown labels or English text", () => {
  expect(catalogOptionLabel("PROCESSING", "de", "Processing")).toBe("In Verarbeitung");
  expect(catalogOptionLabel("EXTERNAL_REVIEWER", "de", "External reviewer")).toBe("Externer Prüfer");
  expect(catalogOptionLabel("COMPLETED_KEEP", "de", "keep")).toBe("Abgeschlossen – Zugriff beibehalten");
  expect(catalogOptionLabel("REVIEW", "en", "Review")).toBe("Review");
  expect(catalogOptionLabel("NEW_KIND", "de", "New kind")).toBe("New kind");
});
