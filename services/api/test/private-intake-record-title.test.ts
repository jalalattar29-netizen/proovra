import { strict as assert } from "node:assert";
import { describe, it } from "vitest";

import { privateIntakeRecordTitle } from "../src/services/evidence/private-intake-record-title.js";

const intake = {
  id: "12345678-1111-4111-8111-111111111111",
  title: null,
  acquisitionMode: "SECURE_INTAKE_LINK",
  intakeCustomerId: "CLIENT-042",
  originalFileName: "first-image.jpg",
  displayFileName: "first-image.jpg",
};

describe("private intake record title", () => {
  it("uses the stored customer snapshot instead of the first material filename", () => {
    assert.equal(privateIntakeRecordTitle(intake), "Intake · CLIENT-042");
  });

  it("preserves a manually chosen record title", () => {
    assert.equal(privateIntakeRecordTitle({ ...intake, title: " Inspection evidence " }), "Inspection evidence");
    assert.equal(privateIntakeRecordTitle({ ...intake, title: "first-image.jpg" }), "first-image.jpg");
  });

  it("falls through empty and generated titles", () => {
    for (const title of [null, "", "  ", "Digital Evidence Record", "Evidence record", "Untitled evidence record"]) {
      assert.equal(privateIntakeRecordTitle({ ...intake, title }), "Intake · CLIENT-042");
    }
  });

  it("uses a stable record reference when no customer reference was recorded", () => {
    for (const intakeCustomerId of [null, "", "  "]) {
      assert.equal(privateIntakeRecordTitle({ ...intake, intakeCustomerId }), "Intake submission · 12345678");
    }
  });

  it("does not infer intake acquisition from the presence of a customer id", () => {
    for (const acquisitionMode of [null, undefined, "WEB_UPLOAD", "NATIVE_CAPTURE"]) {
      assert.equal(privateIntakeRecordTitle({ ...intake, acquisitionMode }), null);
    }
  });

  it("does not change filenames, title or any field of an existing sealed record", () => {
    const stored = Object.freeze({ ...intake, status: "REPORTED", fileSha256: "a".repeat(64) });
    const before = JSON.stringify(stored);
    privateIntakeRecordTitle(stored);
    assert.equal(JSON.stringify(stored), before);
  });

  it("reads the creation-time snapshot even if a link was subsequently renamed", () => {
    const row = { ...intake, link: { customerId: "CHANGED-LATER", recipientLabel: "Other person" } };
    assert.equal(privateIntakeRecordTitle(row), "Intake · CLIENT-042");
  });
});
