"use client";
import { useOptionalLocale } from "../locale-context";
import { homeMarketingText } from "./home-copy";

export function useHomeMarketingCopy() {
  const locale = useOptionalLocale() === "de" ? "de" : "en";
  return { locale, text: <T,>(value: T): T => homeMarketingText(value, locale) };
}
