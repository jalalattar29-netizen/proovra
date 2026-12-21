# Richtlinie zum Umgang mit Beweismitteln

Letzte Aktualisierung: 2026-10-15

Dieses Dokument erläutert, wie PROOVRA digitale Materialien, die bei der Plattform eingereicht werden, erfasst, verarbeitet, bewahrt, organisiert und verifiziert.

Es soll Nutzern, Rechtsfachleuten, Ermittelnden, journalistisch Tätigen, Versicherungen, Prüfstellen und Prüfenden in Unternehmen helfen zu verstehen, wie die Plattform mit beweisbezogenen Materialien und unterstützenden Prüfausgaben umgeht.

Diese Seite ist zusammen mit der Verifizierungsmethodik, den Hinweisen zu den Grenzen der Verifizierung, der Datenschutzerklärung, der Aufbewahrungsrichtlinie, den technischen und organisatorischen Maßnahmen (TOMs), der Richtlinie zu Sicherheit und verantwortungsvoller Offenlegung, der Richtlinie zur KI-Nutzung und dem Trust Center zu lesen.

## 1. ZWECK

PROOVRA soll Nutzern helfen, digitale Materialien so zu bewahren, dass eine spätere technische Integritätsverifizierung unterstützt wird.

Die Plattform kann Werkzeuge bereitstellen, um:

- unterstützte Dateien zu erfassen oder hochzuladen
- kryptografische Fingerabdrücke zu erzeugen
- Ereignisse der Beweismittelkette zu erfassen
- digitales Signaturmaterial zu erzeugen
- Verifizierungsberichte und Verifizierungspakete zu erzeugen
- öffentliche Verifizierungs-URLs für den Zugriff von Prüfenden bereitzustellen
- die spätere technische Prüfung erfasster Materialien zu unterstützen

PROOVRA stellt den tatsächlichen Wahrheitsgehalt von Nutzerinhalten nicht fest. PROOVRA handelt weder als Gericht noch als Aufsichtsbehörde, forensische Untersuchungsstelle oder Anbieter von Rechtsberatung.

## 2. ÜBERBLICK ÜBER DEN LEBENSZYKLUS VON BEWEISMITTELN

Die folgende Tabelle fasst zusammen, wie Material die Plattform durchlaufen kann. Nicht jede Phase gilt für jeden Ablauf. Einige Phasen hängen von Tarif, Konfiguration, Region und Kundenentscheidung ab.

| Phase | Möglicher Ablauf | Wesentliche erzeugte Datensätze | Wichtige Einschränkung |
|---|---|---|---|
| Erfassung / Upload | Der Nutzer erfasst oder lädt unterstütztes Material hoch | Upload-Metadaten, Dateimetadaten und Übernahmekontext | PROOVRA verifiziert weder den Wahrheitsgehalt vor der Erfassung noch die rechtmäßige Herkunft |
| Übernahme / Organisation | Material wird einem Arbeitsbereich, Fall, Vorgang, Anspruch oder Prüfkontext zugeordnet | Fall- und Arbeitsbereichskennungen sowie Nutzer- und Teamkontext | Kunde oder Nutzer bleiben für die rechtmäßige Erhebung und Einordnung verantwortlich |
| Verarbeitung | Die Plattform verarbeitet das eingereichte Material für Speicherung und technische Prüfung | Verarbeitungsstatus, Dateityp, Dateigröße und technische Metadaten | Verarbeitung bedeutet keine sachliche Bestätigung |
| Fingerabdruckbildung | Kryptografische Hashwerte und Fingerabdruckdatensätze können erzeugt werden | SHA-256-Hashwert, strukturierter Fingerabdruckdatensatz und Fingerabdruck-Hashwert | Hashbildung erkennt spätere Änderungen; sie beweist nicht den ursprünglichen Wahrheitsgehalt |
| Signierung | Die Plattform kann digitales Signaturmaterial anwenden, soweit konfiguriert | Signaturdatensatz und Signaturschlüsselverweis | Die Signatur bestätigt von der Plattform erfasstes Integritätsmaterial, nicht reale Authentizität |
| Zeitstempel / Verankerung | RFC-3161- oder OpenTimestamps-Kontext kann angefügt werden, soweit konfiguriert oder verfügbar | Zeitstempel-Token, Verankerungsstatus und zugehörige Metadaten | Die Verfügbarkeit hängt von konfigurierten Diensten und dem erfolgreichen Abschluss des Ablaufs ab |
| Protokollierung der Beweismittelkette | Plattformaktionen werden als Ereignisse der Beweismittelkette erfasst | Durch Hashwerte verkettete Ereignisse sowie Metadaten zu handelnder Person, Zeit und Aktion | Das Protokoll erfasst Plattformaktivität, nicht jede tatsächliche Übergabe außerhalb von PROOVRA |
| Prüfung / Verifizierung | Prüfende können Verifizierungsberichte, Verifizierungspakete oder öffentliche Verifizierungs-URLs einsehen | Bericht, Paket und Zugriffsereignisse von Prüfenden | Prüfoberflächen entscheiden nicht über Zulässigkeit als Beweismittel oder Wahrheitsgehalt |
| Aufbewahrung / Legal Hold | Abgeschlossene und signierte Beweismitteloriginale werden ab diesem Zeitpunkt unter S3 Object Lock im Modus COMPLIANCE mindestens 2.920 Tage (acht Jahre) aufbewahrt; längere Aufbewahrung und Legal Hold verlängern dies | Aufbewahrungsstatus, Legal-Hold-Status und Prüfereignisse | Die Mindestdauer kann nicht verkürzt werden. Ein aktiver Legal Hold blockiert die endgültige Löschung. Rechtliche, Sicherheits-, Betrugspräventions- oder Integritätserhaltungsanforderungen können die Löschung zusätzlich begrenzen |
| Löschung / Export | Für Nutzer sichtbare Inhalte können gelöscht oder exportiert werden, soweit unterstützt | Lösch- und Exportdatensätze sowie verbleibende Integritäts- oder Prüfartefakte, soweit gerechtfertigt | Bestimmte Protokolle oder Artefakte können bestehen bleiben, soweit rechtlich oder betrieblich erforderlich |

## 3. BEWEISDATEI UND BEWEISDATENSATZ

PROOVRA unterscheidet zwischen dem ursprünglichen Material und dem strukturierten Datensatz dazu.

- **Beweisdatei**: das ursprünglich hochgeladene oder erfasste Material, etwa Foto, Video, Dokument, Audio, Export oder eine andere unterstützte Datei.
- **Beweisdatensatz**: ein strukturierter Plattformdatensatz zur Beweisdatei, einschließlich Hashwerten, Metadaten, Ereignissen der Beweismittelkette, Signaturkontext, Zeitstempel- oder Verankerungskontext, Governance-Kontext und Ausgaben für Prüfende.

Verifizierungsmaterialien beschreiben, was PROOVRA zur Beweisdatei erfasst hat. Sie bescheinigen weder tatsächlichen Wahrheitsgehalt noch Urheberschaft, Identität, Absicht, rechtmäßige Herkunft oder Zulässigkeit als Beweismittel. Die Verifizierungsmethodik beschreibt das vollständige Artefaktmodell.

## 4. EINREICHUNG VON BEWEISMITTELN

Nutzer können Materialien wie die folgenden einreichen:

- Fotografien
- Videos
- Dokumente
- Audiodateien
- andere von der Plattform unterstützte digitale Dateien

Je nach Ablauf kann das System außerdem zugehörige Metadaten erfassen, beispielsweise:

- Upload- oder Erfassungszeitpunkt
- Dateityp
- Dateigröße
- gerätebezogene Metadaten, soweit verfügbar
- optionale Standortmetadaten, soweit vom Nutzer aktiviert
- technische Verarbeitungsmetadaten

## 5. VERANTWORTUNG VON KUNDEN UND NUTZERN

Nutzer und Kunden sind verantwortlich für:

- das Vorliegen einer Rechtsgrundlage für Erfassung und Upload
- das Einholen erforderlicher Einwilligungen, auch nach Vorschriften zu Aufzeichnung, Überwachung und Datenschutz am Arbeitsplatz
- die Einhaltung von Datenschutz- und Persönlichkeitsrechten
- die Einhaltung von Rechten des geistigen Eigentums
- die Entscheidung, ob Standort- oder Gerätemetadaten erhoben werden sollen
- die für ihren Ablauf angemessene Konfiguration von Zugriff, Freigaben, Aufbewahrung und Legal Hold
- die Bewertung, ob Beweismittel in einem gerichtlichen, arbeitsrechtlichen, versicherungsbezogenen, regulatorischen, journalistischen oder investigativen Verfahren verwendet werden sollen
- die Sicherstellung, dass hochgeladenes Material keine nach der Richtlinie zur zulässigen Nutzung verbotenen Inhalte enthält

In den meisten Abläufen bleibt der Nutzer oder Kunde der datenschutzrechtlich Verantwortliche für das zugrunde liegende Material, nicht PROOVRA.

## 6. VERARBEITUNG UND INTEGRITÄTSARTEFAKTE

Während oder nach der Verarbeitung kann PROOVRA technische Artefakte erzeugen, etwa:

- SHA-256-Dateihashwerte
- strukturierte Fingerabdruckdatensätze
- Fingerabdruck-Hashwerte
- digitale Signaturen
- durch Hashwerte verkettete Ereignisdatensätze der Beweismittelkette
- Verifizierungsberichte und Verifizierungspakete
- zeitstempelbezogene Metadaten, soweit aktiviert (RFC 3161)
- OpenTimestamps-bezogene Metadaten, soweit aktiviert

Diese Artefakte sollen die Erkennung von Veränderungen und die spätere technische Prüfung unterstützen. Das technische Modell ist in der Verifizierungsmethodik beschrieben. Die Hinweise zu den Grenzen der Verifizierung erläutern, was diese Artefakte belegen und was nicht.

## 7. UMGANG MIT METADATEN

PROOVRA kann technische Metadaten zu einem Beweisdatensatz erfassen, darunter:

- Dateigröße
- MIME-Typ / Inhaltstyp
- SHA-256-Hashwerte
- Übernahme- und Erfassungszeitstempel
- Geräte- oder Erfassungskontext, soweit verfügbar
- Upload-Quelle
- Nutzer-, Arbeitsbereichs-, Fall- und Prüfendenkennungen
- Ereignistypen der Beweismittelkette
- Verifizierungsergebniscodes und Status

Optionale Geolokalisierungsmetadaten werden nur erfasst, wenn sie aktiviert oder vom Nutzer bereitgestellt werden. Vom Gerät gelieferte Metadaten können unvollständig, nicht verfügbar, vor dem Upload verändert oder durch das Ursprungsgerät beziehungsweise die App kontrolliert sein. PROOVRA garantiert weder ihre Vollständigkeit noch ihre Übereinstimmung mit der Wirklichkeit.

## 8. BEWEISMITTELKETTE

Die Plattform führt einen durch Hashwerte verketteten Verwahrungsdatensatz, der wichtige Systemaktionen zu einem Beweisdatensatz widerspiegelt.

Dazu können folgende Aktionen gehören:

- Erstellung
- Upload
- Abschluss
- Anwendung einer Signatur
- Erstellung von Berichten oder Paketen
- Verifizierungsaktivität
- ausgewählte Statusänderungen
- Änderungen des Legal-Hold- oder Aufbewahrungsstatus

Der Verwahrungsdatensatz soll die Prüfbarkeit systemseitig erfasster Ereignisse unterstützen. Er bildet nicht jede tatsächliche Übergabe außerhalb von PROOVRA ab.

## 9. SPEICHERUNG UND ERHALTUNG

Für die Speicherung können konfigurierte Infrastruktur und Unterauftragsverarbeiter genutzt werden; die aktuellen Anbieter stehen auf der Seite der Unterauftragsverarbeiter. Gewöhnliche Beweismitteloriginale werden unter S3 Object Lock im Modus COMPLIANCE mindestens 2.920 Tage (acht Jahre) ab Abschluss und Signierung aufbewahrt. Diese Mindestdauer kann durch keine Kundeneinstellung, keinen Tarif und keinen Administrator, auch nicht PROOVRA, verkürzt werden. Eine längere vertragliche oder arbeitsbereichsbezogene Aufbewahrung verlängert sie. Datensätze unter Legal Hold werden nicht endgültig gelöscht, solange dieser aktiv ist. Der Produktionsdienst verweigert den Start, wenn sein Beweismittelspeicher dies nicht durchsetzt. Erhaltungsmetadaten können, soweit verfügbar, in Verifizierungsberichten angezeigt werden.

Ein Legal Hold kann Löschungen aussetzen, soweit unterstützt und konfiguriert. Speicherkontrollen unterstützen die technische Integritätserhaltung, beweisen für sich allein jedoch weder den Wahrheitsgehalt des Inhalts noch dessen Zulässigkeit als Beweismittel.

## 10. FREIGABE UND ZUGRIFF VON PRÜFENDEN

Berichte, öffentliche Verifizierungs-URLs und Verifizierungspakete können Prüfenden, Rechtsbeiständen, Sachverständigen, Versicherungen, Prüfstellen oder anderen berechtigten Empfängern bereitgestellt werden.

Kunden und Nutzer bestimmen im Rahmen der Plattformkonfiguration, wer Zugriff erhält. Öffentliche Verifizierungs-URLs können tokenbasiert sein, widerrufen werden, ablaufen oder beschränkt werden, soweit die jeweilige Oberfläche dies unterstützt. Eine Weitergabe von Material außerhalb von PROOVRA kann für den weitergebenden Kunden oder Nutzer betriebliche und rechtliche Verantwortung begründen.

## 11. SIGNATUREN, BERICHTE UND VERIFIZIERUNGSLINKS

Sobald ein Beweismittel die entsprechende Ablaufphase erreicht, kann PROOVRA Folgendes bereitstellen:

- digitales Signaturmaterial
- Verifizierungsberichte
- Verifizierungspakete
- öffentliche Verifizierungs-URLs
- strukturierte Verifizierungsmaterialien für Prüfende

Diese Ausgaben sollen die spätere technische Prüfung durch berechtigte Empfänger unterstützen. Sie stellen für sich allein weder die rechtliche Zulässigkeit als Beweismittel noch die Anerkennung durch ein Gericht oder den tatsächlichen Wahrheitsgehalt fest.

## 12. LÖSCHUNG, AUFBEWAHRUNG UND INTEGRITÄTSARTEFAKTE

Eine nutzerseitige Löschung kann sichtbare Inhalte entfernen oder den Zugriff widerrufen. Bestimmte Protokolle, Verwahrungsdatensätze, Zustimmungsnachweise zu Rechtsdokumenten, Verifizierungsartefakte oder Sicherheitsdatensätze können über die Löschung sichtbarer Inhalte hinaus aufbewahrt werden, soweit dies vernünftigerweise erforderlich ist für:

- die Einhaltung gesetzlicher Pflichten
- Betrugsprävention
- Sicherheit und Missbrauchsbearbeitung
- Streitbearbeitung
- Prüfbarkeit
- die Erhaltung der Beweisintegrität

Den vollständigen Aufbewahrungsrahmen beschreibt die Aufbewahrungsrichtlinie.

## 13. SICHERHEIT

PROOVRA nutzt technische und organisatorische Maßnahmen, die beweisbezogene Daten und den Plattformbetrieb schützen sollen. Betriebliche Maßnahmen sind in der Richtlinie zu Sicherheit und verantwortungsvoller Offenlegung und den technischen und organisatorischen Maßnahmen (TOMs) beschrieben; die Behandlung von Vorfällen erläutert die Richtlinie zur Reaktion auf Sicherheitsvorfälle. Kein System kann absolute Sicherheit garantieren. PROOVRA strebt mehrere, dem jeweiligen Ablauf angemessene Schutzebenen an.

## 14. KI-GESTÜTZTE VERARBEITUNG

Soweit KI-Funktionen für den Arbeitsbereich aktiviert sind, ist die KI-Unterstützung ausschließlich beratend und konzeptionell vorrangig auf Metadaten ausgerichtet. Beweisinhalte von Kunden werden standardmäßig nicht an KI-Anbieter übermittelt und nicht zum Training allgemeiner KI-Modelle verwendet. Die Richtlinie zur KI-Nutzung beschreibt die vollständige Position dazu.

## 15. WAS PROOVRA NICHT TUT

PROOVRA übernimmt nicht:

- die Ermittlung von Tatsachen
- die Feststellung, ob ein dargestelltes Ereignis stattgefunden hat
- die Feststellung, wer den Inhalt erstellt hat
- die Feststellung, ob eine Person einer Aufnahme zugestimmt hat
- die Feststellung der rechtlichen Zulässigkeit als Beweismittel, des Beweiswerts oder der Anerkennung durch ein Gericht
- die Rechtsberatung
- die Garantie, dass Metadaten vor dem Upload vollständig, richtig oder unverändert sind
- die Garantie, dass ein Gericht, eine Aufsichtsbehörde, eine Versicherung, ein Arbeitgeber, eine Plattform oder eine Gegenpartei einen Datensatz akzeptiert

Diese Feststellungen bleiben außerhalb der Plattform und können eine unabhängige rechtliche, sachverständige oder verfahrensbezogene Analyse erfordern.

## 16. VERWANDTE DOKUMENTE

- Verifizierungsmethodik
- Hinweise zu den Grenzen der Verifizierung
- Datenschutzerklärung
- Aufbewahrungsrichtlinie
- Technische und organisatorische Maßnahmen (TOMs)
- Sicherheit und verantwortungsvolle Offenlegung
- Richtlinie zur Reaktion auf Sicherheitsvorfälle
- Richtlinie zur zulässigen Nutzung
- Richtlinie zur KI-Nutzung
- Unterauftragsverarbeiter
- Trust Center

## 17. KONTAKT

Fragen zum Umgang mit Beweismitteln: **legal@proovra.com**
