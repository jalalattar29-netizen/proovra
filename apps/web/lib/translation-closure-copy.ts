// Application-owned presentation only. Canonical statuses, references and payloads stay unchanged.
export function sessionStateStatus(kind: "signed-out" | "ended", locale: string): string {
  return kind === "signed-out" ? (locale === "de" ? "Anmelden" : "Sign in") : (locale === "de" ? "Sitzung beendet" : "Session ended");
}
export function archiveImpactCount(kind: "members" | "grants" | "tasks" | "invites", n: number, locale: string): string {
  const one = n === 1;
  if (locale === "de") {
    switch (kind) {
      case "members": return n + (one ? " Mitglied verliert" : " Mitglieder verlieren") + " den Zugriff über dieses Zusammenarbeitsteam";
      case "grants": return n + (one ? " Fallzugriffsberechtigung gilt" : " Fallzugriffsberechtigungen gelten") + " nicht mehr";
      case "tasks": return n + (one ? " offene Aufgabe wird" : " offene Aufgaben werden") + " abgebrochen";
      case "invites": return n + (one ? " ausstehende Einladung wird" : " ausstehende Einladungen werden") + " widerrufen";
    }
  }
  switch (kind) {
    case "members": return n + (one ? " member" : " members") + " lose access through this Collaboration Team";
    case "grants": return n + (one ? " Case grant" : " Case grants") + " stop applying";
    case "tasks": return n + (one ? " open task" : " open tasks") + " will be cancelled";
    case "invites": return n + (one ? " pending invitation" : " pending invitations") + " will be revoked";
  }
}
export function reviewActorFallback(kind: "reviewer" | "member" | "owner", locale: string): string {
  switch (kind) {
    case "reviewer": return locale === "de" ? "Ein Prüfer" : "A reviewer";
    case "member": return locale === "de" ? "ein Arbeitsbereichsmitglied" : "a workspace member";
    case "owner": return locale === "de" ? "den Beweismitteleigentümer" : "the evidence owner";
  }
}
export function duplicateReferenceDisplay(reference: string, locale: string): string {
  return locale === "de" ? reference.replace(/^Evidence ref /, "Beweismittel-Ref. ").replace(/^Evidence: not available$/, "Beweismittel: nicht verfügbar") : reference;
}
const VERIFICATION_PAGE_DE: Readonly<Record<string, string>> = {
  "Not included on plan": "Nicht im Tarif enthalten",
  "Available · Verification only": "Verfügbar · Nur Verifizierung",
  "Available · Content preview": "Verfügbar · Inhaltsvorschau",
  "Withdrawn": "Zurückgezogen", "Suspended": "Ausgesetzt", "State unavailable": "Status nicht verfügbar",
};
export function verificationPageDisplay(value: string | null | undefined, locale: string): string {
  const label = value ?? "State unavailable";
  return locale === "de" ? VERIFICATION_PAGE_DE[label] ?? label : label;
}
