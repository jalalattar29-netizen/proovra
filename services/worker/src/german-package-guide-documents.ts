/** Reading copies only. Never applies language changes to canonical records or signed material. */
export const GERMAN_PACKAGE_GUIDE_PATHS = [
  'README.de.txt',
  'package-manifest.verify.de.txt',
  'certifications/custodian-declaration-template.de.md',
  'certifications/qualified-person-certification-template.de.md',
  'certifications/system-process-declaration.de.md',
  'custody/attestation-verification.de.md',
] as const;
export type GermanPackageGuidePath = (typeof GERMAN_PACKAGE_GUIDE_PATHS)[number];
export function germanGuideReadingCopy(originalPath: string, text: string): string {
  return `DEUTSCHE LESEFASSUNG\nOriginaldokument: ${originalPath}\n\nDiese Fassung übersetzt die Erläuterungen. Kennungen, Dateinamen, Hashwerte, Zeitangaben, Befehle und Originalwerte bleiben unverändert. Sie ändert weder Originaldateien noch den ausgestellten Bericht oder kryptografische Prüfmaterialien. Erklärungsvorlagen sind auszufüllende Vorlagen, keine bereits abgegebenen oder signierten Erklärungen.\n\n${text}`;
}
export function buildGermanManifestVerificationGuide(expectedSha256: string): string {
  return `PROOVRA – Prüfung des Paketmanifests\n\nManifestdatei:\npackage-manifest.json\n\nErwarteter SHA-256-Wert:\n${expectedSha256}\n\nPrüfbefehl:\nsha256sum package-manifest.json\n\nDas Ergebnis muss dem oben angegebenen SHA-256-Wert und dem Feld manifestSha256 in package-manifest.sig entsprechen.\n`;
}
