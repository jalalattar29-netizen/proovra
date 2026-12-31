import React from "react";
import {afterEach,describe,expect,it} from "vitest";
import {cleanup,render,screen} from "@testing-library/react";
import {dict,type Locale} from "@proovra/shared/i18n";
import type {VerificationMatrixRow} from "@proovra/shared";
import {LocaleContext} from "../../lib/locale-context";
import {intakeVerifyText} from "../../lib/intake-verify-copy/text";
import {INTAKE_VERIFY_MESSAGES} from "../../lib/intake-verify-copy/messages";
import {VerificationMatrixGrid} from "../../app/verify/[token]/VerifyMatrixPanels";
import {IntakeReReviewBanner} from "../../components/intake/IntakeReReviewBanner";
afterEach(cleanup);
function Frame({children,locale="de"}:{children:React.ReactNode;locale?:Locale}){return <LocaleContext.Provider value={{locale,mode:"manual",isRTL:false,setLocale:()=>undefined,setLocaleMode:()=>undefined,t:key=>dict[locale][key]||dict.en[key]}}>{children}</LocaleContext.Provider>;}
describe("German intake and verification display",()=>{
 it("localizes public verification summaries and custody labels without changing wire values",()=>{
  expect(intakeVerifyText("Evidence Created","de")).toBe("Beweismittel angelegt");
  expect(intakeVerifyText("Single item","de")).toBe("Einzelelement");
  expect(intakeVerifyText("15 forensic events recorded; hash chain verified","de")).toContain("15. Hash-Kette");
  expect(intakeVerifyText("Any signal marked “Not checked” was not independently verified.","de")).toContain("„Nicht geprüft“");
  expect(intakeVerifyText("Evidence Created","en")).toBe("Evidence Created");
 });
 it("keeps owned copy populated and the original English available",()=>{expect(INTAKE_VERIFY_MESSAGES.length).toBeGreaterThan(1000);expect(new Set(INTAKE_VERIFY_MESSAGES.map(r=>r.en)).size).toBe(INTAKE_VERIFY_MESSAGES.length);for(const row of INTAKE_VERIFY_MESSAGES){expect(row.de.trim()).not.toBe("");expect(intakeVerifyText(row.en,"en")).toBe(row.en);if(!/\{\d+\}/.test(row.en))expect(intakeVerifyText(row.en,"de")).toBe(row.de);}});
 it("preserves unknown customer content and the identity of non-text values",()=>{for(const text of ['Customer α $& document.pdf','pvr_same_bytes_123','abcdef0123456789'.repeat(4),'2026-12-11T09:00:00.000Z','Customer consent: original unchanged $& ä'])expect(intakeVerifyText(text,"de")).toBe(text);const value={status:'NOT_CHECKED',digest:'abc'};expect(intakeVerifyText(value,"de")).toBe(value);});
 it("preserves opaque substitutions including replacement metacharacters",()=>{expect(intakeVerifyText('File Customer $& ä.pdf','de')).toBe('Datei Customer $& ä.pdf');expect(intakeVerifyText('The package file PROOVRA issued has SHA-256 abc123.','de')).toContain('abc123');});
 it("translates the served bounded summary without inventing a predicate",()=>{expect(intakeVerifyText('Cryptographic integrity of the preserved bytes was not checked.','de')).toBe('Die kryptografische Integrität der gesicherten Bytes wurde nicht geprüft.');const unknown='Cryptographic integrity of the preserved bytes has a future status.';expect(intakeVerifyText(unknown,'de')).toBe(unknown);});
 it("retains the server's NOT_CHECKED status, statement scope and source objects",()=>{const row:VerificationMatrixRow={key:'record_signature',label:'Record signature',status:'NOT_CHECKED',statement:'Not disclosed on this verification page.',measuredAtUtc:null};const before=JSON.stringify(row);const {container}=render(<Frame><VerificationMatrixGrid rows={[row]}/></Frame>);expect(container.querySelector('[data-status="NOT_CHECKED"]')).toBeTruthy();expect(screen.getByText('Datensatzsignatur')).toBeTruthy();expect(container.textContent).toContain('Nicht geprüft');expect(container.textContent).toContain('nicht offengelegt');expect(JSON.stringify(row)).toBe(before);});
 it("does not translate contributor-authored checklist titles",()=>{render(<Frame><IntakeReReviewBanner deliverables={[{id:'customer-item',title:'Closed',description:'Customer note',status:'REJECTED',required:true} as never]}/></Frame>);expect(screen.getByText('Closed')).toBeTruthy();expect(screen.queryByText('Abgeschlossen')).toBeNull();});
 it("can change the displayed locale without changing a verification result",()=>{const rows:VerificationMatrixRow[]=[{key:'record_signature',label:'Record signature',status:'FAILED',statement:'Not recorded.',measuredAtUtc:null}];const view=render(<Frame locale="en"><VerificationMatrixGrid rows={rows}/></Frame>);view.rerender(<Frame><VerificationMatrixGrid rows={rows}/></Frame>);expect(view.container.querySelector('[data-status="FAILED"]')).toBeTruthy();expect(view.container.textContent).toContain('Fehlgeschlagen');expect(rows[0].status).toBe('FAILED');});
});
