"use client";
import { availableWebLocale } from "../lib/i18n";

import ConsentLocaleBridge from "../components/privacy/ConsentLocaleBridge";
import PrivacyPreferencesLauncher from "../components/privacy/PrivacyPreferencesLauncher";
import ContractSkewNotice from "../components/ContractSkewNotice";

import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { documentLanguage } from "../lib/i18n-english-only";
import { LocaleContext, type LocaleContextValue } from "../lib/locale-context";
export { useLocale, useOptionalLocale, useT } from "../lib/locale-context";
export type { TranslationKey } from "../lib/locale-context";
import {
  clearLocaleCookies,
  resolveInitialLocale,
  translations,
  writeLocaleCookies,
  type Locale,
  type LocaleMode,
} from "../lib/i18n";
import { apiFetch, setActiveWorkspaceId, setApiToken } from "../lib/api";
import { initSentry } from "../lib/sentry";
import { ToastProvider } from "../components/ui";
import { ConfirmActionProvider } from "../components/ui/ConfirmActionModal";
import {
  getCookieConsentEventName,
  readCookieConsentState,
  hasAnalyticsConsent,
  hasPreferencesConsent,
  isCookieConsentSyncedForUser,
  markCookieConsentSyncedForUser,
} from "../lib/consent";

type AuthUser = {
  id: string;
  email?: string | null;
  displayName?: string | null;
  provider: string;
  platformRole?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  avatarUrl?: string | null;
  locale?: string | null;
  timezone?: string | null;
  country?: string | null;
  bio?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

type AuthContextValue = {
  token: string | null;
  user: AuthUser | null;
  setToken: (token: string | null) => void;
  refreshMe: () => Promise<void>;
  updateUser: (next: AuthUser | null) => void;
  authReady: boolean;
  hasSession: boolean;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("AuthContext missing");
  return ctx;
}

/**
 * Migration cleanup: older builds persisted the auth JWT under this key.
 * Authentication is now strictly cookie-based (HttpOnly `proovra_session`).
 * Remove any stale value on boot so it cannot be read by extensions/scripts.
 */
function clearLegacyAuthStorage(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem("proovra-token");
  } catch {
    // ignore
  }
}

async function fetchMe(): Promise<AuthUser | null> {
  try {
    const me = await apiFetch("/v1/users/me", { method: "GET" });
    return (me?.user ?? null) as AuthUser | null;
  } catch {
    try {
      const me = await apiFetch("/v1/auth/me", { method: "GET" });
      return (me?.user ?? null) as AuthUser | null;
    } catch {
      return null;
    }
  }
}

export function Providers({
  children,
  initialLocale = "en",
  initialLocaleMode = "manual",
}: {
  children: React.ReactNode;
  initialLocale?: Locale;
  initialLocaleMode?: LocaleMode;
}) {
  // Match the request's locale before hydration; browser storage is reconciled
  // after mount. Do not persist the server fallback before that read finishes.
  const [locale, setLocaleState] = useState<Locale>(availableWebLocale(initialLocale));
  const [mode, setModeState] = useState<LocaleMode>(initialLocaleMode);
  const [localeReady, setLocaleReady] = useState(false);
  const pathname = usePathname();

  const [token, setTokenState] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const { locale: resolvedLocale, mode: resolvedMode } = resolveInitialLocale();
      setLocaleState(resolvedLocale);
      setModeState(resolvedMode);
      setLocaleReady(true);
    }

    const maybeInitSentry = () => {
      if (hasAnalyticsConsent()) {
        initSentry();
      }
    };

    maybeInitSentry();

    if (typeof window === "undefined") return;

    const onConsentChanged = () => {
      maybeInitSentry();
    };

    const eventName = getCookieConsentEventName();
    window.addEventListener(eventName, onConsentChanged);

    return () => {
      window.removeEventListener(eventName, onConsentChanged);
    };
  }, []);

  useEffect(() => {
    if (typeof document === "undefined" || !localeReady) return;

    // PRO-PW-10 (DEC-31) — an English-only public page stays English and
    // left-to-right whatever the chosen locale; elsewhere the locale decides.
    // The same rule the root layout renders from (no first-frame flip).
    const doc = documentLanguage(locale, pathname);
    document.documentElement.lang = doc.lang;
    document.documentElement.dir = doc.dir;
    // Keep installation metadata aligned when language changes without a reload.
    const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (manifest) {
      const target = doc.lang === "de" ? "/manifest-de.webmanifest" : "/manifest.webmanifest";
      if (manifest.getAttribute("href") !== target) manifest.setAttribute("href", target);
    }

    // Locale + locale-mode are functional preferences. Only persist when
    // the user has granted preferences consent; otherwise behaviour stays
    // in-memory for the current session.
    if (!hasPreferencesConsent()) {
      // If consent was withdrawn, the mirror must go with the stored keys —
      // otherwise the server would keep rendering a preference the user has
      // asked us to forget.
      clearLocaleCookies();
      return;
    }
    try {
      localStorage.setItem("proovra-locale", locale);
      localStorage.setItem("proovra-locale-mode", mode);
    } catch {
      // ignore
    }
    // The COOKIE is what lets the root layout render the correct `dir` in the
    // HTML it sends. Without it the server can only guess LTR and the first
    // frame of every page is the console laid out the wrong way round.
    writeLocaleCookies(locale, mode);
  }, [locale, mode, pathname, localeReady]);

  const localeValue = useMemo<LocaleContextValue>(() => {
    const isRTL = locale === "ar";
    const currentTranslations = translations[locale] || translations.en;

    const t = (key: keyof (typeof translations)["en"]) =>
      currentTranslations[key as keyof typeof currentTranslations] || translations.en[key];

    const setLocale = (newLocale: Locale) => setLocaleState(availableWebLocale(newLocale));
    const setLocaleMode = (newMode: LocaleMode) => setModeState(newMode);

    return { locale, mode, setLocale, setLocaleMode, t, isRTL };
  }, [locale, mode]);

  const authValue = useMemo<AuthContextValue>(() => {
    const setToken = (next: string | null) => {
      setTokenState(next);
      // Push to the in-memory token slot in lib/api so subsequent apiFetch
      // calls can attach Authorization until the session cookie is in flight
      // / used by the next page load. Never persisted to storage.
      setApiToken(next ?? null);
      if (!next) {
        setUser(null);
        // The workspace binding is part of the session. Clearing the
        // credential without clearing it would leave the next sign-in's very
        // first requests naming the PREVIOUS operator's workspace — refused by
        // the server, but a confusing refusal and a needless disclosure of
        // which workspace the last person was in.
        setActiveWorkspaceId(null);
      }
    };

    const updateUser = (next: AuthUser | null) => setUser(next);

    const refreshMe = async () => {
      try {
        const meUser = await fetchMe();
        setUser(meUser);
      } catch {
        // keep previous user
      }
    };

    const hasSession = Boolean(user || token);

    return {
      token,
      user,
      setToken,
      refreshMe,
      updateUser,
      authReady,
      hasSession,
    };
  }, [token, user, authReady]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // One-time best-effort scrub of the legacy localStorage auth token.
    // Authentication now relies on the HttpOnly `proovra_session` cookie.
    clearLegacyAuthStorage();

    void (async () => {
      try {
        const meUser = await fetchMe();
        setUser(meUser);
      } finally {
        setAuthReady(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (!authReady || !user?.id) return;

    const consent = readCookieConsentState();
    if (!consent) return;

    if (isCookieConsentSyncedForUser(user.id)) {
      return;
    }

    void apiFetch("/v1/users/cookie-consent", {
      method: "POST",
      body: JSON.stringify({
        consentVersion: consent.consentVersion,
        necessary: consent.necessary,
        analytics: consent.analytics,
        marketing: consent.marketing,
        preferences: consent.preferences,
      }),
    })
      .then(() => {
        markCookieConsentSyncedForUser(user.id);
      })
      .catch(() => {
        // ignore
      });
  }, [authReady, user?.id]);

  return (
    <AuthContext.Provider value={authValue}>
      <LocaleContext.Provider value={localeValue}>
        <ConsentLocaleBridge />
        <PrivacyPreferencesLauncher />
        <ToastProvider>
          <ConfirmActionProvider>{children}</ConfirmActionProvider>
          {/* AUD-32 — tells an open tab its build is older than the API contract. */}
          <ContractSkewNotice />
        </ToastProvider>
      </LocaleContext.Provider>
    </AuthContext.Provider>
  );
}