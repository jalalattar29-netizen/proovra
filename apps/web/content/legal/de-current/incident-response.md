# Richtlinie zur Reaktion auf Sicherheitsvorfälle

Letzte Aktualisierung: 2026-06-23

Diese Richtlinie beschreibt, wie PROOVRA Sicherheitsvorfälle, die die Dienste betreffen, erkennt, einordnet, bewertet, eindämmt, untersucht und behebt und darüber kommuniziert.

Sie soll die betriebliche Ausrichtung der Reaktion auf Sicherheitsvorfälle so erläutern, dass Kundenvertrauen, Erhaltung der Beweismittelintegrität, Sicherheitsprüfungen und die Einhaltung geltender rechtlicher Pflichten unterstützt werden.

## 1. ZWECK

PROOVRA unterhält Verfahren zur Reaktion auf Sicherheitsvorfälle mit folgenden Zielen:

- Vertraulichkeit, Integrität und Verfügbarkeit personenbezogener Daten und der Beweismittel von Kunden schützen
- den Beweiswert von Integritätsaufzeichnungen (Hashwerte, Signaturen, Ereignisse der Beweismittelkette, Zeitstempeltoken) während und nach einem Vorfall erhalten
- mit Kunden, betroffenen Personen und Aufsichtsbehörden kommunizieren, soweit gesetzlich oder vertraglich erforderlich
- aus Vorfällen lernen und Kontrollen verbessern

## 2. BEGRIFFSBESTIMMUNGEN

Für diese Richtlinie gelten folgende Begriffe:

- **Ereignis** — ein beobachtbares Vorkommnis in einem System.
- **Sicherheitsvorfall** — ein Ereignis oder eine Reihe von Ereignissen, das beziehungsweise die Vertraulichkeit, Integrität oder Verfügbarkeit der Dienste oder damit verarbeiteter personenbezogener Daten beeinträchtigt oder mit hinreichender Wahrscheinlichkeit beeinträchtigen kann.
- **Verletzung des Schutzes personenbezogener Daten** — ein Sicherheitsvorfall, der zur unbeabsichtigten oder unrechtmäßigen Vernichtung, zum Verlust, zur Veränderung oder zur unbefugten Offenlegung von beziehungsweise zum unbefugten Zugang zu übermittelten, gespeicherten oder anderweitig verarbeiteten personenbezogenen Daten führt.

## 3. ABLAUF DER VORFALLBEARBEITUNG

Die Reaktion von PROOVRA auf Sicherheitsvorfälle orientiert sich an folgenden Phasen.

1. **Erkennung und Entgegennahme** — Warnmeldungen von Überwachungswerkzeugen, Meldungen von Kunden, Sicherheitsforschenden (siehe die Richtlinie zu Sicherheit und verantwortungsvoller Offenlegung), Unterauftragsverarbeitern oder über Missbrauchsmeldekanäle.
2. **Validierung und Erstbewertung** — bestätigen, dass ein Ereignis tatsächlich vorliegt und eine Reaktion erfordert; Umfang und Kategorie bewerten.
3. **Einstufung des Schweregrads** — anhand der Matrix in Abschnitt 4 einen Schweregrad zuweisen.
4. **Eindämmung** — weitere Auswirkungen durch Maßnahmen gemäß Abschnitt 6 begrenzen.
5. **Technische Untersuchung** — Ursache, betroffene Systeme, betroffene Daten und zeitlichen Ablauf ermitteln.
6. **Beseitigung und Behebung** — die Ursache des Vorfalls entfernen; technische und konfigurationsbezogene Korrekturen umsetzen.
7. **Wiederherstellung des Dienstes** — betroffene Dienste wieder in den Normalbetrieb überführen.
8. **Kommunikation mit Kunden und Behörden** — Kunden und Behörden benachrichtigen, soweit gesetzlich oder vertraglich erforderlich (siehe Abschnitt 7).
9. **Nachbereitung** — Ursachenanalyse, gewonnene Erkenntnisse und Verbesserung der Kontrollen (siehe Abschnitt 10).

## 4. EINSTUFUNG DES SCHWEREGRADS

PROOVRA stuft Vorfälle anhand der folgenden Skala ein. Die anfängliche Einstufung kann sich im Verlauf der Untersuchung ändern.

| Schweregrad | Beschreibung | Ziel der Erstreaktion |
|---|---|---|
| **SEV-1 — Kritisch** | Bestätigte oder höchstwahrscheinliche wesentliche Kompromittierung personenbezogener Kundendaten, der Beweismittelintegrität oder von Signaturschlüsselmaterial; oder dienstweiter Ausfall mit wesentlicher Beeinträchtigung des Kernbetriebs | Sofort eindämmen; Bereitschaftsdienst hinzuziehen; Bewertung der Kundenauswirkungen beginnen |
| **SEV-2 — Hoch** | Bestätigter unbefugter Zugriff auf einen begrenzten Teil von Kundendaten; erhebliche Beeinträchtigung des Kernbetriebs; Verdacht auf kompromittiertes Schlüsselmaterial, dessen Validierung noch aussteht | Rasch eindämmen; aktive Bearbeitung; Umfang untersuchen |
| **SEV-3 — Mittel** | Lokal begrenzter unbefugter Zugriff ohne bestätigte Offenlegung personenbezogener Daten; teilweise Dienstbeeinträchtigung; vermuteter Missbrauch, der eine aktive Reaktion erfordert | Eindämmen; untersuchen; beheben; gegebenenfalls kommunizieren |
| **SEV-4 — Niedrig** | Einzelereignis ohne personenbezogene Daten; geringfügiges Dienstproblem; verdächtige Aktivität, die dokumentiert werden sollte, aber keine aktive Behebung erfordert | Dokumentieren; überwachen; im üblichen Änderungszyklus beheben |

## 5. ERSTBEWERTUNG UND ESKALATION

Die Erstbewertung erfolgt durch die zuständige Bereitschaftsperson. Eine Eskalation wird ausgelöst, wenn:

- der vermutete Umfang personenbezogene Kundendaten einschließt
- der vermutete Umfang Signaturschlüsselmaterial oder anderes Material zur Beweismittelintegrität einschließt
- der Vorfall möglicherweise eine gesetzliche oder vertragliche Meldeschwelle erreicht
- der Vorfall den Kernbetrieb des Dienstes wesentlich beeinträchtigt
- ein Kunde einen Vorfall mit möglichen Auswirkungen auf andere Kunden meldet

Je nach Bedarf können technische Leitung, Sicherheits- und Datenschutzkontakte, Geschäftsleitung und externe Rechtsberatung in die Eskalation einbezogen werden.

## 6. EINDÄMMUNG UND BEHEBUNG

Soweit angemessen, kann PROOVRA:

- betroffene Systeme, Sitzungen oder Zugangsdaten einschränken
- Geheimnisse, Signaturschlüssel oder Zugriffskontrollen erneuern
- Komponenten isolieren
- Gegenmaßnahmen oder Korrekturen bereitstellen
- die Überwachung zugehöriger Oberflächen verstärken
- untersuchungsrelevante Protokolle und forensische Aufzeichnungen sichern
- sich mit am Vorfall beteiligten Unterauftragsverarbeitern abstimmen

PROOVRA strebt an, Eindämmungsmaßnahmen unverzüglich und entsprechend dem bewerteten Schweregrad zu ergreifen. Bei Gefährdung von Vertraulichkeit, Integrität oder Signaturschlüsselsicherheit kann die Eindämmung Vorrang vor der fortgesetzten Verfügbarkeit einzelner Dienstfunktionen haben.

## 7. BENACHRICHTIGUNG VON KUNDEN UND BEHÖRDEN

### 7.1 Kundenbenachrichtigung

PROOVRA strebt an, betroffene Kunden **unverzüglich** nach Bekanntwerden einer entsprechenden Verletzung des Schutzes personenbezogener Daten zu benachrichtigen und diejenigen Informationen bereitzustellen, die vernünftigerweise zur Erfüllung eigener Meldepflichten des Kunden erforderlich sind. Die Benachrichtigung kann über den primären Kundenkontakt, den Arbeitsbereichsinhaber oder andere im Kundendatensatz hinterlegte Kanäle erfolgen.

### 7.2 Benachrichtigung nach der DSGVO

Handelt PROOVRA als Verantwortlicher und führt eine Verletzung des Schutzes personenbezogener Daten voraussichtlich zu einem Risiko für die Rechte und Freiheiten natürlicher Personen, strebt PROOVRA an, die zuständige Aufsichtsbehörde **unverzüglich** und, soweit möglich, innerhalb der in Artikel 33 DSGVO beschriebenen **72-Stunden-Frist** zu benachrichtigen. Ist eine Benachrichtigung innerhalb von 72 Stunden nicht möglich, werden die Verzögerungsgründe gemäß geltendem Recht dokumentiert.

Führt die Verletzung voraussichtlich zu einem **hohen Risiko** für die Rechte und Freiheiten natürlicher Personen, strebt PROOVRA an, betroffene Personen nach Artikel 34 DSGVO zu benachrichtigen, außer wenn die dortigen Ausnahmevoraussetzungen erfüllt sind.

### 7.3 Benachrichtigung als Auftragsverarbeiter

Handelt PROOVRA als Auftragsverarbeiter für vom Kunden kontrollierte Daten, benachrichtigt PROOVRA den Kunden unverzüglich nach Bekanntwerden einer entsprechenden Verletzung, die diese Daten betrifft, mit den vernünftigerweise erforderlichen Informationen, damit der Kunde als Verantwortlicher seine eigenen Meldepflichten erfüllen kann. PROOVRA benachrichtigt Aufsichtsbehörden oder betroffene Personen nicht eigenständig im Namen des Kunden, außer wenn der Kunde PROOVRA hierzu angewiesen hat.

### 7.4 Inhalt der Benachrichtigung

Benachrichtigungen sollen, soweit sie erfolgen und abhängig von den zu diesem Zeitpunkt verfügbaren Informationen, Folgendes enthalten:

- eine Beschreibung der Art der Verletzung
- Kategorien und ungefähre Anzahl betroffener Personen und Datensätze
- voraussichtliche Folgen
- ergriffene oder vorgeschlagene Maßnahmen zur Behebung der Verletzung und Minderung nachteiliger Folgen
- eine Kontaktstelle für weitere Informationen

PROOVRA kann anfängliche Benachrichtigungen ergänzen, sobald zusätzliche Tatsachen bekannt werden.

### 7.5 Keine festen Fristzusagen

PROOVRA garantiert keine bestimmten Benachrichtigungszeiten über die Anforderungen geltenden Rechts und vertraglicher Zusagen hinaus. Benachrichtigungen erfolgen **gemäß den Anforderungen geltenden Rechts und vertraglicher Zusagen** und innerhalb der oben beschriebenen Zeiträume.

## 8. BEWEISMITTELSICHERUNG

Soweit relevant, bemüht sich PROOVRA, Sicherheitsprotokolle, Auditaufzeichnungen, Ereignisse der Beweismittelkette, Signaturvorgänge und technische Beweismittel zu sichern, die vernünftigerweise zur Untersuchung und Dokumentation eines Vorfalls erforderlich sind, im Einklang mit der Richtlinie zur Datenaufbewahrung und geltendem Recht. Material zur Beweismittelintegrität von Kundendatensätzen wird nach einem gesonderten Aufbewahrungszyklus geschützt, um Audits und die Einsichtnahme durch Prüfende zu unterstützen.

## 9. VORFÄLLE BEI UNTERAUFTRAGSVERARBEITERN

Betrifft ein Vorfall einen Unterauftragsverarbeiter, stimmt sich PROOVRA mit diesem ab, um die vernünftigerweise zur Untersuchung und Benachrichtigung erforderlichen Informationen zu erhalten. Die Benachrichtigungspflichten von PROOVRA gegenüber Kunden hängen nicht von Meldungen des Unterauftragsverarbeiters an PROOVRA ab; der Zeitpunkt einer Kundenbenachrichtigung kann jedoch von den jeweils verfügbaren Informationen beeinflusst werden.

## 10. NACHBEREITUNG UND KONTINUIERLICHE VERBESSERUNG

Nach erheblichen Vorfällen führt PROOVRA eine Nachbereitung durch, die Folgendes umfassen kann:

- Rekonstruktion des zeitlichen Ablaufs
- Ursachenanalyse
- Bewertung der Auswirkungen
- gewonnene Erkenntnisse
- Korrekturmaßnahmen für Erkennung, Eindämmung und Wiederherstellung
- Aktualisierungen von Kontrollen, Verfahren, Schulungen oder Dokumentation
- gegebenenfalls Änderungen der Sicherheits- oder Datenschutzausrichtung

PROOVRA kann betroffenen Kunden unter angemessener Vertraulichkeit zusammengefasste Erkenntnisse mitteilen, soweit dies angemessen ist.

## 11. MITWIRKUNG DER KUNDEN

PROOVRA kann betroffene Kunden um angemessene Mitwirkung bitten, einschließlich zeitnaher Bestätigung von Kontaktdaten, sicherer Kommunikationskanäle und der zur Eingrenzung des Vorfalls erforderlichen Informationen.

## 12. KONTAKT

- Sicherheitsmeldungen: **security@proovra.com**
- Recht und Datenschutz: **legal@proovra.com** / **privacy@proovra.com**
- Support: **support@proovra.com**

## 13. ZUGEHÖRIGE DOKUMENTE

- Sicherheit und verantwortungsvolle Offenlegung
- Technische und organisatorische Maßnahmen (TOMs)
- Vereinbarung zur Auftragsverarbeitung (DPA)
- Datenschutzerklärung
- Datenschutzanfragen
- Richtlinie zur Datenaufbewahrung
- Transparenzrichtlinie
- Richtlinie zu Anfragen von Strafverfolgungsbehörden
- Trust Center
