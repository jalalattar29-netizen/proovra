import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pathname: "/home",
  preferences: true,
  cookies: {} as Record<string, string>,
}));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => state.cookies[name] ? { value: state.cookies[name] } : undefined }),
  headers: async () => ({ get: () => state.pathname }),
}));
vi.mock("../../app/fonts", () => ({
  jakarta: { variable: "jakarta" }, headerFont: { variable: "header" },
  notoArabic: { variable: "arabic" }, FONT_STRATEGY: "system",
}));
vi.mock("../../app/globals.css", () => ({}));
vi.mock("../../app/CookieConsentInit", () => ({ default: () => null }));
vi.mock("../../components/privacy/PrivacyPreferencesLauncher", () => ({ default: () => null }));
vi.mock("../../components/pwa/ServiceWorkerUpdatePrompt", () => ({ default: () => null }));
vi.mock("../../components/ContractSkewNotice", () => ({ default: () => null }));
vi.mock("../../lib/api", () => ({
  apiBaseUrl: () => "https://api.example.test",
  apiFetch: vi.fn(async () => ({ user: null })),
  setApiToken: vi.fn(), setActiveWorkspaceId: vi.fn(),
}));
vi.mock("../../lib/sentry", () => ({ initSentry: vi.fn() }));
vi.mock("../../components/ui", () => ({
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/ui/ConfirmActionModal", () => ({
  ConfirmActionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../lib/consent", () => ({
  getCookieConsentEventName: () => "test-consent",
  hasAnalyticsConsent: () => false,
  hasPreferencesConsent: () => state.preferences,
  readCookieConsentState: () => null,
  isCookieConsentSyncedForUser: () => false,
  markCookieConsentSyncedForUser: vi.fn(),
}));


import {generateMetadata} from '../../app/layout';
import {Providers,useLocale} from '../../app/providers';
import {LocaleContext} from '../../lib/locale-context';
import {GlobalFailureContent} from '../../components/feedback/GlobalFailureContent';
import {dict} from '@proovra/shared/i18n';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
afterEach(()=>{cleanup();document.querySelectorAll('link[rel="manifest"]').forEach(n=>n.remove());});
beforeEach(()=>{state.pathname='/home';state.cookies={};state.preferences=true;localStorage.clear();for(const n of ['proovra-locale','proovra-locale-mode'])document.cookie=n+'=; Max-Age=0; path=/';});
describe('German installation identity and fallback surfaces',()=>{
 it.each([{locale:'en',path:'/home',expected:'/manifest.webmanifest'},{locale:'de',path:'/',expected:'/manifest-de.webmanifest'},{locale:'de',path:'/home',expected:'/manifest-de.webmanifest'},{locale:'de',path:'/intake/example',expected:'/manifest-de.webmanifest'},{locale:'de',path:'/admin',expected:'/manifest.webmanifest'},{locale:'de',path:'/admin/users',expected:'/manifest.webmanifest'}])('server manifest matches $locale $path',async({locale,path,expected})=>{state.pathname=path;state.cookies={'proovra-locale':locale,'proovra-locale-mode':'manual'};const metadata=await generateMetadata();expect(metadata.manifest).toBe(expected);expect(metadata.icons).toBeTruthy();});
 it('keeps the existing app id, scope, start URL and all icon descriptors',()=>{const read=(name:string)=>JSON.parse(readFileSync(fileURLToPath(new URL('../../public/'+name,import.meta.url)),'utf8'));const en=read('manifest.webmanifest'),de=read('manifest-de.webmanifest');const {lang,description,...rest}=de;const {description:englishDescription,...englishRest}=en;expect(rest).toEqual(englishRest);expect(lang).toBe('de');expect(description).not.toBe(englishDescription);});
 it.each(['en','de'] as const)('global recovery controls retain callbacks and destination URLs in %s',locale=>{const reset=vi.fn(),context={locale,mode:'manual' as const,setLocale:vi.fn(),setLocaleMode:vi.fn(),t:(key:keyof typeof dict.en)=>dict[locale][key],isRTL:false};render(<LocaleContext.Provider value={context}><GlobalFailureContent locale={locale} reset={reset} supportReference="ORIGINAL-REFERENCE"/></LocaleContext.Provider>);const label=locale==='de'?'Erneut versuchen':'Try again';screen.getByRole('button',{name:label}).click();expect(reset).toHaveBeenCalledTimes(1);expect(screen.getByRole('link',{name:locale==='de'?'Zur Startseite':'Go to homepage'}).getAttribute('href')).toBe('/');expect(screen.getByRole('link',{name:locale==='de'?'Support kontaktieren':'Contact support'}).getAttribute('href')).toBe('/support');expect(screen.getByText('ORIGINAL-REFERENCE')).toBeTruthy();});
 it.each([true,false])('live language switch updates the existing install link; preferences consent=%s',async preferences=>{state.preferences=preferences;const link=document.createElement('link');link.rel='manifest';link.href='/manifest.webmanifest';document.head.append(link);function Probe(){const c=useLocale();return <><button onClick={()=>c.setLocale('de')}>German</button><button onClick={()=>c.setLocale('en')}>English</button></>;}render(<Providers initialLocale="en"><Probe/></Providers>);await act(async()=>screen.getByRole('button',{name:'German'}).click());await waitFor(()=>expect(link.getAttribute('href')).toBe('/manifest-de.webmanifest'));await act(async()=>screen.getByRole('button',{name:'English'}).click());await waitFor(()=>expect(link.getAttribute('href')).toBe('/manifest.webmanifest'));if(!preferences)expect(localStorage.getItem('proovra-locale')).toBeNull();});
});
