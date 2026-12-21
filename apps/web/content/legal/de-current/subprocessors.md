# Unterauftragsverarbeiter

Letzte Aktualisierung: 2026-11-12

Diese Seite benennt Drittanbieter, die PROOVRA zur Bereitstellung seiner Plattform für die Verwaltung digitaler Beweismittel beauftragen kann. Sie soll die Infrastruktur- und Dienstleisterebene transparenter machen, die Erfassung, Erhaltung, Hashwertbildung, Signierung, Zeitstempelung, Beweismittelkette, Verifizierung, Berichterstellung und Prüfabläufe unterstützt.

Diese Seite ist zusammen mit der Datenschutzerklärung, der Vereinbarung zur Auftragsverarbeitung (DPA — insbesondere Anhang C), der Cookie-Richtlinie, den technischen und organisatorischen Maßnahmen (TOMs) und der Richtlinie zu Sicherheit und verantwortungsvoller Offenlegung zu lesen.

## 1. VERZEICHNIS DER UNTERAUFTRAGSVERARBEITER

Das Verzeichnis benennt Anbieter, Dienstbereich, Zweck, möglicherweise verarbeitete personenbezogene Daten, Region oder Übermittlungsumfang, Rolle und aktuellen Aktivierungsstatus. Angaben wie **soweit aktiviert**, **soweit konfiguriert** oder **soweit bereitgestellt** bedeuten, dass der Anbieter nicht zwingend in jeder Bereitstellung aktiv ist; die Aktivierung hängt von Plattformkonfiguration, Tarifleistungen, Region und Kundenentscheidung ab. PROOVRA bemüht sich, dieses Verzeichnis mit der tatsächlichen Produktionsnutzung abzugleichen.

| Anbieter | Dienstbereich | Zweck | Datenkategorien | Region / Übermittlungsumfang | Rolle | Status / Bedingung |
|---|---|---|---|---|---|---|
| Amazon Web Services (AWS) — S3, KMS, Rekognition, Secrets Manager | Cloud-Infrastruktur, Objektspeicher, Schlüsselverwaltung, optionale Bildverarbeitung | Speicherung hochgeladener Beweisinhalte und Metadaten; KMS-gestützte Signaturschlüsselvorgänge, soweit konfiguriert; Bildverarbeitung nur bei aktivierten KI-Funktionen; Speicherung geheimer Materialien, soweit konfiguriert | Hochgeladene Inhalte; Kontodaten; Protokolle; Signaturschlüsselkennungen; strukturierter Arbeitsbereichskontext | EU-Region(en), soweit konfiguriert; zusätzliche AWS-Regionen je nach Bereitstellung möglich | Auftragsverarbeiter | Derzeit für Speicher und Signierung verwendet, soweit konfiguriert |
| Hetzner | Server-/Cloud-Infrastruktur | Hosting der Serverumgebung, Rechenressourcen und Infrastrukturebene, soweit bereitgestellt | Anwendungsdaten, Protokolle, Anfrage- und Betriebsmetadaten je nach Bereitstellung | Deutschland / EU, soweit konfiguriert | Auftragsverarbeiter | Soweit bereitgestellt |
| Cloudflare — R2 (S3-kompatibler Speicher) und Edge | Alternative zum Objektspeicher; Edge-Sicherheit, DNS, CDN, Bot-/DDoS-Schutz, TLS-Terminierung am Edge | Produktionsobjektspeicher bei R2-Bereitstellung; Anfragemetadaten, IP-Adressen und Edge-Sicherheitssignale bei bereitgestellter Edge-Ebene | Hochgeladene Inhalte (nur bei R2-Bereitstellung); Anfragemetadaten; IP-Adresse; TLS-Handshake-Metadaten | Globales Cloudflare-Edge-Netz; ausgewählte R2-Speicherregion, soweit konfiguriert | Auftragsverarbeiter | Soweit bereitgestellt |
| Neon | Verwaltete PostgreSQL-Datenbank | Verwaltete relationale Datenbank für Kontodaten, Arbeitsbereichs- und Beweismittelmetadaten, Audit- und Beweismittelkettenaufzeichnungen, Abrechnungsreferenzen und Anwendungszustand, soweit als Produktionsdatenbank konfiguriert | Kontodaten; Arbeitsbereichsmetadaten; Fall- und Beweismittelmetadaten; Beweismittelketten- und Auditereignisse; Konfigurationsmetadaten | Gewählte Region(en), EU soweit konfiguriert; zusätzliche Regionen je nach Anbieter- und Kontokonfiguration | Auftragsverarbeiter | Derzeit verwendet, soweit als Produktionsdatenbank konfiguriert |
| Upstash | Redis, Warteschlange, Cache, Ratenbegrenzung | Cache, Warteschlangenkoordination, Ratenbegrenzung und betriebliche Auftragsmetadaten, soweit konfiguriert | Cacheschlüssel; Warteschlangen- und Auftragsmetadaten; Ratenbegrenzungsmarkierungen; Betriebsmetadaten. PROOVRA bemüht sich, hier keine Rohbeweisinhalte zu speichern. | Gewählte Upstash-Region(en) | Auftragsverarbeiter | Soweit konfiguriert |
| Grafana / Grafana Cloud | Beobachtbarkeit — Dashboards, Kennzahlen, Protokolle | Betriebsüberwachung, Dashboards, Einblick in die Zuverlässigkeit und Benachrichtigungen, soweit konfiguriert | Betriebskennzahlen; Protokolle; Dienststatus; Anfragemetadaten, soweit enthalten; minimale Konto- oder Arbeitsbereichskennungen, soweit in Protokollen vorhanden | Anbieterspezifische Regionen | Auftragsverarbeiter | Soweit konfiguriert |
| Vercel | Webhosting, Bereitstellung, Edge-Auslieferung | Hosting der öffentlichen Marketingoberfläche oder Frontend-Bereitstellung, Buildprotokolle, Anfragemetadaten und Edge-Auslieferung, soweit bereitgestellt | Anfragemetadaten; Bereitstellungsprotokolle; IP-Adresse; User-Agent; Seiten- oder Anfragetelemetrie, soweit aktiviert | Von Vercel unterstützte Regionen; globales Edge-Netz, soweit bereitgestellt | Auftragsverarbeiter | Soweit bereitgestellt |
| Stripe | Abrechnung und Checkout | Abrechnungstransaktionen kostenpflichtiger Tarife verarbeiten; Abonnement- und Webhookstatus verwalten | Abrechnungskennungen; Transaktionsmetadaten; minimale Zahlerprofildaten über die Bezahloberfläche | Von Stripe unterstützte Regionen; erforderlichenfalls SCCs bei Übermittlungen außerhalb des EWR | Eigenständig Verantwortlicher für die Zahlungsabwicklung; gegebenenfalls Auftragsverarbeiter für weitergeleitete Abrechnungsmetadaten | Derzeit für kostenpflichtige Tarife verwendet |
| PayPal | Abrechnung und Checkout | Abrechnungstransaktionen bei aktiviertem PayPal-Checkout verarbeiten | Abrechnungskennungen; Transaktionsmetadaten | Von PayPal unterstützte Regionen; erforderlichenfalls SCCs bei Übermittlungen außerhalb des EWR | Eigenständig Verantwortlicher für die Zahlungsabwicklung | Soweit für die Bereitstellung aktiviert |
| Google (OAuth) | Föderierte Anmeldung | Föderierte Anmeldung bei gewählter Google-Anmeldung | OAuth-Kennungen; minimale Profildaten (E-Mail, Name) | Von Google unterstützte Regionen | Eigenständig Verantwortlicher für die OAuth-Oberfläche | Derzeit für Personen verwendet, die Google-Anmeldung wählen |
| Apple (Sign in with Apple) | Föderierte Anmeldung | Föderierte Anmeldung bei gewählter Apple-Anmeldung | OAuth-Kennungen; minimale Profildaten | Von Apple unterstützte Regionen | Eigenständig Verantwortlicher für die OAuth-Oberfläche | Derzeit für Personen verwendet, die Apple-Anmeldung wählen |
| OpenAI | KI-Unterstützung | Beratende, metadatenorientierte KI-Unterstützung für Erfassung, Chat und Interpretation von Verifizierungsergebnissen bei aktivierten KI-Funktionen | Betriebsmetadaten; strukturierter Arbeitsbereichskontext; Verifizierungsergebniscodes; für die angeforderte Funktion erforderlicher minimaler Text | Von OpenAI unterstützte Regionen; erforderlichenfalls SCCs bei Übermittlungen außerhalb des EWR | Auftragsverarbeiter | Soweit KI-Funktionen für den Arbeitsbereich aktiviert sind |
| Microsoft Azure — AI Document Intelligence | Dokument-OCR (optionale Medienintelligenz) | Text, Layout und Tabellen aus Dokumentbeweismitteln extrahieren, soweit Dokumentintelligenz konfiguriert und aktiviert ist | Zur Extraktion übermittelte Dokumentinhalte; extrahierter Text | Konfigurierte Azure-Region | Auftragsverarbeiter | Soweit konfiguriert (Anbieterschlüssel gesetzt) und aktiviert |
| Deepgram | Audio- und Videotranskription (optionale Medienintelligenz) | Sprache transkribieren und Sprecher in Audio- oder Videobeweismitteln unterscheiden, soweit Transkription konfiguriert und aktiviert ist | Zur Transkription übermittelte Audioinhalte; Transkript | Vereinigte Staaten (US-Dienst von Deepgram) | Auftragsverarbeiter | Soweit konfiguriert (Anbieterschlüssel gesetzt) und aktiviert |
| Twilio | Kommunikation | SMS-, WhatsApp- und Verifizierungsnachrichten, soweit die Kommunikationsfunktion konfiguriert ist | Telefonnummer; Nachrichtenmetadaten; Verifizierungsmetadaten | Von Twilio unterstützte Regionen; erforderlichenfalls SCCs bei Übermittlungen außerhalb des EWR | Auftragsverarbeiter | Soweit konfiguriert |
| Resend | E-Mail-Zustellung | Transaktions- und Richtlinien-E-Mails in der Produktion versenden (Konto, Sicherheit, Abrechnung, Recht, Lead-Benachrichtigungen) | E-Mail-Adressen; Nachrichtenmetadaten; minimaler für die Transaktions-E-Mail erforderlicher Nachrichtentext | Von Resend unterstützte Regionen; erforderlichenfalls SCCs bei Übermittlungen außerhalb des EWR | Auftragsverarbeiter | Soweit konfiguriert (E-Mail-Pfad für die Produktion) |
| Sentry | Fehler- und Zuverlässigkeitsüberwachung | Abstürze, Fehler und Leistungseinbußen in API-, Worker-, Web- und mobilen Oberflächen erkennen | Diagnosetelemetrie; Fehlertraces; minimaler Anfragekontext; Kontokennungen nur, soweit enthalten; User-Agent-Metadaten | Von Sentry unterstützte Regionen | Auftragsverarbeiter | Soweit aktiviert (Sentry DSN konfiguriert) |
| Geoapify | Kartenbilder für PDF-Berichte | Straßenkartenkacheln für die Karte zum Erfassungsort eines neu erstellten PDF-Berichts; nur angefordert, wenn der Bericht einen gespeicherten Ort enthält, den er anzeigen darf | Kartenkachelindizes (Zoomstufe und Kachelposition), aus denen das ungefähr dargestellte Gebiet hervorgeht; IP-Adresse des anfragenden Servers, eine feste Anwendungskennung und der eigene API-Schlüssel von PROOVRA. Keine Beweisinhalte, Datensatzkennungen, Nutzer- oder Kontodaten oder Koordinaten werden gesendet | Europäische Union | Auftragsverarbeiter | Soweit konfiguriert (Kartenbilder für PDF-Berichte aktiviert) |

Ein Anbieter wird nur aufgeführt, wenn er tatsächlich für die Plattform beauftragt ist oder seine Aktivierung ausdrücklich von einer Konfiguration abhängt. PROOVRA listet keine nicht genutzten Anbieter auf. Soweit wirtschaftlich praktikabel, bemüht sich PROOVRA um eine angemessene Vorabankündigung von Verzeichnisänderungen.

## 2. BEDINGTE ANBIETER UND BEREITSTELLUNGSSPEZIFISCHE NUTZUNG

Manche Anbieter werden nur für bestimmte Bereitstellungen, Tarife, Regionen oder Funktionen eingesetzt. Beispielsweise werden Zahlungsanbieter nur bei kostenpflichtigem Checkout, OAuth-Anbieter nur bei gewählter Anmeldeart, KI-Anbieter nur bei aktivierter KI-Unterstützung, Kommunikationsanbieter nur bei konfigurierten Nachrichten- oder Verifizierungsabläufen, Geo-Anbieter nur bei Nutzung geografischer Signale durch adaptive Authentifizierung, Kartenkachelanbieter nur bei konfigurierten Kartenbildern für PDF-Berichte und Edge-/CDN-Anbieter nur bei bereitgestellter Edge-Ebene eingesetzt. Ist ein Anbieter für die Bereitstellung oder den Arbeitsbereich eines Kunden nicht aktiv, verarbeitet er möglicherweise keine personenbezogenen Daten dieses Kunden.

Anbieter können je nach Konfiguration auch auf verschiedenen Ebenen eingesetzt werden. Beispielsweise kann AWS in einer Bereitstellung Produktionsspeicher und KMS bereitstellen, während Cloudflare R2 in einer anderen den Produktionsspeicher übernimmt. Das Verzeichnis berücksichtigt alle Anbieter, die über die unterstützten Bereitstellungsoptionen von PROOVRA hinweg beauftragt werden können.

Bei konfigurierten Kartenbildern für PDF-Berichte fordert der Berichtsdienst von PROOVRA Straßenkartenkacheln bei diesem einen Kartenkachelanbieter (Geoapify) an, während er einen Bericht mit einem gespeicherten, zur Anzeige freigegebenen Ort erstellt. Die Anfrage bezeichnet nur die Kartenkacheln rund um diesen Ort. Daraus kann der Anbieter das ungefähr dargestellte Gebiet ableiten; er erhält aber keine Beweisinhalte, Datensatzkennungen, Nutzer- oder Kontodaten oder Koordinaten. Die fertige Karte wird in das PDF eingebettet; ein späteres Öffnen des PDFs löst keine Anfrage aus. Berichte ohne Ort lösen keine Anfrage aus. Ist der Anbieter nicht verfügbar, weist der Bericht auf die fehlende Kartenvorschau hin und zeigt die aufgezeichneten Ortsangaben ohne Karte.

## 3. GRENZEN FÜR KI-ANBIETER

Für KI-Funktionen von PROOVRA gelten folgende Grenzen:

- KI-Unterstützung dient nur der Beratung. KI-Ausgaben sind eine Prüfhilfe, keine Feststellung von Wahrheit, Urheberschaft, Identität, Absicht, Haftung oder rechtlicher Beweiszulässigkeit.
- Das aktuelle KI-Design folgt dem Metadaten-Vorrang: Anfragen an KI-Anbieter sind auf Betriebsmetadaten, strukturierten Arbeitsbereichskontext und Verifizierungsergebniscodes statt auf vollständige Beweisinhalte beschränkt.
- Kundenbeweisinhalte werden standardmäßig nicht an KI-Anbieter gesendet. Erfordert eine Funktion begrenzten Inhaltszugriff (etwa Transkription oder inhaltsgestützte Unterstützung), wird dieser auf den Funktionsumfang beschränkt und soll dem Arbeitsbereich offengelegt werden.
- Kundenbeweisinhalte werden nicht zum Training allgemeiner KI-Modelle verwendet. PROOVRA strebt entsprechende vertragliche oder technische Zusicherungen der KI-Anbieter an.
- Wird künftig eine inhaltsbasierte KI-Funktion eingeführt, muss diese vor ihrer Aktivierung auf Arbeitsbereichs- oder Funktionsebene offengelegt und autorisiert werden.

Die vollständige Haltung zu KI-Funktionen beschreibt die Richtlinie zur KI-Nutzung.

## 4. MINIMIERUNG VON PROTOKOLLEN UND TELEMETRIE

PROOVRA bemüht sich, Folgendes nicht an Überwachungs- und Telemetrieanbieter zu senden (einschließlich Fehlerüberwachung, Beobachtbarkeit und Analyse):

- Rohbeweisinhalte
- Geheimnisse, API-Schlüssel, Signaturschlüsselmaterial und OAuth-Token
- Zahlungskartennummern und Zahlungsauthentifizierungsdaten
- unnötige sensible personenbezogene Daten

Übermittelte Protokolle und Telemetrie können enthalten:

- Anfragemetadaten (Methode, Route, Statuscode, Latenz)
- Fehlertraces und Stackframes
- Konto-, Arbeitsbereichs- und Anfragekennungen
- Zeitstempel
- Betriebsstatuscodes
- User-Agent-Zeichenfolgen

Diagnosedaten werden für Zuverlässigkeit, Sicherheit, Vorfallbearbeitung und Missbrauchsprävention verwendet. PROOVRA verbessert die Protokollminimierung mit der Plattform weiter; eine perfekte Minimierung kann nicht in jedem Fehlerpfad garantiert werden.

## 5. HINWEISE ZU ROLLEN

- Ist ein Anbieter als **Auftragsverarbeiter** aufgeführt, verarbeitet er personenbezogene Daten auf Weisung von PROOVRA zur Erbringung des beauftragten Dienstes, unter Datenschutzpflichten im Einklang mit der DPA.
- Ist ein Anbieter als **eigenständig Verantwortlicher** aufgeführt, bestimmt er Mittel und Zwecke seiner eigenen Verarbeitung auf der jeweiligen Oberfläche (etwa bei einer vom Nutzer gewählten föderierten Anmeldung oder einer an die Bezahloberfläche eines Zahlungsabwicklers übergebenen Zahlung). Zusätzlich zu den PROOVRA-Richtlinien gilt die Datenschutzerklärung des Anbieters.

## 6. ÜBERMITTLUNGSMECHANISMEN

Für Anbieter außerhalb von EWR, Vereinigtem Königreich oder Schweiz in Ländern ohne anerkannt angemessenes Schutzniveau strebt PROOVRA geeignete Garantien an: Standardvertragsklauseln (SCCs), UK International Data Transfer Addendum, EU-US Data Privacy Framework (DPF), soweit anwendbar, sowie zusätzliche technische und organisatorische Maßnahmen, soweit die Bewertung sie erfordert. Den vollständigen Übermittlungsrahmen beschreibt Anhang D der DPA.

## 7. ÄNDERUNGSMITTEILUNGEN

PROOVRA kann dieses Verzeichnis gelegentlich aktualisieren, um Folgendes abzubilden:

- neue Unterauftragsverarbeiter
- Entfernung nicht mehr genutzter Unterauftragsverarbeiter
- Änderungen von Verarbeitungszwecken
- Änderungen von Übermittlungsmechanismen

Wesentliche Änderungen werden im Änderungsprotokoll der Rechtsdokumente erfasst. Soweit wirtschaftlich praktikabel, bemüht sich PROOVRA um angemessene Vorabankündigung beabsichtigter Änderungen der Anbieterliste.

## 8. EINWÄNDE VON KUNDEN

Gilt zwischen PROOVRA und einem Kunden eine DPA, kann der Kunde gegen einen neuen Unterauftragsverarbeiter aus berechtigten Datenschutzgründen Einwände erheben. Die Parteien werden dann nach Treu und Glauben auf eine akzeptable Lösung hinarbeiten. Das vollständige Verfahren beschreibt die DPA.

## 9. KEINE ERFUNDENEN ZERTIFIZIERUNGEN

Dieses Verzeichnis entspricht dem aktuellen besten Kenntnisstand von PROOVRA über beauftragte Anbieter. PROOVRA beansprucht im Namen von Anbietern keine Zertifizierungen, Akkreditierungen oder Auditergebnisse. Die von jedem Anbieter selbst veröffentlichten Zertifizierungen und Zusicherungen sind die maßgebliche Quelle für dessen Compliance-Stand.

## 10. ZUGEHÖRIGE DOKUMENTE

- Datenschutzerklärung
- Cookie-Richtlinie
- Vereinbarung zur Auftragsverarbeitung (DPA) — siehe Anhang C
- Technische und organisatorische Maßnahmen (TOMs)
- Richtlinie zur Datenaufbewahrung
- Sicherheit und verantwortungsvolle Offenlegung
- Richtlinie zur Reaktion auf Sicherheitsvorfälle
- Richtlinie zur KI-Nutzung
- Trust Center

## 11. KONTAKT

Bei Fragen zu Unterauftragsverarbeitern kontaktieren Sie **legal@proovra.com**.
