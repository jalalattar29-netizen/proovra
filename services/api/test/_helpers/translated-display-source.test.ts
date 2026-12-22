import {artifactDownloadLabel, DOWNLOAD_REPORT_LABEL, DOWNLOAD_PACKAGE_LABEL} from "../../../../apps/web/lib/evidence/generation-labels";
import {describe, expect, it} from "vitest";
import {translatedDisplaySource, jsxDisplayLiterals, hasEnterpriseLayoutGate, isExactAdvisoryBoundaryLiteral, removeExactNegativeCopy, removeExactProductVocabulary} from "./translated-display-source";
describe("translation-aware source contract projection", () => {
  it("keeps distinct report and package action labels in both locales", () => {
    expect(artifactDownloadLabel("report", "en")).toBe(DOWNLOAD_REPORT_LABEL);
    expect(artifactDownloadLabel("verificationPackage", "en")).toBe(DOWNLOAD_PACKAGE_LABEL);
    expect(artifactDownloadLabel("report", "de")).toBe("Bericht als PDF herunterladen");
    expect(artifactDownloadLabel("verificationPackage", "de")).toBe("Verifizierungspaket als ZIP herunterladen");
  });
  it("unwraps registered display text while preserving authorization and mutations", () => {
    const source = '{canExport && <button onClick={deleteEvidence}>{expansionCopy.text("Export")}</button>}';
    const result = translatedDisplaySource(source);
    expect(result).toContain('canExport &&'); expect(result).toContain('onClick={deleteEvidence}'); expect(result).toContain('>Export</button>');
    expect(translatedDisplaySource(source.replace('canExport &&', 'false &&'))).not.toContain('canExport &&');
  });
  it("keeps positive JSX claims visible to the original vocabulary guard", () => {
    const projected = translatedDisplaySource('<p>{expansionCopy.text("This content is authentic.")}</p>');
    expect(jsxDisplayLiterals(projected).some(text => /\bauthentic\b/.test(text))).toBe(true);
    expect(jsxDisplayLiterals('<p>These are forged.</p>').some(text => /\bforged\b/.test(text))).toBe(true);
  });
  it("does not unwrap arbitrary policy calls", () => {
    expect(translatedDisplaySource('authorize.text("allowed")')).toBe('authorize.text("allowed")');
  });
  it("recognizes the locale wrapper only when it preserves the imported enterprise gate", () => {
    const source = 'import EnterpriseSurfaceLayout from "../../../components/surface/EnterpriseSurfaceLayout"; export default function Layout({children}) { return <Locale><EnterpriseSurfaceLayout>{children}</EnterpriseSurfaceLayout></Locale>; }';
    expect(hasEnterpriseLayoutGate(source)).toBe(true);
    expect(hasEnterpriseLayoutGate(source.replaceAll('EnterpriseSurfaceLayout>', 'div>'))).toBe(false);
    expect(hasEnterpriseLayoutGate(source.replace('{children}', '<Other/>'))).toBe(false);
    expect(hasEnterpriseLayoutGate(source.replace('components/surface/EnterpriseSurfaceLayout','components/FakeGate'))).toBe(false);
    expect(hasEnterpriseLayoutGate(source.replace('return <Locale>', 'return ok ? <Locale>').replace('</Locale>;', '</Locale> : children;'))).toBe(false);
  });
  it("recognizes the original direct gate re-export", () => {
    expect(hasEnterpriseLayoutGate('export {default} from "../../../components/surface/EnterpriseSurfaceLayout";')).toBe(true);
    expect(hasEnterpriseLayoutGate('export {default} from "../../../components/FakeGate";')).toBe(false);
  });
  it("allows the exact negative advisory boundary, refusing positive or appended claims", () => {
    const s = 'These are deterministic metadata observations. They are advisory workflow signals only: they do not establish authenticity, factual truth, or legal admissibility.';
    expect(isExactAdvisoryBoundaryLiteral(JSON.stringify(s))).toBe(true);
    expect(isExactAdvisoryBoundaryLiteral(JSON.stringify(s.replace('do not establish', 'establish')))).toBe(false);
    expect(isExactAdvisoryBoundaryLiteral(JSON.stringify(s+' Authentic.'))).toBe(false);
  });
  it("does not exempt a modified or adjacent positive claim from dictionary scanning", () => {
    const s = '"PROOVRA records what you decide. It does not assert that content is authentic."';
    expect(removeExactNegativeCopy(s)).toBe('""');
    expect(removeExactNegativeCopy(s.replace('does not assert', 'asserts'))).toContain('authentic');
    expect(removeExactNegativeCopy(s+'; "It is authentic."')).toContain('"It is authentic."');
  });
  it("exempts only the exact legitimate product term in its owned file", () => {
    expect(removeExactProductVocabulary('"Teams involved"', 'app/request-demo/page.tsx')).toBe('""');
    expect(removeExactProductVocabulary('"Team workspace"', 'app/request-demo/page.tsx')).toContain('Team workspace');
    expect(removeExactProductVocabulary('"Teams involved"', 'app/elsewhere.tsx')).toContain('Teams involved');
  });
});
