import { describe, expect, it, vi } from "vitest";
import { resolveReportSnapshotForensicCount, withPackageFingerprintSemantics } from "../src/verification-package-snapshot-facts.js";
import { uploadAuthorizationSummary, timestampEventTimeDetails } from "../src/report-v2/custody-presentation-facts.js";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
vi.mock("../src/logger.js", () => ({ logger: { warn() {}, info() {}, error() {} } }));
import { buildTechnicalMetadataPackageFiles } from "../src/verification-package-technical-metadata.js";

describe("issued report vs package presentation facts", () => {
  it.each([18, 21])("counts the exact pre-issuance snapshot (%i), excluding access and later report events", (count) => {
    const events = Array.from({length: count}, (_, i) => ({sequence:i+1,eventType:"EVIDENCE_CREATED",payload:{}}));
    const cut = count+1;
    const all = [...events,{sequence:cut,eventType:"EVIDENCE_VIEWED",payload:{}},
      {sequence:cut+1,eventType:"REPORT_GENERATED",payload:{reportVersion:2,custodyThroughSequence:cut}},
      {sequence:cut+2,eventType:"REPORT_PDF_SIGNED",payload:{}},
    ];
    expect(resolveReportSnapshotForensicCount(all,2)).toBe(count);
    expect(all.length).toBe(count+3);
  });
  it("does not invent a report count for legacy, wrong-version, future-cut or missing-prefix data", () => {
    expect(resolveReportSnapshotForensicCount([],2)).toBeNull();
    expect(resolveReportSnapshotForensicCount([{sequence:1,eventType:"REPORT_GENERATED",payload:{reportVersion:1,custodyThroughSequence:0}}],2)).toBeNull();
    expect(resolveReportSnapshotForensicCount([{sequence:1,eventType:"REPORT_GENERATED",payload:{reportVersion:2,custodyThroughSequence:9}}],2)).toBeNull();
    expect(resolveReportSnapshotForensicCount([{sequence:3,eventType:"REPORT_GENERATED",payload:{reportVersion:2,custodyThroughSequence:2}}],2)).toBeNull();
  });
  it.each(["multipart_composite","single_file"])("projects the same %s semantics as the manifest without mutating signed material", (semantics) => {
    const materials={fingerprint:{hashSemantics:null,multipartManifestSha256:null,signedHash:"unchanged"},other:{value:1}};
    const result=withPackageFingerprintSemantics(materials,{hashSemantics:semantics,multipartManifestSha256:semantics==="single_file"?null:"ab".repeat(32)});
    expect(result.fingerprint.hashSemantics).toBe(semantics);
    expect(result.fingerprint.signedHash).toBe("unchanged");
    expect(materials.fingerprint.hashSemantics).toBeNull();
    expect(result.other).toBe(materials.other);
  });
});
describe("custody descriptions respect recorded facts", () => {
  it.each(["web_upload_authorization","intake_authorization"])("%s reservation never says a URL was issued", (uploadKind) => {
    const summary=uploadAuthorizationSummary(false,uploadKind);
    expect(summary).toContain("storage location reserved; no upload URL issued");
    expect(summary).not.toContain("presigned URL issued");
  });
  it("distinguishes issued, unspecified and legacy URL facts", () => {
    expect(uploadAuthorizationSummary(true,null)).toContain("presigned URL issued");
    expect(uploadAuthorizationSummary(undefined,null)).toContain("URL issuance not specified");
    expect(uploadAuthorizationSummary(null,"legacy")).toContain("URL issuance not specified");
  });
  it("prints independent TSA generation and validation times without changing raw events or promoting unvalidated tokens", () => {
    const payload={tsaStatus:"STAMPED",tsaProvider:"GLOBALTRUST",tsaGenTimeUtc:"2026-12-09T16:45:53.000Z",tsaValidatedAtUtc:"2026-12-09T16:45:55.589Z",tsaSerialNumber:"0x1"};
    const before=JSON.stringify(payload);const summary=timestampEventTimeDetails(payload).join(" • ");
    expect(summary).toContain("Custody reference time");expect(summary).toContain("TSA generated (UTC): "+payload.tsaGenTimeUtc);expect(summary).toContain("TSA validated (UTC): "+payload.tsaValidatedAtUtc);expect(JSON.stringify(payload)).toBe(before);
    const legacy=timestampEventTimeDetails({...payload,tsaValidatedAtUtc:null}).join(" • ");
    expect(legacy).toContain("TSA generated (UTC)");expect(legacy).not.toContain("TSA validated (UTC)");
  });
  it("does not print an invalid date as a measured TSA time", () => {
    const summary=timestampEventTimeDetails({tsaGenTimeUtc:"2026-invalid",tsaValidatedAtUtc:"nonsense"}).join(" • ");
    expect(summary).not.toContain("TSA generated (UTC)");expect(summary).not.toContain("TSA validated (UTC)");
  });
});
describe("intake metadata disclosure wording", () => {
  it("scopes masking to its own JSON and leaves permissioned report disclosure separate", async () => {
    const entries=await buildTechnicalMetadataPackageFiles({teamId:null,evidenceId:"evidence",prisma:{$queryRawUnsafe:async(q:string)=>q.includes('e."acquisition_mode"')?[{
      acquisition_mode:"SECURE_INTAKE_LINK",identity_level:"VERIFIED_EMAIL",intake_mode:"EXTERNAL_ONE_TIME",channel:"SMS",recipient_preview:"+49 *** 1234",recipient_hash:"ab".repeat(32),consent_accepted_at_utc:null,
    }]:[]}});
    const file=entries.find(x=>x.path==="technical-metadata/intake-delivery.json");expect(file).toBeDefined();
    const json=file!.json as {advisory:string;recipient:{fullValueIncluded:boolean};privacy:{scope:string;issuedReport:string;fullValueIncluded:boolean}};
    expect(json.advisory).toContain("applies to this file, not to the whole package");expect(json.privacy.scope).toBe(file!.path);expect(json.privacy.issuedReport).toBe("may_include_permissioned_contact_details");expect(json.privacy.fullValueIncluded).toBe(false);expect(json.recipient.fullValueIncluded).toBe(false);
  });
});

it("wires facts to the production report/package builder without altering custody serialization", () => {
  const processor=readFileSync(new URL("../src/processor.ts",import.meta.url),"utf8");
  expect(processor).toContain("return uploadAuthorizationSummary(obj.uploadUrlIssued, uploadMode)");
  expect(processor).toContain("...timestampEventTimeDetails(obj)");
  const builder=readFileSync(new URL("../src/verification-package.ts",import.meta.url),"utf8");
  expect(builder).toContain("resolveReportSnapshotForensicCount(data.custody, data.reportVersion)");
  expect(builder).toContain("withPackageFingerprintSemantics(data.canonicalMaterials, packageManifest)");
});

import { layoutVariant } from "./fixtures/report-layout-variants.js";
import { buildReportViewModel } from "../src/report-v2/build-view-model.js";
import { renderReportHtml } from "../src/report-v2/render-html.js";
import { renderPdfFromHtml } from "../src/report-v2/render-pdf.js";
import { extractPdfTextWithPdfjs } from "../src/pdf/pdfjs-runtime.js";
import { checkReportGeometry, readReportGeometry } from "../src/pdf/report-geometry.js";

describe("full PDF renderer with repaired custody wording", () => {
  it.each(["intake", "web_upload"] as const)("keeps %s chronology and hashes intact while printing actual TSA times", async (mode) => {
    const input=layoutVariant({name:"custody facts repair",mode,parts:7,ots:"pending"}).input;
    const atUtc="2026-12-09T16:45:50.935Z";
    input.custodyEvents=[
      {sequence:1,atUtc,eventType:"UPLOAD_AUTHORIZED",payloadSummary:uploadAuthorizationSummary(false,"storage reservation"),prevEventHash:null,eventHash:"ab".repeat(32)},
      {sequence:2,atUtc,eventType:"TIMESTAMP_APPLIED",payloadSummary:["Trusted timestamp applied and validated",...timestampEventTimeDetails({tsaGenTimeUtc:"2026-12-09T16:45:53.000Z",tsaValidatedAtUtc:"2026-12-09T16:45:55.589Z"})].join(" • "),prevEventHash:"ab".repeat(32),eventHash:"cd".repeat(32)},
    ];
    const vm=await buildReportViewModel(input);const html=renderReportHtml(vm);const pdf=await renderPdfFromHtml(html);
    const proofDir=process.env.REPORT_PRESENTATION_PROOF_DIR;
    if (proofDir) { mkdirSync(proofDir,{recursive:true}); writeFileSync(join(proofDir,`custody-${mode}.pdf`),pdf); }
    const text=await extractPdfTextWithPdfjs(pdf);expect(text).toContain("TSA generated (UTC)");expect(text).toContain("16:45:53.000Z");expect(text).toContain("16:45:55.589Z");expect(text).toContain("no upload URL issued");
    const geometry=await readReportGeometry(pdf);expect(checkReportGeometry(geometry, { requiredStatements: [] })).toEqual([]);
    expect(input.custodyEvents[1].atUtc).toBe(atUtc);expect(input.custodyEvents[1].eventHash).toBe("cd".repeat(32));
  }, 120_000);
});
