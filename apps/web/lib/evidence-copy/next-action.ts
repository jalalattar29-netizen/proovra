// Match only known guidance. Never interpret free text as a translation template.
export function evidenceNextAction(value: string, locale: string): string {
  if (locale !== "de") return value;
  switch (value) {
    case "Share the verification link with external reviewers.":
      return "Teilen Sie den Verifizierungslink mit externen Prüfenden.";
    case "Provide the generated report as supporting evidence.":
      return "Legen Sie den erstellten Bericht als ergänzenden Nachweis vor.";
    default:
      return value;
  }
}
