import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { projectTextForDisclosure } from "@proovra/shared";
import {
  buildReadmeDe, buildReadmeTimestampLineDe,
  buildCustodianDeclarationTemplateDe, buildQualifiedPersonTemplateDe,
  buildSystemProcessDeclarationDe, buildVerificationReadmeDe,
} from "../src/german-package-guides.generated.js";
import { GERMAN_PACKAGE_GUIDE_PATHS, germanGuideReadingCopy, buildGermanManifestVerificationGuide } from "../src/german-package-guide-documents.js";

const digest = "ab".repeat(32);
const identity = "EVIDENCE-not-a-translatable-value-Ä-123";
const metadata = { title: "Customer title: Not included", caseId: identity,
  jurisdiction: "Original Jurisdiction", acquisitionMode: "PROOVRA_WEB_UPLOAD" };
const base = { evidenceFiles: [], anchorMode: "not_configured", anchorStatusLabel: "Original status",
  anchorIncluded: false, hasReportArtifact: false, hasTimestampToken: false,
  metadata, evidenceId: identity, evidenceFileSha256: digest, fingerprintHash: digest,
  reportVersion: 7, signingKeyId: "original-key-id", signingKeyVersion: 3 } as Parameters<typeof buildReadmeDe>[0];
const chronology = { reportIssuedAtUtc: "2026-12-09T01:02:03.456Z",
  packageAssembledAtUtc: "2026-12-10T02:03:04.567Z",
  proofMaterialsObservedAtUtc: "2026-12-10T02:03:04.567Z", assembly: "AFTER_REPORT_ISSUE" as const };

describe("German package reading copies", () => {
  it("defines six distinct sibling documents without replacing canonical filenames", () => {
    expect(new Set(GERMAN_PACKAGE_GUIDE_PATHS).size).toBe(6);
    expect(GERMAN_PACKAGE_GUIDE_PATHS).toContain("README.de.txt");
    expect(GERMAN_PACKAGE_GUIDE_PATHS).toContain("custody/attestation-verification.de.md");
  });
  it("labels reading copies and blank declaration templates honestly", () => {
    const text = germanGuideReadingCopy("README.txt", "Prüfung ÄÖÜäöüß");
    expect(text).toContain("DEUTSCHE LESEFASSUNG");
    expect(text).toContain("Originaldokument: README.txt");
    expect(text).toContain("keine bereits abgegebenen oder signierten Erklärungen");
    expect(Buffer.from(text).toString("utf8")).toBe(text);
  });
  it("keeps manifest digest and executable command exactly", () => {
    const text=buildGermanManifestVerificationGuide(digest);
    expect(text).toContain(digest);
    expect(text.split("\n").filter(l=>l.startsWith("sha256sum "))).toEqual(["sha256sum package-manifest.json"]);
    expect(text).toContain("manifestSha256 in package-manifest.sig");
  });
  for(const profile of ["FULL_FORENSIC", "EXTERNAL_DISCLOSURE"] as const) {
    for(const sealed of [false,true]) {
      it(`${profile}: preserves verification materials and ${sealed?"sealed":"unsealed"} boundary`, () => {
        const text=buildReadmeDe({...base,disclosureProfile:profile,chronology:sealed?chronology:null});
        for(const value of ["package-manifest.json","package-manifest.sig","package-checksums.json","fingerprint.json","public-key.pem","signature.txt",digest])expect(text).toContain(value);
        expect(text).toContain(sealed?"Format 5":"nicht versiegelt");
        if(sealed)for(const value of [chronology.reportIssuedAtUtc,chronology.packageAssembledAtUtc])expect(text).toContain(value);
        if(profile==="EXTERNAL_DISCLOSURE")expect(text).toContain("zurückgehalten");
        expect(text).toContain("rechtliche Zulässigkeit");
      });
    }
  }
  it("keeps customer values verbatim rather than translating by string replacement", () => {
    const text=buildCustodianDeclarationTemplateDe({evidenceId:identity,reportVersion:7,metadata});
    for(const value of [identity,metadata.title,metadata.jurisdiction])expect(text).toContain(value);
    expect(text).toContain("Unterschrift: ________________________");
  });
  it("keeps nullish values absent in all declaration templates", () => {
    const metadata={ title:"null",caseId:"undefined",jurisdiction:"NULL" };
    for(const text of [buildCustodianDeclarationTemplateDe({metadata}),buildQualifiedPersonTemplateDe({}),buildSystemProcessDeclarationDe({metadata,evidenceFiles:[]})]) {
      expect(text).not.toMatch(/\bnull\b|\bundefined\b/i);
      expect(text).toContain("Nicht enthalten");
    }
  });
  for(const [state,qualifiers,needle] of [
    ["PASSED",[],"validiert"], ["PASSED",["VALIDATED_FROM_RETAINED_TOKEN"],"später"],
    ["PRESENT_NOT_INDEPENDENTLY_VERIFIED",[],"nicht validiert"],
    ["FAILED",[],"schlug jedoch fehl"], ["PENDING",[],"noch nicht abgeschlossen"],
    ["UNAVAILABLE",[],"kein vertrauenswürdiger Zeitstempel"],
  ] as const)it(`retains timestamp truth: ${state}/${qualifiers.join()}`,()=>{
    const text=buildReadmeTimestampLineDe({hasTimestampToken:false,timestampSignal:{state,summary:"Original status",qualifiers:[...qualifiers]} as Parameters<typeof buildReadmeTimestampLineDe>[0]["timestampSignal"],timestampStateLabel:null,hasTimestampValidationRecord:true,evidenceFileSha256:digest});
    expect(text).toContain(needle);expect(text).toContain("timestamp-validation.json");
    expect(text).toContain("Original status");
  });
  it("retained token wording keeps the actual certified digest and qualification limitation",()=>{
    const text=buildReadmeTimestampLineDe({hasTimestampToken:true,timestampSignal:{state:"PASSED",summary:"Original",qualifiers:["VALIDATED_FROM_RETAINED_TOKEN"]},timestampStateLabel:null,hasTimestampValidationRecord:true,evidenceFileSha256:digest});
    expect(text).toContain(digest);expect(text).toContain("später");expect(text).toContain("qualifizierte Status wurde nicht bewertet");
  });
  for(const [verification,needle] of [
    ["CHAIN_VERIFIED","Von PROOVRA gegen die Bitcoin-Hauptkette geprüft"],
    ["CHAIN_CONFIRMATIONS_PENDING","von 6 Bestätigungen"],
    ["CHAIN_FAILED","Bitcoin-Prüfung fehlgeschlagen"],
    ["ATTESTATION_RECORDED","Nicht unabhängig gegen Bitcoin geprüft"],
  ] as const)it(`keeps Bitcoin boundary: ${verification}`,()=>{
    const ots={state:"ANCHORED",verification,label:"Original label",sentence:"Original canonical sentence",committedDigest:{hex:digest},attestation:{bitcoinBlockHeight:860000},chainVerification:{blockHeight:860000,blockHash:digest,confirmations:2,minConfirmations:6,checkedAtUtc:chronology.packageAssembledAtUtc}} as Parameters<typeof buildReadmeDe>[0]["ots"];
    const text=buildReadmeDe({...base,ots});
    expect(text).toContain(needle);expect(text).toContain(digest);
    expect(text).toContain("Original canonical sentence");
    if(verification!=="CHAIN_VERIFIED")expect(text).not.toContain("Von PROOVRA gegen die Bitcoin-Hauptkette geprüft:");
  });
  it("custody guide retains canonical keys, algorithms and bounded outcomes",()=>{
    const text=buildVerificationReadmeDe();
    for(const value of ["custodyEventId, evidenceId, eventType, atUtc, sequence, prevEventHash, eventHash","canonicalPayloadHash","aws_kms","local_pem","Ed25519","verified","missing_attestation","signature_invalid","payload_hash_mismatch","signer_unavailable","unsupported_algorithm","not_applicable"])expect(text).toContain(value);
    expect(text).toContain("KEINE Aussage zur rechtlichen Zulässigkeit");
  });
  for(const name of GERMAN_PACKAGE_GUIDE_PATHS)it(`applies existing disclosure policy to ${name}`,()=>{
    const input=germanGuideReadingCopy("Original.txt", "Kontakt a.person@example.test\n192.0.2.10\nhttps://bucket.s3.amazonaws.com/k?X-Amz-Signature=x\narn:aws:kms:eu-central-1:123456789012:key/k");
    expect(projectTextForDisclosure("FULL_FORENSIC",name,input).value).toBe(input);
    const external=projectTextForDisclosure("EXTERNAL_DISCLOSURE",name,input).value;
    expect(external).not.toMatch(/a\.person@|192\.0\.2\.10|X-Amz|123456789012/);
    expect(external).toContain("DEUTSCHE LESEFASSUNG");
  });
  it("production entries use the existing disclosure/checksum append path before sealing",()=>{
    const source=readFileSync(new URL("../src/verification-package.ts",import.meta.url),"utf8");
    for(const name of GERMAN_PACKAGE_GUIDE_PATHS){
      const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
      expect(source).toMatch(new RegExp('appendEntry\\(\\s*"'+escaped+'"'));
      expect(source.indexOf('"'+name+'"',source.indexOf("const appendEntry ="))).toBeLessThan(source.indexOf("const checksumsBuffer = jsonBuffer(buildPackageChecksums"));
    }
    expect(source).toContain('projectTextForDisclosure(profile, name, buffer.toString("utf8"), projectionOptions())');
  });
  it("German guide bytes hash deterministically and any content change changes the digest",()=>{
    const text=germanGuideReadingCopy("README.txt",buildReadmeDe(base));
    const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
    expect(sha(text)).toBe(sha(germanGuideReadingCopy("README.txt",buildReadmeDe(base))));
    expect(sha(text+" ")).not.toBe(sha(text));
  });
});
