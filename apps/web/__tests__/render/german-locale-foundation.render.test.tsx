import React from "react";
import { renderToString } from "react-dom/server";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "@proovra/shared/i18n";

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

import RootLayout from "../../app/layout";
import { Providers, useLocale } from "../../app/providers";
import { dict } from "@proovra/shared/i18n";
import { resolveInitialLocale } from "../../lib/i18n";

function Probe() {
  const { locale, mode, t, setLocale } = useLocale();
  return <div>
    <output data-testid="locale">{locale}:{mode}</output>
    <span>{t("loginShellTitle")}</span>
    <button onClick={() => setLocale("de")}>Choose German</button>
  </div>;
}

beforeEach(() => {
  state.pathname = "/home";
  state.preferences = true;
  state.cookies = {};
  localStorage.clear();
  document.cookie = "proovra-locale=; path=/; max-age=0";
  document.cookie = "proovra-locale-mode=; path=/; max-age=0";
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("locale foundation: the server and the first provider render agree", () => {
  it.each(["en", "de", "ar", "fr", "es", "tr", "ru"] as const)("renders %s copy before effects", (locale: Locale) => {
    const html = renderToString(<Providers initialLocale={locale} initialLocaleMode="manual"><Probe /></Providers>);
    const markup = document.createElement("div");
    markup.innerHTML = html;
    const expected = locale === "de" ? "de" : "en";
    expect(markup.querySelector("output")?.textContent).toBe(`${expected}:manual`);
    expect(markup.textContent).toContain(dict[expected].loginShellTitle);
  });

  it("passes the German cookie to the real provider from the root layout", async () => {
    state.cookies = { "proovra-locale": "de", "proovra-locale-mode": "manual" };
    const root = await RootLayout({ children: <Probe /> });
    const html = renderToString(root);
    expect(root.props.lang).toBe("de");
    expect(root.props.dir).toBe("ltr");
    expect(html).toContain(dict.de.loginShellTitle);
    expect(html).not.toContain(dict.en.loginShellTitle);
  });

  it("keeps translated marketing routes German and unavailable documents English", async () => {
    state.cookies = { "proovra-locale": "de", "proovra-locale-mode": "manual" };
    for (const pathname of ["/pricing", "/platform", "/technology", "/about", "/why-proovra", "/for-lawyers", "/for-insurance", "/for-investigations", "/for-journalism", "/for-compliance", "/for-government", "/legal/security", "/legal/verification-methodology", "/legal/verification-disclaimer", "/legal/evidence-handling", "/legal/direct-web-capture", "/legal/screen-capture", "/legal/ai-use-policy","/legal/privacy","/legal/terms","/legal/cookies","/legal/dpa","/legal/subprocessors","/legal/legal-changelog"]) {
      state.pathname = pathname;
      const root = await RootLayout({ children: null });
      expect(root.props.lang).toBe("de");
      expect(root.props.dir).toBe("ltr");
    }
    for (const pathname of ["/privacy", "/legal/unavailable-current-policy"]) {
      state.pathname = pathname;
      const root = await RootLayout({ children: null });
      expect(root.props.lang).toBe("en");
      expect(root.props.dir).toBe("ltr");
    }
  });

  it("does not write the server fallback over a saved browser choice", async () => {
    localStorage.setItem("proovra-locale", "de");
    localStorage.setItem("proovra-locale-mode", "manual");
    const writes = vi.spyOn(Storage.prototype, "setItem");
    render(<Providers initialLocale="en"><Probe /></Providers>);
    await waitFor(() => expect(screen.getByTestId("locale").textContent).toBe("de:manual"));
    const localeWrites = writes.mock.calls.filter(([key]) => key === "proovra-locale");
    expect(localeWrites.length).toBeGreaterThan(0);
    expect(localeWrites.every(([, value]) => value === "de")).toBe(true);
    expect(document.documentElement.lang).toBe("de");
  });

  it("keeps German session selection without persisting when preferences consent is absent", async () => {
    state.preferences = false;
    const writes = vi.spyOn(Storage.prototype, "setItem");
    render(<Providers><Probe /></Providers>);
    await act(async () => screen.getByRole("button", { name: "Choose German" }).click());
    expect(screen.getByTestId("locale").textContent).toBe("de:manual");
    expect(writes.mock.calls.some(([key]) => key.startsWith("proovra-locale"))).toBe(false);
    expect(document.cookie).not.toContain("proovra-locale=");
  });

  it("still follows the device when Auto was explicitly chosen", async () => {
    vi.spyOn(window.navigator, "language", "get").mockReturnValue("de-DE");
    localStorage.setItem("proovra-locale-mode", "auto");
    render(<Providers initialLocale="en" initialLocaleMode="auto"><Probe /></Providers>);
    await waitFor(() => expect(screen.getByTestId("locale").textContent).toBe("de:auto"));
  });

  it("does not throw when localStorage reads are blocked, and uses the German cookie", () => {
    document.cookie = "proovra-locale=de; path=/";
    document.cookie = "proovra-locale-mode=manual; path=/";
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });
    expect(resolveInitialLocale()).toEqual({ locale: "de", mode: "manual" });
  });

  it("keeps first visits English even on a German device", () => {
    vi.spyOn(window.navigator, "language", "get").mockReturnValue("de-DE");
    expect(resolveInitialLocale()).toEqual({ locale: "en", mode: "manual" });
  });
});
