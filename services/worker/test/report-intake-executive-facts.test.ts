import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderReportHtml } from "../src/report-v2/render-html.js";
import { renderPdfFromHtml, resolveBrowserExecutablePath } from "../src/report-v2/render-pdf.js";
import { extractPdfTextWithPdfjs } from "../src/pdf/pdfjs-runtime.js";
import { checkReportGeometry, readReportGeometry } from "../src/pdf/report-geometry.js";
import { buildReportViewModel } from "../src/report-v2/build-view-model.js";
import { renderExecutiveSummarySection } from "../src/report-v2/sections/executive-summary.js";
import { chainColumnsFor } from "./fixtures/ots-chain-fixtures.js";
import { ANCHORED_PROOF, layoutVariant } from "./fixtures/report-layout-variants.js";
import type { ReportIntakeReceipt } from "../src/report-v2/intake-receipt.js";

const receipt: ReportIntakeReceipt = {
  linkId: "link", sessionId: "session", intakeMode: "EXTERNAL_ONE_TIME",
  customerReference: "CUSTOMER-42", recipientLabel: null, recipientEmail: null,
  recipientPhone: null, submitterName: null, submitterEmail: null,
  submitterPhone: null, submittedAtUtc: "2026-12-08T15:51:36.912Z",
  consentAcceptedAtUtc: "2026-12-08T15:50:31.000Z",
  contextReadAtUtc: "2026-12-08T17:57:57.424Z", anonymous: false,
};

async function view(mode: "intake" | "web_upload", received: ReportIntakeReceipt | null = receipt, partCount = 1) {
  const input = layoutVariant({ name: "role and clock boundaries", mode, parts: partCount, ots: partCount === 5 ? "anchored" : "pending" }).input;
  if (partCount === 5) Object.assign(input.evidence, chainColumnsFor(ANCHORED_PROOF));
  input.recordedLocationDisclosed = true;
  if (input.evidence.acquisitionIdentity) {
    input.evidence.acquisitionIdentity.identityLevel = "VERIFIED_EMAIL";
    if (mode === "intake") {
      input.evidence.acquisitionIdentity.actorKind = "INTAKE_CONTRIBUTOR";
      input.evidence.acquisitionIdentity.accountRole = "INTAKE_LINK_ISSUER";
    }
  }
  input.evidence.gps = { lat: "51.44", lng: "7.00", accuracyMeters: "38", locationSource: "INTAKE_LINK_GEOLOCATION" };
  input.evidence.createdAtUtc = "2026-12-08T15:50:43.608Z";
  input.evidence.capturedAtUtc = "2026-12-08T15:50:43.608Z";
  input.evidence.uploadedAtUtc = "2026-12-08T15:51:31.024Z";
  input.evidence.signedAtUtc = "2026-12-08T15:51:34.000Z";
  input.evidence.intakeReceipt = received;
  const vm = await buildReportViewModel(input);
  return { vm, html: renderExecutiveSummarySection(vm) };
}

function row(html: string, label: string): string {
  const start = html.indexOf(`>${label}</div>`);
  expect(start, label).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf('</div>', html.indexOf('class="kv-value"', start)));
}

describe("Intake executive clocks and actor roles", () => {
  it("keeps creation, upload completion, session submission and signing distinct", async () => {
    const { vm, html } = await view("intake");
    expect(row(html, "Record created (server UTC)")).toContain("15:50:43");
    expect(row(html, "Upload completed (server UTC)")).toContain("15:51:31");
    expect(row(html, "Intake submitted (server UTC)")).toContain("15:51:36");
    expect(row(html, "Signed (server UTC)")).toContain("15:51:34");
    expect(html).not.toContain("Server received &amp; signed");
    expect(vm.meta.captureContext).not.toBeNull();
    expect(vm.meta.captureContext!.capturedAtLabel).toContain("15:51:36");
  });

  it("does not substitute record creation when no session submission was recorded", async () => {
    for (const received of [null, { ...receipt, submittedAtUtc: null }]) {
      const { html } = await view("intake", received);
      const actual = row(html, "Intake submitted (server UTC)");
      expect(actual).not.toContain("15:50:43");
      expect(actual).toMatch(/not recorded/i);
    }
  });

  it("names the authenticated requester separately from the unverified contributor", async () => {
    const { html } = await view("intake");
    expect(row(html, "Requester account authentication")).toContain("Authenticated email account");
    expect(row(html, "Contributor identity verification")).toContain("Not independently verified");
    expect(html).not.toContain('>Identity Level</div>');
  });

  it("preserves the existing non-Intake time and identity presentation", async () => {
    const { html } = await view("web_upload", null);
    expect(html).toContain("Server received &amp; signed (UTC)");
    expect(html).toContain('>Identity Level</div>');
    expect(html).not.toContain("Requester account authentication");
    expect(html).not.toContain('>Intake submitted (server UTC)</div>');
  });
});


// The check runner requires a local browser, so these checks must execute.
describe("printed Intake executive facts", () => {
  for (const count of [1, 5, 50]) {
    it(`${count} evidence items: prints distinct times and actors without geometry failures`, async () => {
      if (!resolveBrowserExecutablePath()) throw Error("REPORT_TEST_BROWSER_REQUIRED");
      const { vm } = await view("intake", receipt, count);
      const pdf = await renderPdfFromHtml(renderReportHtml(vm), { launchTimeoutMs: 90000 });
      const text = (await extractPdfTextWithPdfjs(pdf)).replace(/\s+/g, " ");
      expect(text).toContain("15:50:43");
      expect(text).toContain("15:51:31");
      expect(text).toContain("15:51:36");
      expect(text.toLowerCase()).toContain("requester account authentication");
      expect(text.toLowerCase()).toContain("contributor identity verification");
      expect(checkReportGeometry(await readReportGeometry(pdf), { requiredStatements: [] })).toEqual([]);
      if (process.env.REPORT_FACTS_PROOF_DIR) {
        mkdirSync(process.env.REPORT_FACTS_PROOF_DIR, { recursive: true });
        writeFileSync(join(process.env.REPORT_FACTS_PROOF_DIR, `intake-${count}-items.pdf`), pdf);
      }
    }, 180000);
  }
});
