/**
 * THE TECHNICAL APPENDIX GROUPING (2026-12-04).
 *
 * The defect: an intake report printed the Digital Signature at the top of the
 * Timestamp & Anchoring page ("Signature, Timestamp & Anchoring"), under a long
 * four-note multipart card on the page before — the timestamp block did not
 * fit beneath it, so a page carried the signature almost alone. The appendix
 * is now two groups for every channel:
 *
 *   page 1  "Technical Appendix — Identity, Provenance & Fingerprint"
 *           Identity & Provenance → Cryptographic Fingerprint → Digital Signature
 *   page 2  "Technical Appendix — Timestamp & Anchoring"
 *           Trusted Timestamp → Anchoring
 *
 * The signature is stated once. The multipart note is one short statement
 * that points to the verification package for the exact construction.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/capture-location-map.js", () => ({
  renderCaptureLocationMapPreviewDataUrl: vi.fn(async () => null),
  renderCaptureLocationMapPreviewPng: vi.fn(async () => null),
}));

import { buildReportViewModel } from "../src/report-v2/build-view-model.js";
import { MULTIPART_RECORD_NOTE, renderTechnicalAppendixSection } from "../src/report-v2/sections/technical-appendix.js";
import { escapeHtml } from "../src/report-v2/formatters.js";
import { layoutVariant } from "./fixtures/report-layout-variants.js";

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

/** The appendix split into its two page sections, in print order. */
function pagesOf(html: string): string[] {
  return html.split('<section class="report-section').slice(1);
}

async function appendixOf(opts: Parameters<typeof layoutVariant>[0]): Promise<{ html: string; pages: string[] }> {
  const vm = await buildReportViewModel(layoutVariant(opts).input);
  const html = renderTechnicalAppendixSection(vm);
  return { html, pages: pagesOf(html) };
}

const order = (page: string, titles: string[]) => titles.map((t) => page.indexOf(`>${t}<`));

describe("technical appendix grouping", () => {
  for (const variant of [
    { name: "three-part intake record", mode: "intake" as const, parts: 3, ots: "pending" as const },
    { name: "single-file web upload", mode: "web_upload" as const, parts: 1, ots: "anchored" as const },
    { name: "intake · long customer reference · Arabic title", mode: "intake" as const, parts: 3, ots: "unavailable" as const, tsaStamped: false, longValues: true, title: "تقرير الحادث — صور الموقع ١", customerReference: `مرجع-العميل-${"٠١٢٣٤٥٦٧٨٩".repeat(6)}` },
  ]) {
    it(`${variant.name}: identity, fingerprint and signature on page 1; timestamp and anchoring on page 2`, async () => {
      const { html, pages } = await appendixOf(variant);
      expect(pages).toHaveLength(2);
      const [first, second] = pages as [string, string];

      expect(first).toContain("Technical Appendix — Identity, Provenance &amp; Fingerprint");
      expect(second).toContain("Technical Appendix — Timestamp &amp; Anchoring");
      expect(html).not.toContain("Signature, Timestamp");
      expect(html).not.toContain("Fingerprint &amp; Signature");

      const [identity, fingerprint, signature] = order(first, ["Identity &amp; Provenance", "Cryptographic Fingerprint", "Digital Signature"]);
      expect(identity).toBeGreaterThan(-1);
      expect(fingerprint).toBeGreaterThan(identity!);
      expect(signature).toBeGreaterThan(fingerprint!);

      // Stated once, never on the timestamp page.
      expect(count(html, ">Digital Signature<")).toBe(1);
      expect(second).not.toContain("Digital Signature");
      expect(second).not.toContain("technical-appendix-signature-block");
      const [timestamp, anchoring] = order(second, ["Trusted Timestamp", "Anchoring"]);
      expect(timestamp).toBeGreaterThan(-1);
      expect(anchoring).toBeGreaterThan(timestamp!);
    });
  }

  it("a multipart record states the short note once and keeps both digests labelled", async () => {
    const { html, pages } = await appendixOf({ name: "intake", mode: "intake", parts: 3 });
    expect(count(html, escapeHtml(MULTIPART_RECORD_NOTE))).toBe(1);
    expect(pages[0]).toContain("Canonical Package Digest (SHA-256)");
    expect(pages[0]).toContain("Canonical Fingerprint Hash");
    expect(pages[0]).toContain("Canonical Fingerprint Record");
    expect(html).not.toContain("Multipart integrity explanation");
    expect(html).not.toContain("Multipart manifest digest");
  });

  it("a single-file record carries no multipart note and labels its file digest", async () => {
    const { html, pages } = await appendixOf({ name: "single", parts: 1 });
    expect(html).not.toContain(escapeHtml(MULTIPART_RECORD_NOTE));
    expect(pages[0]).toContain("Original File SHA-256");
  });

  it("the intake identity rows keep their order and the customer reference", async () => {
    const { pages } = await appendixOf({ name: "intake", mode: "intake", parts: 3, customerReference: "CR-ORDER-42" });
    const labels = [
      "Submitted By",
      "Contributor Identity",
      "Link Creator User Ref",
      "Capture Method",
      "Requester Identity",
      "Customer Reference (organization-supplied)",
      "Organization / Workspace",
      "Organization Status",
    ];
    const at = labels.map((l) => pages[0]!.indexOf(escapeHtml(l)));
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(pages[0]).toContain("CR-ORDER-42");
  });
});
