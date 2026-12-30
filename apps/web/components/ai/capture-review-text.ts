const labels = new Map<string, string>([
  ["Review whether the screenshot is the best match for the selected requirement.", "Prüfen Sie, ob die Bildschirmaufnahme zur ausgewählten Anforderung passt."],
  ["No required capture steps are defined for the selected plan.", "Der ausgewählte Plan enthält keine Pflichtschritte."],
  ["Location metadata is required by the selected plan but not enabled.", "Die erforderlichen Standortdaten sind nicht aktiviert."],
  ["Enable location metadata or resolve the required-location workflow blocker.", "Aktivieren Sie Standortdaten oder klären Sie die Standortanforderung."],
  ["Review duplicate, generic MIME, and timestamp signals against the staged materials.", "Prüfen Sie mögliche Duplikate, MIME-Typen und Zeitstempel der bereitgestellten Dateien."],
  ["Confirm reviewer judgement before finalizing; AI remains advisory quality control.", "Bestätigen Sie vor dem Abschluss die menschliche Prüfentscheidung. Die KI berät lediglich."],
  ["Coverage gap detected", "Pflichtschritte noch offen"],
  ["Danger", "Kritisch"],
  ["Plan context required", "Erfassungsplan erforderlich"],
  ["Select a collection plan so AI quality control can evaluate the workflow scope.", "Wählen Sie für die KI-Prüfung einen Erfassungsplan aus."],
  ["Awaiting evidence", "Beweismittel ausstehend"],
  ["Add source material before running workflow-aware AI quality control.", "Fügen Sie vor der KI-Prüfung Material hinzu."],
  ["QA review recommended", "Qualitätsprüfung empfohlen"],
  ["Ready for advisory QA", "Bereit für die beratende Prüfung"],
  ["Required coverage is complete. Run AI quality control as a final metadata review gate.", "Alle Pflichtschritte sind abgedeckt. Sie können die Metadaten abschließend mit der KI prüfen."],
  ["Required capture coverage appears complete.", "Die Pflichtschritte scheinen vollständig abgedeckt zu sein."],
  ["Map the remaining required intake steps before finalizing.", "Ordnen Sie vor dem Abschluss den offenen Pflichtschritten Material zu."],
  ["Assign checklist steps to all staged items when using a required plan.", "Ordnen Sie bei einem verbindlichen Plan alle bereitgestellten Dateien den Prüfschritten zu."],
  ["Unmapped session items", "Nicht zugeordnete Dateien"],
  ["Location metadata required", "Standortdaten erforderlich"],
  ["The selected plan requires location metadata, but location consent is not enabled.", "Der ausgewählte Plan erfordert Standortdaten. Die Zustimmung dafür fehlt."],
  ["Location metadata is required by the selected intake plan.", "Der ausgewählte Plan erfordert Standortdaten."],
  ["Enable location metadata or choose a plan that does not require location.", "Aktivieren Sie Standortdaten oder wählen Sie einen Plan ohne Standortpflicht."],
  ["Generic MIME type detected", "Unspezifischer MIME-Typ erkannt"],
  ["Provide a more specific file type or confirm the file mapping before finalizing.", "Geben Sie einen genaueren Dateityp an oder bestätigen Sie vor dem Abschluss die Zuordnung."],
  ["Duplicate intake signal detected", "Hinweis auf eine doppelte Einreichung"],
  ["A duplicate intake signal is present. A reviewer should confirm whether this is intended.", "Mögliche doppelte Einreichung. Eine prüfende Person sollte klären, ob dies beabsichtigt ist."],
  ["Old file timestamp detected", "Älterer Dateizeitstempel erkannt"],
  ["Confirm whether the file age is appropriate for the intake scenario.", "Prüfen Sie, ob das Alter der Datei zur Einreichung passt."],
  ["Screenshot-like file detected", "Mögliche Bildschirmaufnahme erkannt"],
  ["Type mismatch for mapped requirement", "Dateityp passt nicht zur Anforderung"],
  ["Confirm whether the current file type is suitable for the mapped requirement.", "Prüfen Sie, ob der Dateityp der zugeordneten Anforderung entspricht."],
  ["Close-up requirement mapped to non-photo/video", "Für die Nahaufnahme wurde weder ein Foto noch ein Video zugeordnet"],
  ["Use a photo or video file for close-up requirements when available.", "Verwenden Sie für Nahaufnahmen nach Möglichkeit Fotos oder Videos."],
  ["Close-up requirement mapped", "Nahaufnahme zugeordnet"],
  ["The item is mapped to a close-up requirement, but visual close-up quality requires human review or future AI vision review.", "Die Datei wurde einer Nahaufnahme zugeordnet. Die Bildqualität muss noch visuell geprüft werden."],
  ["There are more than five unmapped items, which may indicate an unorganized intake session.", "Mehr als fünf Dateien sind nicht zugeordnet. Prüfen Sie die Struktur der Einreichung."],
  ["Review unmapped items and assign checklist steps for better intake clarity.", "Prüfen Sie nicht zugeordnete Dateien und ordnen Sie sie den Prüfschritten zu."],
  ["No high-risk session issues were detected in the provided metadata.", "Die vorliegenden Metadaten ergaben keine Hinweise auf hohe Risiken."],
  ["Map or add the missing required evidence before Review & Sign.", "Fügen Sie vor der Prüfung und Unterzeichnung fehlende Beweismittel hinzu oder ordnen Sie diese zu."],
  ["AI assistance is advisory and does not determine factual truth, authorship, or legal admissibility.", "Die KI berät lediglich. Sie trifft keine Feststellungen zu Wahrheit, Urheberschaft oder rechtlicher Zulässigkeit."],
  ["AI assistance is advisory and does not determine factual truth, authorship, authenticity, or legal admissibility.", "Die KI berät lediglich. Sie trifft keine Feststellungen zu Wahrheit, Urheberschaft, Echtheit oder rechtlicher Zulässigkeit."],
  ["AI assistance is currently unavailable.", "Die KI-Unterstützung ist derzeit nicht verfügbar."],
]);

export function captureReviewText(value: string): string {
  const step = (s: string) => s === "Primary evidence file" ? "Hauptbeweisdatei" : s;
  return labels.get(value) ?? value
    .replace(/^Map evidence to required step: (.+)$/, (_, s) => "Beweismittel zuordnen: " + step(s))
    .replace(/^(\d+) required capture item\(s\) appear missing\.$/, "Vermutlich fehlende Pflichtdateien: $1.")
    .replace(/^(\d+) duplicate-related client signal\(s\) need review\.$/, "Zu prüfende Hinweise auf Duplikate: $1.")
    .replace(/^(\d+) item\(s\) reported a generic MIME type\.$/, "Dateien mit unspezifischem MIME-Typ: $1.")
    .replace(/^(\d+) item\(s\) have older last modified timestamps\.$/, "Dateien mit älterem Änderungsdatum: $1.")
    .replace(/^(\d+) screenshot-like item\(s\) should be confirmed against the evidence purpose\.$/, "Zu prüfende mögliche Bildschirmaufnahmen: $1.")
    .replace(/^Missing required intake step: (.+)$/, (_, s) => "Fehlender Pflichtschritt: " + step(s))
    .replace(/^Required step (.+) is not satisfied by a mapped item\.$/, (_, s) => "Dem Pflichtschritt „" + step(s) + "“ ist keine passende Datei zugeordnet.")
    .replace(/^Required intake steps are not complete\. (\d+) required step\(s\) remain\.$/, "Offene Pflichtschritte: $1.")
    .replace(/^(\d+) required capture steps? still need mapped material before final review\.$/, "Pflichtschritte ohne Zuordnung vor der abschließenden Prüfung: $1.")
    .replace(/^(\d+) workflow signals? should be checked before Review & Sign\.$/, "Vor der Prüfung und Unterzeichnung zu prüfende Hinweise: $1.")
    .replace(/^There are (\d+) file\(s\) without a checklist step mapping\.$/, "Dateien ohne Zuordnung zu einem Prüfschritt: $1.")
    .replace(/^The file (.+) has a generic MIME type and may need review\.$/, "Die Datei „$1“ hat einen unspezifischen MIME-Typ und sollte gegebenenfalls geprüft werden.")
    .replace(/^Item (.+) may be a duplicate upload and should be reviewed\.$/, "„$1“ wurde möglicherweise doppelt hochgeladen und sollte geprüft werden.")
    .replace(/^Item (.+) has an older last-modified timestamp than expected\.$/, "„$1“ wurde früher als erwartet zuletzt geändert.")
    .replace(/^Item (.+) appears to be a screenshot and may need direct capture review\.$/, "„$1“ könnte eine Bildschirmaufnahme sein. Prüfen Sie gegebenenfalls die direkte Erfassung.")
    .replace(/^The file (.+) is (\S+) but the requirement accepts (.+)\.$/, "Dateityp von „$1“: $2. Zulässig sind: $3.")
    .replace(/^The close-up requirement (.+) is mapped to a (\S+) file\.$/, "Der Nahaufnahme „$1“ ist eine Datei des Typs $2 zugeordnet.");
}

export function captureWorkflowState(hasPlan: boolean, totalItems: number, requiredMissingCount: number, qaIssueCount: number) {
  if (!hasPlan) {
    return {
      tone: "idle",
      label: "Plan context required",
      detail: "Select a collection plan so AI quality control can evaluate the workflow scope.",
    };
  }

  if (totalItems === 0) {
    return {
      tone: "idle",
      label: "Awaiting evidence",
      detail: "Add source material before running workflow-aware AI quality control.",
    };
  }

  if (requiredMissingCount > 0) {
    return {
      tone: "blocked",
      label: "Coverage gap detected",
      detail: `${requiredMissingCount} required capture step${requiredMissingCount === 1 ? "" : "s"} still need mapped material before final review.`,
    };
  }

  if (qaIssueCount > 0) {
    return {
      tone: "warning",
      label: "QA review recommended",
      detail: `${qaIssueCount} workflow signal${qaIssueCount === 1 ? "" : "s"} should be checked before Review & Sign.`,
    };
  }

  return {
    tone: "ready",
    label: "Ready for advisory QA",
    detail: "Required coverage is complete. Run AI quality control as a final metadata review gate.",
  };
}

export function groupReviewActions(actionCard: readonly string[]) {
  const groups = { high: [] as string[], recommended: [] as string[], info: [] as string[] };
  for (const item of new Set(actionCard)) {
    if (/zip|required|missing|confirm|verify|review|blocker|finalizing|pflicht|fehlend|bestätig|prüf|abschließ/i.test(item)) groups.high.push(item);
    else if (/location|collect|add|assign|map|label|metadata|timestamp|duplicate|standort|zuordn|metadaten|zeitstempel|duplikat|ergänz/i.test(item)) groups.recommended.push(item);
    else groups.info.push(item);
  }
  return groups;
}
