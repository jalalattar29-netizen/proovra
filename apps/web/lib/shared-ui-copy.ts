// Shared control chrome only. Callers still own titles, messages and reasons;
// opaque identifiers, confirmation phrases and source evidence are never translated.
const EN = {
  tableLabel: "Table", tableActions: "Actions", tableOpen: "Open", tableEmpty: "No records to display.",
  language: "Language", languageSelector: "Language selector", languageMenu: "Language selector menu", selectLanguage: "Select language", auto: "Auto", partialTranslation: "Partial translation",
  englishOnlyPage: "This page is in English only. Your choice applies to the parts of PROOVRA that are translated.",
  englishOnlyParts: "Parts of PROOVRA, including reports and legal documents, are in English only.",
  notifications: "Notifications", closeModal: "Close modal", opensNewTab: "opens in a new tab",
  confirm: "Confirm", cancel: "Cancel", working: "Working…", close: "Close",
  select: "Select…", dismissNotification: "Dismiss notification",
  typePrefix: "Type", typeSuffix: "to confirm:",
  supportReference: "Support reference", copySupportReference: "Copy support reference",
  copy: "Copy", copied: "Copied",
  artifactsTitle: "Artifacts & Versions", artifactsDescription: "Latest and prior generated materials",
  pdfReports: "PDF reports", verificationPackages: "Verification Packages",
  noReportVersions: "No report versions are recorded in the current response.",
  noPackageVersions: "No verification package versions are recorded in the current response.",
  latest: "Latest", immutableRecorded: "Immutable recorded", downloadVersion: "Download v",
  certifiesReport: "Certifies report v", sealed: "sealed",
  olderFormat: "older format; anchoring not chain-checked",
  retrying: "Retrying…", requesting: "Requesting…",
};
export type SharedUiCopy = { [K in keyof typeof EN]: string };
const DE: SharedUiCopy = {
  tableLabel: "Tabelle", tableActions: "Aktionen", tableOpen: "Öffnen", tableEmpty: "Keine Datensätze vorhanden.",
  language: "Sprache", languageSelector: "Sprachauswahl", languageMenu: "Menü zur Sprachauswahl", selectLanguage: "Sprache auswählen", auto: "Automatisch", partialTranslation: "Teilweise übersetzt",
  englishOnlyPage: "Diese Seite ist nur auf Englisch verfügbar. Ihre Sprachauswahl gilt für die übersetzten Bereiche von PROOVRA.",
  englishOnlyParts: "Teile von PROOVRA, darunter Berichte und rechtliche Dokumente, sind nur auf Englisch verfügbar.",
  notifications: "Benachrichtigungen", closeModal: "Dialog schließen", opensNewTab: "öffnet in einem neuen Tab",
  confirm: "Bestätigen", cancel: "Abbrechen", working: "Wird bearbeitet …", close: "Schließen",
  select: "Auswählen …", dismissNotification: "Benachrichtigung schließen",
  typePrefix: "Geben Sie", typeSuffix: "zur Bestätigung ein:",
  supportReference: "Supportreferenz", copySupportReference: "Supportreferenz kopieren",
  copy: "Kopieren", copied: "Kopiert",
  artifactsTitle: "Artefakte & Versionen", artifactsDescription: "Aktuelle und frühere erstellte Unterlagen",
  pdfReports: "PDF-Berichte", verificationPackages: "Verifizierungspakete",
  noReportVersions: "In der aktuellen Antwort sind keine Berichtsversionen verzeichnet.",
  noPackageVersions: "In der aktuellen Antwort sind keine Versionen von Verifizierungspaketen verzeichnet.",
  latest: "Aktuellste Version", immutableRecorded: "Unveränderliche Speicherung verzeichnet", downloadVersion: "Version herunterladen: v",
  certifiesReport: "Bestätigt Bericht v", sealed: "versiegelt",
  olderFormat: "älteres Format; Verankerung nicht gegen die Blockchain geprüft",
  retrying: "Erneuter Versuch …", requesting: "Wird angefordert …",
};
export const SHARED_UI_COPY = { en: EN, de: DE } as const;
export function sharedUiCopyFor(locale: string | null | undefined): SharedUiCopy {
  return locale === "de" ? DE : EN;
}
