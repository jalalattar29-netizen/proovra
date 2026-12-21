# Richtlinie zur Datenaufbewahrung

Letzte Aktualisierung: 2026-10-15

Diese Richtlinie erläutert, wie PROOVRA Kontodaten, hochgeladene Materialien, technische Protokolle, Abrechnungsdaten, Auditmaterial und beweismittelbezogene Verifizierungsartefakte aufbewahrt.

Sie soll Kunden, Prüfenden, Aufsichts- und Datenschutzbehörden verdeutlichen, wie die Aufbewahrung den Dienstbetrieb, die Sicherheit, die Einhaltung rechtlicher Pflichten, die Betrugsprävention und die Kontinuität der Beweismittelintegritätsfunktionen auf der Plattform unterstützt. Sie ist zusammen mit der Datenschutzerklärung, der DPA, den Datenschutzanfragen und der Richtlinie zum Umgang mit Beweismitteln zu lesen.

## 1. GRUNDSÄTZE DER AUFBEWAHRUNG

PROOVRA bemüht sich, personenbezogene Daten nicht länger aufzubewahren, als für die Verarbeitungszwecke vernünftigerweise erforderlich ist, außer wenn eine längere Aufbewahrung durch Folgendes gerechtfertigt ist:

- geltendes Recht (einschließlich Buchführungs-, Steuer-, Aufsichts- und Berichtspflichten)
- Sicherheitsanforderungen (Angriffserkennung, Missbrauchsprävention, Sicherheit der Kontowiederherstellung)
- Betrugsprävention
- rechtliche Aufbewahrungssperren, laufende Untersuchungen oder anhängige Rechtsansprüche
- betriebliche Notwendigkeit, Integrität und Prüfbarkeit abgeschlossener Beweismitteldatensätze zu erhalten (siehe Abschnitt 4)

Konkrete Aufbewahrungsfristen können von der Kundenkonfiguration, Tarifleistungen, geltendem Recht und der Datenkategorie abhängen.

## 2. AUFBEWAHRUNGSMATRIX

Die folgende Matrix beschreibt Aufbewahrungsgrundlage, gewöhnliche Aufbewahrung und Verlängerungsbedingungen je Datenkategorie. Konkrete Zeiträume können sich ändern und bei Enterprise-Kunden aufgrund vertraglicher Vereinbarungen abweichen.

| Kategorie | Aufbewahrungsgrundlage | Gewöhnliche Aufbewahrung | Verlängerungsbedingungen |
|---|---|---|---|
| Kontodatensätze (Name, E-Mail, Kontokennungen, Arbeitsbereichsmitgliedschaft) | Vertragserfüllung und berechtigte Interessen an der Dienstkontinuität | Für die Kontodauer und eine angemessene Zeit nach Schließung zur Dienstkontinuität, Sicherheit, Streitbearbeitung und für Audits | Rechtliche Aufbewahrungssperre; anhängiger Streit; Sicherheitsuntersuchung; gesetzliche Aufzeichnungspflicht |
| Authentifizierungsdatensätze (Passworthashwerte, aktivierte MFA-Geheimnisse, SSO-/SAML-/SCIM-Kennungen) | Vertragserfüllung; Sicherheit | Für die Kontodauer; Geheimnisse werden auf Nutzerwunsch oder beim Zurücksetzen von Zugangsdaten erneuert und frühere Werte ungültig gemacht | Laufende Kontowiederherstellung, Betrugsuntersuchung oder Sicherungsanfrage einer Strafverfolgungsbehörde |
| Rechtliche Zustimmungsnachweise (Zustimmungsereignisse zu Nutzungsbedingungen, DPA, AUP, Cookie-Richtlinie und akzeptierte Richtlinienversionen) | Berechtigte Interessen; Erfüllung vertraglicher Nachweisanforderungen | Ausreichend lange zum Nachweis der Zustimmung des Kunden zu den geltenden Bedingungen, gewöhnlich für die Kontodauer und eine angemessene Zeit nach Schließung | Anhängiger Streit; gesetzliche Verjährungsfrist |
| Auditprotokolle (sicherheitsrelevante Plattformereignisse; administrative Vorgänge) | Berechtigte Interessen; Sicherheit; rechtliche Pflichten | Begrenzter Zeitraum, der Vorfallbearbeitung, Audits und angemessene forensische Prüfungen ermöglicht | Laufender oder kürzlich aufgetretener Vorfall; anstehendes Audit; rechtliche Sicherungsanfrage |
| Sicherheitsprotokolle (Angriffserkennungstelemetrie, Authentifizierungstelemetrie, Missbrauchssignale) | Berechtigte Interessen; Sicherheit | Begrenzter Zeitraum, der den Sicherheitsbetrieb unterstützt | Laufende Untersuchung; Erfordernis der Missbrauchsprävention |
| Supportanfragen und Kommunikation | Vertragserfüllung; berechtigte Interessen | Zeitraum, der die Lösung und angemessene Nachbearbeitung ermöglicht | Anhängiger Streit; rechtliche Aufbewahrungssperre |
| Datenschutzanfragen und Kommunikation mit betroffenen Personen | Rechtliche Pflicht (Nachweis der DSGVO-Einhaltung) | Ausreichend lange zum Nachweis der Antragsbearbeitung, gewöhnlich eine festgelegte Anzahl von Jahren | Anhängige Beschwerde oder behördliche Untersuchung |
| Abrechnungs- und Transaktionsdatensätze | Rechtliche Pflicht (Buchführung, Steuern) | Nach geltendem Buchführungs- und Steuerrecht erforderlicher Zeitraum (häufig mehrere Jahre) | Anstehendes Audit; laufende Prüfung durch die Steuerbehörde |
| Beweisinhalte (in einen Kundenarbeitsbereich hochgeladene oder erfasste Dateien) | Kundenweisung (Auftragsverarbeitung); Vertragserfüllung | Versiegelte Beweismitteloriginale: mindestens 2.920 Tage (acht Jahre) ab Versiegelung unter S3 Object Lock im Modus COMPLIANCE; diese Mindestfrist kann nicht verkürzt werden. Nie versiegelte Inhalte folgen kundengesteuerten Lebenszyklusaktionen | Längere vertragliche oder arbeitsbereichsbezogene Aufbewahrung; vom Kunden gesetzte rechtliche Aufbewahrungssperre (verhindert die endgültige Löschung während ihrer Gültigkeit); Sicherungsanfrage; Abhängigkeit von Integritätsaufzeichnungen (siehe Abschnitt 4) |
| Aufzeichnungen der Beweismittelkette (Chain-of-Custody-Ereignisse, hashverkettete Protokolle) | Dienstbetrieb; Beweismittelintegrität | Für die Lebensdauer des zugrunde liegenden Beweismitteldatensatzes; gegebenenfalls gesonderte Aufbewahrung zur Erhaltung der Auditierbarkeit bereits extern geteilter Datensätze | Rechtliche Aufbewahrungssperre; bereits externe Weitergabe über öffentliche Verifizierungs-URL oder Verifizierungspaket |
| Digitale Signaturen und Signaturschlüsselreferenzen | Dienstbetrieb; Beweismittelintegrität | Für die Lebensdauer der Integritätsaufzeichnung; Schlüsselmaterial unter Kontrollen zur Schlüsselverwaltung | Kryptografische Schlüsselwechsel; Sicherheitsvorfall; rechtliche Aufbewahrungssperre |
| Verifizierungsberichte | Dienstbetrieb; Beweismittelintegrität | Für die Lebensdauer des zugrunde liegenden Datensatzes und bestehender Abhängigkeiten externer Prüfender | Bereits extern geteilter Datensatz; rechtliche Aufbewahrungssperre |
| Verifizierungspakete | Dienstbetrieb; Beweismittelintegrität | Solange das Paket einem Empfänger vorgelegt werden kann und der zugrunde liegende Datensatz existiert | Abhängigkeit externer Empfänger; rechtliche Aufbewahrungssperre |
| Zeitstempeltoken (RFC 3161; OpenTimestamps-Nachweise) | Dienstbetrieb; Beweismittelintegrität | Zusammen mit der Integritätsaufzeichnung | Rechtliche Aufbewahrungssperre; Kontinuität der Verifizierung |
| Cookie-Präferenznachweise | Einhaltung des Cookie-Rechts | Ausreichend lange zum Nachweis des Einwilligungsstatus und zur erneuten Abfrage bei Versionsänderungen | Prüfung der Einwilligungsversion durch zuständige Behörden |
| Zuverlässigkeits- und Fehlertelemetrie (soweit aktiviert) | Berechtigte Interessen; Dienstzuverlässigkeit | Kurz- bis mittelfristige Aufbewahrung; zusammengefasste Kennzahlen können ohne Personenbezug länger erhalten bleiben | Laufende Zuverlässigkeitsuntersuchung |
| Daten für Marketingkommunikation (soweit anwendbar) | Einwilligung oder berechtigte Interessen (je nach Rechtsordnung) | Für den Marketingzweck ausreichender Zeitraum; Abmeldungen unverzüglich berücksichtigen | Sperrliste zur Einhaltung eines Widerspruchs erforderlich |
| Datensätze zu rechtlichen Aufbewahrungssperren | Rechtliche Pflicht; Weisung des Verantwortlichen an den Auftragsverarbeiter | Bis zur Aufhebung durch den verantwortlichen Kunden oder eine zuständige Behörde | Die Sperre selbst bestimmt die Aufbewahrung |

PROOVRA kann gelegentlich aktualisierte Aufbewahrungsinformationen veröffentlichen oder anderweitig bereitstellen. Enterprise-Kunden können zusätzliche Aufbewahrungskontrollen in der Arbeitsbereichskonfiguration zur Verfügung stehen.

## 3. LÖSCHUNG, ANONYMISIERUNG UND INTEGRITÄTSGRENZE

### 3.1 Löschung

Wird eine Löschung verlangt und ist sie rechtlich zulässig, bemüht sich PROOVRA um Löschung oder Anonymisierung personenbezogener Daten innerhalb angemessener Zeit, vorbehaltlich technischer Machbarkeit und der in dieser Richtlinie beschriebenen Aufbewahrungsausnahmen.

### 3.2 Anonymisierung

Wenn PROOVRA Daten statt einer Löschung anonymisiert, erfolgt die Verarbeitung so, dass die betroffene Person nicht mehr identifiziert werden kann. Anonymisierte, zusammengefasste Kennzahlen können zur Aufrechterhaltung, Absicherung und Verbesserung der Dienste aufbewahrt werden.

### 3.3 Rechtliche Aufbewahrungssperren und laufende Untersuchungen

Datensätze unter rechtlicher Aufbewahrungssperre bleiben erhalten, bis der verantwortliche Kunde oder eine zuständige Behörde die Sperre aufhebt. PROOVRA entfernt solche Datensätze nicht einseitig.

## 4. ERHALTUNG DER BEWEISMITTELINTEGRITÄT

Das Beweismittelintegritätsmodell der Plattform hängt von der Aufbewahrung von Integritätsaufzeichnungen ab (Hashwerte, Signaturen, Ereignisse der Beweismittelkette, Zeitstempeltoken, Verifizierungsberichte, Manifeste von Verifizierungspaketen). Diese Aufzeichnungen können nach einem anderen Aufbewahrungszyklus als die zugrunde liegenden nutzerseitig sichtbaren Inhalte erhalten bleiben, weil:

- Empfänger öffentlicher Verifizierungs-URLs oder Verifizierungspakete auf diese Integritätsaufzeichnungen angewiesen sein können, um einen aufgezeichneten Beweismittelzustand zu prüfen
- die Löschung der Integritätsaufzeichnung die Prüfbarkeit eines bereits extern geteilten Beweismitteldatensatzes wesentlich beeinträchtigen könnte
- die Erhaltung von Integritätsmaterial spätere Prüfungen bei Streitigkeiten, Audits, Ansprüchen oder Untersuchungen unterstützt

Wenn der zugrunde liegende nutzerseitig sichtbare Inhalt gelöscht, die Integritätsaufzeichnung aber beibehalten wird, bemüht sich PROOVRA, nur das zur Erhaltung der Auditierbarkeit erforderliche Material aufzubewahren — zum Beispiel den kryptografischen Fingerabdruck, das Protokoll der Beweismittelkette, das Zeitstempeltoken und die zur Darstellung eines Verifizierungsberichts erforderlichen Metadaten.

## 5. RECHTLICHE PFLICHTEN MIT AUSWIRKUNGEN AUF DIE AUFBEWAHRUNG

Die Aufbewahrung kann verlängert werden, soweit erforderlich aufgrund von:

- Buchführungs- und Steuerrecht (gewöhnlich mehrjährige Aufbewahrung von Abrechnungsunterlagen)
- gesetzlichen Verjährungsfristen für mögliche Rechtsansprüche
- aufsichtsrechtlichen Pflichten der jeweiligen Branche oder Rechtsordnung
- gerichtlichen oder behördlichen Anordnungen oder rechtlich verbindlichen Sicherungsanfragen
- eigenen Aufbewahrungspflichten des Kunden, die über die Arbeitsbereichskonfiguration angewendet werden

PROOVRA kann diese Pflichten als Rechtsgrundlage für eine über die gewöhnlichen Fristen in Abschnitt 2 hinausgehende Aufbewahrung heranziehen.

## 6. VOM KUNDEN KONFIGURIERTE AUFBEWAHRUNG

Kunden können innerhalb ihres Arbeitsbereichs Aufbewahrungskontrollen konfigurieren, soweit die Funktion im Tarif verfügbar ist. Diese Kontrollen setzen die eigenen Aufbewahrungspflichten von PROOVRA nach geltendem Recht oder dieser Richtlinie nicht außer Kraft. Die Mindestaufbewahrung versiegelter Beweismitteloriginale können sie nur verlängern, niemals verkürzen.

Gewöhnliche Beweismitteloriginale werden ab Versiegelung (Finalisierung) mindestens 2.920 Tage (acht Jahre) unter S3 Object Lock im Modus COMPLIANCE aufbewahrt. Diese Mindestfrist kann durch keine Kundeneinstellung, keinen Tarif und keinen Administrator, einschließlich PROOVRA, verkürzt werden; eine längere vertragliche oder arbeitsbereichsbezogene Aufbewahrung verlängert sie. Datensätze unter rechtlicher Aufbewahrungssperre werden während der Gültigkeit der Sperre nicht endgültig gelöscht.

## 7. AUFBEWAHRUNG BEI UNTERAUFTRAGSVERARBEITERN

Unterauftragsverarbeiter dürfen personenbezogene Daten nur so lange aufbewahren, wie dies zur Erbringung ihres Dienstes für PROOVRA vernünftigerweise erforderlich ist, vorbehaltlich vertraglicher Pflichten im Einklang mit der DPA. Anbieterspezifische Aufbewahrungsinformationen sind, soweit anwendbar, auf der Seite zu Unterauftragsverarbeitern verfügbar.

## 8. ZUGEHÖRIGE DOKUMENTE

- Datenschutzerklärung
- Cookie-Richtlinie
- Vereinbarung zur Auftragsverarbeitung (DPA)
- Unterauftragsverarbeiter
- Technische und organisatorische Maßnahmen (TOMs)
- Datenschutzanfragen
- Richtlinie zum Umgang mit Beweismitteln
- Verifizierungsmethodik
- Hinweise zu den Grenzen der Verifizierung
- Richtlinie zur KI-Nutzung
- Richtlinie zur Reaktion auf Sicherheitsvorfälle
- Trust Center

## 9. KONTAKT

Bei Fragen zur Aufbewahrung kontaktieren Sie **legal@proovra.com** oder **privacy@proovra.com**.
