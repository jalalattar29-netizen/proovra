import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleContext, type LocaleContextValue } from "../../lib/locale-context";
import PrivacyPreferencesLauncher from "../../components/privacy/PrivacyPreferencesLauncher";
import ConsentLocaleBridge from "../../components/privacy/ConsentLocaleBridge";
const state = vi.hoisted(() => ({
  run: vi.fn(async (_config: unknown): Promise<void> => undefined),
  setLanguage: vi.fn(async (_locale: string) => true),
  showPreferences: vi.fn(), apiFetch: vi.fn(async (_path: string, _init?: unknown) => undefined), save: vi.fn((_value: unknown) => undefined), clear: vi.fn(), open: vi.fn(),
}));
vi.mock("vanilla-cookieconsent", () => ({default:{run:state.run,setLanguage:state.setLanguage,showPreferences:state.showPreferences}}));
vi.mock("../../lib/api", () => ({apiFetch:state.apiFetch}));
vi.mock("../../lib/consent", () => ({CONSENT_VERSION:"unchanged-policy",getConsentState:()=>({necessary:true,preferences:false,analytics:false,marketing:false}),saveConsentState:state.save,clearNonEssentialStorage:state.clear,openCookiePreferences:state.open}));
type Config = {
 language:{default:string;translations:{en:Translation;de:Translation}};
 revision:number;hideFromBots:boolean;categories:Record<string,{enabled:boolean;readOnly:boolean}>;
 onConsent:(input:{cookie:{categories:string[]}})=>Promise<void>;
};
type Translation = {consentModal:Record<string,string>;preferencesModal:{sections:Array<{title:string;description:string;linkedCategory?:string}>;[key:string]:unknown}};
function frame(locale:"en"|"de",children:React.ReactNode){const value={locale,mode:"manual",isRTL:false,setLocale:vi.fn(),setLocaleMode:vi.fn(),t:(key:string)=>key} as LocaleContextValue;return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;}
async function initialize(locale="en") {const mod=await import("../../lib/cookieConsent");await mod.initCookieConsent(locale);return {mod,config:state.run.mock.calls[0]![0] as Config};}
beforeEach(()=>{
 vi.resetModules();vi.clearAllMocks();
 const w=window as Window&{__PROOVRA_CC_INITIALIZED__?:boolean;__PROOVRA_CC_PREFS_HANDLER__?:()=>void};
 if(w.__PROOVRA_CC_PREFS_HANDLER__)window.removeEventListener("proovra:open-cookie-preferences",w.__PROOVRA_CC_PREFS_HANDLER__);
 delete w.__PROOVRA_CC_INITIALIZED__;delete w.__PROOVRA_CC_PREFS_HANDLER__;
 state.run.mockImplementation(async()=>undefined);state.setLanguage.mockImplementation(async()=>true);
});
afterEach(()=>{cleanup();});
describe("German privacy controls keep the existing consent decisions",()=>{
 it("retains English default and supplies a complete German modal shape",async()=>{
  const {config}=await initialize();expect(config.language.default).toBe("en");
  const {en,de}=config.language.translations;
  expect(Object.keys(de.consentModal).sort()).toEqual(Object.keys(en.consentModal).sort());
  for(const s of Object.values(de.consentModal))expect(s.trim().length).toBeGreaterThan(0);
  expect(de.preferencesModal.sections).toHaveLength(en.preferencesModal.sections.length);
  expect(de.preferencesModal.sections.map(s=>s.linkedCategory)).toEqual(en.preferencesModal.sections.map(s=>s.linkedCategory));
  for(const s of de.preferencesModal.sections){expect(s.title.trim()).not.toBe("");expect(s.description.trim()).not.toBe("");}
 });
 it("uses server German on first initialization",async()=>{
  const {config}=await initialize("de");expect(config.language.default).toBe("de");
  expect(config.language.translations.de.consentModal.acceptNecessaryBtn).toBe("Alle ablehnen");
  expect(state.setLanguage).toHaveBeenLastCalledWith("de");
 });
 it("keeps necessary enabled/read-only and all optional categories disabled",async()=>{
  const {config}=await initialize("de");expect(config.revision).toBe(1);expect(config.hideFromBots).toBe(false);
  expect(config.categories).toEqual({necessary:{enabled:true,readOnly:true},preferences:{enabled:false,readOnly:false},analytics:{enabled:false,readOnly:false},marketing:{enabled:false,readOnly:false}});
  expect(state.apiFetch).not.toHaveBeenCalled();expect(state.save).not.toHaveBeenCalled();expect(state.clear).not.toHaveBeenCalled();
 });
 it("preserves every legal link and labels the English legal documents honestly",async()=>{
  const {config}=await initialize("de");const links=(s:string)=>Array.from(new DOMParser().parseFromString(s,"text/html").querySelectorAll('a')).map(a=>a.getAttribute('href'));
  const {en,de}=config.language.translations;
  expect(links(de.consentModal.footer)).toEqual(links(en.consentModal.footer));
  expect(links(de.preferencesModal.sections[0]!.description)).toEqual(links(en.preferencesModal.sections[0]!.description));
  expect(de.consentModal.footer).toContain("Englisch");
 });
 it("preserves a language selected before asynchronous SDK initialization",async()=>{
  const mod=await import("../../lib/cookieConsent");await mod.setConsentUiLanguage("de");await mod.initCookieConsent("en");
  expect((state.run.mock.calls[0]![0] as Config).language.default).toBe("de");expect(state.setLanguage).toHaveBeenLastCalledWith("de");
 });
 it("uses the latest choice when it changes while the SDK is loading",async()=>{
  let release!:()=>void;state.run.mockImplementation(()=>new Promise<void>(r=>{release=r;}));
  const mod=await import("../../lib/cookieConsent");const ready=mod.initCookieConsent("de");await waitFor(()=>expect(state.run).toHaveBeenCalled());
  await mod.setConsentUiLanguage("en");release();await ready;expect(state.setLanguage).toHaveBeenLastCalledWith("en");
 });
 it("serializes rapid locale changes without accepting optional categories",async()=>{
  const {mod}=await initialize("en");await Promise.all([mod.setConsentUiLanguage("de"),mod.setConsentUiLanguage("en")]);
  expect(state.setLanguage).toHaveBeenLastCalledWith("en");expect(state.apiFetch).not.toHaveBeenCalled();expect(state.save).not.toHaveBeenCalled();
 });
 it.each(["ar","fr","tr"])("keeps the existing English fallback for %s",async(locale)=>{
  const {mod,config}=await initialize(locale);expect(config.language.default).toBe("en");await mod.setConsentUiLanguage(locale);expect(state.setLanguage).toHaveBeenLastCalledWith("en");
 });
 it("sends the same consent categories and policy version only after an explicit consent callback",async()=>{
  const {config}=await initialize("de");await config.onConsent({cookie:{categories:["necessary","preferences"]}});
  expect(state.save).toHaveBeenCalledTimes(1);expect(state.save.mock.calls[0]![0]).toMatchObject({necessary:true,preferences:true,analytics:false,marketing:false,consentVersion:"unchanged-policy"});
  expect(state.apiFetch).toHaveBeenCalledWith("/v1/users/cookie-consent",expect.objectContaining({method:"POST"}));
 });
 it("localizes the launcher, preserves its action and 44px target",()=>{
  render(frame("de",<PrivacyPreferencesLauncher/>));const button=screen.getByRole("button",{name:"Datenschutzeinstellungen öffnen"});
  expect(button.style.width).toBe("44px");expect(button.style.height).toBe("44px");expect(button.lang).toBe("de");fireEvent.click(button);expect(state.open).toHaveBeenCalledTimes(1);
 });
 it("follows the app locale on an English-only document without writing preferences",async()=>{
  await initialize("en");document.documentElement.lang="en";const view=render(frame("de",<ConsentLocaleBridge/>));
  await waitFor(()=>expect(state.setLanguage).toHaveBeenLastCalledWith("de"));view.rerender(frame("en",<ConsentLocaleBridge/>));
  await waitFor(()=>expect(state.setLanguage).toHaveBeenLastCalledWith("en"));expect(state.save).not.toHaveBeenCalled();expect(document.documentElement.lang).toBe("en");
 });
});
