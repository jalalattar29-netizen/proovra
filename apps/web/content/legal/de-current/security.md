# Richtlinie zu Sicherheit und verantwortungsvoller Offenlegung

Letzte Aktualisierung: 2026-10-15

PROOVRA ist für vertrauenssensible Abläufe zur Erhaltung digitaler Beweismittel, Integritätsverifizierung, Protokollierung der Beweismittelkette und kontrollierten Prüfung ausgelegt. Diese Seite beschreibt den Sicherheitsansatz von PROOVRA auf praktischer Ebene und erläutert, wie Sicherheitsforschende Schwachstellen der Plattform verantwortungsvoll melden können.

Diese Richtlinie ist zusammen mit den technischen und organisatorischen Maßnahmen (TOMs), der Richtlinie zur Reaktion auf Sicherheitsvorfälle, der Seite der Unterauftragsverarbeiter, der Datenschutzerklärung, der Vereinbarung zur Auftragsverarbeitung (DPA), der Verifizierungsmethodik, den Hinweisen zu den Grenzen der Verifizierung und der Richtlinie zur KI-Nutzung zu lesen.

## 1. SICHERHEITSZIELE

Das Sicherheitsprogramm von PROOVRA soll Folgendes unterstützen:

- Vertraulichkeit von Konto-, Arbeitsbereichs- und Dienstdaten
- Integrität von Beweismaterial und Verifizierungsartefakten
- Schutz der von der Plattform erfassten Signaturschlüsselverweise und des Verifizierungskontexts
- kontrollierter Zugriff von Prüfenden auf Verifizierungsberichte, Verifizierungspakete und öffentliche Verifizierungs-URLs
- Verfügbarkeit und Zuverlässigkeit der Dienste
- Widerstandsfähigkeit gegen unberechtigten Zugriff, Veränderungen, Missbrauch und missbräuchliche Nutzung von Verifizierungslinks und Berichten

## 2. SICHERHEITSVERANTWORTUNG UND STEUERUNG

Sicherheitsverantwortlichkeiten werden intern zugewiesen. Sicherheitsrichtlinien werden mit der Weiterentwicklung der Plattform regelmäßig überprüft. Produktionszugriff ist auf Personen beschränkt, die ihn für ihre Aufgaben benötigen. Sicherheitspraktiken entwickeln sich mit der Produktreife, regulatorischen Entwicklungen und betrieblichen Erfahrungen weiter. Diese Seite beschreibt den angestrebten Sicherheitsansatz. Sofern dies nicht durch einen benannten Prüfbericht oder ein Zertifizierungsdokument gesondert bestätigt ist, behauptet PROOVRA keine formale Zertifizierung dieser Praktiken.

## 3. ZUGRIFFSKONTROLLE

Maßnahmen zur Zugriffskontrolle können, soweit angemessen, Folgendes umfassen:

- rollenbasierte Zugriffskontrolle (RBAC) innerhalb der Plattform
- auf Arbeitsbereiche begrenzte Berechtigungen und restriktive Standardeinstellungen nach dem Prinzip der geringsten Rechte
- Trennung administrativer und betrieblicher Rollen, soweit die jeweilige Oberfläche dies unterstützt
- regelmäßige Überprüfung bestehender Zugriffsrechte
- Entzug nicht mehr erforderlicher Zugriffe
- umgebungsspezifische Zugriffskontrolle für Produktion, Staging und Entwicklung

Kunden bleiben für die Konfiguration ihrer Teammitgliedschaften, Rollen, Berechtigungen, Freigabeeinstellungen und externen Einladungen im eigenen Arbeitsbereich verantwortlich.

## 4. IDENTITÄT UND AUTHENTIFIZIERUNG

Maßnahmen zu Identität und Authentifizierung können, soweit angemessen, Folgendes umfassen:

- starke Passwort-Hashverfahren bei passwortbasierter Authentifizierung
- Multi-Faktor-Authentifizierung (MFA), soweit vom Kunden aktiviert
- Single Sign-On über SAML, soweit konfiguriert
- automatische Bereitstellung und Entfernung von Zugängen über SCIM, soweit konfiguriert
- föderierte Anmeldung über unterstützte OAuth-Anbieter (Google, Apple), wenn der Nutzer diese Anmeldeart wählt
- Sitzungskontrollen, einschließlich Sitzungsdauer und erneuter Authentifizierung bei Vorgängen mit hohem Risiko, soweit unterstützt

## 5. DATENSCHUTZ UND DATENSICHERHEIT

Maßnahmen zum Schutz von Daten können, soweit angemessen, Folgendes umfassen:

- TLS beziehungsweise Verschlüsselung bei der Übertragung über unterstützte Kanäle
- serverseitige Verschlüsselung im Ruhezustand, soweit Speicheranbieter und Bereitstellungskonfiguration dies unterstützen
- S3 Object Lock im Modus COMPLIANCE für gewöhnliche Beweismitteloriginale für mindestens 2.920 Tage (acht Jahre) ab Abschluss und Signierung; die Mindestdauer kann nicht verkürzt werden, und ein Legal Hold blockiert die endgültige Löschung
- Schutz von Geheimnissen und Token durch Kontrollen zur Geheimnisverwaltung
- umgebungsangemessener Umgang mit sensiblen Materialien

Kein System kann absolute Sicherheit garantieren. Diese Maßnahmen sollen Risiken durch mehrere Schutzebenen verringern.

## 6. SCHLÜSSELVERWALTUNG UND SIGNATURMATERIAL

Das Signaturmaterial der Plattform kann von der Plattform kontrolliert oder, soweit konfiguriert, durch KMS abgesichert sein. Schlüsselkennungen und Signaturkontext können für eine spätere Verifizierung in Signaturdatensätzen erfasst werden. Signaturschlüssel können nach einem Vorfall oder aus betrieblichen Gründen ausgetauscht oder widerrufen werden. PROOVRA behauptet nicht, dass Plattformsignaturen oder Zeitstempel eine qualifizierte elektronische Signatur, ein qualifiziertes elektronisches Siegel, einen qualifizierten elektronischen Zeitstempel oder eine qualifizierte PAdES-Signatur darstellen, sofern dies nicht für eine benannte Veröffentlichung gesondert verifiziert wurde.

## 7. KONTROLLEN ZUR INTEGRITÄT VON BEWEISMITTELN

Kontrollen zur Integrität von Beweismitteln können, soweit angemessen, Folgendes umfassen:

- SHA-256-Fingerabdrücke bei der Übernahme und zum Verifizierungszeitpunkt
- strukturierte Fingerabdruckdatensätze
- digitale Signaturvorgänge mit einem Signaturschlüssel, soweit konfiguriert durch AWS KMS abgesichert
- vertrauenswürdige Zeitstempel nach RFC 3161, soweit konfiguriert
- OpenTimestamps-Verankerung, soweit verfügbar
- durch Hashwerte verkettete Ereignisse der Beweismittelkette
- Erstellung von Verifizierungsberichten und Verifizierungspaketen aus erfassten Materialien
- öffentliche Verifizierungs-URLs für Prüfende, abhängig von Zugriffskontrollen und Kundeneinstellungen

Diese Kontrollen unterstützen die technische Prüfung erfasster Integritätsmaterialien. Sie beweisen für sich allein weder tatsächlichen Wahrheitsgehalt noch Urheberschaft, Identität, Absicht, rechtmäßige Herkunft, rechtliche Zulässigkeit als Beweismittel oder Anerkennung durch ein Gericht.

## 8. PROTOKOLLIERUNG UND ÜBERWACHUNG

Maßnahmen zur Protokollierung und Überwachung können, soweit angemessen, Folgendes umfassen:

- unveränderliche Prüfprotokollierung sicherheitsrelevanter Ereignisse
- Protokollierung administrativer Aktionen
- Protokollierung von Authentifizierungsereignissen
- durch Hashwerte verkettete Ereignisse der Beweismittelkette für Beweisvorgänge
- Fehler- und Zuverlässigkeitsüberwachung, soweit aktiviert
- Erfassung von Sicherheitstelemetrie zur Angriffserkennung und Missbrauchsvermeidung

Protokolle dienen Sicherheit, Fehleranalyse, Missbrauchsvermeidung, Reaktion auf Vorfälle und Prüfbarkeit. Sie werden entsprechend der Aufbewahrungsrichtlinie aufbewahrt.

## 9. INFRASTRUKTURSICHERHEIT

Maßnahmen zur Infrastruktursicherheit können, soweit angemessen, Folgendes umfassen:

- abgesicherte Cloud-Infrastruktur, Datenbank und Objektspeicherung; die aktuellen Anbieter sind auf der Seite der Unterauftragsverarbeiter aufgeführt
- Trennung von Entwicklungs-, Staging- und Produktionsumgebungen
- Netzwerkkontrollen und Segmentierung, soweit einschlägig
- Edge-Sicherheit, Bot-Erkennung, DDoS-Schutz und TLS-Terminierung am Netzwerkrand, soweit eingesetzt
- Anfrageratenbegrenzung und Missbrauchsvermeidung
- Sicherungs- und Wiederherstellungskontrollen, soweit konfiguriert
- Verwaltung von Geheimnissen für Zugangsdaten und Schlüssel

Abhängigkeiten von Unterauftragsverarbeitern werden auf der entsprechenden Seite offengelegt.

## 10. SICHERE ENTWICKLUNG

Maßnahmen zur sicheren Entwicklung können, soweit angemessen, Folgendes umfassen:

- Codeprüfung und Prüfung durch andere Fachpersonen bei Produktionsänderungen
- Prüfung von Abhängigkeiten für die Produktion
- Einsatz von Werkzeugen zur Schwachstellenüberwachung, soweit einschlägig
- Trennung von Entwicklungs-, Staging- und Produktionsumgebungen
- Konfigurationsprüfung sicherheitsrelevanter Einstellungen
- Geheimnisse sollen nicht in die Versionsverwaltung eingecheckt werden
- Produktionsänderungen unterliegen Prüf- und Bereitstellungskontrollen, die dem Entwicklungsstand des Unternehmens angemessen sind

## 11. SCHWACHSTELLENMANAGEMENT

Sicherheitsmeldungen werden nach Schweregrad eingeordnet. Die Priorität der Behebung richtet sich nach Schweregrad, Ausnutzbarkeit, betroffenen Daten und betrieblichem Risiko. PROOVRA betreibt kein öffentliches Bug-Bounty-Programm, sofern dies nicht ausdrücklich angegeben ist. Die Schutzregelung in Abschnitt 16 gilt weiterhin für gutgläubige Forschung im Einklang mit dieser Richtlinie.

## 12. SICHERHEIT VON DRITTANBIETERN UND UNTERAUFTRAGSVERARBEITERN

PROOVRA prüft Anbieter entsprechend ihrer Dienstleistungsrolle und dem Risiko. Soweit einschlägig, werden vertragliche Schutzmaßnahmen angestrebt. Übermittlungsmechanismen werden in der DPA (Anhang D) und auf der Seite der Unterauftragsverarbeiter beschrieben. PROOVRA beansprucht Zertifizierungen von Anbietern nicht als eigene Zertifizierungen. Die eigenen veröffentlichten Zertifizierungen und Zusicherungen jedes Anbieters sind die maßgebliche Quelle für dessen Compliance-Status.

## 13. REAKTION AUF SICHERHEITSVORFÄLLE

PROOVRA unterhält einen Prozess zur Reaktion auf Sicherheitsvorfälle, der Folgendes unterstützen soll:

- durch Überwachung gestützte Erkennung von Vorfällen
- Ersteinschätzung, Eindämmung, Untersuchung, Behebung und Nachbereitung
- ein mit dem anwendbaren Recht vereinbares Verfahren zur Meldung von Datenschutzverletzungen
- Benachrichtigung von Kunden und Aufsichtsbehörden, soweit erforderlich
- Erhaltung von Protokollen und Integritätsartefakten während Sicherheitsvorfällen
- Koordination mit Unterauftragsverarbeitern bei Vorfällen

Die Richtlinie zur Reaktion auf Sicherheitsvorfälle beschreibt den vollständigen Prozess und die Erwartungen an Benachrichtigungen.

## 14. SICHERHEITSVERANTWORTUNG DER KUNDEN

Kunden und Nutzer bleiben verantwortlich für:

- den Schutz von Zugangsdaten, Wiederherstellungscodes und Geräten
- die Aktivierung von MFA und anderen verfügbaren Sicherheitsfunktionen
- die Verwaltung von Teammitgliedschaften, Rollen und Berechtigungen im eigenen Arbeitsbereich
- die kontrollierte Weitergabe von Verifizierungsberichten, Verifizierungspaketen und öffentlichen Verifizierungs-URLs
- die Sicherstellung von Rechtsgrundlage, Einwilligung und Rechten für hochgeladenes Material
- die unverzügliche Meldung eines vermuteten Sicherheitsvorfalls oder Missbrauchs an PROOVRA

## 15. VERANTWORTUNGSVOLLE MELDUNG VON SCHWACHSTELLEN

PROOVRA begrüßt gutgläubige Meldungen zu Sicherheitslücken der Plattform.

Bitte melden Sie Sicherheitsprobleme an **security@proovra.com**. Geben Sie nach Möglichkeit Folgendes an:

- eine klare Beschreibung des Problems
- die betroffene URL, den Endpunkt, die Funktion oder den Ablauf
- eine Bewertung der Auswirkungen
- Schritte zur Reproduktion
- einen sicheren Machbarkeitsnachweis, ausschließlich soweit rechtmäßig und nicht destruktiv
- Ihre Kontaktdaten für Rückfragen

Bitte beachten Sie beim Testen oder Melden:

- Greifen Sie nicht auf Daten anderer Nutzer zu.
- Verändern, löschen oder entwenden Sie keine Daten.
- Beeinträchtigen Sie die Verfügbarkeit des Dienstes nicht.
- Vermeiden Sie Social Engineering, Phishing, Spam und physische Angriffe.
- Verletzen Sie nicht die Privatsphäre von Nutzern oder Beschäftigten.
- Beschränken Sie Tests auf das vernünftigerweise zum Nachweis des Problems erforderliche Maß.
- Geben Sie PROOVRA vor einer öffentlichen Offenlegung angemessene Zeit zur Untersuchung und Behebung.

## 16. SCHUTZREGELUNG FÜR GUTGLÄUBIGE FORSCHUNG

Wenn Sie gutgläubig handeln, diese Richtlinie befolgen, Nutzer oder Dienste nicht schädigen und das Problem unverzüglich an PROOVRA melden, beabsichtigt PROOVRA nicht, allein wegen dieser richtlinienkonformen Sicherheitsforschung rechtliche Schritte einzuleiten. Diese Schutzregelung gilt nicht für rechtswidriges Verhalten, Datenentwendung, Erpressung, Dienstunterbrechungen, Social Engineering, Verletzungen der Privatsphäre oder Handlungen außerhalb dieser Richtlinie.

## 17. KEINE ZERTIFIZIERUNGSBEHAUPTUNG

Sofern nicht gesondert in einem benannten Prüfbericht oder Zertifizierungsdokument angegeben, behauptet diese Richtlinie keine SOC-2-Zertifizierung, ISO-27001-Zertifizierung, HIPAA-Konformität, keinen qualifizierten eIDAS-Status, keinen Status als qualifizierter Vertrauensdiensteanbieter, keinen Status als qualifizierte PAdES-Signatur und keine sonstige Zertifizierung, Akkreditierung oder Prüfungsaussage. PROOVRA entwickelt seinen Sicherheitsansatz weiter und kann diese Zusammenfassung im Laufe der Zeit aktualisieren.

## 18. ERWARTUNGEN AN RÜCKMELDUNGEN

Reaktionszeiten hängen vom Schweregrad und dem betrieblichen Kontext ab. PROOVRA strebt im Allgemeinen an:

- Sicherheitsmeldungen innerhalb eines angemessenen Zeitraums zu bestätigen
- den Schweregrad zu bewerten und die Behebung zu priorisieren
- meldende Personen gegebenenfalls über den Stand zu informieren

Dies sind betriebliche Ziele und keine vertraglichen Zusagen zu Servicelevels.

## 19. VERWANDTE DOKUMENTE

- Technische und organisatorische Maßnahmen (TOMs)
- Richtlinie zur Reaktion auf Sicherheitsvorfälle
- Unterauftragsverarbeiter
- Datenschutzerklärung
- Vereinbarung zur Auftragsverarbeitung (DPA)
- Aufbewahrungsrichtlinie
- Verifizierungsmethodik
- Hinweise zu den Grenzen der Verifizierung
- Richtlinie zur KI-Nutzung
- Trust Center

## 20. KONTAKT

Sicherheitsmeldungen: **security@proovra.com**
Allgemeine Fragen zu Sicherheit oder Compliance: **security@proovra.com** oder **legal@proovra.com**
