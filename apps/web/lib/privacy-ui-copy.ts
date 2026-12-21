export const PRIVACY_UI_COPY = {
  en: { open: "Open privacy preferences", title: "Privacy preferences" },
  de: { open: "Datenschutzeinstellungen öffnen", title: "Datenschutzeinstellungen" },
} as const;
export function privacyUiCopy(locale: string) {
  return PRIVACY_UI_COPY[locale === "de" ? "de" : "en"];
}
