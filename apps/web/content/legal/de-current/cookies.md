# Cookie-Richtlinie

Letzte Aktualisierung: 2026-11-08

Diese Cookie-Richtlinie erläutert, wie PROOVRA („PROOVRA“, „wir“, „uns“ oder „unser“) Cookies und ähnliche Technologien auf unseren Websites und webbasierten Diensten verwendet und wie Sie diese steuern können.

PROOVRA ist eine Plattform für die Verwaltung digitaler Beweismittel. Diese Richtlinie ist zusammen mit der Datenschutzerklärung zu lesen.

## 1. WAS SIND COOKIES?

Cookies sind kleine Textdateien (oder ähnliche Technologien wie lokaler Speicher, Sitzungsspeicher und pixelartige Markierungen), die Informationen auf Ihrem Gerät speichern oder darauf zugreifen. Sie können Funktionen unterstützen wie:

- Sitzungskontinuität
- Anmeldung und Authentifizierung
- Speicherung von Präferenzen
- Sicherheit
- Leistung des Dienstes
- Analyse und Diagnose

Der Einfachheit halber bezeichnet diese Richtlinie alle derartigen Technologien als „Cookies“.

Die Sitzungsauthentifizierung von PROOVRA verwendet ein HTTP-only-Cookie (`proovra_session`), auf das im Browser ausgeführtes JavaScript nicht zugreifen kann. PROOVRA speichert Sitzungstoken, Authentifizierungs-Bearer-Token, Beweismittelkennungen, Verifizierungstoken oder Fallmetadaten nicht dauerhaft im Browser-`localStorage` oder `sessionStorage`.

## 2. COOKIE-KATEGORIEN

PROOVRA unterteilt Cookies in fünf betriebliche Kategorien.

### 2.1 Unbedingt erforderlich

Cookies, die für Betrieb, Sicherheit und Kernfunktionen der Dienste erforderlich sind. Sie unterstützen Authentifizierung und Sitzungsverwaltung, Kontoanmeldung, Betrugsprävention, Infrastrukturstabilität, sicherheitsbezogene Kontrollen und die für den Kernbetrieb notwendige Navigation. Unbedingt erforderliche Cookies dürfen, soweit gesetzlich zulässig, ohne Einwilligung verwendet werden, weil sie für den angeforderten Dienst unerlässlich sind.

### 2.2 Sicherheit

Cookies und Technologien für die Plattformsicherheit, einschließlich Sitzungstokenintegrität, CSRF-Abwehr, Ratenbegrenzungstelemetrie, Missbrauchsprävention, MFA-Kontinuität und Sicherheit der Kontowiederherstellung. Sie werden als Teil der unbedingt erforderlichen Kategorie behandelt.

### 2.3 Präferenzen

Cookies, die Entscheidungen wie Spracheinstellungen, Oberflächenpräferenzen und den Einwilligungsstatus speichern. Soweit gesetzlich erforderlich, werden sie nur nach gültiger Einwilligung verwendet, sofern sie nicht für eine von Ihnen angeforderte Funktion unbedingt erforderlich sind.

### 2.4 Analyse

Technologien, die uns helfen können, Seitenbesuche, Funktionsnutzung, Fehlermuster sowie Leistungs- und Zuverlässigkeitsprobleme zu verstehen. Soweit gesetzlich erforderlich, werden sie erst nach gültiger Einwilligung eingesetzt.

### 2.5 Marketing

PROOVRA ist für seine Kernfunktionen nicht auf Werbetracking angewiesen. Sollte künftig Marketing- oder Empfehlungstracking eingeführt werden, wird dies in einer aktualisierten Richtlinie beschrieben und, soweit erforderlich, erst nach gültiger Einwilligung aktiviert.

## 3. BESTAND AN COOKIES UND TECHNOLOGIEN

Die folgende Tabelle beschreibt Cookies und Technologien, die die Plattform setzen oder verwenden kann. Konkrete Namen, Anbieter und Laufzeiten können sich mit der Plattformkonfiguration ändern. Verweist eine Zeile auf einen Drittanbieter, kann zusätzlich dessen eigene Richtlinie gelten.

| Cookie / Technologie | Anbieter | Zweck | Kategorie | Laufzeit |
|---|---|---|---|---|
| Sitzungstoken (angemeldete Person) | PROOVRA | Fortsetzung der authentifizierten Sitzung, Anmeldestatus, Arbeitsbereichskontext | Unbedingt erforderlich | Sitzung oder bis zur konfigurierten Sitzungsdauer |
| MFA-Kontinuitätstoken (soweit aktiviert) | PROOVRA | Erhaltung des MFA-bestätigten Sitzungsstatus | Unbedingt erforderlich | Bis zur MFA-Sitzungsdauer |
| CSRF-/Fälschungsschutz-Token | PROOVRA | Schutz von Formularübermittlungen und zustandsändernden Anfragen vor Cross-Site Request Forgery | Unbedingt erforderlich / Sicherheit | Sitzung |
| Arbeitsbereichskontext-Cookie | PROOVRA | Aktiven Arbeitsbereich einer angemeldeten Person merken | Unbedingt erforderlich | Bis zu 1 Jahr |
| Einwilligungsstatus-Cookie | PROOVRA | Cookie-Entscheidungen und Richtlinienversion erfassen | Präferenzen / Für Einwilligungsverwaltung erforderlich | Bis zu 12 Monate |
| Sprach-/Gebietsschemapräferenz | PROOVRA | Wahl der Oberflächensprache merken | Präferenzen | Bis zu 12 Monate |
| Ratenbegrenzungs-/Missbrauchsschutzmarkierungen | PROOVRA | Missbrauch, Credential Stuffing und missbräuchliche Plattformnutzung erkennen | Unbedingt erforderlich / Sicherheit | Kurzlebig |
| OAuth-Status-Cookie | PROOVRA | Integrität des OAuth-Anmelde-Handshakes erhalten | Unbedingt erforderlich | Bis zum Abschluss des OAuth-Handshakes |
| Google-OAuth-Sitzung | Google | Föderierte Authentifizierung bei gewählter Google-Anmeldung | Unbedingt erforderlich (bei gewählter Google-Anmeldung) | Nach Google-Vorgaben |
| Apple-OAuth-Sitzung | Apple | Föderierte Authentifizierung bei gewählter Apple-Anmeldung | Unbedingt erforderlich (bei gewählter Apple-Anmeldung) | Nach Apple-Vorgaben |
| Stripe-Checkout-Interaktion | Stripe | Abrechnungs- und Zahlungsvorgänge innerhalb der Stripe-Bezahloberfläche verarbeiten | Unbedingt erforderlich (nur bei kostenpflichtigem Checkout) | Nach Stripe-Vorgaben |
| PayPal-Checkout-Interaktion (soweit aktiviert) | PayPal | Abrechnungsvorgänge in der PayPal-Bezahloberfläche verarbeiten | Unbedingt erforderlich (nur bei kostenpflichtigem Checkout) | Nach PayPal-Vorgaben |
| Cloudflare-bezogene Technologien (soweit bereitgestellt) | Cloudflare | Edge-Sicherheit, Bot-Erkennung und Infrastrukturschutz | Unbedingt erforderlich / Sicherheit | Nach Cloudflare-Vorgaben |
| Zuverlässigkeits-/Fehlertelemetrie (soweit aktiviert) | Sentry | Abstürze, Leistungseinbußen und Dienstfehler erkennen. Browserseitige Fehlerberichte werden nur nach Analyse-Einwilligung gesendet. Sensible Routen (etwa `/verify/<token>`, `/evidence/<id>`, `/share/<token>`, `/intake/<token>`, `/portal/<token>`, `/auth/callback`), UUIDs, JWT-artige Werte, lange undurchsichtige Token und E-Mail-Adressen werden vor dem Verlassen des Browsers unkenntlich gemacht. Das Browser-SDK arbeitet mit `sendDefaultPii: false` und ohne Trace-Weitergabe. | Analyse / Zuverlässigkeit | Nach Sentry-Vorgaben / durch PROOVRA-Konfiguration begrenzt |
| Vercel Analytics oder Webanalyse (soweit aktiviert) | Vercel | Zusammengefasste Seiten- und Leistungsanalyse bei genutzter Vercel-Bereitstellung und aktivierter Analyse | Analyse | Nach Vercel-Konfiguration |
| Cloudflare Web Analytics (soweit aktiviert) | Cloudflare | Zusammengefasste Websiteanalyse und Leistungstelemetrie bei aktiviertem Cloudflare Web Analytics | Analyse | Nach Cloudflare-Konfiguration |

### 3.1 Schlüssel im lokalen Browser- und Sitzungsspeicher

Die PROOVRA-Webanwendung verwendet zusätzlich die folgenden Browserspeicherschlüssel. Sie sind keine HTTP-Cookies, unterliegen jedoch denselben Einwilligungskategorien.

| Schlüssel | Speicher | Zweck | Kategorie | Zeitpunkt der Speicherung |
|---|---|---|---|---|
| `proovra-cookie-consent-state` | localStorage | Cookie-Entscheidungen und Richtlinienversion erfassen | Unbedingt erforderlich (Einwilligungsnachweis) | Beim Speichern oder Ändern der Cookie-Präferenzen |
| `proovra-cookie-consent-synced:<userId>` | localStorage | Erfassen, ob Einwilligungsentscheidungen für das aktuelle Konto mit dem Backend synchronisiert wurden | Unbedingt erforderlich (Einwilligungsnachweis) | Nach der Anmeldung |
| `proovra-locale`, `proovra-locale-mode` | localStorage | Oberflächensprache und automatischen/manuellen Modus merken | Funktionale Präferenzen | Nur nach Präferenz-Einwilligung |
| `proovra-chat-hint-seen` | localStorage | Den Hinweis auf den App-Assistenten nach der ersten Anzeige unterdrücken | Funktionale Präferenzen | Nur nach Präferenz-Einwilligung |
| `proovra.persona-hint.dismissed:*`, `contextual-help-dismissed:*`, `proovra.persona-setup-dismissed:*`, `capture-readiness-dismissed:*`, `capture-workflow-guidance-dismissed:*`, `capture-suggestions-dismissed:*`, `proovra:search:recent:*` | localStorage | Ausgeblendete Hinweise, Vorschlagsbereiche und zuletzt verwendete Suchbegriffe merken | Funktionale Präferenzen | Nur nach Präferenz-Einwilligung |
| `proovra_legal_acceptance` | localStorage | Zur Kontoregistrierung erforderliche rechtliche Zustimmung erfassen | Unbedingt erforderlich (rechtliche Zustimmung) | Während der Registrierung |
| `proovra_pending_oauth_legal_acceptance` | sessionStorage | Ausstehende rechtliche Zustimmung durch eine OAuth-Weiterleitung transportieren | Unbedingt erforderlich (OAuth-Handshake) | Während der OAuth-Anmeldung |
| `proovra-return-url`, `proovra-apple-state` | sessionStorage | Rückkehr-URL nach der Anmeldung und OAuth-Status durch die Weiterleitung transportieren | Unbedingt erforderlich (OAuth-Handshake) | Während Anmeldung / OAuth |
| `visitor_id` | localStorage | Anonyme Besucherkennung für zusammengefasste Produktanalyse | Analyse | Nur nach Analyse-Einwilligung |
| `session_id` | sessionStorage | Analyse-Sitzungskennung pro Tab | Analyse | Nur nach Analyse-Einwilligung |

Wenn Sie die Einwilligung für eine Kategorie widerrufen, entfernt PROOVRA die entsprechenden nicht erforderlichen Schlüssel aus Ihrem Browser.

Die aktuelle Seite zu Unterauftragsverarbeitern führt die derzeit für die Plattform beauftragten Drittanbieter auf.

Nicht jeder Unterauftragsverarbeiter setzt Browser-Cookies. Infrastruktur-, Datenbank-, Warteschlangen- und Beobachtbarkeitsanbieter — etwa Hetzner (Server-/Cloud-Infrastruktur), Neon (verwaltetes PostgreSQL), Upstash (Redis / Warteschlange / Cache / Ratenbegrenzung), AWS (Speicher, KMS, Rekognition, Secrets Manager), Grafana / Grafana Cloud (Beobachtbarkeit, Kennzahlen, Protokolle), Twilio (Kommunikation), Resend (E-Mail-Zustellung) und OpenAI (KI-Unterstützung, soweit aktiviert) — verarbeiten dienstseitige Daten oder betriebliche Metadaten, ohne Cookies im Browser zu setzen. Sie sind auf der Seite [Unterauftragsverarbeiter](/legal/subprocessors) beschrieben, nicht in diesem Cookie-Verzeichnis. PROOVRA verwendet keinen IP-Geolokalisierungsanbieter wie MaxMind: Weder IP-Adressen noch andere Daten werden an einen solchen Anbieter gesendet, und kein solcher Anbieter setzt über PROOVRA Cookies oder ähnliche Technologien.

## 4. RECHTSGRUNDLAGE FÜR COOKIES

Soweit Recht der EU, des EWR, des Vereinigten Königreichs oder der Schweiz gilt:

- dürfen unbedingt erforderliche und Sicherheits-Cookies verwendet werden, soweit sie für den angeforderten Dienst notwendig sind
- werden nicht erforderliche Cookies oder ähnliche Technologien (einwilligungsabhängige Präferenzen, Analyse, Marketing) nur nach gültiger Einwilligung eingesetzt

Für andere Regionen befolgt PROOVRA die Cookie- und Trackingregeln der jeweiligen Rechtsordnung.

## 5. TECHNOLOGIEN DRITTER

Bestimmte Cookies oder ähnliche Technologien können durch Drittanbieter gesetzt oder unterstützt werden, darunter:

- Authentifizierungsanbieter (zum Beispiel Google und Apple bei gewählter föderierter Anmeldung)
- Zahlungsanbieter (zum Beispiel Stripe; PayPal, soweit aktiviert)
- Infrastruktur-, Edge- oder Überwachungsanbieter (zum Beispiel Cloudflare oder ähnliche Edge-Anbieter, soweit bereitgestellt)
- Analyse-, Zuverlässigkeits- oder Fehlerberichtsanbieter (aktuelle Auswahl siehe Unterauftragsverarbeiter)

Diese Anbieter können begrenzte technische Daten nach ihren eigenen Richtlinien und vertraglichen Vereinbarungen verarbeiten. Die aktuelle Liste finden Sie auf der Seite zu Unterauftragsverarbeitern.

## 6. EINWILLIGUNGSVERWALTUNG

### 6.1 Einwilligungs-Präferenzzentrum

Soweit umgesetzt, können Nutzende optionale Cookie-Präferenzen über das Cookie-Präferenzzentrum verwalten. Entscheidungen werden zusammen mit einer Einwilligungsversionskennung erfasst, damit die Plattform nachvollziehen kann, welcher Richtlinienversion zugestimmt wurde.

### 6.2 Einwilligungsversionierung

Ändern sich diese Cookie-Richtlinie oder die zugrunde liegenden Einwilligungsoptionen wesentlich, wird die Einwilligungsversionskennung aktualisiert. Nutzende können erneut zur Einwilligung für neue Kategorien oder Anbieter aufgefordert werden.

### 6.3 Widerruf der Einwilligung

Sie können die Einwilligung für nicht erforderliche Cookies jederzeit widerrufen durch:

- Nutzung des Cookie-Präferenzzentrums, soweit umgesetzt
- Änderung der Browsereinstellungen zur Ablehnung nicht erforderlicher Cookies
- Kontaktaufnahme mit **privacy@proovra.com** für Unterstützung

Ein Widerruf berührt nicht die Rechtmäßigkeit bereits auf Grundlage einer früheren Einwilligung erfolgter Verarbeitungen.

### 6.4 Regionale Einwilligungsbehandlung

PROOVRA bemüht sich, die Einwilligungsanforderungen der jeweiligen Rechtsordnung einzuhalten. Nutzende in EU/EWR, dem Vereinigten Königreich und der Schweiz erhalten eine Einwilligungsabfrage für nicht erforderliche Cookies. In anderen Regionen können andere Abfragen oder Hinweise entsprechend dem örtlichen Recht erscheinen.

## 7. BROWSERKONTROLLEN

Sie können Cookies steuern über:

- Browsereinstellungen (Cookies löschen, Drittanbieter-Cookies sperren, Cookies für bestimmte Websites sperren)
- Einwilligungsbanner oder Cookie-Präferenzkontrollen, soweit umgesetzt
- Datenschutzoptionen des Geräts oder Browsers

Das Sperren unbedingt erforderlicher Cookies kann die korrekte Funktion von Teilen der Dienste verhindern, einschließlich Anmeldung, MFA und wesentlicher Navigation.

## 8. DO NOT TRACK

Manche Browser bieten Signale wie „Do Not Track“ oder „Global Privacy Control“. Da kein einheitlicher Standard für sämtliche Systeme gilt, reagiert PROOVRA möglicherweise nicht einheitlich darauf. Ausdrückliche Einwilligungsentscheidungen über das Cookie-Präferenzzentrum werden weiterhin beachtet.

## 9. AUFBEWAHRUNG

Cookies können je nach Zweck unterschiedlich lange bestehen bleiben:

- Sitzungscookies enden mit der Sitzung
- dauerhafte Cookies können begrenzt bis zum Ablauf oder zur Löschung bestehen bleiben
- Präferenzcookies werden so lange aufbewahrt, wie dies zum Merken der Entscheidung und für erneute Einwilligungsabfragen bei Richtlinienversionsänderungen erforderlich ist

Aufbewahrungsfristen werden überprüft und, soweit praktikabel, begrenzt.

## 10. ÄNDERUNGEN DIESER RICHTLINIE

Wir können diese Cookie-Richtlinie gelegentlich aktualisieren. Bei wesentlichen Änderungen wird die aktualisierte Fassung mit neuem Geltungsdatum auf dieser Seite veröffentlicht; auch die Einwilligungsversionskennung kann aktualisiert werden. Bitte beachten Sie ebenfalls das Änderungsprotokoll der Rechtsdokumente.

## 11. ZUGEHÖRIGE DOKUMENTE

- Datenschutzerklärung
- Datenschutzanfragen
- Vereinbarung zur Auftragsverarbeitung (DPA)
- Unterauftragsverarbeiter
- Technische und organisatorische Maßnahmen (TOMs)
- Richtlinie zur Datenaufbewahrung
- Änderungsprotokoll der Rechtsdokumente

## 12. KONTAKT

Bei Fragen zu Cookies kontaktieren Sie **legal@proovra.com** oder **privacy@proovra.com**.
