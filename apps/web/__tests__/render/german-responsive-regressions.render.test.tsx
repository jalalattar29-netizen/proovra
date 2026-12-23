import React from "react";
import {describe,it,expect,afterEach,vi} from "vitest";
import {render,cleanup,screen} from "@testing-library/react";
import {LocaleContext,type LocaleContextValue} from "../../lib/locale-context";
import {homeMarketingText} from "../../lib/marketing/home-copy";
import {homeExecutiveCopy} from "../../lib/home-executive-copy";
import {ExecutiveSummaryBand} from "../../components/home-experience/HomeDashboardSections";
import type {ExecutiveSummary} from "../../components/home-experience/home-view-model";
import {businessText} from "../../lib/business-copy/text";
import {collaborationText} from "../../lib/collaboration-copy/text";
import {publicCompletionText} from "../../lib/public-completion-copy/text";
import {MEMBER_ACCESS_AFTER_DOWNGRADE_HELP,NO_WORKSPACE_MEMBER_CEILING,RESTRICTED_CASE_OWNER_VISIBILITY} from "../../lib/members/membership-disclosures";
import {availableWebLocale,supportedLocales,localeFromCookies} from "../../lib/i18n";
vi.mock("next/link",()=>({default:({children,...props}:React.ComponentProps<"a">)=><a {...props}>{children}</a>}));
afterEach(cleanup);
const summary:ExecutiveSummary={overallStatus:"critical",statusLabel:"Critical",summaryTitle:"1 TSA timestamp failed",summarySentence:"1 TSA timestamp failed — Failed timestamping weakens time-based evidence confidence for these records.",topCause:"1 TSA timestamp failed",affectedCount:1,recommendedAction:"Open the affected records and review their timestamp state.",actionLabel:"Open affected records",actionHref:"/evidence?tsaStatus=FAILED,REJECTED,ERROR",secondarySignals:["Review escalated","Identity security condition"],derivedFrom:["dashboard/trust-summary.tsa.failed"]};
describe("German customer UI regressions from production screenshots",()=>{
 it("renders the critical banner fully German while preserving its filtered destination and severity",()=>{
  const context={locale:"de",mode:"manual",isRTL:false,t:(key:string)=>key==='homeExecAlso'?'Außerdem: {signals}':key,setLocale:vi.fn(),setLocaleMode:vi.fn()} as LocaleContextValue;
  render(<LocaleContext.Provider value={context}><ExecutiveSummaryBand summary={summary}/></LocaleContext.Provider>);
  expect(screen.getByText('Kritisch')).toBeTruthy();expect(screen.getByText('1 TSA-Zeitstempel fehlgeschlagen')).toBeTruthy();
  expect(screen.getByRole('link',{name:'Betroffene öffnen'}).getAttribute('href')).toBe(summary.actionHref);
  expect(document.body.textContent).not.toContain('timestamp failed');expect(document.body.textContent).not.toContain('Review escalated');
  expect(document.querySelector('[data-exec-status]')?.getAttribute('data-exec-status')).toBe('critical');
 });
 it("uses a compact retention title while retaining the policy explanation",()=>{
  expect(homeMarketingText("Retention Controls","de")).toBe("Aufbewahrung");
  expect(homeMarketingText("Policy-based retention","de")).toBe("Richtlinienbasierte Aufbewahrung");
  expect(homeMarketingText("Retention Controls","en")).toBe("Retention Controls");
 });
 it("does not mutate the source summary, canonical facts or English copy",()=>{
  const before=JSON.stringify(summary),translated=homeExecutiveCopy(summary,'de');expect(JSON.stringify(summary)).toBe(before);
  expect(translated.actionHref).toBe(summary.actionHref);expect(translated.affectedCount).toBe(1);expect(translated.derivedFrom).toBe(summary.derivedFrom);
  expect(homeExecutiveCopy(summary,'en')).toBe(summary);
 });
 it.each([MEMBER_ACCESS_AFTER_DOWNGRADE_HELP,NO_WORKSPACE_MEMBER_CEILING,RESTRICTED_CASE_OWNER_VISIBILITY])('translates the complete membership disclosure: %s',text=>{
  const translated=businessText(text,'de');expect(translated).not.toBe(text);expect(translated).not.toMatch(/Members keep|There is no limit|A case restricted/);expect(businessText(text,'en')).toBe(text);
 });
 it("keeps workspace prose fully owned and customer-entered labels untouched",()=>{
  expect(businessText('Organise existing workspace members into operational groups for cases, evidence and work.','de')).toBe('Organisieren Sie Mitglieder des Arbeitsbereichs in Teams für Fälle, Beweismittel und Aufgaben.');
  expect(businessText('No external collaborators. Everyone with access to this workspace is a member of it.','de')).toBe('Keine externen Mitwirkenden. Alle Personen mit Zugriff sind Mitglieder dieses Arbeitsbereichs.');
  expect(collaborationText('General','de')).toBe('Allgemein');expect(collaborationText('LEAD','de')).toBe('Leitung');
  expect(collaborationText('car Customer 98','de')).toBe('car Customer 98');
 });
 it.each([['Acknowledged','Bestätigt'],['Review overdue','Prüfung überfällig'],['Workflow stalled','Prüfablauf blockiert'],['Actions','Aktionen']])('translates escalation-owned label %s',(en,de)=>{expect(publicCompletionText(en,'de')).toBe(de);expect(publicCompletionText(en,'en')).toBe(en);});
 it('limits the web/PWA to English and German and falls back from removed preferences',()=>{
  expect(supportedLocales).toEqual(['en','de']);for(const locale of ['ar','es','fr','tr','ru']){
   expect(availableWebLocale(locale)).toBe('en');
   expect(localeFromCookies(n=>n==='proovra-locale'?locale:'manual').locale).toBe('en');
  }
  expect(availableWebLocale('de')).toBe('de');
 });
});
