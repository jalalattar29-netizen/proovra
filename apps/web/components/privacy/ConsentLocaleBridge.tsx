"use client";
import { useEffect } from "react";
import { useOptionalLocale } from "../../lib/locale-context";

/** Read the same in-memory choice as the app, even on an English-only document. */
export default function ConsentLocaleBridge() {
  const locale = useOptionalLocale();
  useEffect(() => {
    let cancelled = false;
    void import("../../lib/cookieConsent").then(async (mod) => {
      if (!cancelled) await mod.setConsentUiLanguage(locale);
    }).catch((error: unknown) => {
      console.warn("[cookie-consent] language update failed", error);
    });
    return () => { cancelled = true; };
  }, [locale]);
  return null;
}
