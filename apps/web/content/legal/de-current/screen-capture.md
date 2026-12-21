# So funktioniert die Bildschirmaufnahme

Letzte Aktualisierung: 2026-10-01

Diese Seite erläutert, wie die Bildschirmaufnahmewege von PROOVRA bewahren, was ein Gerät oder Browser angezeigt hat, was sie erfassen, wie die Integrität nach der Übernahme hergestellt wird und was eine Bildschirmaufnahme belegt und was nicht.

Sie behandelt drei Wege: einzelne Bildschirmaufnahmen und fortlaufende Bildschirmaufzeichnungen in der PROOVRA-App für Android, Bildschirmaufzeichnungen in der PROOVRA-App für iOS sowie Bildschirmaufzeichnungen im Browser auf der Erfassungsseite von PROOVRA im Web. Sie ist zusammen mit der Datenschutzerklärung, der Aufbewahrungsrichtlinie, der Richtlinie zum Umgang mit Beweismitteln, der Verifizierungsmethodik, den Hinweisen zu den Grenzen der Verifizierung und der Seite zur direkten Weberfassung zu lesen.

## 1. WAS EINE BILDSCHIRMAUFNAHME IST

Eine Bildschirmaufnahme bewahrt das auf Ihrem Bildschirm angezeigte Bild in der Form, in der das Betriebssystem Ihres Geräts oder Ihr Browser es an PROOVRA übergeben hat.

- **Android.** Die App fordert von Android die Berechtigung zur Bildschirmaufnahme an (MediaProjection). Android zeigt einen eigenen Zustimmungsdialog an; bei fortlaufender Aufzeichnung bleibt während der gesamten Aufnahme eine sichtbare Benachrichtigung bestehen. Eine einzelne Bildschirmaufnahme erfasst ein Bild; eine fortlaufende Aufzeichnung erfasst Video in aufeinanderfolgenden Segmenten.
- **iOS.** Die App startet eine Bildschirmübertragung über Apples Auswahldialog für Übertragungen (ReplayKit). iOS zeigt während der gesamten Übertragung einen eigenen Aufnahmeindikator an.
- **Webbrowser.** Die Erfassungsseite fordert Ihren Browser auf, einen Bildschirm, ein Fenster oder einen Tab freizugeben. Der Browser zeigt einen eigenen Freigabedialog und einen Freigabeindikator an. Die Aufzeichnung wird Ihrer Erfassungssitzung als Videodatei hinzugefügt und über denselben Weg wie jeder andere Upload abgeschlossen.

Die Aufnahme beginnt nur, wenn Sie sie starten und die Berechtigung des Betriebssystems oder Browsers erteilen. Sie können sie jederzeit beenden. Auch das Betriebssystem oder der Browser kann sie beenden, beispielsweise wenn Sie die Berechtigung widerrufen, das Gerät sperren oder den freigegebenen Tab schließen.

## 2. WAS ERFASST WIRD

Je nach Aufnahmeweg kann die Bildschirmaufnahme Folgendes erfassen:

- das Bildschirmbild als Einzelbild oder Videosegmente in der Form, in der das Betriebssystem oder der Browser es geliefert hat
- den Zeitpunkt, zu dem PROOVRA jeden Teil empfangen hat (Serverzeit), zusammen mit den von Ihrem Gerät anhand seiner eigenen Uhr gemeldeten Start- und Stoppzeiten
- bei fortlaufender Aufzeichnung ein Manifest, das jedes Segment in seiner Reihenfolge mit seinem Hashwert aufführt, damit fehlende, doppelte oder umsortierte Segmente erkannt werden können
- Einschränkungen, die App oder Browser erkannt haben, etwa eine vorzeitig beendete Aufnahme, ein nicht hochgeladenes Segment oder die vom Browser gemeldete Aufnahmefläche (Bildschirm, Fenster oder Tab)
- bei der Verarbeitung erzeugte technische Metadaten wie Inhaltstyp, Größe, Dauer und Auflösung

Die mobilen Aufnahmewege zeichnen ausschließlich den Bildschirm auf, nicht das Mikrofon oder Geräteaudio. Eine Bildschirmaufzeichnung im Browser enthält nur dann Audio, wenn Sie die Audiofreigabe im Browserdialog ausdrücklich erlauben. Im Datensatz wird festgehalten, ob Audio enthalten war.

Eine Bildschirmaufnahme erfasst, was angezeigt wurde. Alles, was während der Aufnahme sichtbar ist, kann enthalten sein, darunter Benachrichtigungen, Nachrichten und personenbezogene Daten anderer Personen. Ob eine Bildschirmaufnahme rechtmäßig und angemessen ist, entscheiden und verantworten Sie selbst.

## 3. WIE DIE INTEGRITÄT NACH DER ÜBERNAHME HERGESTELLT WIRD

Nachdem die Bytes PROOVRA erreicht haben, gilt der kanonische Lebenszyklus für Beweismittel:

- PROOVRA **berechnet den Hashwert jedes hochgeladenen Teils auf dem Server unabhängig neu**, statt einem vom Gerät oder Browser angegebenen Hashwert zu vertrauen;
- bei fortlaufender Aufzeichnung prüft der Server die hochgeladenen Segmente anhand des Manifests. Eine Aufzeichnung mit Lücken wird als unvollständig erfasst und nicht als vollständig dargestellt;
- der erfasste Integritätsstatus wird hergestellt, wenn die Erfassung auf dem Server abgeschlossen ist. Er bezieht sich auf die Bytes ab dem Zeitpunkt ihres Empfangs durch PROOVRA und nicht darauf, wie sie auf dem Gerät erzeugt wurden.

Ab diesem Zeitpunkt wird das Material wie jeder andere Beweisdatensatz gemäß der Richtlinie zum Umgang mit Beweismitteln und der Verifizierungsmethodik behandelt, einschließlich Aufbewahrung und Legal Hold.

## 4. VERTRAUENSGRENZE: WAS EINE BILDSCHIRMAUFNAHME NICHT BELEGT

PROOVRA erfasst, wie und wann Material empfangen und bewahrt wurde. Es stellt nicht fest, dass der Inhalt wahr ist, wer ihn verfasst hat, welche Identität gezeigte Personen haben oder ob Ereignisse wie dargestellt stattgefunden haben.

Für Bildschirmaufnahmen gilt insbesondere:

- **Keine Attestierung durch Gerät oder Betriebssystem.** PROOVRA erhält vom Betriebssystem oder Browser keine kryptografische Erklärung, dass es sich um ein unverändertes Bildschirmbild handelt. Ein verändertes Gerät, eine veränderte App oder ein veränderter Browser können nicht ausgeschlossen werden.
- **Der Wahrheitsgehalt des Inhalts wird nicht bewiesen.** Die Echtheit einer auf dem Bildschirm angezeigten App, Website oder eines Kontos wird nicht bewiesen. Ebenso wird nicht bewiesen, dass eine angezeigte Nachricht gesendet oder empfangen wurde.
- **Die Aufnahmefläche im Browser wird vom Browser gemeldet.** Ob eine Webaufzeichnung den gesamten Bildschirm, ein Fenster oder einen Tab zeigt, beruht auf der Angabe des Browsers; PROOVRA verifiziert dies nicht.
- **Die Kontinuität ist begrenzt.** Eine fortlaufende Aufzeichnung zeigt, was während ihrer Laufzeit aufgenommen wurde. Zeiträume vor dem Start, nach dem Stopp oder während einer Unterbrechung durch das Betriebssystem sind nicht abgedeckt.

Die rechtliche Zulässigkeit als Beweismittel und der Beweiswert erfordern eine gesonderte Prüfung.

## 5. DATENSCHUTZ UND AUFBEWAHRUNG

Bildschirmaufnahmen werden immer vom Nutzer gestartet. PROOVRA zeichnet Bildschirme nicht im Hintergrund auf und überwacht nicht die Gerätenutzung.

Bildschirmaufzeichnungen sind personenbezogene Daten, soweit sie identifizierbare Personen zeigen. Sie werden gemäß der Datenschutzerklärung verarbeitet, nach der Aufbewahrungsrichtlinie und den Aufbewahrungseinstellungen Ihres Arbeitsbereichs aufbewahrt und können wie jeder andere Beweisdatensatz einem Legal Hold unterliegen.

Sie sind dafür verantwortlich, eine Rechtsgrundlage für die Aufnahme zu haben und alle Einwilligungen einzuholen, die nach den anwendbaren Vorschriften zu Aufzeichnung, Überwachung, Datenschutz, Telekommunikation und Persönlichkeitsrechten erforderlich sind.

## 6. KONTAKT

Fragen zu dieser Seite können über die Support-Seite gestellt werden. Für Datenschutzanfragen gilt das auf der Seite zu Datenschutzanfragen beschriebene Verfahren.
