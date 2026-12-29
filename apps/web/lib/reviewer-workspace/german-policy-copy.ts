// Translate the server-approved list after shared ordering and deduplication.
export function germanFactors(phrase: string): string {
  return phrase.replace(/a passkey or security key/g, "ein Passkey oder Sicherheitsschlüssel")
    .replace(/your organization's sign-in/g, "die Anmeldung über Ihre Organisation")
    .replace(/an authenticator app/g, "eine Authentifizierungs-App")
    .replace(/a verified phone/g, "eine bestätigte Telefonnummer")
    .replace(/a second factor/g, "ein zweiter Faktor")
    .replace(/ or /g, " oder ");
}

export function germanSaveHint(sentence: string): string {
  const prefix = "Hier legen Sie die Prüffristen für diesen Arbeitsbereich fest. Lassen Sie ein Feld leer, um den Standardwert zu behalten. ";
  if (sentence.startsWith("Saving asks for a second factor: ")) {
    return prefix + "Zum Speichern ist ein zweiter Faktor erforderlich. Akzeptiert wird: " +
      germanFactors(sentence.slice("Saving asks for a second factor: ".length));
  }
  if (sentence.includes("with your password")) return prefix + "Bestätigen Sie zum Speichern Ihre Identität mit Ihrem Passwort oder durch erneute Anmeldung.";
  if (sentence.includes("with a fresh sign-in")) return prefix + "Melden Sie sich zum Speichern erneut an, um Ihre Identität zu bestätigen.";
  if (sentence.includes("needs a second factor")) return prefix + "Zum Speichern ist ein zweiter Faktor erforderlich.";
  return prefix + "Beim Speichern werden Sie gebeten, Ihre Identität zu bestätigen.";
}

export const escalationStageDe = "Eskaliert (Konflikt oder Eskalation)";
export const openEscalationDe = "Als aktiv gelten offene, bestätigte oder neu zugewiesene Eskalationen, die noch nicht gelöst oder unterdrückt wurden. Sie finden sie unter „Eskalationen“ im Bereich „Aktiv“.";
export const stageExplanationDe = "Die Prüfungen sind nach ihrer dokumentierten Phase gruppiert. Offene und abgeschlossene Prüfungen werden getrennt gezählt. Der Status „" + escalationStageDe +
  "“ kann durch eine Eskalation, widersprüchliche Erst- und Zweitentscheidungen oder eine ausstehende Klärungsentscheidung entstehen. Die Zahl der Prüfungen mit diesem Status kann daher von der Zahl aktiver Eskalationen abweichen. " + openEscalationDe;
