const phrases = new Map([
  ["Reviews with a decision · 7 days", "Entschiedene Prüfungen · 7 Tage"],
  ["No data yet.", "Noch keine Daten."],
  ["No review was decided in the last 7 days.", "In den letzten 7 Tagen wurde keine Prüfung entschieden."],
  ["No review was decided or escalated in the last 7 days.", "In den letzten 7 Tagen wurde keine Prüfung entschieden oder eskaliert."],
  ["No QC samples yet in the last 7 days.", "Keine Qualitätsstichproben in den letzten 7 Tagen."],
  ["No review was completed in the last 7 days.", "In den letzten 7 Tagen wurde keine Prüfung abgeschlossen."],
  ["No escalation was resolved in this range.", "In diesem Zeitraum wurde keine Eskalation gelöst."],
]);

export function monitoringMeta(text: string, locale: string): string {
  if (locale !== "de") return text;
  return phrases.get(text) ?? text
    .replace(/^Last (\d+) days$/, "Letzte $1 Tage")
    .replace(/^Of (\d+) reviews? · 7 days$/, (_, n) => "Von " + n + (n === "1" ? " Prüfung" : " Prüfungen") + " · 7 Tage")
    .replace(/^Of (\d+) QC samples? · 7 days$/, (_, n) => "Von " + n + (n === "1" ? " Qualitätsstichprobe" : " Qualitätsstichproben") + " · 7 Tage")
    .replace(/^Over (\d+) completed reviews? · 7 days$/, (_, n) => n + (n === "1" ? " abgeschlossene Prüfung" : " abgeschlossene Prüfungen") + " · 7 Tage")
    .replace(/^(\d+) reviews? escalated of (\d+) decided or escalated · 7 days$/, "Eskaliert: $1 von $2 (entschieden oder eskaliert) · 7 Tage");
}
