"use client";

import { useEffect, useMemo, useState } from "react";

import { GlobalFailureContent } from "../components/feedback/GlobalFailureContent";
import { LocaleContext } from "../lib/locale-context";
import { resolveInitialLocale, translations } from "../lib/i18n";
import { documentLanguage } from "../lib/i18n-english-only";
import { captureException } from "../lib/sentry";

/**
 * Global error boundary — catches failures in the root layout ITSELF.
 * Next.js renders this INSTEAD of the root layout, so it must provide its
 * own <html>/<body> and cannot rely on app CSS. `ProovraSystemState` is
 * fully self-styled (inline), so it renders correctly with no stylesheet.
 * Kept intentionally self-contained + robust so a layout crash never
 * recursively fails (no MarketingHeader/Footer here).
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureException(error, { feature: "web_root_global_error" });
  }, [error]);

  const [locale, setBoundaryLocale] = useState<"en" | "de">("en");
  useEffect(() => {
    const selected = resolveInitialLocale().locale;
    setBoundaryLocale(documentLanguage(selected, window.location.pathname).lang === "de" ? "de" : "en");
  }, []);
  const context = useMemo(() => ({locale, mode: "manual" as const, setLocale: () => {}, setLocaleMode: () => {}, t: (key: keyof typeof translations.en) => translations[locale][key], isRTL: false}), [locale]);
  return (
    <LocaleContext.Provider value={context}>
    <html lang={locale}>
      <body style={{ margin: 0, background: "#F7F8FC" }}>
        <GlobalFailureContent context="public" locale={locale} supportReference={error.digest} reset={reset} />
      </body>
    </html>
    </LocaleContext.Provider>
  );
}
