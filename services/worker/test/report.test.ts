import { OTS_CHAIN_VERIFIED_BOUNDARY, VERIFICATION_LIMITATION } from "@proovra/shared";
import { describe, expect, it } from "vitest";
// LEGACY-003: the report-v2 barrel was removed — production
// (src/processor.ts) imports the concrete modules directly, so these tests
// now exercise the same paths production does.
import { buildReportViewModel } from "../src/report-v2/build-view-model.js";
import { renderReportHtml } from "../src/report-v2/render-html.js";
import { MULTIPART_RECORD_NOTE } from "../src/report-v2/sections/technical-appendix.js";
import { escapeHtml } from "../src/report-v2/formatters.js";
import type { ReportV2Input } from "../src/report-v2/types.js";
import { REAL, upgradedProof } from "../../../packages/shared/tests/helpers/ots-fixtures.mjs";
import { chainColumnsFor } from "./fixtures/ots-chain-fixtures.js";
import {
  PROOVRA_FORBIDDEN_SURFACE_PATTERNS,
  PROOVRA_MULTIPART_LEGAL_BOUNDARY_NOTE,
  PROOVRA_MULTIPART_REVIEWER_EXPLANATION,
} from "@proovra/shared-evidence-presentation";

const FULL_HASH_A =
  "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const FULL_HASH_B =
  "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const FULL_HASH_C =
  "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

function expectInOrder(text: string, tokens: string[]) {
  let lastIndex = -1;
  for (const token of tokens) {
    const next = text.indexOf(token, lastIndex + 1);
    expect(next).toBeGreaterThan(lastIndex);
    lastIndex = next;
  }
}

function buildInput(overrides?: Partial<ReportV2Input>): ReportV2Input {
  return {
    evidence: {
      tsaProvider: null,
      tsaUrl: null,
      tsaSerialNumber: null,
      tsaGenTimeUtc: null,
      tsaTokenBase64: null,
      tsaMessageImprint: null,
      tsaHashAlgorithm: null,
      tsaStatus: null,
      tsaFailureReason: null,
      id: "evidence-1",
      title: "Evidence Title",
      status: "SIGNED",
      verificationStatus: "RECORDED_INTEGRITY_VERIFIED",
      capturedAtUtc: "2026-01-01T00:00:00.000Z",
      uploadedAtUtc: "2026-01-01T00:01:00.000Z",
      signedAtUtc: "2026-01-01T00:02:00.000Z",
      reportGeneratedAtUtc: "2026-01-01T00:03:00.000Z",
      mimeType: "text/plain",
      sizeBytes: "12",
      durationSec: null,
      storageBucket: "test-bucket",
      storageKey: "evidence/evidence-1/original",
      publicUrl: null,
      gps: { lat: null, lng: null, accuracyMeters: null },
      fileSha256: FULL_HASH_A,
      fingerprintCanonicalJson: "{\"a\":1}",
      fingerprintHash: FULL_HASH_B,
      signatureBase64: "sig",
      signingKeyId: "proovra_ed25519",
      signingKeyVersion: 1,
      publicKeyPem:
        "-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----\n",
      contentSummary: {
        structure: "single",
        itemCount: 1,
        previewableItemCount: 1,
        downloadableItemCount: 1,
        imageCount: 0,
        videoCount: 0,
        audioCount: 0,
        pdfCount: 0,
        textCount: 1,
        otherCount: 0,
        primaryKind: "text",
        primaryMimeType: "text/plain",
        totalSizeBytes: "12",
        totalSizeDisplay: "12 B",
      },
      contentItems: [
        {
          id: "evidence-1",
          index: 0,
          label: "Primary evidence",
          originalFileName: "evidence.txt",
          mimeType: "text/plain",
          kind: "text",
          sizeBytes: "12",
          durationMs: null,
          sha256: FULL_HASH_A,
          isPrimary: true,
          previewable: true,
          downloadable: true,
          viewUrl: "https://example.com/evidence.txt",
          displaySizeLabel: "12 B",
          previewRole: "primary_preview",
          embedPreference: "text_excerpt",
          artifactRole: "primary_evidence",
          originalPreservationNote: "Original preserved.",
          reviewerRepresentationLabel: "Rendered excerpt",
          reviewerRepresentationNote: "Reviewer-facing excerpt only.",
          verificationMaterialsNote: "See technical appendix.",
          previewTextExcerpt: "hello world",
          previewCaption: "Text excerpt",
          previewDataUrl: null,
        },
      ],
      primaryContentItem: {
        id: "evidence-1",
        index: 0,
        label: "Primary evidence",
        originalFileName: "evidence.txt",
        mimeType: "text/plain",
        kind: "text",
        sizeBytes: "12",
        durationMs: null,
        sha256: FULL_HASH_A,
        isPrimary: true,
        previewable: true,
        downloadable: true,
        viewUrl: "https://example.com/evidence.txt",
        displaySizeLabel: "12 B",
        previewRole: "primary_preview",
        embedPreference: "text_excerpt",
        artifactRole: "primary_evidence",
        originalPreservationNote: "Original preserved.",
        reviewerRepresentationLabel: "Rendered excerpt",
        reviewerRepresentationNote: "Reviewer-facing excerpt only.",
        verificationMaterialsNote: "See technical appendix.",
        previewTextExcerpt: "hello world",
        previewCaption: "Text excerpt",
        previewDataUrl: null,
      },
      defaultPreviewItemId: "evidence-1",
      previewPolicy: {
        contentVisible: true,
        previewEnabled: true,
        downloadableFromVerify: true,
        rationale: "Preview enabled.",
        privacyNotice: "Preview is reviewer-facing only.",
      },
      reviewGuidance: {
        reviewerWorkflow: ["Review content", "Review integrity"],
        contentReviewNote: "Review content.",
        legalAssessmentNote: "Assess legal context separately.",
        integrityAssessmentNote: "Integrity verified.",
        multipartReviewNote: "Single-item record.",
      },
      limitations: {
        short: "Integrity only.",
        detailed: "Does not prove factual truth or admissibility.",
      },
      contentAccessPolicy: {
        mode: "full_access",
        allowContentView: true,
        allowDownload: true,
      },
      embeddedPreviewsSnapshot: [
        {
          id: "evidence-1",
          previewTextExcerpt: "hello world",
          previewCaption: "Text excerpt",
        },
      ],
    },
    custodyEvents: [
      {
        sequence: 1,
        atUtc: "2026-01-01T00:00:00.000Z",
        eventType: "EVIDENCE_CREATED",
        payloadSummary: "{\"type\":\"PHOTO\"}",
      },
    ],
    version: 1,
    generatedAtUtc: "2026-01-01T00:03:00.000Z",
    buildInfo: "build-123",
    ...overrides,
  };
}

describe("report v2 pipeline", () => {
  it("builds a view model with inventory and certification-aware sections", async () => {
    const vm = await buildReportViewModel(buildInput());

    expect(vm.title).toBe("Evidence Title");
    expect(vm.structureLabel).toBe("Single evidence item");
    expect(vm.inventoryRows).toHaveLength(1);
    expect(vm.contentItems[0]?.previewTextExcerpt).toBe("hello world");
    expect(vm.certifications.hasAny).toBe(false);
    expect(vm.forensicRows).toHaveLength(1);
    expect(vm.presentationMode).toBe("simple");
    // Phase 31.7 — bucket-layer model: primaryPreviewItems is always [],
    // supportingPreviewItems carries every item with a renderable
    // preview (role distinction lives in gallery rendering, not the
    // bucket layer). The default single-item input has one previewable
    // text item, so supportingPreviewItems is length 1.
    expect(vm.presentation.buckets.primaryPreviewItems).toHaveLength(0);
    expect(vm.presentation.buckets.supportingPreviewItems).toHaveLength(1);
  });

  it("renders the v2 HTML report sections in the intended order", async () => {
    const vm = await buildReportViewModel(buildInput());
    const html = renderReportHtml(vm);
    const coverStart = html.indexOf('<section class="report-cover');
    const coverEnd = html.indexOf("</section>", coverStart);
    const coverHtml =
      coverStart >= 0 && coverEnd > coverStart
        ? html.slice(coverStart, coverEnd)
        : html;

    expect(html).toContain("Evidence Title");
    // Phase D Blocker 4 — assert the truthful intent of this test against
    // the current legally-safer report structure. Section titles were
    // tightened during the Phase A/B/C wording sweep:
    //   "Integrity Proof" → "Integrity Control Checklist"
    //   "Legal Interpretation & Review Use" → "Legal Interpretation & Report Boundary"
    //   "Evidence Presentation" → broken into "Primary Evidence" / "Supporting Evidence Gallery"
    //   "Storage, Timestamping & Publication" → folded into the Technical Appendix
    // The intent — that each forensic section exists in the correct order
    // — is what this test protects.
    expect(html).toContain("Executive Summary");
    expect(html).toContain("executive-conclusion-card");
    // Redundant presentation removed (PDF cleanup): the Integrity Control
    // Checklist page, the "What this report confirms" card, and the
    // "Decision basis" card no longer render. Their underlying data remains
    // in Trust Signal Analysis, the Technical Appendix, and Chain of Custody.
    expect(html).not.toContain("Integrity Control Checklist");
    expect(html).not.toContain("What this report confirms");
    expect(html).not.toContain("Decision basis");
    // Kept surfaces that carry the same information.
    expect(html).toContain("Trust Signal Analysis");
    // (2026-10-12) The separate "Important boundary" box repeated the
    // executive conclusion's limitation and reviewer action; the conclusion
    // carries both, once.
    expect(html).not.toContain("Important boundary");
    expect(html).toContain(VERIFICATION_LIMITATION);
    expect(html).toContain("Chain of Custody");
    // (2026-10-14) The review index no longer carries a Report boundary block.
    expect(html).not.toContain("data-report-boundary");
    expect(html).toContain("Technical Appendix");
    // The cover advises the reader about the report's scope once: the
    // canonical limitation closing its verification summary (2026-10-12).
    expect(coverHtml).toContain(VERIFICATION_LIMITATION);
    expect(coverHtml).not.toContain("court acceptance");
    expect(coverHtml).not.toContain("examiner-grade forensic acquisition");
    expect(html).not.toContain("Evidence Manifest");
    expect(html).not.toContain("Evidence Package Structure");
    // Defensive: no overclaim wording survived the sweep.
    expect(html).not.toContain("guarantees admissibility");
    expect(html).not.toContain("proves authorship");

    expectInOrder(html, [
      "Executive Summary",
      "executive-conclusion-card",
      "Trust Signal Analysis",
      "Technical Review Index",
      "Chain of Custody",
      "Technical Appendix",
    ]);
  });

  it("txid-only anchor metadata is never anchoring; the proof decides (2026-10-13)", async () => {
    const input = buildInput({
      evidence: {
        ...buildInput().evidence,
        anchorTransactionId:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        anchorAnchoredAtUtc: null,
        otsStatus: "ANCHORED",
        otsAnchoredAtUtc: "2026-09-20T10:00:00.000Z",
        // The stored proof carries no Bitcoin attestation.
        otsProofBase64: REAL.boundProofBase64,
        otsHash: REAL.boundFingerprintHash,
        fingerprintHash: REAL.boundFingerprintHash,
      },
    });

    const vm = await buildReportViewModel(input);
    expect(vm.canonicalMaterials.otsState.state).toBe("PENDING");
    expect(vm.anchorSummary?.transactionId ?? null).toBeNull();
    const html = renderReportHtml(vm);
    expect(html).not.toContain("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    // 2026-10-15 wording: the pending sentence.
    expect(html).toContain("Submitted to OpenTimestamps calendars; no Bitcoin attestation yet.");
    expect(html).not.toContain("OpenTimestamps proof anchored in Bitcoin");
    expect(html).not.toContain("The proof names Bitcoin block");
    expect(html).not.toMatch(/OTS Anchored At|Anchor Anchored At|Attestation recorded|independently verified against/i);
  });

  // 2026-10-15: an upgraded proof NAMES a block; unchecked against the chain it
  // is "Attestation recorded" with the not-checked sentence — never "anchored"
  // or verified. The positive counterpart (CHAIN_VERIFIED) follows.
  it("an upgraded proof renders Bitcoin anchoring — Attestation recorded with its derived txid and the boundary once", async () => {
    const up = upgradedProof();
    const vm = await buildReportViewModel(
      buildInput({
        evidence: {
          ...buildInput().evidence,
          otsStatus: "ANCHORED",
          otsAnchoredAtUtc: "2026-10-13T08:00:00.000Z",
          otsProofBase64: up.base64,
          otsHash: REAL.boundFingerprintHash,
          fingerprintHash: REAL.boundFingerprintHash,
        },
      }),
    );
    expect(vm.canonicalMaterials.otsState.state).toBe("ANCHORED");
    const html = renderReportHtml(vm);
    expect(vm.canonicalMaterials.otsState.verification).toBe("ATTESTATION_RECORDED");
    expect(html).toContain(`The proof names Bitcoin block ${up.blockHeight}; PROOVRA has not checked it against the Bitcoin main chain.`);
    expect(html).toContain("Bitcoin attestation recorded");
    expect(html).toContain(up.txid!);
    expect(html.split("The stored OpenTimestamps proof names a Bitcoin block for the recorded evidence digest.").length - 1).toBe(1);
    expect(html).not.toContain("OpenTimestamps proof anchored in Bitcoin");
    expect(html).not.toContain("Verified by PROOVRA against Bitcoin");
  });

  it("an upgraded proof independently verified against the Bitcoin main chain renders Verified by PROOVRA against Bitcoin, consistently, with no retired verification callout", async () => {
    const up = upgradedProof();
    const vm = await buildReportViewModel(
      buildInput({
        evidence: {
          ...buildInput().evidence,
          otsStatus: "ANCHORED",
          otsAnchoredAtUtc: "2026-10-13T08:00:00.000Z",
          otsProofBase64: up.base64,
          otsHash: REAL.boundFingerprintHash,
          fingerprintHash: REAL.boundFingerprintHash,
          ...chainColumnsFor(up),
        },
      }),
    );
    expect(vm.canonicalMaterials.otsState.state).toBe("ANCHORED");
    expect(vm.canonicalMaterials.otsState.verification).toBe("CHAIN_VERIFIED");
    const html = renderReportHtml(vm);
    expect(html).toContain("Verified against the Bitcoin main chain by PROOVRA");
    expect(html).toContain(`Merkle root matches Bitcoin block ${up.blockHeight}`);
    // (2026-11-12) The "What the Bitcoin verification establishes" callout is retired: neither its
    // heading nor its paragraph prints, and the live surfaces' longer sentence never did.
    expect(html).not.toContain("What the Bitcoin verification establishes");
    expect(html).not.toContain("What the Bitcoin attestation establishes");
    expect(html).not.toContain(escapeHtml("PROOVRA checked the proof's commitment against the named block's merkle root"));
    expect(html).not.toContain("Reviewers can repeat the check using their own node");
    expect(html).not.toContain(escapeHtml(OTS_CHAIN_VERIFIED_BOUNDARY));
    expect(html).not.toContain("Anchoring material handling");
    // One report, one statement: never also "not checked".
    expect(html).not.toContain("PROOVRA has not checked it against the Bitcoin main chain");
    expect(html).not.toContain("Not independently checked against Bitcoin");
  });

  it("keeps full hashes and supporting previewable evidence visually represented", async () => {
    const vm = await buildReportViewModel(
      buildInput({
        evidence: {
          ...buildInput().evidence,
          sizeBytes: "4096",
          fingerprintHash: FULL_HASH_B,
          contentSummary: {
            ...buildInput().evidence.contentSummary!,
            structure: "multipart",
            itemCount: 3,
            previewableItemCount: 3,
            downloadableItemCount: 3,
            imageCount: 1,
            pdfCount: 1,
            textCount: 1,
            totalSizeBytes: "4096",
            totalSizeDisplay: "4 KB",
          },
          contentItems: [
            {
              ...buildInput().evidence.contentItems![0]!,
              kind: "image",
              originalFileName: "lead-photo.jpg",
              mimeType: "image/jpeg",
              previewDataUrl: TINY_PNG_DATA_URL,
              previewTextExcerpt: null,
              displaySizeLabel: "2 KB",
              sha256: FULL_HASH_A,
            },
            {
              ...buildInput().evidence.contentItems![0]!,
              id: "evidence-2",
              index: 1,
              label: "Supporting pdf",
              originalFileName: "supporting.pdf",
              mimeType: "application/pdf",
              kind: "pdf",
              previewDataUrl: TINY_PNG_DATA_URL,
              previewTextExcerpt: null,
              displaySizeLabel: "1 KB",
              sha256: FULL_HASH_B,
              isPrimary: false,
              artifactRole: "supporting_evidence",
            },
            {
              ...buildInput().evidence.contentItems![0]!,
              id: "evidence-3",
              index: 2,
              label: "Supporting note",
              originalFileName: "note.txt",
              mimeType: "text/plain",
              kind: "text",
              previewDataUrl: null,
              previewTextExcerpt: "secondary excerpt",
              displaySizeLabel: "1 KB",
              sha256: FULL_HASH_C,
              isPrimary: false,
              artifactRole: "supporting_evidence",
            },
          ],
          primaryContentItem: {
            ...buildInput().evidence.primaryContentItem!,
            kind: "image",
            originalFileName: "lead-photo.jpg",
            mimeType: "image/jpeg",
            previewDataUrl: TINY_PNG_DATA_URL,
            previewTextExcerpt: null,
            displaySizeLabel: "2 KB",
            sha256: FULL_HASH_A,
          },
          embeddedPreviewsSnapshot: [
            {
              id: "evidence-2",
              previewDataUrl: TINY_PNG_DATA_URL,
            },
            {
              id: "evidence-3",
              previewTextExcerpt: "secondary excerpt",
            },
          ],
        },
      })
    );

    const html = renderReportHtml(vm);

    // Phase D Blocker 4 — assert the truthful intent of this test:
    // supporting previewable evidence MUST still be visually represented in
    // the rendered HTML. The heading wording was tightened from the
    // legacy "Supporting preview items" string to the more precise
    // "Supporting Evidence Gallery" / "Supporting evidence gallery"
    // (the legally cautious "Supporting previews are reviewer-facing
    // representations only..." callout body lives inline). The structural
    // requirement — that the supporting items render — is what this test
    // protects, not the exact pre-Phase-A heading text.
    // Phase 31.7 — bucket layer is role-agnostic: every item with a
    // renderable preview lands in supportingPreviewItems regardless of
    // artifactRole. Here the lead photo + 2 supporting items all have
    // preview content → length 3.
    expect(vm.presentation.buckets.supportingPreviewItems).toHaveLength(3);
    // Phase 31.7 — heading copy tightened from
    // "Supporting Evidence Gallery" → "Evidence Gallery" (role
    // distinction now lives in callout text + per-item badges, not
    // the section heading).
    expect(html).toContain("Evidence Gallery");
    // (2026-10-14) The review index's "Report boundary" block is removed;
    // the cover's one-line limitation is the report's only boundary.
    expect(html).not.toContain("What it does not establish");
    expect(html).not.toContain("Embedded previews are reviewer aids");
    expect(html).toContain("supporting.pdf");
    expect(html).toContain("note.txt");
    expect(html).toContain(FULL_HASH_A);
    expect(html).toContain(FULL_HASH_B);
    expect(html).toContain(FULL_HASH_C);
    expect(html).not.toContain(`${FULL_HASH_A.slice(0, 8)}…`);
    expect(html).not.toContain(`${FULL_HASH_B.slice(0, 8)}...`);
    // Phase D Blocker 4 — also assert the report does not overclaim.
    // These should NEVER appear in a generated report.
    expect(html).not.toContain("guarantees admissibility");
    expect(html).not.toContain("proves authorship");
    expect(html).not.toContain("Strongly verified");
    expect(html).not.toContain("Strong recorded integrity");
    // 2026-12-04 — one concise multipart note, stated once; the exact digest
    // construction lives in the verification package, not in the PDF.
    expect(html).toContain(escapeHtml(MULTIPART_RECORD_NOTE));
    expect(html.split(escapeHtml(MULTIPART_RECORD_NOTE)).length - 1).toBe(1);
    expect(html).not.toContain(PROOVRA_MULTIPART_REVIEWER_EXPLANATION);
    expect(html).not.toContain(PROOVRA_MULTIPART_LEGAL_BOUNDARY_NOTE);
    for (const pattern of PROOVRA_FORBIDDEN_SURFACE_PATTERNS) {
      expect(html).not.toMatch(pattern);
    }
  });

  it("honors explicit primary/supporting roles instead of collapsing to a single inferred lead item", async () => {
    const vm = await buildReportViewModel(
      buildInput({
        evidence: {
          ...buildInput().evidence,
          contentSummary: {
            ...buildInput().evidence.contentSummary!,
            structure: "multipart",
            itemCount: 4,
            previewableItemCount: 4,
            downloadableItemCount: 4,
            imageCount: 2,
            pdfCount: 1,
            textCount: 1,
            totalSizeBytes: "8192",
            totalSizeDisplay: "8 KB",
          },
          contentItems: [
            {
              ...buildInput().evidence.contentItems![0]!,
              id: "primary-1",
              index: 0,
              label: "Primary contract",
              originalFileName: "contract.pdf",
              mimeType: "application/pdf",
              kind: "pdf",
              previewDataUrl: TINY_PNG_DATA_URL,
              previewTextExcerpt: null,
              artifactRole: "primary_evidence",
              artifactRoleSource: "private_role",
              checklistStepId: "primary_media",
              checklistStepLabel: "Primary evidence",
            },
            {
              ...buildInput().evidence.contentItems![0]!,
              id: "primary-2",
              index: 1,
              label: "Primary photo",
              originalFileName: "photo.jpg",
              mimeType: "image/jpeg",
              kind: "image",
              previewDataUrl: TINY_PNG_DATA_URL,
              previewTextExcerpt: null,
              artifactRole: "primary_evidence",
              artifactRoleSource: "checklist_step",
              checklistStepId: "primary_media",
              checklistStepLabel: "Primary evidence",
            },
            {
              ...buildInput().evidence.contentItems![0]!,
              id: "supporting-1",
              index: 2,
              label: "Supporting note",
              originalFileName: "note.txt",
              kind: "text",
              mimeType: "text/plain",
              previewDataUrl: null,
              previewTextExcerpt: "supporting note",
              isPrimary: false,
              artifactRole: "supporting_evidence",
              artifactRoleSource: "private_role",
              checklistStepId: "supporting_context",
              checklistStepLabel: "Supporting context",
            },
            {
              ...buildInput().evidence.contentItems![0]!,
              id: "supporting-2",
              index: 3,
              label: "Supporting receipt",
              originalFileName: "receipt.pdf",
              kind: "pdf",
              mimeType: "application/pdf",
              previewDataUrl: TINY_PNG_DATA_URL,
              previewTextExcerpt: null,
              isPrimary: false,
              artifactRole: "supporting_evidence",
              artifactRoleSource: "checklist_step",
              checklistStepId: "supporting_context",
              checklistStepLabel: "Supporting context",
            },
          ],
          primaryContentItem: {
            ...buildInput().evidence.primaryContentItem!,
            id: "primary-1",
            label: "Primary contract",
            originalFileName: "contract.pdf",
            kind: "pdf",
            mimeType: "application/pdf",
            previewDataUrl: TINY_PNG_DATA_URL,
            previewTextExcerpt: null,
            artifactRole: "primary_evidence",
            artifactRoleSource: "private_role",
            checklistStepId: "primary_media",
            checklistStepLabel: "Primary evidence",
          },
          embeddedPreviewsSnapshot: [
            { id: "primary-1", previewDataUrl: TINY_PNG_DATA_URL },
            { id: "primary-2", previewDataUrl: TINY_PNG_DATA_URL },
            { id: "supporting-1", previewTextExcerpt: "supporting note" },
            { id: "supporting-2", previewDataUrl: TINY_PNG_DATA_URL },
          ],
        },
      })
    );

    const html = renderReportHtml(vm);

    // Phase 31.7 — bucket layer flattens role distinctions: all 4
    // previewable items live in supportingPreviewItems. The view model
    // still tracks the role for downstream rendering — verified by the
    // "Primary Evidence Set" executive row assertion below. The
    // primaryPreviewItems bucket is always [] in the current model.
    expect(vm.presentation.buckets.primaryPreviewItems).toHaveLength(0);
    expect(vm.presentation.buckets.supportingPreviewItems).toHaveLength(4);
    expect(
      vm.presentation.buckets.supportingPreviewItems.filter(
        (item) => item.asset.artifactRole === "primary_evidence",
      ),
    ).toHaveLength(2);
    expect(
      vm.presentation.buckets.supportingPreviewItems.filter(
        (item) => item.asset.artifactRole === "supporting_evidence",
      ),
    ).toHaveLength(2);
    expect(vm.executiveRows.some((row) => row.label === "Primary Evidence Set")).toBe(true);
    expect(html).toContain("Primary Evidence Set");
    expect(html).toContain("contract.pdf");
    expect(html).toContain("photo.jpg");
    // Phase 31.7 — heading copy tightened from
    // "Supporting Evidence Gallery" → "Evidence Gallery" (role
    // distinction now lives in callout text + per-item badges, not
    // the section heading).
    expect(html).toContain("Evidence Gallery");
    expect(html).toContain("note.txt");
    expect(html).toContain("receipt.pdf");
  });

  it("keeps the cover boundary note compact — the report's only boundary block (2026-10-14)", async () => {
    const vm = await buildReportViewModel(
      buildInput({
        evidence: {
          ...buildInput().evidence,
          id: "9732eb48-15ba-4727-bf70-8f25ecfea76d-with-a-long-suffix-for-layout",
          contentSummary: {
            ...buildInput().evidence.contentSummary!,
            structure: "multipart",
            itemCount: 15,
            previewableItemCount: 5,
            downloadableItemCount: 15,
            imageCount: 4,
            videoCount: 3,
            audioCount: 2,
            pdfCount: 3,
            textCount: 2,
            otherCount: 1,
            totalSizeBytes: "49240000",
            totalSizeDisplay: "49.24 MB",
          },
          contentItems: Array.from({ length: 15 }, (_, index) => ({
            ...buildInput().evidence.contentItems![0]!,
            id: `item-${index + 1}`,
            index,
            isPrimary: index === 0,
            artifactRole: index === 0 ? "primary_evidence" : "supporting_evidence",
            originalFileName:
              index === 0
                ? "lead-item-with-a-very-long-filename-that-should-still-fit-cleanly-on-page-one-and-not-push-the-footer.pdf"
                : `supporting-item-${index + 1}.txt`,
            label:
              index === 0
                ? "Lead item with an intentionally long reviewer-facing filename"
                : `Supporting item ${index + 1}`,
            kind: index === 0 ? "pdf" : "text",
            mimeType: index === 0 ? "application/pdf" : "text/plain",
            displaySizeLabel: index === 0 ? "12 MB" : "1 KB",
            previewTextExcerpt: index === 0 ? null : `supporting excerpt ${index + 1}`,
            previewDataUrl: index === 0 ? TINY_PNG_DATA_URL : null,
            sha256: FULL_HASH_A,
          })),
          primaryContentItem: {
            ...buildInput().evidence.primaryContentItem!,
            kind: "pdf",
            mimeType: "application/pdf",
            originalFileName:
              "lead-item-with-a-very-long-filename-that-should-still-fit-cleanly-on-page-one-and-not-push-the-footer.pdf",
            label: "Lead item with an intentionally long reviewer-facing filename",
            displaySizeLabel: "12 MB",
            previewDataUrl: TINY_PNG_DATA_URL,
            previewTextExcerpt: null,
            sha256: FULL_HASH_A,
          },
        },
      })
    );
    const html = renderReportHtml(vm);
    const coverStart = html.indexOf('<section class="report-cover');
    const coverEnd = html.indexOf("</section>", coverStart);
    const coverHtml =
      coverStart >= 0 && coverEnd > coverStart
        ? html.slice(coverStart, coverEnd)
        : html;

    // The cover advises the reader about the report's scope ONCE: the
    // canonical limitation closes its verification summary (2026-10-12). The
    // second boundary paragraph beside it said the same thing again; the
    // panel now points to where every signal can be checked.
    // (2026-10-13) Its one-line report boundary, as in the original report.
    expect(coverHtml).toContain(VERIFICATION_LIMITATION);
    expect(coverHtml.split(VERIFICATION_LIMITATION).length - 1).toBe(1);
    expect(coverHtml).toContain("Report boundary.");
    expect(coverHtml).not.toContain("court acceptance");
    expect(coverHtml).not.toContain("examiner-grade forensic acquisition");
    expect(html).not.toContain("What it does not establish");
  });
});
