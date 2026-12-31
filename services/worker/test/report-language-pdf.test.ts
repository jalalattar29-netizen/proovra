import {verifyReportLanguageSignature} from "./report-language-signature-helper.js";
import {expect,it} from 'vitest';import {mkdirSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import {PDFDocument,PDFName} from 'pdf-lib';
import {buildReportViewModel as enModel} from '../src/report-v2/build-view-model.js';import {buildReportViewModel as deModel} from '../src/report-v2/german.generated/build-view-model.js';import {renderReportHtml as enHtml} from '../src/report-v2/render-html.js';import {renderReportHtml as deHtml} from '../src/report-v2/german.generated/render-html.js';import {renderPdfFromHtml} from '../src/report-v2/render-pdf.js';import {extractPdfTextWithPdfjs} from '../src/pdf/pdfjs-runtime.js';import {readReportGeometry,checkReportGeometry} from '../src/pdf/report-geometry.js';import {LAYOUT_VARIANTS,layoutVariant,canonicalFactsOf} from './fixtures/report-layout-variants.js';import {checkRenderedReportText,reportLanguageStatement,VERIFICATION_LIMITATION} from '@proovra/shared';import {ownedReportText} from '../src/report-v2/owned-german-copy.js';import {supersessionStatement} from '../src/report-v2/required-statements.js';
const confirmedStorage = 'Confirmed storage with pending OTS';
const variants=[...LAYOUT_VARIANTS,{name:'Intake',mode:'intake' as const},{name:'Long German title',parts:50,title:'Beweismittelsicherungsverfahrensdokumentationsprüfung'.repeat(6)},{name:confirmedStorage}];
for(const [index,variant] of variants.entries())for(const locale of (index<2?['en','de'] as const:['de'] as const))it(`real ${locale} PDF ${variant.name}`,async()=>{
 const base=layoutVariant(variant).input;
 const input=variant.name===confirmedStorage ? {...base,evidence:{
   ...base.evidence,
   storageImmutable:true,
   storageObjectLockMode:'COMPLIANCE' as const,
   storageObjectLockRetainUntilUtc:'2036-10-08T15:10:02.000Z',
   storageProtectionVerification:'STORAGE_CONFIRMED' as const,
 }} : base;
 const before=JSON.stringify(input),vm=await(locale==='de'?deModel:enModel)(input),html=locale==='de'?deHtml(vm):enHtml(vm),pdf=await renderPdfFromHtml(html,locale==='de'?{reportLocale:'de'}:{}),text=await extractPdfTextWithPdfjs(pdf),facts=canonicalFactsOf(input),pages=await readReportGeometry(pdf);
 const findings=[...checkRenderedReportText(text,facts,{reportVersion:input.version,reportLocale:locale}),...checkReportGeometry(pages,{reportLocale:locale,requiredStatements:[{name:'verification limitation',text:reportLanguageStatement(VERIFICATION_LIMITATION,locale)},{name:'acquisition boundary',text:reportLanguageStatement(facts.acquisitionBoundary,locale)},...(input.supersession?[{name:'supersession',text:locale==='de'?ownedReportText(supersessionStatement(input.supersession.previousVersion)):supersessionStatement(input.supersession.previousVersion)}]:[])]})];
 if(process.env.REPORT_LANGUAGE_PROOF_DIR){mkdirSync(process.env.REPORT_LANGUAGE_PROOF_DIR,{recursive:true});const tag=locale+'-'+String(index).padStart(2,'0');writeFileSync(join(process.env.REPORT_LANGUAGE_PROOF_DIR,tag+'.pdf'),pdf);writeFileSync(join(process.env.REPORT_LANGUAGE_PROOF_DIR,tag+'.txt'),text);writeFileSync(join(process.env.REPORT_LANGUAGE_PROOF_DIR,tag+'.json'),JSON.stringify({locale,index,pages:pages.length,findings},null,2));}
 if(index===0)await verifyReportLanguageSignature(pdf,locale);
 expect(findings).toEqual([]);expect(JSON.stringify(input)).toBe(before);expect(checkReportGeometry(pages,{reportLocale:locale==='de'?'en':'de',requiredStatements:[]}).some(f=>f.check==='PAGE_FOOTER')).toBe(true);
 const doc=await PDFDocument.load(pdf,{updateMetadata:false});expect(String(doc.catalog.get(PDFName.of('Lang')))).toBe('('+locale+')');expect(doc.getCreator()).toBe('PROOVRA Verification Report Renderer');expect(doc.getProducer()).toBe('PROOVRA Verification Report Renderer');
},240000);

it('translates all six storage details once and still rejects unknown wording',()=>{
 for(const source of [
  "A read of the stored object confirmed Object Lock COMPLIANCE retention with a retain-until date in the future.",
  "Object Lock COMPLIANCE retention was recorded when the record was sealed; the stored object was not read in this evaluation.",
  "COMPLIANCE Object Lock is configured for the platform, but no lock was recorded or observed for this record's stored object.",
  "The recorded or observed lock does not provide Object Lock COMPLIANCE retention in force.",
  "There is no stored object for this record.",
  "The stored object's Object Lock retention could not be confirmed."
]){
   const de=ownedReportText(source);
   expect(de).not.toBe(source);
   expect(ownedReportText(de)).toBe(de);
 }
 expect(()=>ownedReportText('Unknown storage signal for regression testing.')).toThrow();
});

it("translates dynamic German OTS report sentences and preserves verification facts",()=>{
  for (const [en,de] of [
    ["Merkle root matches Bitcoin block 982406; 8 confirmations at 2026-12-31 07:48:21 UTC.",
     "Merkle-Wurzel stimmt mit Bitcoin-Block 982406 überein; 8 Bestätigungen am 2026-12-31 07:48:21 UTC."],
    ["Merkle root matches Bitcoin block 123456; 12 confirmations at 2026-11-02 18:31:00 UTC.",
     "Merkle-Wurzel stimmt mit Bitcoin-Block 123456 überein; 12 Bestätigungen am 2026-11-02 18:31:00 UTC."],
    ["The proof matches Bitcoin block 123456; 2 of 6 confirmations recorded.",
     "Der Nachweis stimmt mit Bitcoin-Block 123456 überein; 2 von 6 Bestätigungen erfasst."]
  ]) {
    expect(ownedReportText(en)).toBe(de);
    expect(ownedReportText(de)).toBe(de);
  }
  expect(()=>ownedReportText("Unreviewed OTS wording for regression testing.")).toThrow();
});
