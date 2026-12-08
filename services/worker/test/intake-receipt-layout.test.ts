import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "vitest";
import { checkReportGeometry, readReportGeometry } from "../src/pdf/report-geometry.js";
import { extractPdfTextWithPdfjs } from "../src/pdf/pdfjs-runtime.js";
import { buildReportViewModel } from "../src/report-v2/build-view-model.js";
import { renderReportHtml } from "../src/report-v2/render-html.js";
import { renderPdfFromHtml, resolveBrowserExecutablePath } from "../src/report-v2/render-pdf.js";
import { renderReportShell } from "../src/report-v2/templates/report-shell.js";
import { renderIntakeReceiptSection } from "../src/report-v2/sections/intake-receipt.js";
import type { ReportIntakeReceipt } from "../src/report-v2/intake-receipt.js";
import { regressionRecordInput } from "./fixtures/report-layout-variants.js";

const browser = resolveBrowserExecutablePath();
if (!browser && process.env.CI) throw new Error("Intake receipt layout verification requires Chromium");
const receipt: ReportIntakeReceipt = {
  linkId: "11111111-1111-4111-8111-111111111111",
  sessionId: "22222222-2222-4222-8222-222222222222",
  intakeMode: "EXTERNAL_ONE_TIME", customerReference: "CUSTOMER-042",
  recipientLabel: "Claim 42", recipientEmail: "recipient@example.test",
  recipientPhone: "+15550000001", submitterName: "Example Contributor",
  submitterEmail: "contributor@example.test", submitterPhone: "+15550000002",
  submittedAtUtc: "2026-12-07T10:00:00.000Z",
  consentAcceptedAtUtc: "2026-12-07T09:59:00.000Z",
  contextReadAtUtc: "2026-12-08T10:00:00.000Z", anonymous: false,
};

async function checkPdf(name: string, html: string) {
  const pdf = await renderPdfFromHtml(html, { launchTimeoutMs: 90_000 });
  // Optional synthetic proofs for review; never writes into the repository.
  if (process.env.INTAKE_RECEIPT_PROOF_DIR) {
    const directory = resolve(process.env.INTAKE_RECEIPT_PROOF_DIR);
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, name + ".pdf"), pdf);
    writeFileSync(resolve(directory, name + ".html"), html);
  }
  const pages = await readReportGeometry(pdf);
  assert.deepEqual(checkReportGeometry(pages, { requiredStatements: [] }), []);
  return { pages, text: (await extractPdfTextWithPdfjs(pdf)).replace(/\s+/g, " ") };
}
function sectionHtml(value: ReportIntakeReceipt) {
  return renderReportShell({ title: "Synthetic intake context layout proof", body: renderIntakeReceiptSection(value), generatedAtUtc: receipt.contextReadAtUtc, version: 1 });
}

describe.skipIf(!browser)("intake context through the production PDF renderer", () => {
  it("appears after the Executive Summary in the full report, with both phone roles and usable page geometry", async () => {
    const input = regressionRecordInput();
    input.evidence = { ...input.evidence, acquisitionMode: "SECURE_INTAKE_LINK", intakeReceipt: receipt };
    input.acquisition = {
      method: "Secure Intake Link", deliveryChannel: "SMS", submissionType: "One-time",
      submissionStatus: ["Submitted"], identityVerification: "Not independently verified",
      consentAccepted: true, consentVersion: "1", submittedAtUtc: receipt.submittedAtUtc, isIntake: true,
    };
    const html = renderReportHtml(await buildReportViewModel(input));
    const executive = html.indexOf('<h2 class="section-title">Executive Summary');
    const context = html.indexOf('<h2 class="section-title">Intake Submission Context');
    assert.ok(executive >= 0 && context > executive);
    const { text } = await checkPdf("intake-full-report", html);
    for (const value of ["+15550000001", "+15550000002", "CUSTOMER-042", receipt.linkId, receipt.sessionId]) {
      assert.ok(text.includes(value), "Missing printed intake fact: " + value);
    }
  }, 180_000);

  it("long labels, customer references and email addresses wrap without clipping or entering the footer", async () => {
    const long = {
      ...receipt,
      recipientLabel: "Extended intake recipient label for international claims handling ".repeat(2).trim(),
      customerReference: "CUSTOMER-" + "Q".repeat(110),
      recipientEmail: "recipient." + "a".repeat(54) + "@" + "b".repeat(60) + "." + "c".repeat(60) + ".example.test",
      submitterEmail: "contributor." + "x".repeat(50) + "@" + "y".repeat(60) + "." + "z".repeat(60) + ".example.test",
    };
    const { text } = await checkPdf("intake-long-fields", sectionHtml(long));
    assert.ok(text.includes("Intake Submission Context"));
    assert.ok(text.replace(/\s+/g, "").includes(long.customerReference));
    assert.ok(text.includes("How to read this context"));
  }, 180_000);

  it("anonymous context prints references and timestamps without either person's contact", async () => {
    const { text } = await checkPdf("intake-anonymous", sectionHtml({ ...receipt, anonymous: true, intakeMode: "EXTERNAL_ANONYMOUS" }));
    assert.ok(text.includes(receipt.sessionId));
    assert.ok(text.includes("contact details are withheld"));
    assert.ok(!text.includes("example.test"));
    assert.ok(!text.includes("+15550000001"));
  }, 180_000);
});
