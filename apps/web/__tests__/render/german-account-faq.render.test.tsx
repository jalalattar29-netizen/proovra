import React from "react";
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,describe,expect,it,vi} from "vitest";
import {LocaleContext,type LocaleContextValue} from "../../lib/locale-context";
import {ACCOUNT_MESSAGES} from "../../lib/account-copy/messages";
import {accountText} from "../../lib/account-copy/text";
import {useAccountCopy} from "../../lib/account-copy/use-account-copy";
import {documentLanguage} from "../../lib/i18n-english-only";
import {PasswordVisibilityToggle} from "../../components/auth/PasswordVisibilityToggle";
import FAQContent from "../../app/faq/FAQContent";
vi.mock("../../components/marketing/MarketingHeader",()=>({MarketingHeader:()=>null}));
vi.mock("../../components/marketing/EnterpriseFooter",()=>({EnterpriseFooter:()=>null}));
vi.mock("../../components/motion",()=>({RevealSection:({children}:{children:React.ReactNode})=><div>{children}</div>}));
afterEach(cleanup);
function frame(locale:"en"|"de",child:React.ReactNode){const value={locale,mode:"manual",isRTL:false,setLocale:vi.fn(),setLocaleMode:vi.fn(),t:(key:string)=>key} as LocaleContextValue;return <LocaleContext.Provider value={value}>{child}</LocaleContext.Provider>;}
describe("German account-flow copy and FAQ",()=>{
 it("keeps English byte-for-byte, has nonempty German and preserves template placeholders",()=>{
  expect(new Set(ACCOUNT_MESSAGES.map(r=>r.en)).size).toBe(ACCOUNT_MESSAGES.length);
  for(const row of ACCOUNT_MESSAGES){expect(row.de.trim()).not.toBe("");expect(accountText(row.en,"en")).toBe(row.en);expect(accountText(row.en,"de")).toBe(row.de);expect([...row.en.matchAll(/\{\d+\}/g)].map(m=>m[0]).sort()).toEqual([...row.de.matchAll(/\{\d+\}/g)].map(m=>m[0]).sort());}
 });
 it("keeps token-like, numeric and unknown customer values untouched",()=>{
  for(const v of ['ABCDE-FGHJK','pvr_token-123','JBSWY3DPEHPK3PXP','user+abc@example.com','Customer Name 234'])expect(accountText(v,'de')).toBe(v);
  expect(accountText(123,'de')).toBe(123);const element=<i>value</i>;expect(accountText(element,'de')).toBe(element);
 });
 it("preserves dynamic recipient bytes, including replacement characters and repeated spaces",()=>{
  const recipient='name+$&@example.com  (ä)';expect(accountText(`We sent a code to ${recipient}.`,'de')).toBe(`Wir haben einen Code an ${recipient} gesendet.`);
  expect(accountText('Resend available in 42s','de')).toBe('Erneuter Versand in 42 s verfügbar');
  expect(accountText('Connect as Jane  Doe','de')).toBe('Als Jane  Doe verbinden');
 });
 it("keeps a stable copy object across locale changes without stale event translations",()=>{
  let first:ReturnType<typeof useAccountCopy>|undefined;let current:ReturnType<typeof useAccountCopy>|undefined;
  function Probe(){current=useAccountCopy();first??=current;return <span>{current.text('Show password')}</span>;}
  const view=render(frame('en',<Probe/>));expect(screen.getByText('Show password')).toBeTruthy();view.rerender(frame('de',<Probe/>));
  expect(first).toBe(current);expect(first!.text('Show password')).toBe('Passwort anzeigen');
 });
 it("localizes the password visibility action without changing its state or submitting",()=>{
  const submit=vi.fn((e:React.FormEvent)=>e.preventDefault()),toggle=vi.fn();const view=render(frame('de',<form onSubmit={submit}><input id="password" defaultValue="Demo-Only-42!"/><PasswordVisibilityToggle visible={false} onToggle={toggle} controls="password"/></form>));
  const button=screen.getByRole('button',{name:'Passwort anzeigen'});expect(button.getAttribute('type')).toBe('button');expect(button.getAttribute('aria-controls')).toBe('password');fireEvent.click(button);expect(toggle).toHaveBeenCalledOnce();expect(submit).not.toHaveBeenCalled();expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Demo-Only-42!');
  view.rerender(frame('de',<PasswordVisibilityToggle visible onToggle={toggle} controls="password"/>));expect(screen.getByRole('button',{name:'Passwort verbergen'}).getAttribute('aria-pressed')).toBe('true');
 });
 it("keeps untranslated public-route fallbacks alongside German FAQ",()=>{
  expect(documentLanguage('de','/faq')).toEqual({lang:'de',dir:'ltr'});expect(documentLanguage('ar','/faq')).toEqual({lang:'en',dir:'ltr'});expect(documentLanguage('de','/for-lawyers')).toEqual({lang:'de',dir:'ltr'});expect(documentLanguage('de','/trust')).toEqual({lang:'de',dir:'ltr'});expect(documentLanguage('de','/legal/security')).toEqual({lang:'de',dir:'ltr'});expect(documentLanguage('de','/legal/privacy')).toEqual({lang:'de',dir:'ltr'});expect(documentLanguage('de','/legal/unavailable-current-policy')).toEqual({lang:'en',dir:'ltr'});
 });
 it("renders German FAQ with original CTA destinations and bounded verification claims",()=>{
  const {container}=render(frame('de',<FAQContent/>));expect(screen.getByRole('heading',{level:1}).textContent).toContain('Klare Antworten.');expect(screen.getByRole('link',{name:'Demo anfragen'}).getAttribute('href')).toBe('/request-demo');
  const question=screen.getByRole('button',{name:/Garantiert PROOVRA die rechtliche Zulässigkeit/});fireEvent.click(question);expect(container.textContent).toContain('entscheidet aber nicht über deren Zulässigkeit');
  fireEvent.click(screen.getByRole('button',{name:/Beweist PROOVRA die Wahrheit/}));expect(container.textContent).toContain('weder den Wahrheitsgehalt noch Urheberschaft');
  expect(container.querySelectorAll('main')).toHaveLength(1);
 });
 it("renders all forty German questions and answers from owned copy",()=>{
  render(frame('de',<FAQContent/>));const questions=screen.getAllByRole('button').filter(b=>b.hasAttribute('aria-expanded'));expect(questions).toHaveLength(40);
  for(const button of questions){const question=button.textContent?.trim();expect(ACCOUNT_MESSAGES.some(r=>r.de===question&&r.en!==r.de)).toBe(true);if(button.getAttribute('aria-expanded')!=='true')fireEvent.click(button);const answer=button.nextElementSibling?.querySelector('p')?.textContent?.trim();expect(ACCOUNT_MESSAGES.some(r=>r.de===answer&&r.en!==r.de)).toBe(true);}
 });
 it("retains the original English FAQ and legal limitations",()=>{
  const {container}=render(frame('en',<FAQContent/>));expect(screen.getByRole('heading',{level:1}).textContent).toContain('Honest answers.');fireEvent.click(screen.getByRole('button',{name:'Does PROOVRA guarantee legal admissibility?'}));expect(container.textContent).toContain('it does not decide admissibility');
 });
});
