import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleContext, type LocaleContextValue } from "../../lib/locale-context";
import { HOME_MESSAGES, homeMarketingText } from "../../lib/marketing/home-copy";
import { documentLanguage, isEnglishOnlyPublicPath } from "../../lib/i18n-english-only";
import { HeroV2 } from "../../components/marketing/hero-v2/HeroV2";
import { VerifyInstantly } from "../../components/marketing/VerifyInstantly";
import { ImportantClarification } from "../../components/marketing/ImportantClarification";
import { EnterpriseFooter } from "../../components/marketing/EnterpriseFooter";
import { EvidenceLifecycle } from "../../components/marketing/EvidenceLifecycle";
import { EvidenceOperations } from "../../components/marketing/EvidenceOperations";
import { IntegrationsComplianceSection } from "../../components/marketing/IntegrationsComplianceSection";
import { PlatformDashboardPreview } from "../../components/marketing/PlatformDashboardPreview";
import { MarketingHeader } from "../../components/marketing/MarketingHeader";
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({push}), usePathname: () => "/" }));
vi.mock("../../app/providers", async () => {
  const ctx=await import("../../lib/locale-context");
  return {useLocale:ctx.useLocale, useAuth:()=>({hasSession:false})};
});
vi.mock("../../components/analytics/PublicPageView",()=>({default:()=>null}));
afterEach(() => {cleanup(); push.mockClear();});
function view(locale: "en" | "de", child: React.ReactNode) {
  const value = {locale, mode: "manual", setLocale: vi.fn(), setLocaleMode: vi.fn(), t: (key:string)=>key, isRTL:false} as LocaleContextValue;
  return render(<LocaleContext.Provider value={value}>{child}</LocaleContext.Provider>);
}
describe("German homepage and owned illustrations", () => {
  it("keeps English copy as the default and translates only owned display text", () => {
    for (const row of HOME_MESSAGES) {
      expect(row.de.trim().length).toBeGreaterThan(0);
      expect(homeMarketingText(row.en,"en")).toBe(row.en);
      expect(homeMarketingText(row.en,"de")).toBe(row.de);
    }
    expect(new Set(HOME_MESSAGES.map(r=>r.en)).size).toBe(HOME_MESSAGES.length);
    expect(homeMarketingText("Unknown customer name", "de")).toBe("Unknown customer name");
    expect(homeMarketingText("  Verify  ","de")).toBe("  Verifizieren  ");
    expect(homeMarketingText(123,"de")).toBe(123);
  });
  it("enables German on completed public pages and retains untranslated public guards", () => {
    expect(documentLanguage("de","/")).toEqual({lang:"de",dir:"ltr"});
    for(const locale of ["ar","fr","tr"]) expect(documentLanguage(locale,"/")).toEqual({lang:"en",dir:"ltr"});
    for(const route of ["/faq","/about","/platform","/technology","/why-proovra","/pricing","/for-lawyers","/for-insurance","/for-investigations","/for-journalism","/for-compliance","/for-government","/trust"]) {
      expect(isEnglishOnlyPublicPath(route,"de")).toBe(false);
      expect(documentLanguage("de",route)).toEqual({lang:"de",dir:"ltr"});
      for(const locale of ["ar","fr","tr"]) expect(documentLanguage(locale,route)).toEqual({lang:"en",dir:"ltr"});
    }
    for(const route of ["/legal/security","/legal/verification-methodology","/legal/verification-disclaimer","/legal/evidence-handling","/legal/direct-web-capture","/legal/screen-capture","/legal/ai-use-policy","/legal/privacy","/legal/terms","/legal/cookies","/legal/dpa","/legal/subprocessors","/legal/legal-changelog"]) {
      expect(isEnglishOnlyPublicPath(route,"de")).toBe(false);
      expect(documentLanguage("de",route)).toEqual({lang:"de",dir:"ltr"});
    }
    for(const route of ["/privacy","/legal/unavailable-current-policy"]) {
      expect(isEnglishOnlyPublicPath(route,"de")).toBe(true);
      expect(documentLanguage("de",route)).toEqual({lang:"en",dir:"ltr"});
    }
  });
  it("renders German hero with original destinations and untouched example identifiers", () => {
    const {container}=view("de",<HeroV2/>);
    expect(screen.getByRole("heading",{level:1}).textContent).toContain("Überprüfbare Fakten.");
    expect(screen.getByRole("link",{name:/Beispielbericht ansehen/}).getAttribute("href")).toBe("/brand/sample-report.pdf");
    expect(screen.getByRole("link",{name:"Demo anfragen"}).getAttribute("href")).toBe("/request-demo");
    expect(container.textContent).toContain("IMG_7421.MP4");
    expect(container.textContent).toContain("Beispielbericht auf Englisch");
    expect(container.querySelector("section")?.lang).toBe("de");
  });
  it("translates desktop and mobile navigation, preserves links and labels partial scope", () => {
    const {container}=view("de",<MarketingHeader/>);
    expect(container.querySelector("header")?.getAttribute("lang")).toBe("de");
    expect(screen.getAllByRole("link",{name:"Preise"})[0].getAttribute("href")).toBe("/pricing");
    fireEvent.click(screen.getAllByRole("button",{name:/Sprache —/})[0]);
    expect(screen.getByRole("menu").textContent).toContain("Deutsch");
    expect(container.querySelector("[data-language-scope]")?.textContent).not.toContain("Diese Seite ist nur");
    fireEvent.keyDown(document,{key:"Escape"});
    fireEvent.click(screen.getByRole("button",{name:"Menü öffnen"}));
    expect(screen.getByRole("navigation",{name:"Mobile Navigation"}).textContent).toContain("Technologie");
    fireEvent.click(screen.getByRole("button",{name:"Menü schließen"}));
    expect(screen.queryByRole("navigation",{name:"Mobile Navigation"})).toBeNull();
  });
  it("retains the English hero", () => {
    view("en",<HeroV2/>);
    expect(screen.getByRole("heading",{level:1}).textContent).toContain("Evidence integrity.");
    expect(screen.getByRole("link",{name:"Request a demo"}).getAttribute("href")).toBe("/request-demo");
  });
  it("translates verification errors without translating input or changing routing", () => {
    view("de",<VerifyInstantly/>);
    fireEvent.click(screen.getByRole("button",{name:"Jetzt verifizieren"}));
    expect(screen.getByRole("alert").textContent).toBe("Geben Sie einen Verifizierungslink oder eine Referenz ein.");
    const input=screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input,{target:{value:"https://app.proovra.com/verify/pvr_abc123"}});
    fireEvent.click(screen.getByRole("button",{name:"Jetzt verifizieren"}));
    expect(input.value).toBe("https://app.proovra.com/verify/pvr_abc123");
    expect(push).toHaveBeenCalledWith("/verify/pvr_abc123");
  });
  it("preserves limits of verification, legal-document language and example context", () => {
    const {container}=view("de",<><ImportantClarification/><EnterpriseFooter/><PlatformDashboardPreview/></>);
    expect(container.textContent).toContain("Sie begründet für sich allein weder den Wahrheitsgehalt");
    expect(container.textContent).toContain("Rechtstexte und verlinkte Unterseiten");
    expect(container.textContent).toContain("kein Live-Systemstatus");
    expect(container.textContent).toContain("33 TSA-Zeitstempel fehlgeschlagen");
    expect(container.querySelector('a[href="/legal/privacy"]')).not.toBeNull();
  });
  it("translates lifecycle, operations and integration descriptions without changing source IDs", () => {
    const {container}=view("de",<><EvidenceLifecycle/><EvidenceOperations/><IntegrationsComplianceSection/></>);
    expect(container.textContent).toContain("Aufbewahrung");
    expect(screen.getByRole("region",{name:"Phasen des Beweislebenszyklus"}).getAttribute("tabindex")).toBe("0");
    expect(container.textContent).toContain("Einreichungslink");
    expect(container.textContent).toContain("DSGVO-Unterstützung");
    expect(container.textContent).toContain("Microsoft 365");
    expect(container.textContent).toContain("Schadenfall: CLM-2025-00124");
  });
});
