import { evidenceStatus } from "./text";

const labels = new Map<string, string>([
  ["Current", "Aktuell"], ["Active", "Aktiv"], ["None", "Keine"],
  ["Healthy", "In Ordnung"], ["Eligible", "Zulässig"], ["Pending", "Ausstehend"],
  ["Unassigned", "Nicht zugewiesen"], ["Unknown", "Unbekannt"], ["Recorded", "Erfasst"],
  ["Compliance export", "Compliance-Export"], ["Verification package", "Verifizierungspaket"],
  ["Immutable", "Unveränderlich"], ["Bound", "Gebunden"], ["Expired", "Abgelaufen"],
  ["Yes", "Ja"], ["No", "Nein"], ["Lead", "Hauptdatei"],
  ["Storage governance drift", "Abweichung von der Speicherrichtlinie"],
]);

// Only for application-owned labels. Never pass filenames or free-form metadata.
export function displayStatus(value: string, locale: string): string {
  if (locale !== "de") return value;
  return labels.get(value) ?? evidenceStatus(value, locale).replace(/^Active [(]([0-9]+)[)]$/, "Aktiv ($1)");
}

const recordStates = new Map([
  ["CREATED", "Erstellt"], ["UPLOADING", "Upload läuft"], ["UPLOADED", "Hochgeladen (Altbestand)"],
  ["SIGNED", "Signiert"], ["REPORTED", "Bericht erstellt"], ["FAILED_HASH_MISMATCH", "Integritätsprüfung fehlgeschlagen"],
]);

const statusRows = new Set([
  "Recorded integrity", "Digital signature", "Trusted timestamp", "Bitcoin anchoring",
  "Bitcoin anchoring detail", "Bitcoin anchoring boundary", "Multipart upload", "Hash chain",
]);

export function technicalValue(row: {label: string; value: string; mono?: boolean; copyable?: boolean}, locale: string): string {
  if (row.mono || row.copyable || locale !== "de") return row.value;
  if (row.label === "Current evidence status") return recordStates.get(row.value) ?? row.value;
  if (!statusRows.has(row.label)) return row.value;
  return displayStatus(row.value, locale);
}
