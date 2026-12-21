# Methodik zur Verifizierung von Beweismitteln

Letzte Aktualisierung: 2026-06-23

Diese Seite erläutert, wie PROOVRA dabei hilft, den erfassten Integritätsstatus eines digitalen Beweisdatensatzes zu bewahren und später zu prüfen.

Sie richtet sich an Personen, die praktisch verstehen möchten, was die Plattform erfasst, was spätere Prüfende einsehen können und was eine Verifizierung bestätigt und was nicht.

## 1. WAS DIESE SEITE ERLÄUTERT

Diese Methodik erläutert:

- was PROOVRA bei oder im Zusammenhang mit dem Abschluss von Beweismitteln erfasst
- was spätere Prüfende über die Verifizierungsebene und Berichtsausgaben einsehen können
- wie die technische Erkennung von Veränderungen unterstützt wird
- was eine Verifizierung bestätigen soll
- was eine Verifizierung **nicht** unabhängig feststellt

## 2. PRAKTISCHER ÜBERBLICK

In einem PROOVRA-Ablauf kann eine Datei oder ein Beweispaket in einen strukturierten Beweisdatensatz mit zugehörigen Prüfmaterialien überführt werden.

Abhängig vom Ablauf und den aktivierten Funktionen kann dies Folgendes umfassen:

- Dateihashwerte
- einen strukturierten Fingerabdruckdatensatz
- einen Fingerabdruck-Hashwert
- Signaturmaterial der Plattform
- Ereignisdatensätze der Beweismittelkette
- Verifizierungsberichte
- zeitstempelbezogene Metadaten, soweit aktiviert
- OpenTimestamps-bezogene Metadaten, soweit aktiviert
- Metadaten zum Speicherschutz oder zur Erhaltung, soweit verfügbar

Diese Materialien sollen eine spätere Prüfung des erfassten Beweisstatus unterstützen.

## 3. DEFINITIONEN DER ZENTRALEN ARTEFAKTE

PROOVRA unterscheidet mehrere Artefakttypen. Die folgenden Bezeichnungen werden auf der Plattform, in der Verifizierungsmethodik, in den Hinweisen zu den Grenzen der Verifizierung, in der Richtlinie zum Umgang mit Beweismitteln und in der Datenschutzerklärung einheitlich verwendet.

### Beweisdatei

Das ursprünglich hochgeladene oder erfasste digitale Material, beispielsweise ein Foto, Video, Dokument, eine Audiodatei, ein Export oder ein anderer unterstützter Dateityp. Die Beweisdatei ist der Inhalt, der bewahrt oder geprüft wird. PROOVRA kann technische Fingerabdrücke und Metadaten dazu erfassen, stellt aber weder den tatsächlichen Wahrheitsgehalt noch die reale Authentizität dessen fest, was die Datei darstellt.

### Beweisdatensatz

Ein strukturierter Plattformdatensatz, der eine Beweisdatei oder eine Beweiseinreichung mit erfassten Metadaten, SHA-256-Hashwerten, Fingerabdruckdatensätzen, Ereignissen der Beweismittelkette, Signaturkontext, Zeitstempel- oder Verankerungskontext, soweit aktiviert, Aufbewahrungs- oder Governance-Kontext, soweit verfügbar, und prüferorientierten Ausgaben verknüpft. Der Beweisdatensatz ist die zentrale Einheit für Verifizierungs- und Prüfabläufe in PROOVRA.

### Verifizierungsbericht

Ein lesbarer Bericht, der aus erfassten Materialien eines Beweisdatensatzes erzeugt wird. Ein Verifizierungsbericht kann Kennungen, Hashwerte, Signaturen, Zeitstempel, den Verlauf der Beweismittelkette, Speicher- oder Erhaltungskontext, soweit verfügbar, und den Verifizierungsstatus zusammenfassen. Er dient der Prüfung und Erläuterung und ist keine eigenständige Garantie für Wahrheitsgehalt, Urheberschaft, Identität oder Zulässigkeit als Beweismittel.

### Verifizierungspaket

Ein übertragbares Paket für Prüfende, das ein Manifest, Hashwerte, Signaturen, Berichtsmaterialien, Verweise auf die Beweismittelkette, Zeitstempel- oder Verankerungsmaterialien, soweit verfügbar, sowie weiteren technischen Verifizierungskontext enthalten kann. Ein Verifizierungspaket soll Rechtsbeiständen, Sachverständigen, Prüfenden, Prüfstellen oder externen Empfängern die Einsicht in die erfassten Materialien ermöglichen, ohne sich ausschließlich auf Screenshots oder E-Mail-Anhänge zu verlassen.

### Öffentliche Verifizierungs-URL

Eine Webansicht für Prüfende, die ausgewählte Verifizierungsinformationen zu einem Beweisdatensatz zugänglich machen kann, abhängig von Zugriffskontrollen, Tokenkonfiguration, Schwärzungen, Ablaufzeiten und Kundeneinstellungen. Eine öffentliche Verifizierungs-URL hilft Empfängern, erfasste Integritäts- und Verwahrungssignale zu prüfen. Sie macht PROOVRA jedoch nicht zu einem Gericht, einer Aufsichtsbehörde, einer forensischen Untersuchungsstelle oder einer Stelle zur rechtlichen Entscheidung.

## 4. ZUSAMMENHANG DER ARTEFAKTE

| Artefakt | Bedeutung | Was Prüfende einsehen können | Was es nicht beweist |
|---|---|---|---|
| Beweisdatei | Ursprünglich eingereichtes Material | Übereinstimmung des Dateihashwerts und Dateimetadaten, soweit verfügbar | Wahrheitsgehalt, Urheberschaft oder rechtmäßige Erfassung |
| Beweisdatensatz | Strukturierter Datensatz zur Datei oder Einreichung | Hashwerte, Beweismittelkette, Zeitstempel, Signaturen und Governance-Kontext | Rechtliche Zulässigkeit als Beweismittel oder Beweiswert |
| Verifizierungsbericht | Lesbare Ausgabe aus dem Datensatz | Zusammenfassung der erfassten Verifizierungsmaterialien | Anerkennung durch ein Gericht |
| Verifizierungspaket | Übertragbares technisches Paket | Manifest, Hashwerte, Signaturen, Bericht und Verweise auf die Beweismittelkette | Dass das dargestellte Ereignis tatsächlich stattgefunden hat |
| Öffentliche Verifizierungs-URL | Webbasierte Ansicht für Prüfende | Ausgewählter Verifizierungsstatus und erfasster Kontext | Identität, Absicht, Haftung oder Wahrheitsgehalt |

## 5. WAS PRÜFENDE SPÄTER EINSEHEN KÖNNEN

Je nach Ablauf können spätere Prüfende feststellen:

- ob der aktuelle Dateizustand noch mit dem erfassten Dateihashwert übereinstimmt
- ob der erfasste Fingerabdruckzustand intern konsistent bleibt
- ob Signaturmaterialien dem erwarteten Verifizierungsmaterial der Plattform entsprechen
- ob die Datensätze der Beweismittelkette intern konsistent erscheinen
- ob zeitstempel- oder verankerungsbezogene Datensätze vorhanden sind, soweit aktiviert
- ob Kontext zum Speicherschutz oder zur Erhaltung erfasst wurde
- ob der Beweisdatensatz in einem Verifizierungsbericht oder Verifizierungspaket zusammengestellt wurde

## 6. HASHBILDUNG FÜR DATEIEN

PROOVRA kann einen kryptografischen Hashwert der Beweisdatei mit SHA-256 berechnen.

Eine sichere Hashfunktion ist darauf ausgelegt, deterministisch und gegenüber jeder Änderung des zugrunde liegenden Dateiinhalts sehr empfindlich zu sein. Schon eine kleine Änderung an der Datei sollte einen anderen Hashwert erzeugen.

Der Dateihashwert dient daher als technischer Fingerabdruck des Dateiinhalts.

## 7. STRUKTURIERTER BEWEISFINGERABDRUCK

Zusätzlich zum Dateihashwert kann PROOVRA einen strukturierten Fingerabdruckdatensatz erzeugen, der dem Beweisdatensatz zugeordnet ist.

Je nach Ablauf kann dieser Folgendes enthalten:

- Dateihashwert
- Dateimetadaten
- Erfassungs- oder Upload-Zeitstempel
- Plattformkennungen
- optionale Kontextmetadaten
- weitere verifizierungsbezogene Felder

Der Fingerabdruckdatensatz kann in kanonischer Form serialisiert und gehasht werden, um einen Fingerabdruck-Hashwert zu erzeugen.

## 8. DIGITALES SIGNATURMATERIAL

Nach Erzeugung des Fingerabdruck-Hashwerts kann die Plattform eine digitale Signatur mit von ihr kontrolliertem Signaturmaterial anwenden. Soweit konfiguriert, kann die Signierung durch AWS KMS unterstützt werden.

Dies ermöglicht bei einer späteren Prüfung die Kontrolle, dass:

- die Signatur dem erwarteten Verifizierungsmaterial der Plattform entspricht
- sich der signierte Fingerabdruck-Hashwert seit Erzeugung der Signatur nicht geändert hat

PROOVRA behauptet nicht, dass Plattformsignaturen oder Zeitstempel eine qualifizierte elektronische Signatur, ein qualifiziertes elektronisches Siegel, einen qualifizierten elektronischen Zeitstempel oder eine qualifizierte PAdES-Signatur darstellen, sofern dies nicht für eine benannte Veröffentlichung gesondert verifiziert wurde.

## 9. EREIGNISDATENSÄTZE DER BEWEISMITTELKETTE

PROOVRA führt einen durch Hashwerte verketteten Verwahrungsverlauf, der wichtige Systemaktionen zu einem Beweisdatensatz erfassen soll.

Ereignisse können Folgendes umfassen:

- Erstellung von Beweismitteln
- uploadbezogene Aktionen
- Abschluss
- Anwendung einer Signatur
- Erstellung von Berichten oder Paketen
- verifizierungsbezogene Aktionen
- Zeitstempel- oder Verankerungsereignisse, soweit einschlägig

Diese Datensätze sollen einen prüfbaren Verlauf der Systemaktivitäten und klareren Kontext für spätere Prüfungen bieten. Das Protokoll der Beweismittelkette erfasst Aktivitäten, die die Plattform aufgezeichnet hat. Es ist keine Aufzeichnung jeder tatsächlichen Übergabe außerhalb von PROOVRA.

## 10. BERICHTE UND VERIFIZIERUNGSAUSGABEN

Soweit unterstützt, kann PROOVRA Verifizierungsberichte und Verifizierungspakete für Prüfende mit ausgewählten Integritätsmaterialien erzeugen, darunter:

- Dateihashwert
- Fingerabdruck-Hashwert
- Signaturmaterial
- Zusammenfassungen von Ereignissen der Beweismittelkette
- zeitstempelbezogene Metadaten
- Speicherschutzmetadaten, soweit verfügbar

Prüfende können den Bericht oder das Paket mit der ursprünglichen Beweisdatei vergleichen und technische Prüfungen gegebenenfalls erneut berechnen.

## 11. WAS DAS SYSTEM VERIFIZIEREN SOLL

Das Verifizierungsmodell von PROOVRA soll bei der Beurteilung helfen:

- ob der Dateihashwert mit dem erfassten Dateihashwert übereinstimmt
- ob der Fingerabdruck-Hashwert mit den erfassten Fingerabdruckdaten übereinstimmt
- ob die Signatur dem erwarteten Verifizierungsmaterial entspricht
- ob die Datensätze der Beweismittelkette intern konsistent erscheinen
- ob ausgewählte Zeitstempel- oder Verankerungsmetadaten vorhanden sind, soweit aktiviert
- ob der erfasste Integritätsstatus mit den gespeicherten Verifizierungsmaterialien konsistent erscheint

## 12. WAS DAS SYSTEM NICHT UNABHÄNGIG VERIFIZIERT

Die Plattform stellt **nicht** unabhängig fest:

- wer den Inhalt ursprünglich erstellt hat
- ob der Inhalt wahrheitsgemäß ist
- ob der umgebende Kontext zutrifft
- ob der Inhalt vor der Erfassung oder dem Upload manipuliert wurde
- ob eine Behörde, ein Gericht, eine Versicherung, ein Arbeitgeber oder eine Aufsichtsbehörde den Datensatz als Beweismittel akzeptieren wird
- ob das Beweismittel in einer bestimmten Rechtsordnung ein bestimmtes rechtliches oder verfahrensbezogenes Gewicht hat

Diese Fragen können zusätzliche Ermittlungen sowie sachverständige, vertragliche und rechtliche Analysen erfordern.

## 13. UNABHÄNGIGE PRÜFUNG

Eine technische Prüfung kann Folgendes umfassen:

- erneute Berechnung des Dateihashwerts
- Prüfung der strukturierten Fingerabdruckdaten
- Verifizierung des Signaturmaterials
- Prüfung des Ereignisverlaufs der Beweismittelkette
- Prüfung von Verifizierungsberichten und Verifizierungspaketen
- Prüfung zeitstempelbezogener Materialien, soweit verfügbar

Eine unabhängige Prüfung kann anhand der von der Plattform bereitgestellten technischen Materialien möglich sein. Ihr Erfolg hängt jedoch von den verfügbaren Artefakten und dem Ablauf ab.

## 14. ZEITSTEMPEL, VERANKERUNG UND ERHALTUNGSKONTEXT

Soweit aktiviert, kann PROOVRA zeitstempel- oder verankerungsbezogene Metadaten einbeziehen, darunter Daten einer vertrauenswürdigen Zeitstempelstelle nach RFC 3161 oder OpenTimestamps-bezogene Daten.

Soweit verfügbar, kann die Plattform auch Metadaten zum Speicherschutz oder zur Erhaltung anzeigen, einschließlich Object-Lock-Kontext, soweit konfiguriert, die für spätere Prüfungen relevant sind.

Verfügbarkeit, Format und praktischer Nutzen solcher Metadaten hängen vom aktivierten Funktionsumfang, der Dienstumgebung und dem erfolgreichen Abschluss des jeweiligen Ablaufs ab.

## 15. BEISPIEL EINES PRÜFABLAUFS

Ein neutrales Beispiel für den Prüfablauf:

1. Ein Nutzer erfasst eine Beweisdatei oder lädt sie hoch.
2. PROOVRA erstellt oder vervollständigt einen mit dieser Datei verbundenen Beweisdatensatz.
3. Die Plattform berechnet den SHA-256-Hashwert und das Fingerabdruckmaterial.
4. Soweit konfiguriert, wendet die Plattform digitales Signaturmaterial und Zeitstempel- oder Verankerungskontext an.
5. Ereignisse der Beweismittelkette erfassen plattformseitige Aktionen.
6. Ein Verifizierungsbericht und / oder Verifizierungspaket kann erzeugt werden.
7. Eine prüfende Person kann den Bericht, das Paket oder die öffentliche Verifizierungs-URL einsehen.
8. Die prüfende Person nimmt weiterhin die für die Angelegenheit angemessene unabhängige rechtliche, tatsächliche, sachverständige oder verfahrensbezogene Analyse vor.

## 16. WICHTIGE EINSCHRÄNKUNG

Kryptografische Verifizierung zeigt technische Konsistenz und Nutzen bei der Erkennung von Veränderungen. Sie begründet für sich allein weder tatsächlichen Wahrheitsgehalt noch Urheberschaft, Identität, rechtliche Gültigkeit oder Zulässigkeit als Beweismittel.

Verifizierung ist eine Prüfungshilfe und keine Entscheidung über Tatsachen.

## 17. WEITERENTWICKLUNG

Mit der Weiterentwicklung der Plattform können sich Verifizierungsmethoden ändern oder erweitern. Aktualisierte Fassungen dieser Seite können neue Mechanismen beschreiben, sobald diese im Betrieb verfügbar sind.

## 18. VERWANDTE DOKUMENTE

- Hinweise zu den Grenzen der Verifizierung
- Richtlinie zum Umgang mit Beweismitteln
- Technische und organisatorische Maßnahmen (TOMs)
- Sicherheit und verantwortungsvolle Offenlegung
- Datenschutzerklärung
- Richtlinie zur KI-Nutzung
- Trust Center
