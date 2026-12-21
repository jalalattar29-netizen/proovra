# Technische und organisatorische Maßnahmen (TOMs)

Letzte Aktualisierung: 2026-10-15

Diese Seite fasst technische und organisatorische Maßnahmen zusammen, die PROOVRA zum Schutz personenbezogener Daten, zur Unterstützung der Dienstverfügbarkeit und zur Erhaltung von Beweismittelintegritätsfunktionen umsetzen kann. Die nachstehenden Maßnahmen beschreiben die beabsichtigte Gestaltung der Plattform; die konkrete Konfiguration kann von Kundenentscheidungen, Tarifleistungen und Bereitstellungskonfigurationen abhängen. Formulierungen wie „soweit konfiguriert“, „soweit aktiviert“, „soweit vom Anbieter unterstützt“ und „soweit bereitgestellt“ verdeutlichen, dass nicht jede Maßnahme in jeder Umgebung aktiv ist.

Diese Seite ist zusammen mit der Datenschutzerklärung, der Vereinbarung zur Auftragsverarbeitung (DPA — insbesondere Anhang B), der Seite zu Unterauftragsverarbeitern, der Richtlinie zu Sicherheit und verantwortungsvoller Offenlegung, der Richtlinie zur Reaktion auf Sicherheitsvorfälle und dem Trust Center zu lesen.

## 1. ZUGANGSKONTROLLE

Zu den Maßnahmen können, soweit angemessen, gehören:

- rollenbasierte Zugriffskontrolle (RBAC) innerhalb der Plattform
- auf Arbeitsbereiche begrenzte Berechtigungen und restriktive Voreinstellungen nach dem Minimalprinzip
- Trennung administrativer und operativer Rollen
- umgebungsspezifische Zugangskontrollen (Produktion, Staging, Entwicklung)
- Verwaltung des Lebenszyklus von Zugangsdaten und regelmäßige Überprüfung bestehender Zugriffsrechte

## 2. AUTHENTIFIZIERUNG

Zu den Maßnahmen können, soweit angemessen, gehören:

- starke Passwort-Hashverfahren bei passwortbasierter Authentifizierung
- Multi-Faktor-Authentifizierung (MFA), soweit vom Kunden aktiviert
- Single Sign-On über SAML, soweit konfiguriert
- automatische Bereitstellung und Entziehung von Benutzerzugängen über SCIM, soweit konfiguriert
- föderierte Anmeldung über unterstützte OAuth-Anbieter (Google, Apple), wenn Nutzende diese Anmeldeart wählen
- Sitzungskontrollen, einschließlich Sitzungsdauer, MFA-Kontinuität und erneuter Authentifizierung für risikoreiche Vorgänge, soweit anwendbar

## 3. AUTORISIERUNG

Zu den Maßnahmen können, soweit angemessen, gehören:

- fähigkeitsbasierte Freigabekontrollen für risikoreiche Vorgänge
- tarifabhängige Freigaben für Enterprise-Funktionen wie SCIM, SAML, Aufbewahrung, rechtliche Aufbewahrungssperren, Audit, Identitätsverwaltung und ähnliche Funktionen, soweit der Tarif diese unterstützt
- auf Arbeitsbereiche begrenzte Autorisierung für Beweisinhalte und zugehörige Vorgänge

## 4. AUDITPROTOKOLLIERUNG

Zu den Maßnahmen können, soweit angemessen, gehören:

- unveränderliche Erfassung sicherheitsrelevanter Ereignisse in Auditprotokollen
- hashverkettete Ereignisse der Beweismittelkette für Beweismittelvorgänge
- Protokollierung administrativer Aktionen
- Aufbewahrung von Auditprotokollen gemäß der Richtlinie zur Datenaufbewahrung

## 5. DATENSCHUTZ

Zu den Maßnahmen können, soweit angemessen, gehören:

- Transportverschlüsselung (TLS) auf unterstützten Kanälen
- serverseitige Verschlüsselung gespeicherter Daten, soweit vom Speicheranbieter unterstützt
- S3 Object Lock im Modus COMPLIANCE für gewöhnliche Beweismitteloriginale für mindestens 2.920 Tage (acht Jahre) ab Versiegelung; die Mindestfrist kann nicht verkürzt werden, und eine rechtliche Aufbewahrungssperre verhindert die endgültige Löschung
- Schutz von Geheimnissen und Token durch Kontrollen zur Geheimnisverwaltung

## 6. KONTROLLEN DER BEWEISMITTELINTEGRITÄT

Zu den Maßnahmen können, soweit angemessen, gehören:

- Bildung von SHA-256-Fingerabdrücken bei der Entgegennahme und bei der Verifizierung
- digitale Signaturvorgänge mit einem Signaturschlüssel (soweit konfiguriert durch AWS KMS abgesichert)
- vertrauenswürdige Zeitstempelung nach RFC 3161, soweit konfiguriert
- OpenTimestamps-Verankerung, soweit verfügbar
- hashverkettete Ereignisse der Beweismittelkette
- Erstellung von Verifizierungsberichten und Verifizierungspaketen aus aufgezeichneten Materialien
- öffentliche Verifizierungs-URLs zur Einsichtnahme durch Prüfende

## 7. INFRASTRUKTURSICHERHEIT

Zu den Maßnahmen können, soweit angemessen, gehören:

- gehärtete Cloud-Infrastruktur (die aktuelle Anbieterauswahl finden Sie auf der Seite zu Unterauftragsverarbeitern)
- Netzwerkkontrollen und Segmentierung, soweit anwendbar
- Edge-Sicherheit und Bot-Schutz, soweit bereitgestellt
- Geheimnisverwaltung für Zugangsdaten und Schlüssel
- Härtung der Umgebung für Produktionssysteme

## 8. SICHERUNG UND WIEDERHERSTELLUNG

Zu den Maßnahmen können, soweit angemessen, gehören:

- betriebliche Sicherungen der Plattformmetadaten
- Wiederherstellungsverfahren für Vorfälle mit Auswirkungen auf den Dienst
- gelegentliche Erprobung von Wiederherstellungsverfahren
- Trennung von Sicherungsumgebungen und primären Umgebungen

## 9. REAKTION AUF SICHERHEITSVORFÄLLE

Zu den Maßnahmen können, soweit angemessen, gehören:

- Erkennung von Vorfällen auf Grundlage von Überwachung
- Erstbewertung, Eindämmung, Behebung und nachträgliche Überprüfung
- Verfahren zur Meldung von Datenschutzverletzungen im Einklang mit geltendem Recht (den vollständigen Ablauf beschreibt die Richtlinie zur Reaktion auf Sicherheitsvorfälle)
- Abstimmung mit Unterauftragsverarbeitern während Vorfällen

## 10. SICHERE ENTWICKLUNG

Zu den Maßnahmen können, soweit angemessen, gehören:

- Code- und Peer-Reviews für Produktionsänderungen
- Überprüfung von Abhängigkeiten für die Produktion
- Einsatz von Werkzeugen zur Schwachstellenüberwachung, soweit anwendbar
- Trennung von Entwicklungs-, Staging- und Produktionsumgebungen

## 11. ANBIETERMANAGEMENT

Zu den Maßnahmen können, soweit angemessen, gehören:

- Auswahl von Unterauftragsverarbeitern einschließlich Datenschutzprüfung
- vertragliche Datenschutzpflichten für Unterauftragsverarbeiter im Einklang mit der DPA
- regelmäßige Überprüfung der eingesetzten Unterauftragsverarbeiter
- Prüfungen von Datenübermittlungen bei Unterauftragsverarbeitern außerhalb von Rechtsordnungen mit angemessenem Schutzniveau

## 12. ÜBERWACHUNG

Zu den Maßnahmen können, soweit angemessen, gehören:

- Überwachung der Verfügbarkeit und Zuverlässigkeit der Plattform
- Erfassung von Sicherheitstelemetrie zur Angriffserkennung und Missbrauchsprävention
- Fehler- und Zuverlässigkeitsüberwachung, soweit aktiviert
- proaktive Benachrichtigungen bei definierten Betriebs- und Sicherheitssignalen

## 13. ORGANISATORISCHE MASSNAHMEN

Zu den Maßnahmen können, soweit angemessen, gehören:

- Vertraulichkeitspflichten für Beschäftigte und Auftragnehmer
- Vergabe von Zugriffsrechten nach dem Erforderlichkeitsprinzip
- rollenangemessene Schulungen zu Sicherheit und Datenschutz
- Pflege und regelmäßige Überprüfung von Richtlinien
- Überprüfung von Anbietern und Unterauftragsverarbeitern

## 14. KEIN ZERTIFIZIERUNGSANSPRUCH

Diese Seite fasst die beabsichtigte Gestaltung zusammen. PROOVRA beansprucht für die hier aufgeführten Maßnahmen keine Zertifizierung, Akkreditierung oder Auditfreigabe, sofern dies nicht für eine benannte Version unabhängig überprüft und an anderer Stelle beschrieben wurde. PROOVRA entwickelt seine Sicherheitsausrichtung fortlaufend weiter und kann diese Zusammenfassung im Laufe der Zeit aktualisieren.

## 15. ZUGEHÖRIGE DOKUMENTE

- Vereinbarung zur Auftragsverarbeitung (DPA) — siehe Anhang B
- Unterauftragsverarbeiter
- Datenschutzerklärung
- Richtlinie zur Datenaufbewahrung
- Sicherheit und verantwortungsvolle Offenlegung
- Richtlinie zur Reaktion auf Sicherheitsvorfälle
- Verifizierungsmethodik
- Hinweise zu den Grenzen der Verifizierung
- Richtlinie zur KI-Nutzung
- Trust Center

## 16. KONTAKT

Bei Fragen zu diesen Maßnahmen kontaktieren Sie **security@proovra.com** oder **legal@proovra.com**.
