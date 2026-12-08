import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { loadReportIntakeReceipt, projectReportIntakeReceipt } from "../src/report-v2/intake-receipt.js";
import { renderIntakeReceiptSection } from "../src/report-v2/sections/intake-receipt.js";

const at = new Date("2026-12-08T10:00:00.000Z");
const record = {
  id: "record-1", teamId: "team-1", acquisitionMode: "SECURE_INTAKE_LINK",
  intakeCustomerId: "CUSTOMER-042",
};
function session(mode = "EXTERNAL_ONE_TIME") {
  return {
    id: "session-1", submitterDisplayName: "Contributor Example",
    submitterEmail: "uploader@example.test", submitterPhone: "+15550000002",
    submittedAtUtc: new Date("2026-12-07T10:00:00.000Z"),
    consentAcceptedAtUtc: new Date("2026-12-07T09:59:00.000Z"),
    intakeLink: {
      id: "link-1", teamId: "team-1", intakeMode: mode,
      recipientLabel: "Claim 42", recipientEmail: "recipient@example.test",
      recipientPhone: "+15550000001",
    },
  };
}
function client(row: ReturnType<typeof session> | null, onRead?: () => void) {
  return { workflowIntakeSession: { findUnique: async () => { onRead?.(); return row; } } } as unknown as Parameters<typeof loadReportIntakeReceipt>[0];
}

describe("issued report intake context", () => {
  it("keeps delivery destination distinct from the submitter's provided contact", async () => {
    const receipt = await loadReportIntakeReceipt(client(session()), record, at);
    assert.equal(receipt?.recipientPhone, "+15550000001");
    assert.equal(receipt?.submitterPhone, "+15550000002");
    assert.equal(receipt?.customerReference, "CUSTOMER-042");
    assert.equal(receipt?.contextReadAtUtc, at.toISOString());
    assert.equal(receipt?.submittedAtUtc, "2026-12-07T10:00:00.000Z");
  });

  it("copies values for this version rather than retaining live mutable records", () => {
    const source = session();
    const receipt = projectReportIntakeReceipt(source, "CUSTOMER-042", at);
    source.intakeLink.recipientPhone = "+15559999999";
    source.submitterEmail = "changed@example.test";
    assert.equal(receipt.recipientPhone, "+15550000001");
    assert.equal(receipt.submitterEmail, "uploader@example.test");
  });

  for (const mode of ["EXTERNAL_ANONYMOUS", "EXTERNAL_PSEUDONYMOUS"]) {
    it(`${mode} withholds stray recipient and submitter contacts`, () => {
      const receipt = projectReportIntakeReceipt(session(mode), "CUSTOMER-042", at);
      for (const key of ["recipientLabel", "recipientEmail", "recipientPhone", "submitterName", "submitterEmail", "submitterPhone"] as const) {
        assert.equal(receipt[key], null);
      }
      const html = renderIntakeReceiptSection(receipt);
      assert.ok(html.includes("contact details are withheld"));
      assert.ok(!html.includes("example.test"));
    });
  }

  it("never queries contact data for a non-intake record", async () => {
    let reads = 0;
    assert.equal(await loadReportIntakeReceipt(client(session(), () => reads++), {
      ...record, acquisitionMode: "PROOVRA_WEB_UPLOAD",
    }, at), null);
    assert.equal(reads, 0);
  });

  it("does not invent contact when a historical session is missing", async () => {
    assert.equal(await loadReportIntakeReceipt(client(null), record, at), null);
  });

  it("fails closed if the linked intake belongs to a different workspace", async () => {
    const other = session();
    other.intakeLink.teamId = "other-workspace";
    await assert.rejects(loadReportIntakeReceipt(client(other), record, at), /REPORT_INTAKE_ACQUISITION_UNREADABLE/);
  });

  it("renders the delivery phone, provided phone, references, and a clear identity boundary", () => {
    const html = renderIntakeReceiptSection(projectReportIntakeReceipt(session(), "CUSTOMER-042", at));
    for (const value of ["Intake Submission Context", "Link delivery phone", "+15550000001", "Phone provided by submitter", "+15550000002", "link-1", "session-1", "not proof of who opened it", "not independently verified identity", "not asserted as a capture-time snapshot"]) {
      assert.ok(html.includes(value), value);
    }
    assert.ok(!html.includes("Verified phone"));
  });

  it("escapes user-supplied labels and email without emitting HTML", () => {
    const source = session();
    source.intakeLink.recipientLabel = '<script>alert("bad")</script>';
    const html = renderIntakeReceiptSection(projectReportIntakeReceipt(source, "<img src=x>", at));
    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("<img src=x>"));
    assert.ok(html.includes("&lt;script&gt;"));
  });

  it("does not render a new section for absent context", () => {
    assert.equal(renderIntakeReceiptSection(null), "");
    assert.equal(renderIntakeReceiptSection(undefined), "");
  });

  it("renderer defensively withholds contacts if an anonymous caller supplies stray raw fields", () => {
    const receipt = { ...projectReportIntakeReceipt(session(), null, at), anonymous: true };
    const html = renderIntakeReceiptSection(receipt);
    assert.ok(!html.includes("example.test"));
    assert.ok(!html.includes("+15550000001"));
    assert.ok(!html.includes("Contributor Example"));
  });
});
