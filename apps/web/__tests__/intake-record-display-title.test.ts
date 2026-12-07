import { strict as assert } from "node:assert";
import { test } from "node:test";

import { getDisplayTitle } from "../app/(app)/evidence/lib/evidence-library-status";

const record = {
  id: "12345678-1111-4111-8111-111111111111",
  title: "Digital Evidence Record",
  displayTitle: "Intake · CLIENT-042",
  displayFileName: "first-image.jpg",
  originalFileName: "first-image.jpg",
  type: "PHOTO",
  mimeType: "image/jpeg",
  itemCount: 3,
};

test("an intake package uses the private projected name before its first material filename", () => {
  assert.equal(getDisplayTitle(record), "Intake · CLIENT-042");
});

test("a manually chosen title still wins over a projected intake label", () => {
  assert.equal(getDisplayTitle({ ...record, title: " Inspection evidence " }), "Inspection evidence");
});

test("an intake submission without a customer id keeps its stable projected record reference", () => {
  assert.equal(getDisplayTitle({ ...record, displayTitle: "Intake submission · 12345678" }), "Intake submission · 12345678");
});

test("an older API without displayTitle keeps the existing filename fallback", () => {
  const { displayTitle: omitted, ...olderApi } = record;
  assert.ok(omitted);
  assert.equal(getDisplayTitle(olderApi), "first-image.jpg");
});

test("empty or generic projections never hide an actual material filename", () => {
  for (const displayTitle of [null, "", "  ", "Digital Evidence Record"]) {
    assert.equal(getDisplayTitle({ ...record, displayTitle }), "first-image.jpg");
  }
});

test("an explicitly named ordinary record keeps its name and material filenames", () => {
  const original = Object.freeze({ ...record, title: "Witness statement", displayTitle: null });
  const before = JSON.stringify(original);
  assert.equal(getDisplayTitle(original), "Witness statement");
  assert.equal(JSON.stringify(original), before);
});
