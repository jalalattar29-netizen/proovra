# So funktioniert die direkte Weberfassung

Letzte Aktualisierung: 2026-10-01

Diese Seite erläutert, wie die direkte Weberfassung von PROOVRA eine gerenderte Webseite über die PROOVRA-Browsererweiterung bewahrt, was sie erfasst, wie die Integrität nach der Übernahme hergestellt wird und insbesondere, was die Erfassung belegt und was nicht.

Sie erläutert die Funktionsweise für Nutzer, Rechtsfachleute, Ermittelnde, journalistisch Tätige, Versicherungen, Prüfstellen und Prüfende in Unternehmen, die diesen besonderen Erfassungsweg verstehen müssen. Sie ist keine Installationsseite. Die Installation oder Nutzung der Erweiterung wird stets vom Nutzer veranlasst.

Diese Seite ist zusammen mit der Richtlinie zum Umgang mit Beweismitteln, der Verifizierungsmethodik, den Hinweisen zu den Grenzen der Verifizierung, der Datenschutzerklärung, der Aufbewahrungsrichtlinie, der Richtlinie zu Sicherheit und verantwortungsvoller Offenlegung sowie dem Trust Center zu lesen.

## 1. WAS DIREKTE WEBERFASSUNG IST

Bei der direkten Weberfassung bewahrt die PROOVRA-Browsererweiterung eine gerenderte Webseite unmittelbar, statt dass ein Nutzer nachträglich einen Screenshot oder eine Datei hochlädt.

Wenn Sie eine Seite erfassen:

- erstellt die in Ihrem Browser ausgeführte Erweiterung Screenshots der Seite und eine bereinigte Kopie ihrer Struktur;
- eröffnet sie anschließend für Ihr Konto eine **Erfassungssitzung** bei PROOVRA und lädt das erfasste Material zusammen mit einem Manifest hoch, das die Erfassung beschreibt;
- **berechnet PROOVRA den Hashwert jedes hochgeladenen Artefakts unabhängig neu** und erfasst, **wann die Erfassung empfangen wurde**.

Die eigentliche Erfassung findet in Ihrem Browser statt. PROOVRA beobachtet die erfasste Seite nicht selbst: Es empfängt die Bytes, deren Erfassung die Erweiterung meldet. Der Datensatz weist aus, dass die Erfassung auf einer Bestätigung des Clients beruht. Der Unterschied zu einem gewöhnlichen Upload besteht darin, dass die Bytes über eine an Ihr Konto gebundene Sitzung aus der eigenen Erweiterung von PROOVRA stammen und nicht aus einer nachträglich ausgewählten Datei. Dies beweist für sich allein nichts über den Inhalt der Seite (siehe Abschnitt 6).

## 2. WAS ERFASST WIRD

Je nach Ablauf und Seite kann die direkte Weberfassung folgenden technischen Kontext erfassen:

- die URL der erfassten Seite
- den Zeitpunkt, zu dem PROOVRA die Erfassung empfangen hat (Serverzeit), zusammen mit den von der Erweiterung anhand Ihrer Geräteuhr gemeldeten Start- und Endzeiten
- Screenshots des sichtbaren Bereichs oder in gescrollten Kacheln sowie eine bereinigte Kopie der Seitenstruktur
- Kennungen der Erfassungssitzung, die den Upload an diese Sitzung binden
- bei der Verarbeitung erzeugte technische Metadaten, beispielsweise Inhaltstyp und Größe
- kryptografische Hashwerte jedes erfassten Artefakts
- von der Erweiterung erkannte Einschränkungen, etwa eine während der Erfassung veränderte Seite, nicht einbeziehbare Frames oder Medien oder eine vorzeitig beendete Erfassung, sowie die vom Bereinigungsverfahren entfernten Bestandteile

Die Erfassung bewahrt eine **Darstellung** der Seite in der von der Erweiterung erfassten Form. Sie ist kein vollständiges Archiv der Seite oder Website: Eingebettete Frames, Shadow-Inhalte, geschützte Medien und von anderen Stellen geladene Ressourcen können fehlen; Skripte werden aus der Strukturkopie entfernt. Vor der Speicherung der Strukturkopie entfernt die Erweiterung ausführbare Inhalte und leert Werte, die sie als Geheimnisse Ihrer eigenen Sitzung erkennt, beispielsweise Passwort- und Einmalcodefelder, Token zum Schutz vor gefälschten Anfragen in Seitenmetadaten sowie Zugangsdaten- oder Signaturparameter in Links. Sie kann nicht garantieren, dass jedes Geheimnis auf einer Seite erkannt wird. Webseiten sind dynamisch. Die gespeicherte Darstellung zeigt, was die Erweiterung zum Erfassungszeitpunkt erfasst hat, zusammen mit den erkannten Einschränkungen.

## 3. WIE DIE INTEGRITÄT NACH DER ÜBERNAHME HERGESTELLT WIRD

Nachdem die erfassten Bytes PROOVRA erreicht haben, gilt der kanonische Lebenszyklus für Beweismittel. Insbesondere:

- **berechnet PROOVRA den Hashwert jedes erfassten Artefakts auf dem Server unabhängig neu**, statt einem vom Client angegebenen Hashwert zu vertrauen;
- wird der erfasste Integritätsstatus **beim Abschluss der Erfassungssitzung auf dem Server hergestellt**. Er bezieht sich auf die Bytes ab ihrem Empfang durch PROOVRA und nicht darauf, wie sie im Browser erzeugt wurden;
- wird das Material ab diesem Zeitpunkt wie jeder andere Beweisdatensatz behandelt. Hashbildung, Ereignisse der Beweismittelkette, Signatur- und Zeitstempelkontext, soweit aktiviert, Aufbewahrung und Legal Hold richten sich nach der Richtlinie zum Umgang mit Beweismitteln und der Verifizierungsmethodik.

Durch die serverseitige Neuberechnung der Hashwerte hängt der erfasste Integritätsstatus nicht davon ab, dass der Erweiterung oder dem Browser vertraut wird.

## 4. NUTZERGESTARTETE ERFASSUNG UND DATENSCHUTZ

Die direkte Weberfassung wird stets **vom Nutzer gestartet**. Die Erweiterung handelt nur, wenn der Nutzer eine Erfassung auslöst. Sie betreibt keine versteckte Überwachung oder Hintergrundüberwachung und überwacht das Surfverhalten nicht unbemerkt.

Folgende Datenschutzgrenzen sind zu beachten:

- Eine Erfassung bewahrt, was die Seite im Erfassungsmoment angezeigt hat. Dazu können auf der Seite sichtbare personenbezogene Daten gehören. Ob die Erfassung einer bestimmten Seite rechtmäßig und angemessen ist, bleibt in der Verantwortung des Nutzers.
- Der Nutzer ist dafür verantwortlich, eine Rechtsgrundlage für die Erfassung zu haben und alle Einwilligungen einzuholen, die nach den anwendbaren Vorschriften zu Aufzeichnung, Überwachung, Datenschutz und Persönlichkeitsrechten erforderlich sind.
- Vom Browser oder der Seite gelieferte Metadaten können unvollständig, nicht verfügbar oder bereits vor der Erfassung verändert sein. PROOVRA garantiert weder ihre Vollständigkeit noch ihre Übereinstimmung mit der Wirklichkeit.

Die Datenschutzerklärung und die Richtlinie zum Umgang mit Beweismitteln beschreiben den vollständigen Rahmen zu Verantwortung und Datenverarbeitung.

## 5. BERECHTIGUNGEN DER ERWEITERUNG

Die PROOVRA-Browsererweiterung ist darauf ausgelegt, nur die für eine nutzergestartete Erfassung erforderlichen Berechtigungen anzufordern (Prinzip der geringsten Rechte). Sie fordert **keinen umfassenden Zugriff auf Websites** an: Ihr einziger Hostzugriff gilt der eigenen API von PROOVRA und dem PROOVRA-Speicherort, an den die Erfassung hochgeladen wird.

| Berechtigung | Grund für die Anforderung |
|---|---|
| activeTab | Erlaubt der Erweiterung, auf dem aktuell angezeigten Tab tätig zu werden, nur wenn der Nutzer eine Erfassung auslöst. Dies ist keine dauerhafte Berechtigung für alle Websites. |
| scripting | Führt die Erfassungsroutine auf der aktiven Seite aus, um die gerenderte Darstellung zum Erfassungszeitpunkt zu sammeln. |
| storage | Speichert die Anmeldung für die aktuelle Browsersitzung und den Status einer laufenden Erfassung, damit dieser beim erneuten Öffnen des Erweiterungsfensters angezeigt werden kann. |
| identity | Meldet den Nutzer bei seinem eigenen PROOVRA-Konto an, damit die Erfassung über eine diesem Konto zugeordnete Erfassungssitzung hochgeladen wird. |
| Hostzugriff auf die API und den Upload-Speicher von PROOVRA | Ermöglicht der Erweiterung, PROOVRA aufzurufen und die Erfassung hochzuladen. Er gewährt keinen Zugriff auf die von Ihnen besuchten Seiten. |

Diese Berechtigungen beschreiben technische Möglichkeiten, keine Absichten: Die Erweiterung nutzt sie nur für eine vom Nutzer gestartete Erfassung. Das genaue Berechtigungsverhalten richtet sich nach dem veröffentlichten Erweiterungsmanifest und dem Berechtigungsmodell des Browsers.

## 6. VERTRAUENSGRENZE: WAS EINE ERFASSUNG NICHT BELEGT

PROOVRA erfasst, wie und wann Material empfangen und bewahrt wurde. Es stellt nicht fest, dass der Inhalt wahr ist, wer ihn verfasst hat, welche Identität gezeigte Personen haben oder ob Ereignisse wie dargestellt stattgefunden haben. Die rechtliche Zulässigkeit als Beweismittel und der Beweiswert erfordern eine gesonderte Prüfung.

Für die direkte Weberfassung gilt insbesondere:

- **Der Wahrheitsgehalt des Inhalts wird nicht bewiesen.** Eine Weberfassung bewahrt die von PROOVRA empfangene Darstellung. Sie stellt nicht fest, dass der Seiteninhalt wahr ist, wer ihn verfasst hat oder ob eine Website oder ein Konto echt ist.
- **Die Herkunft vom Server wird nicht bewiesen.** PROOVRA beweist nicht, dass die erfassten Bytes von den eigenen Servern der Website bereitgestellt wurden. Eine lokal veränderte Seite oder eine nachgebildete Website können nicht ausgeschlossen werden.
- **Der Seitenzustand bei der Erfassung wird nicht garantiert.** Eine Webseite kann sich während der Erfassung ändern; ihr Erscheinungsbild kann vor der Erfassung im Browser verändert werden. PROOVRA erfasst die empfangene Darstellung und die von der Erweiterung erkannten Einschränkungen, kein garantiert unangetastetes Original.
- **Die Erfassung beruht auf einer Bestätigung des Clients.** Die Erweiterung meldet, was sie wann erfasst hat. PROOVRA verifiziert die empfangenen Bytes, nicht den Browser, der sie erzeugt hat.

Eine Erfassung garantiert **nicht** die rechtliche Zulässigkeit als Beweismittel. Ob eine Behörde, ein Gericht, eine Versicherung, ein Arbeitgeber, eine Aufsichtsbehörde oder eine Gegenpartei einen Datensatz akzeptiert, liegt außerhalb der Plattform und kann eine unabhängige rechtliche, sachverständige oder verfahrensbezogene Analyse erfordern. [Prüfung durch Rechtsbeistand erforderlich], bevor diese Seite oder ein Erfassungsdatensatz als Erfüllung eines bestimmten Beweisstandards oder einer Zulässigkeitsregel in einer bestimmten Rechtsordnung bezeichnet wird.

## 7. WAS PROOVRA NICHT TUT

Bei der direkten Weberfassung übernimmt PROOVRA nicht:

- die Überprüfung, ob der Inhalt der erfassten Seite richtig oder wahr ist
- den Nachweis, wer die Seite verfasst hat oder ob eine Website oder ein Konto echt ist
- den Nachweis, dass die Bytes von den eigenen Servern der Website bereitgestellt wurden
- die Feststellung der rechtlichen Zulässigkeit als Beweismittel, des Beweiswerts oder der Anerkennung durch ein Gericht
- die Rechtsberatung

Diese Feststellungen bleiben außerhalb der Plattform.

## 8. VERWANDTE DOKUMENTE

- Richtlinie zum Umgang mit Beweismitteln
- Verifizierungsmethodik
- Hinweise zu den Grenzen der Verifizierung
- Datenschutzerklärung
- Aufbewahrungsrichtlinie
- Sicherheit und verantwortungsvolle Offenlegung
- Richtlinie zur zulässigen Nutzung
- Trust Center

## 9. KONTAKT

Fragen zur direkten Weberfassung: **legal@proovra.com**
