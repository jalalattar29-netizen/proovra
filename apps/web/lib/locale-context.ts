"use client";

// The one locale context, separated from auth/providers so shared UI can read
// the active language without importing the root that mounts that same UI.
import { createContext, useContext } from "react";
import { translations, type Locale, type LocaleMode } from "./i18n";

export type TranslationKey = keyof (typeof translations)["en"];
export type LocaleContextValue = {
  locale: Locale;
  mode: LocaleMode;
  setLocale: (locale: Locale) => void;
  setLocaleMode: (mode: LocaleMode) => void;
  t: (key: TranslationKey) => string;
  isRTL: boolean;
};

export const LocaleContext = createContext<LocaleContextValue | null>(null);

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error("LocaleContext missing");
  return ctx;
}

export function useOptionalLocale(): Locale {
  return useContext(LocaleContext)?.locale ?? "en";
}

const englishT = (key: TranslationKey): string => translations.en[key];

export function useT(): (key: TranslationKey) => string {
  return useContext(LocaleContext)?.t ?? englishT;
}
