import {expect,it} from 'vitest';import {readFileSync} from 'node:fs';
import {buildReportViewModel as enModel} from '../src/report-v2/build-view-model.js';import {buildReportViewModel as deModel} from '../src/report-v2/german.generated/build-view-model.js';import {renderReportHtml as deHtml} from '../src/report-v2/german.generated/render-html.js';
import {LAYOUT_VARIANTS,layoutVariant,regressionRecordInput} from './fixtures/report-layout-variants.js';import {reportInputFixture} from './fixtures/report-v2-input.js';
import {EVIDENCE_ACQUISITION_MODES} from '@proovra/shared';import {buildEvidenceAcquisitionContext,toPublicAcquisition} from '@proovra/shared-runtime/technical-metadata';
for(const variant of [...LAYOUT_VARIANTS,{name:'Intake',mode:'intake' as const}])it('presentation parity '+variant.name,async()=>{const {input}=layoutVariant(variant),before=JSON.stringify(input);const en=await enModel(input),de=await deModel(input);expect(JSON.stringify(input)).toBe(before);for(const key of ['title','version','verifyUrl','technicalUrl','generatedAtUtc','contentItems','contentSummary','acquisitionIdentity','presentation','captureRecords','technicalPartCount'] as const)expect(de[key],key).toEqual(en[key]);for(const key of ['fingerprint','partIndex','custodySnapshot','timestampState','storageState','otsState'] as const)expect(de.canonicalMaterials[key],key).toEqual(en.canonicalMaterials[key]);expect(de.verificationMatrix.rows.map(r=>[r.key,r.status,r.measuredAtUtc])).toEqual(en.verificationMatrix.rows.map(r=>[r.key,r.status,r.measuredAtUtc]));expect(deHtml(de)).toContain('<html lang="de">');});
for(const mode of [...EVIDENCE_ACQUISITION_MODES,'LEGACY_NOT_RECORDED'])it('acquisition '+mode,async()=>{const input=reportInputFixture();input.evidence.acquisitionMode=mode;input.evidence.acquisitionModeSource='BACKFILL_INTAKE_SESSION_LINK';const context=buildEvidenceAcquisitionContext({acquisitionMode:mode,submittedAtUtc:'2026-01-01T00:01:00Z'} as never);input.acquisition=context?toPublicAcquisition(context) as never:null;expect(deHtml(await deModel(input))).toContain('Zusammenfassung');});
for(const where of ['absent','recorded','incomplete'] as const)it('regression '+where,async()=>{expect(deHtml(await deModel(regressionRecordInput(where)))).toContain('Zusammenfassung');});
import {ownedReportText} from '../src/report-v2/owned-german-copy.js';
it('customer strings stay verbatim even when equal to translated labels',async()=>{const input=reportInputFixture();input.evidence.title='Verified';for(const asset of [...(input.evidence.contentItems??[]),input.evidence.primaryContentItem!]){asset.originalFileName='Not recorded';asset.previewTextExcerpt='Verification report';}input.custodyEvents[0]!.payloadSummary='Verified';const before=JSON.stringify(input),vm=await deModel(input);expect(vm.title).toBe('Verified');expect(vm.contentItems[0]!.originalFileName).toBe('Not recorded');expect(deHtml(vm)).toContain('Verification report');expect(JSON.stringify(input)).toBe(before);});
it('owned templates preserve captured whitespace and cannot translate customer substrings',()=>{const value='Verified/Äöß  <customer>\nexact',translated=ownedReportText(value+' forensic events recorded; hash chain not checked in this evaluation');expect(translated).toContain(value);expect(translated).not.toContain('hash chain not checked');expect(ownedReportText(translated)).toBe(translated);});
it('unreviewed owned copy fails closed without leaking it',()=>{expect(()=>ownedReportText('Future private statement 1234')).toThrow('REPORT_PDF_VERIFICATION_FAILED');try{ownedReportText('Future private statement 1234');}catch(error){expect(String(error)).not.toContain('private statement');}});
it('production copy adapter has no environment bypass or diagnostic logging',()=>{const source=readFileSync(new URL('../src/report-v2/owned-german-copy.ts',import.meta.url),'utf8');expect(source).not.toContain('process.env');expect(source).not.toContain('console.');});

it('renders storage verification summaries for all six states and sign-in details',()=>{
 for(const source of [
  'Immutable retention verified','Immutable retention recorded','Immutable retention configured',
  'Immutable retention not confirmed','Immutable retention not in force','No stored object to protect',
  ...['a Google sign-in','an Apple sign-in','an email-and-password account','a guest session'].map(method =>
   `Authenticated workspace user identity information is recorded. Submitted by the authenticated workspace user through ${method}. PROOVRA did not establish the person's real-world identity.`),
 ]){
  const de=ownedReportText(source);
  expect(de).not.toBe(source);
  expect(ownedReportText(de)).toBe(de);
 }
});
