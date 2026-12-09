/**
 * Lane T — report truth (rendered HTML, the production builders).
 *
 *   UC-OUT-001  a record that was private at issuance gets no printed
 *               verification link / QR code; the cover says it is not
 *               published and that the owner can create a link.
 */
import { describe, expect, it } from "vitest";

import { buildReportViewModel } from "../src/report-v2/build-view-model.js";
import { renderReportHtml } from "../src/report-v2/render-html.js";
import { reportInputFixture } from "./fixtures/report-v2-input.js";

describe("CANONICAL VERIFICATION — the report prints the permanent page, or says why it cannot", () => {
  const CANONICAL_URL = "https://app.proovra.com/verify/pvr_" + "c".repeat(27);

  it("withdrawn at issuance: no link, no QR, an explicit withdrawal statement", async () => {
    const vm = await buildReportViewModel(
      reportInputFixture({ verifyUrl: CANONICAL_URL, publicVerificationPublished: false }),
    );
    expect(vm.qr.publicDataUrl).toBeNull();
    const html = renderReportHtml(vm);
    expect(html).toContain('data-public-verification="withdrawn"');
    expect(html).toContain("Verification page withdrawn");
    expect(html).not.toContain("pvr_" + "c".repeat(27));
    expect(html).not.toContain("Scan to open this record\u2019s verification page. No login required.");
  });

  it("every other report prints the canonical link and its QR — no publication involved", async () => {
    const vm = await buildReportViewModel(
      reportInputFixture({ verifyUrl: CANONICAL_URL, publicVerificationPublished: true }),
    );
    expect(vm.qr.publicDataUrl).toMatch(/^data:image/);
    const html = renderReportHtml(vm);
    expect(html).toContain("pvr_" + "c".repeat(27));
    expect(html).toContain("Scan to open this record\u2019s verification page. No login required.");
    expect(html).toContain('class="cover-verify-url"');
  });
});

import { EVIDENCE_ACQUISITION_MODES, resolveEvidenceAcquisition } from "@proovra/shared";
import { buildEvidenceAcquisitionContext, captureMethodDisplayLabel } from "@proovra/shared-runtime/technical-metadata";
import { buildCaseMetadata } from "../src/verification-package.js";

describe("UC-PROV-002 — the capture method names every recorded acquisition mode", () => {
  it("no recorded mode reads 'Not recorded'; only a legacy record does", () => {
    for (const mode of EVIDENCE_ACQUISITION_MODES) {
      expect(captureMethodDisplayLabel({ acquisitionMode: mode }), mode).not.toBe("Not recorded");
      if (mode !== "SECURE_INTAKE_LINK") {
        const ctx = buildEvidenceAcquisitionContext({ acquisitionMode: mode } as never);
        expect(ctx, mode).not.toBeNull();
        expect(ctx!.method, mode).not.toBe("Not recorded");
      }
    }
    expect(captureMethodDisplayLabel({ acquisitionMode: null })).toBe("Not recorded");
  });

  it("package case-metadata names a direct capture the way acquisition.json does", () => {
    const meta = buildCaseMetadata({ acquisitionMode: "DIRECT_SCREEN_CAPTURE_ANDROID_CONTINUOUS", isIntake: false } as never, "ev-1");
    const text = JSON.stringify(meta);
    expect(text).not.toContain('"Not recorded"');
    expect(text).toContain("Android screen recording");
    expect(resolveEvidenceAcquisition({ acquisitionMode: "DIRECT_SCREEN_CAPTURE_ANDROID_CONTINUOUS" }).label).toContain("Android screen recording");
  });
});

describe("UC-PROV-006 — an intake contributor is never 'Verified' from the link creator's identity", () => {
  it("intake + VERIFIED_EMAIL owner snapshot -> 'Not independently verified'", () => {
    const ctx = buildEvidenceAcquisitionContext({
      acquisitionMode: "SECURE_INTAKE_LINK",
      intakeLinkId: "link-1",
      intakeMode: "AUTHENTICATED_ORGANIZATION",
      identityLevel: "VERIFIED_EMAIL",
    } as never);
    expect(ctx!.identityVerification).toBe("Not independently verified");
    expect(ctx!.submissionType).not.toBe("Organization User");
  });
});

describe("UC-PROV-001 — the report never labels a server time as the capture time", () => {
  it("exec grid: 'Server received & signed', and 'Capture time not available' with no client-declared time", async () => {
    const html = renderReportHtml(await buildReportViewModel(reportInputFixture()));
    expect(html).not.toContain("Captured &amp; Signed");
    expect(html).toContain("Server received &amp; signed (UTC)");
    expect(html).toContain("Capture time not available");
  });

  it("a device-declared time is shown as client-declared, not proven", async () => {
    const input = reportInputFixture();
    const html = renderReportHtml(
      await buildReportViewModel({ ...input, evidence: { ...input.evidence, deviceTimeIso: "2025-12-31T23:59:00.000Z" } }),
    );
    expect(html).toMatch(/Device-declared capture time, not proven/);
  });
});

describe("UC-PROV-003 — the report states the capture client's reported facts, labelled as such", () => {
  it("a PARTIAL web capture with a mutated page and limitations says so", async () => {
    const input = reportInputFixture();
    const html = renderReportHtml(
      await buildReportViewModel({
        ...input,
        evidence: { ...input.evidence, acquisitionMode: "DIRECT_WEB_CAPTURE_EXTENSION" } as never,
        captureManifest: {
          schema: "PROOVRA_CAPTURE_MANIFEST_FACTS_V1",
          kind: "WEB",
          reportedBy: "CAPTURE_CLIENT",
          manifestSchemaVersion: "1",
          manifestSha256: "e".repeat(64),
          manifestPartIndex: 1,
          clientCaptureWindow: { startedAtUtc: "2026-09-30T10:00:00.000Z", endedAtUtc: "2026-09-30T10:00:05.000Z" },
          completeness: "PARTIAL",
          reportedComplete: false,
          limitations: ["PAGE_MUTATED_DURING_CAPTURE", "CROSS_ORIGIN_IFRAME_NOT_CAPTURED"],
          client: { kind: "BROWSER_EXTENSION", appVersion: "1.2.3", platform: "win", osVersion: null, model: null, browserName: "Chrome", browserVersion: "140" },
          web: { domain: "example.com", sourceUrlPrivate: "https://example.com/post/1", titlePrivate: "A post", captureMode: "VISIBLE", pageMutatedDuringCapture: true },
          screen: null,
        },
      }),
    );
    expect(html).toContain('data-capture-manifest="partial"');
    expect(html).toContain("Reported by the capture client");
    expect(html).toContain("https://example.com/post/1");
    expect(html).toContain("Page changed during capture");
    expect(html).toContain("Cross origin iframe not captured");
  });
});

describe("AUD-017 — the report states a continuous capture's completeness as client-reported, delivered of recorded", () => {
  it("prints the shared segment line and the boundary note; never 'Reported complete' alone", async () => {
    const input = reportInputFixture();
    const html = renderReportHtml(
      await buildReportViewModel({
        ...input,
        evidence: { ...input.evidence, acquisitionMode: "DIRECT_SCREEN_CAPTURE_ANDROID_CONTINUOUS" } as never,
        captureManifest: {
          schema: "PROOVRA_CAPTURE_MANIFEST_FACTS_V1",
          kind: "SCREEN_CONTINUOUS",
          reportedBy: "CAPTURE_CLIENT",
          manifestSchemaVersion: "PROOVRA_SCREEN_CAPTURE_CONTINUOUS_MANIFEST_V2",
          manifestSha256: "e".repeat(64),
          manifestPartIndex: 2,
          clientCaptureWindow: { startedAtUtc: "2026-10-01T10:00:00.000Z", endedAtUtc: "2026-10-01T10:00:12.000Z" },
          completeness: "COMPLETE_SESSION",
          reportedComplete: true,
          limitations: [],
          client: { kind: "MOBILE_APP", appVersion: "1.0.0", platform: "android", osVersion: "14", model: "Pixel 7", browserName: null, browserVersion: null },
          web: null,
          screen: { endReason: "USER_STOPPED", artifactCount: 2, recordedSegmentCount: 2, totalDurationMs: 12000, declaredRecordedThroughMax: null },
        },
      }),
    );
    expect(html).toContain("Completeness (client-reported):");
    expect(html).toContain("Segments delivered 2 of 2 recorded (client-reported)");
    expect(html).toContain("data-capture-completeness-note");
    expect(html).toContain("cannot verify segments the client never declared");
  });
});

describe("issuance facts remain available without repeating the verification paragraph", () => {
  it("preserves matched-byte facts in the view model and omits the duplicate PDF block", async () => {
    const certifiedOriginal = {
      recordedSha256: "a".repeat(64), objectVersionIds: ["v-777"], rereadAtUtc: "2026-10-01T09:00:00.000Z",
    };
    const vm = await buildReportViewModel(reportInputFixture({ certifiedOriginal }));
    expect(vm.certifiedOriginal).toEqual(certifiedOriginal);
    const html = renderReportHtml(vm);
    expect(html).not.toContain("data-certified-original");
    expect(html).not.toContain("Stored Original Verification");
    expect(html).not.toContain("Certifies the original with SHA-256");
  });
});

import { VERIFICATION_LIMITATION, findForbiddenCustomerClaims } from "@proovra/shared";
import { REAL, upgradedProof } from "../../../packages/shared/tests/helpers/ots-fixtures.mjs";
import { chainColumnsFor } from "./fixtures/ots-chain-fixtures.js";

describe("evidence claims (2026-10-08) — the rendered report states a verification matrix, never a score", () => {
  async function render(evidence: Record<string, unknown>) {
    const input = reportInputFixture();
    input.evidence = { ...input.evidence, ...evidence } as typeof input.evidence;
    const vm = await buildReportViewModel(input);
    const html = renderReportHtml(vm);
    return { vm, html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
  }

  it("a stored ANCHORED label without an anchored proof is never Anchored; no score, verdict, reliance or tally anywhere", async () => {
    const { vm, html, text } = await render({
      otsStatus: "ANCHORED",
      otsAnchoredAtUtc: "2026-01-01T02:00:00.000Z",
      otsBitcoinTxid: "c".repeat(64),
      acquisitionMode: "PROOVRA_WEB_UPLOAD",
    });
    // No stored proof: the material is missing (2026-10-13), never inferred anchored.
    const row = vm.verificationMatrix.rows.find((r) => r.key === "ots_anchoring")!;
    expect(row.otsState).toBe("UNAVAILABLE");
    expect(row.status).toBe("UNAVAILABLE");
    expect(html).toContain('data-signal="bitcoin_anchoring" data-signal-status="Unavailable"');
    expect(text).not.toContain("c".repeat(64));
    expect(findForbiddenCustomerClaims(text)).toEqual([]);
    expect(text).not.toMatch(/Technical Confidence|Trust Decision|Overall trust decision|STRONGLY/);
    expect(text).toContain(VERIFICATION_LIMITATION);
    // (2026-10-14) The upload's observation-boundary sentence is no longer printed.
    expect(text).not.toContain("PROOVRA observed the files from upload onward; creation and editing before upload were not observed.");
  });

  // 2026-10-15: ANCHORED only NAMES a block. Unchecked, it is "Attestation
  // recorded" — never Anchored/verified; "Verified by PROOVRA against Bitcoin" is said only
  // for a proof verified against the Bitcoin main chain (next test).
  it("a proof that executes to an unchecked Bitcoin attestation is Bitcoin anchoring — Attestation recorded, stated without any score", async () => {
    const up = upgradedProof();
    const { vm, html, text } = await render({
      otsStatus: "ANCHORED",
      otsAnchoredAtUtc: "2026-01-01T02:00:00.000Z",
      otsProofBase64: up.base64,
      otsHash: REAL.boundFingerprintHash,
      fingerprintHash: REAL.boundFingerprintHash,
      acquisitionMode: "PROOVRA_WEB_UPLOAD",
    });
    const row = vm.verificationMatrix.rows.find((r) => r.key === "ots_anchoring")!;
    expect(row.otsState).toBe("ANCHORED");
    expect(row.otsVerification).toBe("ATTESTATION_RECORDED");
    expect(row.statusLabel).toBe("Attestation recorded");
    expect(html).toContain('data-signal="bitcoin_anchoring" data-signal-status="Attestation recorded"');
    expect(text).toContain(`The proof names Bitcoin block ${up.blockHeight}; PROOVRA has not checked it against the Bitcoin main chain.`);
    expect(findForbiddenCustomerClaims(text)).toEqual([]);
    expect(text).not.toMatch(/independently verified against|chain-verified|anchored in Bitcoin/i);
    expect(html).not.toContain('data-signal-status="Anchored"');
  });

  it("a proof independently verified against the Bitcoin main chain is Bitcoin anchoring — Verified by PROOVRA against Bitcoin, stated without any score", async () => {
    const up = upgradedProof();
    const { vm, html, text } = await render({
      otsStatus: "ANCHORED",
      otsAnchoredAtUtc: "2026-01-01T02:00:00.000Z",
      otsProofBase64: up.base64,
      otsHash: REAL.boundFingerprintHash,
      fingerprintHash: REAL.boundFingerprintHash,
      acquisitionMode: "PROOVRA_WEB_UPLOAD",
      ...chainColumnsFor(up),
    });
    const row = vm.verificationMatrix.rows.find((r) => r.key === "ots_anchoring")!;
    expect(row.otsState).toBe("ANCHORED");
    expect(row.otsVerification).toBe("CHAIN_VERIFIED");
    expect(row.statusLabel).toBe("Verified by PROOVRA against Bitcoin");
    expect(html).toContain('data-signal="bitcoin_anchoring" data-signal-status="Verified by PROOVRA against Bitcoin"');
    expect(text).toContain(`Merkle root matches Bitcoin block ${up.blockHeight}`);
    expect(findForbiddenCustomerClaims(text)).toEqual([]);
  });

  it("a validated timestamp is stated with the bounded TSA sentence, never as qualified", async () => {
    const { vm, text } = await render({ tsaStatus: "STAMPED", tsaValidatedAtUtc: "2026-01-01T00:02:30.000Z" });
    const tsa = vm.verificationMatrix.rows.find((r) => r.key === "tsa_token")!;
    expect(tsa.status).toBe("VERIFIED");
    expect(text).toContain("Timestamp token and certificate chain validated; qualified-service status was not independently evaluated.");
    expect(text).not.toMatch(/qualified (?:trust service|timestamp) (?:verified|confirmed)/i);
  });
});
