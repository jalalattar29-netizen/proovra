# Richtlinie zur KI-Nutzung

Letzte Aktualisierung: 2026-06-23

Diese Richtlinie erläutert, wie PROOVRA Funktionen künstlicher Intelligenz („KI“) innerhalb der Plattform nutzt, welche Grenzen diese Funktionen haben und welche Schutzmaßnahmen für Beweisinhalte gelten.

Sie gilt für KI-gestützte Funktionen, die in PROOVRA verfügbar sein können, soweit sie konfiguriert und für einen Arbeitsbereich aktiviert sind. KI-Funktionen sind optional und können auf Arbeitsbereichsebene deaktiviert werden.

## 1. AUSSCHLIESSLICH BERATENDE UNTERSTÜTZUNG

Die KI-Unterstützung in PROOVRA ist **ausschließlich beratend**.

KI-Funktionen können Prüfende bei der Vorbereitung von Materialien, beim Erkennen fehlenden Kontexts, bei der Organisation von Datensätzen oder beim Zusammenfassen strukturierter Felder unterstützen. Sie stellen weder den tatsächlichen Wahrheitsgehalt noch Urheberschaft, Identität, Absicht, Haftung oder die rechtliche Zulässigkeit als Beweismittel fest und ersetzen keine menschliche Prüfung oder sachverständige Beurteilung.

KI-Ausgaben dienen der Information. Sie können falsch, unvollständig oder zwischen Ausführungen uneinheitlich sein. Prüfende sollen die erfassten Beweisinhalte und die zugrunde liegenden Integritätssignale unabhängig von KI-Ausgaben überprüfen.

## 2. VORRANGIGE VERARBEITUNG VON METADATEN

Bei aktivierter KI-Unterstützung verarbeitet die erste Ausbaustufe **betriebliche Metadaten und strukturierten Arbeitsbereichskontext** statt Beweisinhalten. Betriebliche Metadaten können Folgendes umfassen:

- Kennungen von Beweisdatensätzen
- Datensatztitel und strukturierte Tags
- Arbeitsbereichs- und Fallkennungen
- Ereignistypen der Beweismittelkette
- Verifizierungsergebniscodes und Signalstatus
- Metadaten zur Zuweisung von Prüfenden

Die KI-Verarbeitung von Beweisinhalten, also hochgeladenen Dateien, erfasstem Material oder eingebetteten Medien, ist **standardmäßig nicht aktiviert**. Wird die Verarbeitung von Beweisinhalten später für eine bestimmte Funktion eingeführt, wird dies auf Arbeitsbereichsebene klar offengelegt. Sie erfordert eine Autorisierung durch den Arbeitsbereich und unterliegt denselben in dieser Richtlinie beschriebenen Grenzen.

## 3. KI-ANBIETER UND GRENZE FÜR UNVERARBEITETE BEWEISINHALTE

Bei aktivierter KI-Unterstützung kann PROOVRA **OpenAI** als Anbieter der KI-Unterstützung einsetzen, wie auf der Seite [Unterauftragsverarbeiter](/legal/subprocessors) angegeben. Im aktuellen, vorrangig auf Metadaten ausgerichteten Konzept sendet PROOVRA standardmäßig keine ursprünglichen Beweisdateien, Bilder, Videos, Audiodateien, PDFs oder vollständigen Dokumentinhalte an den KI-Anbieter. KI-Anfragen sind auf Folgendes ausgelegt:

- betriebliche Metadaten
- strukturierten Arbeitsbereichskontext
- Ereignistypen der Beweismittelkette
- Verifizierungsergebniscodes
- begrenzten Text, der für die angeforderte Unterstützung erforderlich ist

Führt eine zukünftige Funktion eine inhaltsbasierte KI-Verarbeitung ein, muss diese auf Funktions- oder Arbeitsbereichsebene offengelegt werden, eine angemessene Arbeitsbereichsautorisierung erfordern und, soweit unterstützt, in Prüf- oder Betriebsprotokollen erfasst werden. Auch eine solche Erweiterung unterliegt der im nächsten Abschnitt beschriebenen Grenze zum Modelltraining.

## 4. KEIN TRAINING MIT BEWEISINHALTEN VON KUNDEN

PROOVRA verwendet Beweisinhalte von Kunden nicht zum Trainieren allgemeiner KI-Modelle.

Soweit KI-Funktionen auf KI-Anbieter Dritter zurückgreifen, konfiguriert PROOVRA diese Anbieter so, dass das Training mit Kundeninhalten deaktiviert ist, sofern der Anbieter eine solche Konfiguration unterstützt. Aggregierte, von Identifikationsmerkmalen bereinigte betriebliche Kennzahlen können zur Wartung, Absicherung und Verbesserung des Dienstes verwendet werden.

## 5. MENSCHLICHE PRÜFUNG

Entscheidungen, die einen Fall, einen Anspruch, eine Arbeitsbereichsrichtlinie, ein Aufbewahrungsergebnis, einen Legal Hold oder externe Beteiligte betreffen, werden nicht automatisch durch KI getroffen. KI kann Vorschläge aufzeigen; die Entscheidung trifft die bedienende oder prüfende Person.

Wenn Prüfenden KI-Ausgaben angezeigt werden, sind diese klar als KI-generiert gekennzeichnet und enthalten den Hinweis, dass die Ausgabe beratenden Charakter hat.

## 6. UNZULÄSSIGE AUSSAGEN

KI-Ausgaben in PROOVRA dürfen nicht als Folgendes dargestellt werden:

- Feststellung des tatsächlichen Wahrheitsgehalts
- Feststellung von Urheberschaft, Identität oder Absicht
- Feststellung der rechtlichen Zulässigkeit als Beweismittel oder der Anerkennung durch ein Gericht
- forensische Schlussfolgerung
- Bestätigung der Authentizität eines realen Ereignisses

Berichte, Verifizierungsseiten und Prüfoberflächen, die KI-gestützte Inhalte enthalten, zeigen die einschlägigen Hinweise zu diesen Grenzen zusammen mit dem jeweiligen Inhalt an.

## 7. VERFÜGBARKEIT UND BETRIEB OHNE KI

Eine jederzeitige Verfügbarkeit der KI-Unterstützung wird nicht garantiert. KI-Funktionen hängen von Drittanbietern, der Modellverfügbarkeit, Konfiguration, Kontingenten und dem Betriebsstatus ab.

Ist die KI-Unterstützung nicht verfügbar, arbeitet PROOVRA ohne KI weiter. Verifizierung, Beweismittelkette, Berichtserstellung und Prüfabläufe sind für ihre Funktion nicht auf KI angewiesen. Integritätssignale wie Hashübereinstimmung, Zeitstempelkontext und Beweismittelkette werden unabhängig von KI berechnet.

## 8. DATENSCHUTZ

Die KI-Verarbeitung folgt denselben Datenschutzgrundsätzen, die in der Datenschutzerklärung und der Vereinbarung zur Auftragsverarbeitung beschrieben werden.

Wird ein KI-Anbieter eines Dritten eingesetzt, wird dieser auf der Seite der Unterauftragsverarbeiter zusammen mit Zweck, Datenkategorien und Übermittlungsmechanismus aufgeführt.

## 9. VERWANDTE RICHTLINIEN

Ergänzenden Kontext bieten:

- [Verifizierungsmethodik](/legal/verification-methodology)
- [Hinweise zu den Grenzen der Verifizierung](/legal/verification-disclaimer)
- [Richtlinie zum Umgang mit Beweismitteln](/legal/evidence-handling)
- [Datenschutzerklärung](/legal/privacy)
- [Unterauftragsverarbeiter](/legal/subprocessors)
- [Trust Center](/trust)
