import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, it } from "vitest";
import { buildReportViewModel } from "../src/report-v2/build-view-model.js";
import { renderCoverSection } from "../src/report-v2/sections/cover.js";
import { renderReportHtml } from "../src/report-v2/render-html.js";
import { renderPdfFromHtml, resolveBrowserExecutablePath } from "../src/report-v2/render-pdf.js";
import { checkReportGeometry, readReportGeometry } from "../src/pdf/report-geometry.js";
import { extractPdfTextWithPdfjs } from "../src/pdf/pdfjs-runtime.js";
import { regressionRecordInput } from "./fixtures/report-layout-variants.js";
import type { ReportViewModel } from "../src/report-v2/types.js";

const DIGEST = "12".repeat(32);
const READ_AT = "2026-12-08T09:00:00.000Z";
const HINT = "Scan to open this record’s verification page. No login required.";
const facts = (count: number) => ({
  recordedSha256: DIGEST,
  objectVersionIds: Array.from({ length: count }, (_, i) => "stored-version-" + i),
  rereadAtUtc: READ_AT,
});
let baseline: ReportViewModel;
beforeAll(async () => { baseline = await buildReportViewModel(regressionRecordInput()); });
function qrBox(html: string): string {
  const start = html.indexOf('<div class="cover-verify-box cover-verify-box-premium">');
  const end = html.indexOf('<div class="cover-meta-grid">', start);
  assert.ok(start >= 0 && end > start);
  return html.slice(start, end);
}

describe("one bounded QR panel for every record", () => {
  for (const mode of ["SECURE_INTAKE_LINK", "PROOVRA_WEB_UPLOAD"]) {
    for (const count of [0, 1, 2, 3, 4, 50, 200]) {
      for (const presentationMode of ["simple", "medium", "heavy"] as const) {
        it(`${mode}, ${count} versions, ${presentationMode}: QR content is unchanged`, () => {
          const vm = { ...baseline, presentationMode, publicVerificationPublished: true,
            certifiedOriginal: facts(count), meta: { ...baseline.meta, acquisitionMode: mode } };
          const actual = qrBox(renderCoverSection(vm));
          const expected = qrBox(renderCoverSection({ ...vm, certifiedOriginal: null }));
          assert.equal(actual, expected);
          assert.ok(actual.includes(HINT));
          assert.ok(actual.includes(baseline.verifyUrl));
          assert.ok(!actual.includes("stored-version-"));
          assert.ok(!actual.includes("Certifies the original"));
          assert.ok(!actual.includes(DIGEST));
        });
      }
    }
  }

  it("does not repeat the stored-original paragraph anywhere in the report", () => {
    const html = renderReportHtml({ ...baseline, certifiedOriginal: facts(3) });
    for (const duplicate of ["data-certified-original", "Stored Original Verification", "Certifies the original with SHA-256"]) {
      assert.ok(!html.includes(duplicate));
    }
    assert.ok(html.includes(baseline.verifyUrl));
  });

  it("withdrawal still removes the public link and QR", () => {
    const vm = { ...baseline, publicVerificationPublished: false, certifiedOriginal: facts(1) };
    const cover = renderCoverSection(vm);
    assert.ok(cover.includes('data-public-verification="withdrawn"'));
    assert.ok(!cover.includes('class="cover-verify-url"'));
    assert.ok(!cover.includes('class="cover-verify-qr-wrap"'));
    assert.ok(!renderReportHtml(vm).includes("Stored Original Verification"));
  });

  it("the view model retains the actual issuance facts without adding a PDF paragraph", async () => {
    const certifiedOriginal = facts(3);
    const vm = await buildReportViewModel({ ...regressionRecordInput(), certifiedOriginal });
    assert.deepEqual(vm.certifiedOriginal, certifiedOriginal);
    assert.ok(!renderReportHtml(vm).includes("Certifies the original with SHA-256"));
  });

});

const browser = resolveBrowserExecutablePath();
if (!browser && process.env.CI) throw new Error("QR layout verification requires Chromium");
describe.skipIf(!browser)("bounded QR in real printed reports", () => {
  for (const [mode, count] of [
    ["SECURE_INTAKE_LINK", 3], ["PROOVRA_WEB_UPLOAD", 4],
    ["SECURE_INTAKE_LINK", 200], ["PROOVRA_WEB_UPLOAD", 1],
  ] as const) {
    it(`${mode}, ${count} stored versions: no clipping and no repeated verification paragraph`, async () => {
      const vm = { ...baseline, publicVerificationPublished: true, certifiedOriginal: facts(count), meta: { ...baseline.meta, acquisitionMode: mode } };
      const html = renderReportHtml(vm);
      const pdf = await renderPdfFromHtml(html, { launchTimeoutMs: 90_000 });
      if (process.env.QR_PANEL_PROOF_DIR) {
        mkdirSync(process.env.QR_PANEL_PROOF_DIR, { recursive: true });
        writeFileSync(resolve(process.env.QR_PANEL_PROOF_DIR, `${mode}-${count}.pdf`), pdf);
      }
      assert.deepEqual(checkReportGeometry(await readReportGeometry(pdf), { requiredStatements: [] }), []);
      const text = (await extractPdfTextWithPdfjs(pdf)).replace(/\s+/g, "");
      assert.ok(!text.includes("StoredOriginalVerification"));
      assert.ok(!text.includes("CertifiestheoriginalwithSHA-256"));
      assert.ok(text.includes(HINT.replace(/\s+/g, "")));
      assert.ok(!qrBox(html).includes("stored-version-"));
    }, 180_000);
  }
});
