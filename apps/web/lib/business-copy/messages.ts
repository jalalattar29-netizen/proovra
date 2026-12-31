/** Owned business UI copy; never wire payloads or customer content. */
export const BUSINESS_MESSAGES = [
  {"en": "Conceptually: take", "de": "Prinzip: Verwenden Sie"},
  {"en": "Scopes", "de": "Berechtigungsbereiche"},
  {"en": "Runs", "de": "Durchläufe"},
  {"en": "at once.", "de": "gleichzeitig."},
  {"en": "current limits.", "de": "aktuelle Grenzen."},
  {"en": "Stalled", "de": "Angehalten"},
  {"en": "Seats", "de": "Plätze"},
  {"en": "Subscription", "de": "Abonnement"},
  {"en": "Latest: v", "de": "Aktuell: v"},
  {"en": "Title: “", "de": "Titel: „"},
  {"en": "completeness", "de": "Vollständigkeit"},
  {"en": "They receive an email with a secure link. A pending invitation does not use a seat — the seat is claimed when they accept.", "de": "Die eingeladene Person erhält einen sicheren Link per E-Mail. Erst bei Annahme wird ein Platz belegt."},
  {"en": "Roles are enforced by the server. This is the capability catalog the API itself publishes.", "de": "Der Server setzt die Rollen durch. Dieser Funktionskatalog stammt direkt aus der API."},
  {"en": "Change who is responsible, how urgent it is, and when it is needed. The record itself is not affected.", "de": "Ändern Sie Zuständigkeit, Dringlichkeit und Frist. Der Datensatz bleibt unverändert."},
  {"en": "“Managed by your organization”", "de": "„Von Ihrer Organisation verwaltet“"},
  {"en": "Member invite + role-change actions are performed on the legacy /teams/[id] surface (audited). This panel is read-only.", "de": "Einladungen und Rollenänderungen erfolgen auf der bisherigen Seite /teams/[id] und werden protokolliert. Diese Ansicht ist schreibgeschützt."},
  {"en":"Organization agreement","de":"Organisationsvertrag"},
  {"en":"Billing for","de":"Abrechnung für"},
  {"en":"/ month","de":"/ Monat"},
  {"en":"Password","de":"Passwort"},
  {"en":"Email & password","de":"E-Mail & Passwort"},
  {"en":"View access details","de":"Zugriffsdetails anzeigen"},
  {"en":"Start Team subscription","de":"Team-Abo abschließen"},
  {"en":"Roles & permissions","de":"Rollen & Rechte"},
  {"en":"Retention & lifecycle","de":"Aufbewahrung & Lebenszyklus"},
  {"en":"API & integrations","de":"API & Integrationen"},
  {"en":"SCIM & SSO","de":"SCIM & SSO"},
  {"en":"Personal plan","de":"Persönlicher Tarif"},
  {"en":"Sign-in","de":"Anmeldung"},
  {"en":"Two-factor","de":"Zwei-Faktor-Schutz"},
  {"en":"Not included","de":"Nicht enthalten"},
  {"en":"Evidence credits","de":"Beweismittelguthaben"},
  {"en":"Your included records are used up. One evidence credit covers the next record; a larger plan raises the included allowance.","de":"Ihre enthaltenen Datensätze sind aufgebraucht. Ein Guthabenpunkt deckt den nächsten Datensatz ab. Ein größerer Tarif erhöht das Kontingent."},
  {"en": "Failed deliveries (last 24h)", "de": "Fehlgeschlagene Zustellungen (24 Std.)"},
  {"en": "Last failed delivery", "de": "Letzte fehlgeschlagene Zustellung"},
  {"en": "Revoke API key", "de": "API-Schlüssel widerrufen"},
  {"en": "Revoke key", "de": "Schlüssel widerrufen"},
  {"en": "Clear expiry", "de": "Ablaufdatum entfernen"},
  {"en": "Evidence reported", "de": "Beweismittel mit Bericht"},
  {"en": "Open review workflows", "de": "Offene Prüfabläufe"},
  {"en": "Webhook 2xx", "de": "Webhooks mit 2xx-Status"},
  {"en": "Generated at", "de": "Erstellt am"},
  {"en": "Open in Monitoring", "de": "In der Überwachung öffnen"},
  {"en": "Select a workspace to manage its AI settings.", "de": "Wählen Sie einen Arbeitsbereich aus, um dessen KI-Einstellungen zu verwalten."},
  {"en": "Select a workspace to manage its notification preferences.", "de": "Wählen Sie einen Arbeitsbereich aus, um dessen Benachrichtigungen zu verwalten."},
  {"en": "Close account", "de": "Konto schließen"},
  {"en": "Close my account…", "de": "Mein Konto schließen…"},
  {"en": "Reviews held", "de": "Zugewiesene Prüfungen"},
  {"en": "Close this workspace…", "de": "Diesen Arbeitsbereich schließen…"},
  {"en": "Only the workspace owner can change or remove an admin.", "de": "Nur der Inhaber des Arbeitsbereichs kann Administratoren ändern oder entfernen."},
  {"en": "Open billing", "de": "Abrechnung öffnen"},
  {"en": "Field (required)", "de": "Feld (Pflichtfeld)"},
  {"en": "Copy secret", "de": "Geheimnis kopieren"},
  {"en": "Sign in to continue", "de": "Zum Fortfahren anmelden"},
  {"en": "Select a workspace to manage verified messaging contacts.", "de": "Wählen Sie einen Arbeitsbereich aus, um dessen verifizierte Nachrichtenkontakte zu verwalten."},
  {"en": "Accepted IdP authentication contexts", "de": "Akzeptierte Authentifizierungskontexte des Identitätsanbieters"},
  {"en": "Open governance control plane", "de": "Governance-Verwaltung öffnen"},
  {"en": "Failed deliveries · 24h", "de": "Fehlgeschlagene Zustellungen · 24 Std."},
  {"en": "API keys (active)", "de": "API-Schlüssel (aktiv)"},
  {"en": "API keys (revoked)", "de": "API-Schlüssel (widerrufen)"},
  {"en": "Active case holds", "de": "Aktive Fallsperren"},
  {"en": "Active evidence holds", "de": "Aktive Beweismittelsperren"},
  {"en": "Active reviewers", "de": "Aktive Prüfer"},
  {"en": "Active reviews", "de": "Laufende Prüfungen"},
  {"en": "Assigned reviews", "de": "Zugewiesene Prüfungen"},
  {"en": "Auto-disabled destinations", "de": "Automatisch deaktivierte Ziele"},
  {"en": "Avg latency (24h)", "de": "Ø Latenz (24 Std.)"},
  {"en": "Batch Analysis", "de": "Stapelanalyse"},
  {"en": "Billing:", "de": "Abrechnung:"},
  {"en": "Cases owned", "de": "Eigene Fälle"},
  {"en": "Completed 7d", "de": "Abgeschlossen (7 Tage)"},
  {"en": "Deliveries (last 24h)", "de": "Zustellungen (letzte 24 Std.)"},
  {"en": "Enabled rules", "de": "Aktive Regeln"},
  {"en": "Endpoints currently failing", "de": "Endpunkte mit Fehlern"},
  {"en": "Escalations held", "de": "Zugewiesene Eskalationen"},
  {"en": "Escalations resolved", "de": "Gelöste Eskalationen"},
  {"en": "Event types (leave all unchecked to subscribe to all)", "de": "Ereignistypen (für alle Typen nichts auswählen)"},
  {"en": "Evidence created", "de": "Erstellte Beweismittel"},
  {"en": "Evidence owned", "de": "Eigene Beweismittel"},
  {"en": "Expiry (local time)", "de": "Ablauf (Ortszeit)"},
  {"en": "Filter members by status", "de": "Mitglieder nach Status filtern"},
  {"en": "Grace window (both signatures will be emitted)", "de": "Übergangsfrist (beide Signaturen werden gesendet)"},
  {"en": "Holds placed", "de": "Gesetzte Sperren"},
  {"en": "Holds released", "de": "Aufgehobene Sperren"},
  {"en": "Keys used (last 24h)", "de": "Verwendete Schlüssel (letzte 24 Std.)"},
  {"en": "Last sign-in", "de": "Letzte Anmeldung"},
  {"en": "Last successful delivery", "de": "Letzte erfolgreiche Zustellung"},
  {"en": "Oldest pending delivery", "de": "Älteste ausstehende Zustellung"},
  {"en": "Operations Center", "de": "Betriebszentrale"},
  {"en": "Operations sections", "de": "Betriebsbereiche"},
  {"en": "Overdue reviews", "de": "Überfällige Prüfungen"},
  {"en": "Pending or retry-scheduled", "de": "Ausstehend oder erneuter Versuch geplant"},
  {"en": "Plan:", "de": "Tarif:"},
  {"en": "Reason (recorded in audit log)", "de": "Grund (wird im Prüfprotokoll erfasst)"},
  {"en": "Reason:", "de": "Grund:"},
  {"en": "Rebuild index", "de": "Index neu erstellen"},
  {"en": "Reference:", "de": "Referenz:"},
  {"en": "Reports generated", "de": "Erstellte Berichte"},
  {"en": "Restricted-case access", "de": "Zugriff auf eingeschränkte Fälle"},
  {"en": "Retry indexing", "de": "Indexierung erneut versuchen"},
  {"en": "Review state", "de": "Prüfstatus"},
  {"en": "Role:", "de": "Rolle:"},
  {"en": "Run status", "de": "Ausführungsstatus"},
  {"en": "Runs failed", "de": "Fehlgeschlagene Läufe"},
  {"en": "Runs skipped", "de": "Übersprungene Läufe"},
  {"en": "Runs succeeded", "de": "Erfolgreiche Läufe"},
  {"en": "Saved views", "de": "Gespeicherte Ansichten"},
  {"en": "Storage governance", "de": "Speicherrichtlinien"},
  {"en": "Success rate (last 24h)", "de": "Erfolgsquote (letzte 24 Std.)"},
  {"en": "Two-factor authentication", "de": "Zwei-Faktor-Authentifizierung"},
  {"en": "UI language", "de": "Oberflächensprache"},
  {"en": "URL (HTTPS only)", "de": "URL (nur HTTPS)"},
  {"en": "Usage & Quotas", "de": "Nutzung und Kontingente"},
  {"en": "Verification packages", "de": "Prüfpakete"},
  {"en": "Webhook deliveries", "de": "Webhook-Zustellungen"},
  {"en": "Webhook failed", "de": "Webhook fehlgeschlagen"},
  {"en": "Webhook retries exhausted", "de": "Keine weiteren Webhook-Versuche"},
  {"en": "Webhook retries pending", "de": "Webhook-Wiederholungen ausstehend"},
  {"en": "Webhooks (active)", "de": "Webhooks (aktiv)"},
  {"en": "Webhooks (disabled)", "de": "Webhooks (deaktiviert)"},
  {"en": "Workspace operations", "de": "Betrieb des Arbeitsbereichs"},
  {"en": "attempts:", "de": "Versuche:"},
  {"en": "Pending", "de": "Ausstehend"},
  {"en": "Sent", "de": "Gesendet"},
  {"en": "Delivered", "de": "Zugestellt"},
  {"en": "Retry scheduled", "de": "Erneuter Versuch geplant"},
  {"en": "Failed", "de": "Fehlgeschlagen"},
  {"en": "Skipped", "de": "Übersprungen"},
  {"en": "Cancelled", "de": "Abgebrochen"},
  {"en": "Response received", "de": "Antwort erhalten"},
  {"en": "Needs more info", "de": "Weitere Angaben benötigt"},
  {"en": "Intake link created", "de": "Erfassungslink erstellt"},
  {"en": "Too many verification attempts for this number.", "de": "Zu viele Bestätigungsversuche für diese Nummer."},
  {"en": "now eligible for a report and verification package.", "de": "jetzt für Bericht und Verifizierungspaket berechtigt."},
  {"en": "— see Security Center for org-wide policy controls.", "de": "— organisationsweite Richtlinien verwalten Sie im Sicherheitscenter."},
  {"en": "The server returned no capability catalog for this deployment.", "de": "Der Server hat für diese Installation keinen Funktionskatalog zurückgegeben."},
  {"en": "Payment records for this account are visible to its billing owner.", "de": "Die für die Abrechnung zuständige Person kann die Zahlungsdaten dieses Kontos einsehen."},
  {"en": "right now. That is a measured zero for this status, not a failed read.", "de": ". Für diesen Status wurde tatsächlich null gemessen. Die Abfrage war erfolgreich."},
  {"en": "An ownership offer is waiting for the recipient’s acceptance (open until", "de": "Die Annahme der Eigentumsübertragung steht noch aus (gültig bis"},
  {"en": "on a FAILED row to force a fresh attempt without waiting for the scheduler.", "de": "in einer Zeile mit dem Status FAILED, um sofort einen neuen Versuch zu starten, ohne auf den Zeitplan zu warten."},
  {"en": "Storage, subscription and payment for this workspace are managed in Billing.", "de": "Speicher, Abonnement und Zahlungen für diesen Arbeitsbereich verwalten Sie unter „Abrechnung“."},
  {"en": "Languages marked “partial translation” fall back to English for untranslated text.", "de": "Bei Sprachen mit der Kennzeichnung „Teilweise übersetzt“ erscheinen fehlende Übersetzungen auf Englisch."},
  {"en": "Collaboration teams are part of your plan. They are not separately billed workspaces.", "de": "Teams für die Zusammenarbeit sind in Ihrem Tarif enthalten. Sie werden nicht als eigene Arbeitsbereiche abgerechnet."},
  {"en": "Used for notification digests and quiet hours. Evidence and audit timestamps remain in UTC.", "de": "Gilt für Benachrichtigungsübersichten und Ruhezeiten. Beweismittel- und Audit-Zeitstempel bleiben in UTC."},
  {"en": "Review the policies currently accepted for this account and the history of recorded consent.", "de": "Prüfen Sie die für dieses Konto akzeptierten Richtlinien und den Verlauf der erfassten Einwilligungen."},
  {"en": "Some parts of the product — including billing and checkout — stay locked until these are accepted.", "de": "Bis zur Zustimmung bleiben einige Funktionen gesperrt, darunter die Abrechnung und der Kaufabschluss."},
  {"en": "One secondary capability is unavailable right now. Everything below is complete for the search you ran.", "de": "Eine Zusatzfunktion ist derzeit nicht verfügbar. Die Ergebnisse Ihrer Suche sind unten vollständig aufgeführt."},
  {"en": "Create batch jobs, monitor progress, review outcomes, and export result sets for larger evidence workloads.", "de": "Erstellen Sie Stapelaufträge für größere Beweismengen, verfolgen Sie den Fortschritt, prüfen Sie Ergebnisse und exportieren Sie Ergebnismengen."},
  {"en": "The status of account closure could not be loaded, so we can’t show whether a closure is already scheduled.", "de": "Der Status der Kontoschließung konnte nicht geladen werden. Daher ist unklar, ob bereits eine Schließung geplant ist."},
  {"en": "Background workers retry with bounded exponential backoff. Failed jobs are retained for operator inspection.", "de": "Hintergrundprozesse wiederholen Versuche mit exponentiell steigenden, begrenzten Wartezeiten. Fehlgeschlagene Aufträge bleiben zur Prüfung durch das Betriebsteam erhalten."},
  {"en": "Counts of rules, runs and webhook deliveries. Webhook destinations and delivery logs are listed under Automation.", "de": "Anzahl der Regeln, Ausführungen und Webhook-Zustellungen. Webhook-Ziele und Zustellprotokolle finden Sie unter „Automatisierung“."},
  {"en": "The team becomes responsible for coordinating it. The record itself is unchanged — same owner, same place, same access.", "de": "Das Team übernimmt die Koordination. Eigentum, Speicherort und Zugriffsrechte des Datensatzes bleiben unverändert."},
  {"en": "No collaboration team is currently responsible for this record. Assign it from a team’s Work tab to coordinate it there.", "de": "Derzeit ist kein Team für diesen Datensatz zuständig. Weisen Sie ihn einem Team auf der Registerkarte „Arbeit“ zur Koordination zu."},
  {"en": "Operational notifications for this workspace. In-app delivery is enabled by default; email is opt-in. Toggling here is audited.", "de": "Betriebliche Benachrichtigungen für diesen Arbeitsbereich. In der App sind sie standardmäßig aktiviert, per E-Mail nur auf Wunsch. Änderungen werden protokolliert."},
  {"en": "If you expected integrations to be available, contact your platform administrator or consult the deployment runbook for next steps.", "de": "Wenn Sie Zugriff auf Integrationen erwartet haben, wenden Sie sich an die Plattformadministration oder lesen Sie die nächsten Schritte im Betriebshandbuch der Installation nach."},
  {"en": ") will keep working alongside the new one for the grace window below, then stop. The new key is shown exactly once after you confirm.", "de": ") bleibt während der unten angegebenen Übergangsfrist neben dem neuen Schlüssel gültig und läuft danach ab. Der neue Schlüssel wird nach Ihrer Bestätigung genau einmal angezeigt."},
  {"en": "records are searchable. What is below is real and complete for what has been indexed. Indexing retries on its own; the remaining records appear once it catches up.", "de": "Datensätze sind durchsuchbar. Die Ergebnisse unten umfassen alle bereits indexierten Treffer. Die Indexierung wird automatisch wiederholt. Weitere Datensätze erscheinen, sobald sie indexiert sind."},
  {"en": "The workspace has reached the hourly limit for this recipient. Wait before requesting another code — the limit protects the recipient from being messaged repeatedly.", "de": "Das Stundenlimit für diesen Empfänger ist im Arbeitsbereich erreicht. Warten Sie, bevor Sie einen weiteren Code anfordern. Das Limit schützt vor wiederholten Nachrichten."},
  {"en": "issues a new raw signing secret and keeps the previous secret signing alongside it for the grace window you pick (default 60 minutes, max 24 hours). During the window the", "de": "erzeugt ein neues Signaturgeheimnis im Klartext. Während der gewählten Übergangsfrist wird auch mit dem bisherigen Geheimnis signiert (Standard 60 Minuten, höchstens 24 Stunden). In dieser Zeit gilt Folgendes. Der"},
  {"en": "AI assistance is not included in your plan. Plans with AI assistance include a monthly operation allowance for advisory features like the support assistant and capture assistance.", "de": "Ihr Tarif enthält keine KI-Unterstützung. Tarife mit KI-Unterstützung bieten ein monatliches Kontingent für beratende Funktionen wie den Support- und den Erfassungsassistenten."},
  {"en": "Each tile counts one kind of workspace record. A tile shows \"—\" with an amber badge when its source could not be read; we never estimate. Figures limited to a time window say \"selected period\".", "de": "Jede Kachel zählt eine Art von Datensatz im Arbeitsbereich. Ist die Quelle nicht lesbar, erscheint „—“ mit gelbem Hinweis. Es werden keine Werte geschätzt. Zeitlich begrenzte Angaben tragen den Hinweis „Ausgewählter Zeitraum“."},
  {"en": "Analysis activity, illustrative cost estimates and limits for the workspace you are working in, counting everyone's activity in it. Batch job figures are your own jobs in this workspace. It is not a platform-wide view.", "de": "Analyseaktivitäten, beispielhafte Kostenschätzungen und Limits beziehen sich auf alle Beteiligten im aktuellen Arbeitsbereich. Bei Stapelaufträgen sehen Sie nur Ihre eigenen Aufträge in diesem Arbeitsbereich. Die Ansicht umfasst nicht die gesamte Plattform."},
  {"en": "Verify a phone number that PROOVRA may use for evidence-request and reminder messages, by text message or WhatsApp. This is a delivery address for notifications — it is not used for signing in or for confirming sensitive actions.", "de": "Bestätigen Sie eine Telefonnummer für Beweismittelanfragen und Erinnerungen per SMS oder WhatsApp. PROOVRA nutzt sie nur für Benachrichtigungen, weder zur Anmeldung noch zur Bestätigung sensibler Aktionen."},
  {"en": "access was granted to this account. There is no active billing subscription behind it: nothing is charged, and it does not renew automatically. If you expected to be billed for this, contact support and we will look at it with you.", "de": "wurde für dieses Konto freigeschaltet. Es besteht dafür kein aktives Abonnement. Es fallen keine Gebühren an und der Zugang verlängert sich nicht automatisch. Falls Sie eine Rechnung erwartet haben, wenden Sie sich zur Klärung an den Support."},
  {"en": "Outbound delivery log for this workspace — sent, queued, failed, and retried communications with resend controls. Available to workspace owners and admins. This is a delivery-debugging surface, not your notifications: those live in the Operations Center.", "de": "Hier sehen Inhaber und Administratoren des Arbeitsbereichs ausgehende Nachrichten mit Versandstatus, Warteschlange, Fehlern und Wiederholungsversuchen und können sie erneut senden. Das Protokoll dient der Fehlerdiagnose. Ihre persönlichen Benachrichtigungen finden Sie in der Betriebszentrale."},
  {"en": "Request a copy of your personal account data — profile, login methods, preferences, consent records, account activity, sessions, and organization memberships. Evidence and organization records are excluded and remain available through their own authorized surfaces.", "de": "Fordern Sie eine Kopie Ihrer persönlichen Kontodaten an. Sie umfasst Profil, Anmeldemethoden, Einstellungen, Einwilligungen, Kontoaktivitäten, Sitzungen und Organisationsmitgliedschaften. Beweismittel und Organisationsdaten sind ausgenommen. Sie bleiben über die jeweiligen zugriffsgeschützten Bereiche verfügbar."},
  {"en": "Confirm accepting ownership of this workspace.", "de": "Bestätigen Sie die Übernahme dieses Arbeitsbereichs."},
  {"en": "Search is not available for this workspace", "de": "Die Suche ist in diesem Arbeitsbereich nicht verfügbar"},
  {"en": "One word, for example completeness.", "de": "Ein Wort, zum Beispiel Vollständigkeit."},
  {"en": "Grace window for the previous key", "de": "Übergangsfrist für den bisherigen Schlüssel"},
  {"en": "SHA-256 of the downloaded file:", "de": "SHA-256 der heruntergeladenen Datei:"},
  {"en": "Enter a name for the workspace.", "de": "Geben Sie einen Namen für den Arbeitsbereich ein."},
  {"en": "Email delivery for this request", "de": "E-Mail-Versand für diese Anfrage"},
  {"en": "Override for this workspace", "de": "Abweichende Einstellung für diesen Arbeitsbereich"},
  {"en": "Allow SMS codes for step-up", "de": "SMS-Codes für die zusätzliche Bestätigung zulassen"},
  {"en": "Billing is managed for you", "de": "Die Abrechnung wird für Sie verwaltet"},
  {"en": "Enter a name for the set.", "de": "Geben Sie einen Namen für das Set ein."},
  {"en": "for “", "de": "für „"},
  {"en": "This workspace is not part of an organization, so an organization-wide security policy does not apply", "de": "Dieser Arbeitsbereich gehört zu keiner Organisation. Daher gilt keine organisationsweite Sicherheitsrichtlinie"},
  {"en": "An organization is set up with our team as part of an Enterprise agreement. Collaborating doesn't need one: the people you work with are invited into the owner's Personal Workspace. Everything else — your evidence, your collaboration teams and your plan — lives in your Personal Workspace, and a workspace you were invited into appears under Shared with you.", "de": "Eine Organisation richten Sie im Rahmen eines Enterprise-Vertrags gemeinsam mit uns ein. Für die Zusammenarbeit brauchen Sie keine Organisation. Die Beteiligten werden in den persönlichen Arbeitsbereich des Inhabers eingeladen. Ihre Beweismittel, Teams und Ihr Tarif bleiben in Ihrem persönlichen Arbeitsbereich. Arbeitsbereiche, zu denen Sie eingeladen wurden, finden Sie unter „Mit Ihnen geteilt“."},
  {
    "en": "AI-assisted features in PROOVRA are advisory only and do not determine factual truth, authenticity, or legal admissibility.",
    "de": "KI-gestützte Funktionen in PROOVRA dienen ausschließlich der Unterstützung und stellen weder inhaltliche Wahrheit noch Authentizität oder rechtliche Zulässigkeit fest."
  },
  {
    "en": "AI features",
    "de": "KI-Funktionen"
  },
  {
    "en": "How AI uses your data",
    "de": "Wie die KI Ihre Daten verwendet"
  },
  {
    "en": "Metadata first",
    "de": "Metadaten zuerst"
  },
  {
    "en": "Not sent to the AI provider by default",
    "de": "Standardmäßig nicht an den KI-Anbieter übermittelt"
  },
  {
    "en": "View AI Use Policy →",
    "de": "Richtlinie zur KI-Nutzung ansehen →"
  },
  {
    "en": "Workspace AI policy",
    "de": "KI-Richtlinie des Arbeitsbereichs"
  },
  {
    "en": "You can see this policy but cannot change it. Ask a workspace administrator if it needs to be different.",
    "de": "Sie können diese Richtlinie ansehen, aber nicht ändern. Wenden Sie sich an einen Administrator des Arbeitsbereichs, wenn eine Änderung erforderlich ist."
  },
  {
    "en": "Review assistance",
    "de": "Unterstützung bei der Prüfung"
  },
  {
    "en": ". A workspace owner or admin decides this setting.",
    "de": ". Diese Einstellung legt ein Eigentümer oder Administrator des Arbeitsbereichs fest."
  },
  {
    "en": "Control the AI-assisted features available in your Personal Space. AI provides advisory support only and never determines truth, authenticity, or admissibility.",
    "de": "Steuern Sie die KI-gestützten Funktionen in Ihrem persönlichen Bereich. Die KI unterstützt lediglich und stellt niemals Wahrheit, Authentizität oder rechtliche Zulässigkeit fest."
  },
  {
    "en": "Reload latest",
    "de": "Aktuellen Stand laden"
  },
  {
    "en": "Monthly usage",
    "de": "Monatliche Nutzung"
  },
  {
    "en": "Current plan",
    "de": "Aktueller Tarif"
  },
  {
    "en": "Monthly allowance",
    "de": "Monatliches Kontingent"
  },
  {
    "en": "Used",
    "de": "Verbraucht"
  },
  {
    "en": "Remaining",
    "de": "Verbleibend"
  },
  {
    "en": "Resets on",
    "de": "Wird zurückgesetzt am"
  },
  {
    "en": "Monthly AI operations used",
    "de": "In diesem Monat verwendete KI-Vorgänge"
  },
  {
    "en": "Usage is unavailable right now.",
    "de": "Die Nutzungsdaten sind derzeit nicht verfügbar."
  },
  {
    "en": "Your AI settings are still loading.",
    "de": "Ihre KI-Einstellungen werden noch geladen."
  },
  {
    "en": "Enable AI assistance in this workspace",
    "de": "KI-Unterstützung in diesem Arbeitsbereich aktivieren"
  },
  {
    "en": "Turning this off stops every AI-assisted feature immediately — enforcement is server-side on each request, not just in this page.",
    "de": "Das Ausschalten stoppt sofort sämtliche KI-gestützten Funktionen. Die Durchsetzung erfolgt bei jeder Anfrage auf dem Server, nicht nur auf dieser Seite."
  },
  {
    "en": "Available features",
    "de": "Verfügbare Funktionen"
  },
  {
    "en": "Turn on AI assistance above to choose features.",
    "de": "Aktivieren Sie oben die KI-Unterstützung, um Funktionen auszuwählen."
  },
  {
    "en": "These features use metadata only — never your evidence files.",
    "de": "Diese Funktionen verwenden ausschließlich Metadaten, niemals Ihre Beweisdateien."
  },
  {
    "en": "AI output is advisory only. It never determines authenticity, truth, or admissibility, and never blocks capture, reports, or verification.",
    "de": "KI-Ergebnisse dienen ausschließlich der Unterstützung. Sie stellen niemals Authentizität, Wahrheit oder rechtliche Zulässigkeit fest und blockieren niemals Erfassung, Berichte oder Verifizierung."
  },
  {
    "en": "Each feature runs only when you have it enabled here.",
    "de": "Jede Funktion wird nur ausgeführt, wenn Sie sie hier aktiviert haben."
  },
  {
    "en": "Review AI transparency and subprocessors →",
    "de": "KI-Transparenz und Unterauftragsverarbeiter ansehen →"
  },
  {
    "en": "There are no changes to save.",
    "de": "Es gibt keine Änderungen zu speichern."
  },
  {
    "en": "Save changes",
    "de": "Änderungen speichern"
  },
  {
    "en": "Master AI policy",
    "de": "Übergeordnete KI-Richtlinie"
  },
  {
    "en": "AI capabilities may run in this workspace (per the policy below)",
    "de": "KI-Funktionen dürfen in diesem Arbeitsbereich gemäß der folgenden Richtlinie ausgeführt werden"
  },
  {
    "en": "AI in this workspace is",
    "de": "Die KI in diesem Arbeitsbereich ist"
  },
  {
    "en": "— managed by your organization.",
    "de": "– wird von Ihrer Organisation verwaltet."
  },
  {
    "en": "Capabilities & data classes",
    "de": "Funktionen und Datenklassen"
  },
  {
    "en": "Save AI policy",
    "de": "KI-Richtlinie speichern"
  },
  {
    "en": "Policy version",
    "de": "Richtlinienversion"
  },
  {
    "en": "· last changed {0}",
    "de": "· zuletzt geändert {0}"
  },
  {
    "en": "Loading policy…",
    "de": "Richtlinie wird geladen …"
  },
  {
    "en": "Usage & governance",
    "de": "Nutzung und Governance"
  },
  {
    "en": "The durable usage ledger is not active in this environment yet.",
    "de": "Das dauerhaft gespeicherte Nutzungsprotokoll ist in dieser Umgebung noch nicht aktiv."
  },
  {
    "en": "This month (",
    "de": "Diesen Monat ("
  },
  {
    "en": "operations ·",
    "de": "Vorgänge ·"
  },
  {
    "en": "Today (",
    "de": "Heute ("
  },
  {
    "en": "Copilot runs",
    "de": "Copilot-Ausführungen"
  },
  {
    "en": "Blocked claims",
    "de": "Blockierte Aussagen"
  },
  {
    "en": "No prompts or evidence content are stored or shown here.",
    "de": "Hier werden weder Prompts noch Beweisinhalte gespeichert oder angezeigt."
  },
  {
    "en": "This workspace has AI assistance enabled; the platform is not serving AI requests at the moment. No change is needed here.",
    "de": "Die KI-Unterstützung ist für diesen Arbeitsbereich aktiviert; die Plattform verarbeitet momentan jedoch keine KI-Anfragen. Sie müssen hier nichts ändern."
  },
  {
    "en": "Status",
    "de": "Status"
  },
  {
    "en": "Checking which policies your account has accepted…",
    "de": "Es wird geprüft, welche Richtlinien Ihr Konto akzeptiert hat …"
  },
  {
    "en": "Check again",
    "de": "Erneut prüfen"
  },
  {
    "en": "Action needed",
    "de": "Handlung erforderlich"
  },
  {
    "en": "Read the",
    "de": "Lesen Sie die"
  },
  {
    "en": "You accepted v{0} · v{1} is now required",
    "de": "Sie haben v{0} akzeptiert · jetzt ist v{1} erforderlich"
  },
  {
    "en": "Never accepted · v{0} required",
    "de": "Noch nie akzeptiert · v{0} erforderlich"
  },
  {
    "en": "I have read and accept these",
    "de": "Ich habe diese gelesen und akzeptiere sie"
  },
  {
    "en": "Up to date",
    "de": "Auf dem neuesten Stand"
  },
  {
    "en": "Your account has accepted every policy version currently required.",
    "de": "Ihr Konto hat alle derzeit erforderlichen Richtlinienversionen akzeptiert."
  },
  {
    "en": "Edit profile",
    "de": "Profil bearbeiten"
  },
  {
    "en": "Display name — what appears on evidence reviews, reports, and invitations.",
    "de": "Anzeigename – erscheint bei Beweisprüfungen, in Berichten und Einladungen."
  },
  {
    "en": "Billing is managed under",
    "de": "Die Abrechnung wird verwaltet unter"
  },
  {
    "en": ". Details are in the Billing section below.",
    "de": ". Einzelheiten finden Sie weiter unten im Abschnitt „Abrechnung“."
  },
  {
    "en": "Account timezone",
    "de": "Zeitzone des Kontos"
  },
  {
    "en": "Not set — UTC is currently used as the fallback.",
    "de": "Nicht festgelegt – derzeit wird ersatzweise UTC verwendet."
  },
  {
    "en": "Use my current timezone",
    "de": "Meine aktuelle Zeitzone verwenden"
  },
  {
    "en": "Save preferences",
    "de": "Einstellungen speichern"
  },
  {
    "en": "Your data",
    "de": "Ihre Daten"
  },
  {
    "en": "No exports requested yet.",
    "de": "Es wurden noch keine Exporte angefordert."
  },
  {
    "en": "· created {0}",
    "de": "· erstellt {0}"
  },
  {
    "en": "· expires {0}",
    "de": "· läuft ab {0}"
  },
  {
    "en": "The export stopped before it finished. You can request a new one below.",
    "de": "Der Export wurde vor Abschluss gestoppt. Sie können unten einen neuen anfordern."
  },
  {
    "en": "The export could not be generated. You can request a new one below.",
    "de": "Der Export konnte nicht erstellt werden. Sie können unten einen neuen anfordern."
  },
  {
    "en": "Request data export",
    "de": "Datenexport anfordern"
  },
  {
    "en": "Confirm downloading your personal data export.",
    "de": "Bestätigen Sie den Download Ihres persönlichen Datenexports."
  },
  {
    "en": "Transfer ownership",
    "de": "Eigentümerschaft übertragen"
  },
  {
    "en": "Closing your account signs you out everywhere and removes your login methods. After a",
    "de": "Wenn Sie Ihr Konto schließen, werden Sie überall abgemeldet und Ihre Anmeldemethoden entfernt. Nach einer Widerrufsfrist von"
  },
  {
    "en": "-day cancellation window, your profile details are cleared: email address, display name, first and last name, photo, bio and country. Security and sign-in records linked to your account, such as past sign-in sessions and consent records, are not cleared. Evidence is never deleted by account closure — it stays governed by retention and legal-hold rules.",
    "de": " Tagen werden Ihre Profildaten entfernt: E-Mail-Adresse, Anzeigename, Vor- und Nachname, Foto, Biografie und Land. Mit Ihrem Konto verknüpfte Sicherheits- und Anmeldenachweise, etwa frühere Anmeldesitzungen und Einwilligungsnachweise, werden nicht entfernt. Durch die Kontoschließung werden niemals Beweismittel gelöscht; für sie gelten weiterhin Aufbewahrungsregeln und rechtliche Aufbewahrungssperren."
  },
  {
    "en": "— your account closes after {0} unless you cancel.",
    "de": "– Ihr Konto wird nach {0} geschlossen, sofern Sie nicht widerrufen."
  },
  {
    "en": "— your account closes no earlier than {0}, and only once your cancelled billing has ended, unless you cancel.",
    "de": "– Ihr Konto wird frühestens am {0} geschlossen und erst, wenn Ihre gekündigte Abrechnung beendet ist, sofern Sie nicht widerrufen."
  },
  {
    "en": "Cancel closure request",
    "de": "Schließungsantrag zurücknehmen"
  },
  {
    "en": "Your last closure request did not go ahead, because something that prevents closure appeared during the waiting period. Your account was not closed.",
    "de": "Ihre letzte Kontoschließung wurde nicht durchgeführt, weil während der Wartezeit ein Hinderungsgrund aufgetreten ist. Ihr Konto wurde nicht geschlossen."
  },
  {
    "en": "Resolve the items below, then request closure again.",
    "de": "Beheben Sie die unten aufgeführten Punkte und beantragen Sie die Schließung erneut."
  },
  {
    "en": "Nothing blocks closure now; you can request it again.",
    "de": "Derzeit verhindert nichts die Schließung; Sie können sie erneut beantragen."
  },
  {
    "en": "Closing your account also:",
    "de": "Die Schließung Ihres Kontos bewirkt außerdem:"
  },
  {
    "en": "These must be resolved before your account can close:",
    "de": "Diese Punkte müssen vor der Kontoschließung behoben werden:"
  },
  {
    "en": "Resolve the items above first.",
    "de": "Beheben Sie zuerst die oben aufgeführten Punkte."
  },
  {
    "en": "Resolve the items above to enable account closure.",
    "de": "Beheben Sie die oben aufgeführten Punkte, um die Kontoschließung zu ermöglichen."
  },
  {
    "en": "to confirm.",
    "de": "zur Bestätigung."
  },
  {
    "en": "Request account closure",
    "de": "Kontoschließung beantragen"
  },
  {
    "en": "Keep my account",
    "de": "Mein Konto behalten"
  },
  {
    "en": "Confirm closing your account.",
    "de": "Bestätigen Sie die Schließung Ihres Kontos."
  },
  {
    "en": "Hide acceptance history",
    "de": "Akzeptanzverlauf ausblenden"
  },
  {
    "en": "View acceptance history",
    "de": "Akzeptanzverlauf ansehen"
  },
  {
    "en": "Records are written only when you explicitly accept — viewing a policy is never recorded as consent.",
    "de": "Einträge werden nur erstellt, wenn Sie ausdrücklich zustimmen. Das bloße Ansehen einer Richtlinie wird niemals als Zustimmung erfasst."
  },
  {
    "en": "No acceptance records on this account yet.",
    "de": "Für dieses Konto liegen noch keine Akzeptanznachweise vor."
  },
  {
    "en": "View",
    "de": "Ansehen"
  },
  {
    "en": "Privacy preferences",
    "de": "Datenschutzeinstellungen"
  },
  {
    "en": "Manage your cookie and consent preferences.",
    "de": "Verwalten Sie Ihre Cookie- und Einwilligungseinstellungen."
  },
  {
    "en": "Consent version",
    "de": "Einwilligungsversion"
  },
  {
    "en": "Allowed categories",
    "de": "Erlaubte Kategorien"
  },
  {
    "en": "No cookie consent recorded on this account yet.",
    "de": "Für dieses Konto ist noch keine Cookie-Einwilligung erfasst."
  },
  {
    "en": "Manage cookie preferences",
    "de": "Cookie-Einstellungen verwalten"
  },
  {
    "en": "Policies & consent",
    "de": "Richtlinien und Einwilligung"
  },
  {
    "en": "Privacy actions & references",
    "de": "Datenschutzmaßnahmen und Verweise"
  },
  {
    "en": "Submit a privacy request",
    "de": "Datenschutzanfrage stellen"
  },
  {
    "en": "The full legal library (DPA, subprocessors, retention, disclosure policies, …) lives in the public Trust Center and the site footer.",
    "de": "Die vollständige Sammlung rechtlicher Dokumente (AVV, Unterauftragsverarbeiter, Aufbewahrung, Offenlegungsrichtlinien usw.) finden Sie im öffentlichen Trust Center und in der Fußzeile der Website."
  },
  {
    "en": "(opens in a new tab — this app stays open).",
    "de": "(öffnet sich in einem neuen Tab; diese Anwendung bleibt geöffnet)."
  },
  {
    "en": "Loading the role reference from the server…",
    "de": "Die Rollenübersicht wird vom Server geladen …"
  },
  {
    "en": "This reference is not available to you",
    "de": "Diese Übersicht steht Ihnen nicht zur Verfügung"
  },
  {
    "en": "Your account is not permitted to read the capability catalog. Ask a workspace administrator what your role includes.",
    "de": "Ihr Konto darf den Berechtigungskatalog nicht lesen. Fragen Sie einen Administrator des Arbeitsbereichs, welche Befugnisse Ihre Rolle umfasst."
  },
  {
    "en": "Accept the current policies to continue",
    "de": "Akzeptieren Sie die aktuellen Richtlinien, um fortzufahren"
  },
  {
    "en": "This reference stays locked until your account accepts the latest policies — see Privacy & legal records above.",
    "de": "Diese Übersicht bleibt gesperrt, bis Ihr Konto die neuesten Richtlinien akzeptiert hat. Siehe oben „Datenschutz und rechtliche Nachweise“."
  },
  {
    "en": "Your role",
    "de": "Ihre Rolle"
  },
  {
    "en": "Permissions",
    "de": "Berechtigungen"
  },
  {
    "en": "Areas",
    "de": "Bereiche"
  },
  {
    "en": "No permissions in this workspace",
    "de": "Keine Berechtigungen in diesem Arbeitsbereich"
  },
  {
    "en": "Roles are changed by a workspace administrator. Every permission below is answered by the API itself — if it is not granted, the action is refused no matter what the interface shows.",
    "de": "Rollen werden durch einen Administrator des Arbeitsbereichs geändert. Jede folgende Berechtigung wird von der API selbst geprüft. Wurde sie nicht erteilt, wird die Aktion unabhängig von der Anzeige in der Oberfläche abgelehnt."
  },
  {
    "en": "Catalog {0}.",
    "de": "Katalog {0}."
  },
  {
    "en": "detailed permission matrix",
    "de": "ausführliche Berechtigungsmatrix"
  },
  {
    "en": "{0} can {1}",
    "de": "{0} darf {1}"
  },
  {
    "en": "{0} cannot {1}",
    "de": "{0} darf nicht {1}"
  },
  {
    "en": "Settings sections",
    "de": "Einstellungsbereiche"
  },
  {
    "en": "Settings section",
    "de": "Einstellungsbereich"
  },
  {
    "en": "Checking…",
    "de": "Wird geprüft …"
  },
  {
    "en": "Configured",
    "de": "Eingerichtet"
  },
  {
    "en": "Your account, its preferences, and the workspace you are working in.",
    "de": "Ihr Konto, seine Einstellungen und der Arbeitsbereich, in dem Sie arbeiten."
  },
  {
    "en": "Account context",
    "de": "Kontokontext"
  },
  {
    "en": "Manage members",
    "de": "Mitglieder verwalten"
  },
  {
    "en": "Manage workspace access",
    "de": "Zugriff auf den Arbeitsbereich verwalten"
  },
  {
    "en": "View billing",
    "de": "Abrechnung ansehen"
  },
  {
    "en": "Review security",
    "de": "Sicherheit prüfen"
  },
  {
    "en": "Recent sign-ins",
    "de": "Letzte Anmeldungen"
  },
  {
    "en": "This device",
    "de": "Dieses Gerät"
  },
  {
    "en": "No recent sign-in activity available.",
    "de": "Keine aktuellen Anmeldeaktivitäten verfügbar."
  },
  {
    "en": "Go to Close account",
    "de": "Zur Kontoschließung"
  },
  {
    "en": "All events",
    "de": "Alle Ereignisse"
  },
  {
    "en": "Switch to a workspace to view notifications.",
    "de": "Wechseln Sie zu einem Arbeitsbereich, um Benachrichtigungen anzusehen."
  },
  {
    "en": "No notifications match the current filters.",
    "de": "Keine Benachrichtigungen entsprechen den aktuellen Filtern."
  },
  {
    "en": "· sent {0}",
    "de": "· gesendet {0}"
  },
  {
    "en": "· failed {0}",
    "de": "· fehlgeschlagen {0}"
  },
  {
    "en": "Retry attempts:",
    "de": "Wiederholungsversuche:"
  },
  {
    "en": "· next {0}",
    "de": "· nächster Versuch {0}"
  },
  {
    "en": "Resend",
    "de": "Erneut senden"
  },
  {
    "en": "Workspace lifecycle",
    "de": "Lebenszyklus des Arbeitsbereichs"
  },
  {
    "en": "Set up a second factor below, then",
    "de": "Richten Sie unten einen zweiten Faktor ein und"
  },
  {
    "en": "return to what you were doing",
    "de": "kehren Sie zu Ihrem bisherigen Vorgang zurück"
  },
  {
    "en": "and try the action again.",
    "de": "und versuchen Sie die Aktion erneut."
  },
  {
    "en": "Workspace identity operations — MFA policy, trusted devices, session revocations and recovery approvals — are managed in",
    "de": "Die Identitätsverwaltung des Arbeitsbereichs – MFA-Richtlinie, vertrauenswürdige Geräte, Sitzungswiderrufe und Wiederherstellungsgenehmigungen – finden Sie unter"
  },
  {
    "en": "Manage integrations",
    "de": "Integrationen verwalten"
  },
  {
    "en": "New criteria set",
    "de": "Neuer Kriterienkatalog"
  },
  {
    "en": "You can read these criteria. Workspace owners and admins author, publish and retire them.",
    "de": "Sie können diese Kriterien lesen. Eigentümer und Administratoren des Arbeitsbereichs erstellen, veröffentlichen und nehmen sie außer Betrieb."
  },
  {
    "en": "Human-authored, versioned criteria that guide reviewers. Published versions are immutable; the Reviewer Copilot may explain criteria but never authors, edits, or publishes them.",
    "de": "Von Menschen erstellte, versionierte Kriterien zur Orientierung für Prüfende. Veröffentlichte Versionen sind unveränderlich. Der Reviewer Copilot kann Kriterien erläutern, erstellt, bearbeitet oder veröffentlicht sie jedoch niemals selbst."
  },
  {
    "en": "No criteria sets yet. Create the first one to standardize your reviews.",
    "de": "Noch keine Kriterienkataloge vorhanden. Erstellen Sie den ersten, um Ihre Prüfungen zu vereinheitlichen."
  },
  {
    "en": "Publish v",
    "de": "Veröffentlichen: v"
  },
  {
    "en": "Duplicate as v",
    "de": "Duplizieren als v"
  },
  {
    "en": "Retire",
    "de": "Außer Betrieb nehmen"
  },
  {
    "en": "Hide history",
    "de": "Verlauf ausblenden"
  },
  {
    "en": "· draft (editable until published)",
    "de": "· Entwurf (bis zur Veröffentlichung bearbeitbar)"
  },
  {
    "en": "Version history is unavailable.",
    "de": "Der Versionsverlauf ist nicht verfügbar."
  },
  {
    "en": "Compare from version",
    "de": "Vergleich von Version"
  },
  {
    "en": "Compare to version",
    "de": "Vergleich mit Version"
  },
  {
    "en": "published {0} · immutable",
    "de": "veröffentlicht {0} · unveränderlich"
  },
  {
    "en": "created",
    "de": "erstellt"
  },
  {
    "en": "Used in",
    "de": "Verwendet in"
  },
  {
    "en": "Copilot run(s) across",
    "de": "Copilot-Ausführungen bei"
  },
  {
    "en": "review(s) by",
    "de": "Prüfungen durch"
  },
  {
    "en": "reviewer(s)",
    "de": "Prüfende"
  },
  {
    "en": "· last used {0}",
    "de": "· zuletzt verwendet {0}"
  },
  {
    "en": "Not used by any Copilot run yet.",
    "de": "Noch in keiner Copilot-Ausführung verwendet."
  },
  {
    "en": "Loading draft…",
    "de": "Entwurf wird geladen …"
  },
  {
    "en": "Edit conflict:",
    "de": "Bearbeitungskonflikt:"
  },
  {
    "en": "this criteria set was changed by someone else",
    "de": "Dieser Kriterienkatalog wurde von einer anderen Person geändert"
  },
  {
    "en": "(the draft was published)",
    "de": "(der Entwurf wurde veröffentlicht)"
  },
  {
    "en": "since you loaded it. Your changes were NOT saved.",
    "de": "seit Sie ihn geladen haben. Ihre Änderungen wurden NICHT gespeichert."
  },
  {
    "en": "Reload latest version",
    "de": "Neueste Version laden"
  },
  {
    "en": "Hide comparison",
    "de": "Vergleich ausblenden"
  },
  {
    "en": "Compare changes",
    "de": "Änderungen vergleichen"
  },
  {
    "en": "Save as new draft",
    "de": "Als neuen Entwurf speichern"
  },
  {
    "en": "Overwrite with my changes",
    "de": "Mit meinen Änderungen überschreiben"
  },
  {
    "en": "(\"Added/Changed\" = in your editor; \"Removed\" = only in the server version.)",
    "de": "(„Hinzugefügt/Geändert“ = in Ihrem Editor; „Entfernt“ = nur in der Serverversion.)"
  },
  {
    "en": "Version title",
    "de": "Versionstitel"
  },
  {
    "en": "Add criterion",
    "de": "Kriterium hinzufügen"
  },
  {
    "en": "Criterion",
    "de": "Kriterium"
  },
  {
    "en": "What the reviewer checks",
    "de": "Was die prüfende Person kontrolliert"
  },
  {
    "en": "Required context is present",
    "de": "Der erforderliche Kontext ist vorhanden"
  },
  {
    "en": "One sentence a reviewer can answer yes or no.",
    "de": "Ein Satz, den eine prüfende Person mit Ja oder Nein beantworten kann."
  },
  {
    "en": "A criteria set needs at least one criterion.",
    "de": "Ein Kriterienkatalog benötigt mindestens ein Kriterium."
  },
  {
    "en": "A criteria set starts as a draft. You can edit it until you publish it; a published version never changes.",
    "de": "Ein Kriterienkatalog beginnt als Entwurf. Sie können ihn bis zur Veröffentlichung bearbeiten; eine veröffentlichte Version ändert sich niemals."
  },
  {
    "en": "Set name",
    "de": "Name des Katalogs"
  },
  {
    "en": "Insurance intake review",
    "de": "Prüfung eingereichter Versicherungsunterlagen"
  },
  {
    "en": "What these criteria are for.",
    "de": "Wofür diese Kriterien gelten."
  },
  {
    "en": "Baseline v1",
    "de": "Basisversion v1"
  },
  {
    "en": "Enter a version title.",
    "de": "Geben Sie einen Versionstitel ein."
  },
  {
    "en": "Shown in the version history.",
    "de": "Wird im Versionsverlauf angezeigt."
  },
  {
    "en": "Create draft",
    "de": "Entwurf erstellen"
  },
  {
    "en": "Opening Review settings…",
    "de": "Prüfeinstellungen werden geöffnet …"
  },
  {
    "en": "Billing account",
    "de": "Abrechnungskonto"
  },
  {
    "en": "Enterprise agreement",
    "de": "Enterprise-Vereinbarung"
  },
  {
    "en": "Cancels on {0} — you keep {1} until then.",
    "de": "Wird am {0} gekündigt – Sie behalten {1} bis dahin."
  },
  {
    "en": "Renews on {0}.",
    "de": "Verlängert sich am {0}."
  },
  {
    "en": "Moving to {0} on {1}. You keep everything you have now until then.",
    "de": "Wechsel zu {0} am {1}. Bis dahin behalten Sie Ihren bisherigen Leistungsumfang."
  },
  {
    "en": "Included with",
    "de": "Enthalten in"
  },
  {
    "en": "Agreed account limit",
    "de": "Vereinbarte Kontogrenze"
  },
  {
    "en": "Above the",
    "de": "Über dem"
  },
  {
    "en": "agreed limit",
    "de": "vereinbarten Limit"
  },
  {
    "en": "included allowance",
    "de": "enthaltenen Kontingent"
  },
  {
    "en": "Allowance period",
    "de": "Kontingentzeitraum"
  },
  {
    "en": "Credits available",
    "de": "Verfügbare Guthaben"
  },
  {
    "en": "existing evidence",
    "de": "vorhandene Beweisdatensätze"
  },
  {
    "en": "record is",
    "de": "sind"
  },
  {
    "en": "records are",
    "de": "sind"
  },
  {
    "en": "See first issuance pending",
    "de": "Ausstehende Erstausstellung ansehen"
  },
  {
    "en": "Buy credits",
    "de": "Guthaben kaufen"
  },
  {
    "en": "Add storage",
    "de": "Speicher hinzufügen"
  },
  {
    "en": "Choose a plan",
    "de": "Tarif auswählen"
  },
  {
    "en": "Plan capabilities",
    "de": "Tarifleistungen"
  },
  {
    "en": "There is nothing to buy here on your current plan. Close this and choose a plan that includes it.",
    "de": "Mit Ihrem aktuellen Tarif gibt es hier nichts zu kaufen. Schließen Sie diesen Bereich und wählen Sie einen Tarif, der die gewünschte Leistung enthält."
  },
  {
    "en": "For",
    "de": "Für"
  },
  {
    "en": "Plans are billed monthly. You can cancel at any time from this page.",
    "de": "Tarife werden monatlich abgerechnet. Sie können jederzeit auf dieser Seite kündigen."
  },
  {
    "en": "Re-check pending approval",
    "de": "Ausstehende Genehmigung erneut prüfen"
  },
  {
    "en": "Abandon local attempt",
    "de": "Lokalen Versuch verwerfen"
  },
  {
    "en": "Purchase",
    "de": "Kauf"
  },
  {
    "en": "Available now",
    "de": "Jetzt verfügbar"
  },
  {
    "en": "Buying",
    "de": "Kauf von"
  },
  {
    "en": "Price per credit",
    "de": "Preis je Guthabeneinheit"
  },
  {
    "en": "Balance after payment",
    "de": "Guthaben nach Zahlung"
  },
  {
    "en": "One-time payment · Credits do not expire",
    "de": "Einmalzahlung · Guthaben verfallen nicht"
  },
  {
    "en": "What you have now",
    "de": "Ihr aktueller Umfang"
  },
  {
    "en": "Total capacity",
    "de": "Gesamtkapazität"
  },
  {
    "en": "· not completed",
    "de": "· nicht abgeschlossen"
  },
  {
    "en": "{0} not completed ·",
    "de": "{0} nicht abgeschlossen ·"
  },
  {
    "en": "This purchase adds nothing to older workspaces",
    "de": "Dieser Kauf erweitert ältere Arbeitsbereiche nicht"
  },
  {
    "en": "Add-ons billed monthly",
    "de": "Monatlich abgerechnete Erweiterungen"
  },
  {
    "en": "Capacity",
    "de": "Kapazität"
  },
  {
    "en": "Not available to buy right now",
    "de": "Derzeit nicht zum Kauf verfügbar"
  },
  {
    "en": "Capacity now",
    "de": "Aktuelle Kapazität"
  },
  {
    "en": "Add-ons billed now",
    "de": "Derzeit abgerechnete Erweiterungen"
  },
  {
    "en": "This adds",
    "de": "Dies fügt hinzu:"
  },
  {
    "en": "Add another {0}",
    "de": "Weitere {0} hinzufügen"
  },
  {
    "en": "Add another",
    "de": "Weitere hinzufügen"
  },
  {
    "en": "Your agreement",
    "de": "Ihre Vereinbarung"
  },
  {
    "en": "Plan change in progress",
    "de": "Tarifwechsel läuft"
  },
  {
    "en": "Payment method and invoices",
    "de": "Zahlungsmethode und Rechnungen"
  },
  {
    "en": "Change how PayPal pays this subscription, or see your receipts, in your PayPal account.",
    "de": "Ändern Sie in Ihrem PayPal-Konto, wie PayPal dieses Abonnement bezahlt, oder sehen Sie dort Ihre Belege ein."
  },
  {
    "en": "Update your card, pay an outstanding invoice, and get your invoices and receipts on Stripe's own secure billing page. PROOVRA shows no card details itself.",
    "de": "Aktualisieren Sie Ihre Karte, begleichen Sie eine offene Rechnung und erhalten Sie Rechnungen und Belege auf der sicheren Abrechnungsseite von Stripe. PROOVRA selbst zeigt keine Kartendaten an."
  },
  {
    "en": "Manage payment and invoices",
    "de": "Zahlungen und Rechnungen verwalten"
  },
  {
    "en": "Scheduled change",
    "de": "Geplanter Wechsel"
  },
  {
    "en": "Change plan",
    "de": "Tarif wechseln"
  },
  {
    "en": "Starts immediately.",
    "de": "Beginnt sofort."
  },
  {
    "en": "How you have this plan",
    "de": "Grundlage Ihres Tarifs"
  },
  {
    "en": "Changing your agreement",
    "de": "Ihre Vereinbarung ändern"
  },
  {
    "en": "Enterprise terms are set by your agreement. Your account manager is the person who can change them — this page cannot, and offering a checkout that replaced a signed agreement with a card payment would be worse than offering none.",
    "de": "Die Enterprise-Bedingungen werden durch Ihre Vereinbarung festgelegt. Änderungen nimmt Ihre zuständige Kontaktperson vor. Diese Seite kann die Bedingungen nicht ändern; eine Kaufabwicklung, die eine unterzeichnete Vereinbarung durch eine Kartenzahlung ersetzt, wäre schlechter als gar kein Kaufangebot."
  },
  {
    "en": "Cancel subscription",
    "de": "Abonnement kündigen"
  },
  {
    "en": "Cancels on {0}. You keep {1} until then, and nothing is charged again.",
    "de": "Endet am {0}. Sie behalten {1} bis dahin; danach wird nichts erneut berechnet."
  },
  {
    "en": "Restart subscription",
    "de": "Abonnement wiederaufnehmen"
  },
  {
    "en": "Your existing evidence and custody records remain available under the applicable retention and access rules.",
    "de": "Ihre vorhandenen Beweismittel und Verwahrungsnachweise bleiben nach den geltenden Aufbewahrungs- und Zugriffsregeln verfügbar."
  },
  {
    "en": "Ending this subscription is done by the account's billing owner.",
    "de": "Die Kündigung dieses Abonnements ist Aufgabe des Abrechnungseigentümers des Kontos."
  },
  {
    "en": "Payment method",
    "de": "Zahlungsmethode"
  },
  {
    "en": "Displayed prices exclude any taxes that may be handled by the payment provider where applicable.",
    "de": "Die angezeigten Preise verstehen sich ohne gegebenenfalls vom Zahlungsanbieter zu berücksichtigende Steuern."
  },
  {
    "en": "Retry stopping storage add-ons",
    "de": "Beendigung der Speichererweiterungen erneut versuchen"
  },
  {
    "en": "Agreement",
    "de": "Vereinbarung"
  },
  {
    "en": "We do not have your full agreement on file here. Your account manager holds the authoritative terms.",
    "de": "Die vollständige Vereinbarung liegt hier nicht vor. Die maßgeblichen Bedingungen erhalten Sie von Ihrer zuständigen Kontaktperson."
  },
  {
    "en": "of {0} used",
    "de": "von {0} verwendet"
  },
  {
    "en": "of {0}",
    "de": "von {0}"
  },
  {
    "en": "Included with your plan",
    "de": "In Ihrem Tarif enthalten"
  },
  {
    "en": "Add-ons",
    "de": "Erweiterungen"
  },
  {
    "en": "Kept from earlier purchases",
    "de": "Aus früheren Käufen beibehalten"
  },
  {
    "en": "Bought for",
    "de": "Gekauft für"
  },
  {
    "en": ", an older workspace. Its storage applies there.",
    "de": ", einen älteren Arbeitsbereich. Dessen Speicher gilt dort."
  },
  {
    "en": "Your plan change does not include this size, so it will not renew.",
    "de": "Ihr Tarifwechsel umfasst diese Größe nicht; sie wird daher nicht verlängert."
  },
  {
    "en": "The access that included this size has ended, so it will not renew.",
    "de": "Der Zugriff, der diese Größe einschloss, ist beendet; sie wird daher nicht verlängert."
  },
  {
    "en": "Separate from the storage above. Each older workspace has its own limit.",
    "de": "Getrennt vom oben angezeigten Speicher. Jeder ältere Arbeitsbereich hat ein eigenes Limit."
  },
  {
    "en": "Older workspace",
    "de": "Älterer Arbeitsbereich"
  },
  {
    "en": "of add-ons. This workspace now has another owner, so this storage counts toward no limit. It still bills you until you cancel it.",
    "de": "an Erweiterungen. Dieser Arbeitsbereich hat jetzt einen anderen Eigentümer; der Speicher zählt daher zu keinem Limit. Er wird Ihnen bis zur Kündigung weiterhin berechnet."
  },
  {
    "en": "used, with",
    "de": "verwendet, davon"
  },
  {
    "en": "from its plan and",
    "de": "aus dem Tarif und"
  },
  {
    "en": "of add-ons",
    "de": "an Erweiterungen"
  },
  {
    "en": "of add-ons. Its usage could not be read.",
    "de": "an Erweiterungen. Die Nutzung konnte nicht abgerufen werden."
  },
  {
    "en": "Billed to you:",
    "de": "Ihnen berechnet:"
  },
  {
    "en": "All add-ons billed monthly, older workspaces included:",
    "de": "Alle monatlich abgerechneten Erweiterungen, einschließlich älterer Arbeitsbereiche:"
  },
  {
    "en": "Add-ons billed monthly:",
    "de": "Monatlich abgerechnete Erweiterungen:"
  },
  {
    "en": "1 storage purchase ({0}) has not completed yet and is not counted in your capacity. See Billing activity below.",
    "de": "1 Speicherkauf ({0}) ist noch nicht abgeschlossen und zählt nicht zu Ihrer Kapazität. Siehe unten „Abrechnungsaktivität“."
  },
  {
    "en": "{0} storage purchases ({1}) have not completed yet and are not counted in your capacity. See Billing activity below.",
    "de": "{0} Speicherkäufe ({1}) sind noch nicht abgeschlossen und zählen nicht zu Ihrer Kapazität. Siehe unten „Abrechnungsaktivität“."
  },
  {
    "en": "No extra storage yet.",
    "de": "Noch kein zusätzlicher Speicher."
  },
  {
    "en": "Billing history",
    "de": "Abrechnungsverlauf"
  },
  {
    "en": "We could not load payment history just now.",
    "de": "Der Zahlungsverlauf konnte gerade nicht geladen werden."
  },
  {
    "en": "Re-checking…",
    "de": "Wird erneut geprüft …"
  },
  {
    "en": "Re-check purchases and billing",
    "de": "Käufe und Abrechnung erneut prüfen"
  },
  {
    "en": "No payments yet",
    "de": "Noch keine Zahlungen"
  },
  {
    "en": "Payment",
    "de": "Zahlung"
  },
  {
    "en": "Amount",
    "de": "Betrag"
  },
  {
    "en": "Resume payment",
    "de": "Zahlung fortsetzen"
  },
  {
    "en": "Re-check",
    "de": "Erneut prüfen"
  },
  {
    "en": "Cancel payment",
    "de": "Zahlung abbrechen"
  },
  {
    "en": "Abandon payment attempt",
    "de": "Zahlungsversuch verwerfen"
  },
  {
    "en": "Billing activity",
    "de": "Abrechnungsaktivität"
  },
  {
    "en": "Purchases you started that have not produced a completed payment. A purchase moves to Payments, and is added to your account, only after the payment provider confirms it.",
    "de": "Begonnene Käufe, für die noch keine abgeschlossene Zahlung vorliegt. Ein Kauf erscheint erst unter „Zahlungen“ und wird Ihrem Konto erst hinzugefügt, nachdem der Zahlungsanbieter ihn bestätigt hat."
  },
  {
    "en": "You approved this at {0}, and it has not been activated yet. It is added when the provider activates it. PROOVRA keeps checking automatically.",
    "de": "Sie haben dies am {0} genehmigt; es wurde noch nicht aktiviert. Die Hinzufügung erfolgt mit der Aktivierung durch den Anbieter. PROOVRA prüft dies automatisch weiter."
  },
  {
    "en": "Activating",
    "de": "Wird aktiviert"
  },
  {
    "en": "Continue at PayPal",
    "de": "Bei PayPal fortfahren"
  },
  {
    "en": "Continue checkout",
    "de": "Kaufabwicklung fortsetzen"
  },
  {
    "en": "Check status",
    "de": "Status prüfen"
  },
  {
    "en": "Abandon {0}",
    "de": "{0} verwerfen"
  },
  {
    "en": "Abandon",
    "de": "Verwerfen"
  },
  {
    "en": "Abandon in PROOVRA",
    "de": "In PROOVRA verwerfen"
  },
  {
    "en": "Keep it",
    "de": "Beibehalten"
  },
  {
    "en": "We will ask your payment provider to stop renewing it.",
    "de": "Wir bitten Ihren Zahlungsanbieter, die Verlängerung zu stoppen."
  },
  {
    "en": "Nothing is charged again.",
    "de": "Es wird nichts erneut berechnet."
  },
  {
    "en": "Your evidence is not deleted. Records, custody history, hashes, signatures and verification packages all stay exactly as they are.",
    "de": "Ihre Beweismittel werden nicht gelöscht. Datensätze, Verwahrungsverlauf, Hashwerte, Signaturen und Verifizierungspakete bleiben unverändert."
  },
  {
    "en": "{0} recurring storage add-on{1} will be cancelled with it, so that extra capacity ends too.",
    "de": "{0} wiederkehrende Speichererweiterungen werden ebenfalls gekündigt; damit endet auch diese zusätzliche Kapazität.",
    "deOne": "{0} wiederkehrende Speichererweiterung wird ebenfalls gekündigt; damit endet auch diese zusätzliche Kapazität."
  },
  {
    "en": "No storage add-on depends on this plan, so no storage is cancelled.",
    "de": "Keine Speichererweiterung hängt von diesem Tarif ab. Daher wird kein Speicher gekündigt."
  },
  {
    "en": "{0} storage add-on{1} you can keep on Free {2} active and keep{3} renewing. Cancel {4} separately if you no longer want the capacity.",
    "de": "{0} Speichererweiterungen, die Sie im kostenlosen Tarif behalten können, bleiben aktiv und verlängern sich weiter. Kündigen Sie diese separat, wenn Sie die Kapazität nicht mehr benötigen.",
    "deOne": "{0} Speichererweiterung, die Sie im kostenlosen Tarif behalten können, bleibt aktiv und verlängert sich weiter. Kündigen Sie diese separat, wenn Sie die Kapazität nicht mehr benötigen."
  },
  {
    "en": "Your account moves to Free. You can subscribe again at any time.",
    "de": "Ihr Konto wechselt zum kostenlosen Tarif. Sie können jederzeit erneut ein Abonnement abschließen."
  },
  {
    "en": "Your plan, what you have used, and what you have paid.",
    "de": "Ihr Tarif, Ihre Nutzung und Ihre Zahlungen."
  },
  {
    "en": "Confirming your payment with your payment provider…",
    "de": "Ihre Zahlung wird beim Zahlungsanbieter bestätigt …"
  },
  {
    "en": "Changes to your agreement go through your account manager.",
    "de": "Änderungen an Ihrer Vereinbarung erfolgen über Ihre zuständige Kontaktperson."
  },
  {
    "en": "Something here not matching what you expected? We can look at it with you.",
    "de": "Entspricht hier etwas nicht Ihren Erwartungen? Wir prüfen es gerne gemeinsam mit Ihnen."
  },
  {
    "en": "Contact your account manager",
    "de": "Zuständige Kontaktperson kontaktieren"
  },
  {
    "en": "Get help",
    "de": "Hilfe erhalten"
  },
  {
    "en": "Closed workspaces you own",
    "de": "Geschlossene Arbeitsbereiche in Ihrem Eigentum"
  },
  {
    "en": "— closed {0}",
    "de": "– geschlossen {0}"
  },
  {
    "en": "You're about to remove",
    "de": "Sie entfernen gleich"
  },
  {
    "en": ") from the workspace.",
    "de": ") aus dem Arbeitsbereich."
  },
  {
    "en": "Checking what they own in this workspace…",
    "de": "Die Eigentümerschaft dieser Person im Arbeitsbereich wird geprüft …"
  },
  {
    "en": "Transfer ownership to",
    "de": "Eigentümerschaft übertragen an"
  },
  {
    "en": "Choose an admin to receive these records…",
    "de": "Administrator für die Übernahme dieser Datensätze auswählen …"
  },
  {
    "en": "Only ADMIN-or-OWNER members are eligible. Ownership transfer happens atomically with the removal — no record will be orphaned.",
    "de": "Nur Mitglieder mit der Rolle ADMIN oder OWNER kommen infrage. Die Eigentumsübertragung erfolgt zusammen mit der Entfernung in einer atomaren Transaktion; kein Datensatz bleibt ohne Eigentümer."
  },
  {
    "en": "Removal blocked — no eligible transfer target.",
    "de": "Entfernung blockiert – kein zulässiges Übertragungsziel vorhanden."
  },
  {
    "en": "This member owns active records but the workspace has no other ADMIN or OWNER to receive them. Promote another member to ADMIN first, then re-open this dialog.",
    "de": "Dieses Mitglied besitzt aktive Datensätze, aber es gibt keinen weiteren ADMIN oder OWNER, der sie übernehmen kann. Ernennen Sie zuerst ein anderes Mitglied zum ADMIN und öffnen Sie diesen Dialog erneut."
  },
  {
    "en": "This member doesn't own any active evidence or cases in this workspace. Removing them won't transfer any ownership.",
    "de": "Dieses Mitglied besitzt keine aktiven Beweismittel oder Fälle in diesem Arbeitsbereich. Durch die Entfernung wird keine Eigentümerschaft übertragen."
  },
  {
    "en": "Keep the reviewer shares and external review invitations they created working, by transferring them to the workspace owner. Otherwise they stop working when this member is removed.",
    "de": "Übertragen Sie die von dieser Person erstellten Prüferfreigaben und externen Prüfungseinladungen auf den Eigentümer des Arbeitsbereichs, damit sie weiter funktionieren. Andernfalls funktionieren sie nach der Entfernung des Mitglieds nicht mehr."
  },
  {
    "en": "Ownership offers",
    "de": "Angebote zur Eigentumsübernahme"
  },
  {
    "en": "You have been offered ownership of",
    "de": "Ihnen wurde die Eigentümerschaft angeboten für"
  },
  {
    "en": "(open until {0})",
    "de": "(offen bis {0})"
  },
  {
    "en": ". Accepting makes you its owner and billing owner, including any obligations it carries.",
    "de": ". Mit der Annahme werden Sie Eigentümer und Abrechnungseigentümer einschließlich aller damit verbundenen Verpflichtungen."
  },
  {
    "en": "Accept ownership",
    "de": "Eigentümerschaft annehmen"
  },
  {
    "en": "Decline",
    "de": "Ablehnen"
  },
  {
    "en": "External collaborators",
    "de": "Externe Mitwirkende"
  },
  {
    "en": "Loading external collaborators…",
    "de": "Externe Mitwirkende werden geladen …"
  },
  {
    "en": "First granted",
    "de": "Erstmals gewährt"
  },
  {
    "en": "1 case",
    "de": "1 Fall"
  },
  {
    "en": "Case-scoped",
    "de": "Auf Fälle beschränkt"
  },
  {
    "en": "Hide cases",
    "de": "Fälle ausblenden"
  },
  {
    "en": "Cases {0} can access",
    "de": "Fälle mit Zugriff für {0}"
  },
  {
    "en": "granted",
    "de": "gewährt"
  },
  {
    "en": "People who are not workspace members but hold access to individual cases in this workspace. Revoking removes their access to that case only; workspace members are managed from Members.",
    "de": "Personen, die keine Mitglieder des Arbeitsbereichs sind, aber Zugriff auf einzelne Fälle haben. Ein Widerruf entfernt nur ihren Zugriff auf den betreffenden Fall. Mitglieder des Arbeitsbereichs werden unter „Mitglieder“ verwaltet."
  },
  {
    "en": "{0} can perform this action",
    "de": "{0} darf diese Aktion ausführen"
  },
  {
    "en": "{0} cannot perform this action",
    "de": "{0} darf diese Aktion nicht ausführen"
  },
  {
    "en": "Who can do what",
    "de": "Wer darf was?"
  },
  {
    "en": "Your role here is",
    "de": "Ihre Rolle hier ist"
  },
  {
    "en": "Hide details ▴",
    "de": "Details ausblenden ▴"
  },
  {
    "en": "Details ▾",
    "de": "Details ▾"
  },
  {
    "en": "Custom roles are not supported on the current plan. Workspace capabilities are defined and enforced by the API",
    "de": "Benutzerdefinierte Rollen werden im aktuellen Tarif nicht unterstützt. Die API definiert die Befugnisse des Arbeitsbereichs und setzt sie durch"
  },
  {
    "en": "(catalog {0})",
    "de": "(Katalog {0})"
  },
  {
    "en": "Closed workspace",
    "de": "Geschlossener Arbeitsbereich"
  },
  {
    "en": "Archives access to this workspace after a",
    "de": "Archiviert den Zugriff auf diesen Arbeitsbereich nach einer Widerrufsfrist von"
  },
  {
    "en": "-day cancellation window.",
    "de": " Tagen."
  },
  {
    "en": "{0} other member{1} will lose access.",
    "de": "{0} weitere Mitglieder verlieren den Zugriff.",
    "deOne": "{0} weiteres Mitglied verliert den Zugriff."
  },
  {
    "en": "Evidence is never deleted by workspace closure — it stays governed by retention and legal-hold rules.",
    "de": "Durch die Schließung eines Arbeitsbereichs werden niemals Beweismittel gelöscht. Für sie gelten weiterhin Aufbewahrungsregeln und rechtliche Aufbewahrungssperren."
  },
  {
    "en": "— closes after {0} unless cancelled.",
    "de": "– schließt nach {0}, sofern nicht widerrufen."
  },
  {
    "en": "Request closure",
    "de": "Schließung beantragen"
  },
  {
    "en": "Keep this workspace",
    "de": "Diesen Arbeitsbereich behalten"
  },
  {
    "en": "Reopen this workspace",
    "de": "Diesen Arbeitsbereich erneut öffnen"
  },
  {
    "en": "Restores your owner access so you can work in it again. Other members, API credentials and webhooks are NOT restored — re-invite people and re-issue credentials deliberately.",
    "de": "Stellt Ihren Eigentümerzugriff wieder her, damit Sie erneut damit arbeiten können. Andere Mitglieder, API-Zugangsdaten und Webhooks werden NICHT wiederhergestellt. Laden Sie Personen bewusst erneut ein und stellen Sie Zugangsdaten neu aus."
  },
  {
    "en": "Reopen workspace",
    "de": "Arbeitsbereich erneut öffnen"
  },
  {
    "en": "Reopening…",
    "de": "Wird erneut geöffnet …"
  },
  {
    "en": "Confirm reopening this workspace.",
    "de": "Bestätigen Sie die erneute Öffnung dieses Arbeitsbereichs."
  },
  {
    "en": "Confirm closing this workspace.",
    "de": "Bestätigen Sie die Schließung dieses Arbeitsbereichs."
  },
  {
    "en": "Loading members…",
    "de": "Mitglieder werden geladen …"
  },
  {
    "en": "Invite person",
    "de": "Person einladen"
  },
  {
    "en": "Person",
    "de": "Person"
  },
  {
    "en": "Joined",
    "de": "Beigetreten"
  },
  {
    "en": "Hand this workspace to another active member. They become the owner and the billing owner; you stay a member. Evidence, cases and audit history are unaffected.",
    "de": "Übertragen Sie diesen Arbeitsbereich auf ein anderes aktives Mitglied. Diese Person übernimmt Eigentümerschaft und Abrechnung; Sie bleiben Mitglied. Beweismittel, Fälle und Prüfverlauf bleiben unberührt."
  },
  {
    "en": "). Nothing changes until they accept.",
    "de": "). Bis zur Annahme ändert sich nichts."
  },
  {
    "en": "Withdraw offer",
    "de": "Angebot zurückziehen"
  },
  {
    "en": "Loading the members who can take ownership…",
    "de": "Mitglieder, die die Eigentümerschaft übernehmen können, werden geladen …"
  },
  {
    "en": "Find a member",
    "de": "Mitglied suchen"
  },
  {
    "en": "New owner",
    "de": "Neuer Eigentümer"
  },
  {
    "en": "Transfer ownership…",
    "de": "Eigentümerschaft übertragen …"
  },
  {
    "en": "Transfer",
    "de": "Übertragen"
  },
  {
    "en": "? They gain owner-only controls, including closing this workspace, and billing ownership moves with them. You can only get it back if they transfer it to you.",
    "de": "? Die Person erhält ausschließlich dem Eigentümer vorbehaltene Befugnisse, einschließlich der Schließung des Arbeitsbereichs, und übernimmt die Abrechnung. Sie können die Eigentümerschaft nur zurückerhalten, wenn diese Person sie Ihnen überträgt."
  },
  {
    "en": "Confirm transfer",
    "de": "Übertragung bestätigen"
  },
  {
    "en": "Keep ownership",
    "de": "Eigentümerschaft behalten"
  },
  {
    "en": "Confirm transferring this workspace.",
    "de": "Bestätigen Sie die Übertragung dieses Arbeitsbereichs."
  },
  {
    "en": "Transferring ownership…",
    "de": "Eigentümerschaft wird übertragen …"
  },
  {
    "en": "Back to Members & Access",
    "de": "Zurück zu Mitglieder und Zugriff"
  },
  {
    "en": "Loading members, invitations and workspace cases…",
    "de": "Mitglieder, Einladungen und Fälle des Arbeitsbereichs werden geladen …"
  },
  {
    "en": "Loading members",
    "de": "Mitglieder werden geladen"
  },
  {
    "en": "Couldn't load this workspace",
    "de": "Dieser Arbeitsbereich konnte nicht geladen werden"
  },
  {
    "en": "Back to workspaces",
    "de": "Zurück zu den Arbeitsbereichen"
  },
  {
    "en": "Who can access",
    "de": "Zugriff auf"
  },
  {
    "en": "— members, invitations, roles and access governance.",
    "de": "– Mitglieder, Einladungen, Rollen und Zugriffsverwaltung."
  },
  {
    "en": "Your role: {0}",
    "de": "Ihre Rolle: {0}"
  },
  {
    "en": "Role permissions",
    "de": "Rollenberechtigungen"
  },
  {
    "en": "Active members",
    "de": "Aktive Mitglieder"
  },
  {
    "en": "{0} not yet in a Collaboration Team",
    "de": "{0} noch nicht in einem Zusammenarbeitsteam"
  },
  {
    "en": "With access to this workspace",
    "de": "Mit Zugriff auf diesen Arbeitsbereich"
  },
  {
    "en": "Pending invitations",
    "de": "Ausstehende Einladungen"
  },
  {
    "en": "Count unavailable right now",
    "de": "Anzahl derzeit nicht verfügbar"
  },
  {
    "en": "Sent, not yet accepted",
    "de": "Gesendet, noch nicht angenommen"
  },
  {
    "en": "Not resolved, closed or archived ·",
    "de": "Nicht erledigt, geschlossen oder archiviert ·"
  },
  {
    "en": "View cases",
    "de": "Fälle ansehen"
  },
  {
    "en": "Every seat is in use.",
    "de": "Alle Plätze sind belegt."
  },
  {
    "en": "You can still send invitations, but an invited person can join only once a seat frees up or the contract adds seats.",
    "de": "Sie können weiterhin Einladungen senden. Eingeladene Personen können jedoch erst beitreten, wenn ein Platz frei wird oder der Vertrag weitere Plätze vorsieht."
  },
  {
    "en": "Review plan and seats",
    "de": "Tarif und Plätze prüfen"
  },
  {
    "en": "Your role cannot list this workspace's invitations.",
    "de": "Ihre Rolle darf die Einladungen dieses Arbeitsbereichs nicht auflisten."
  },
  {
    "en": "Pending invitations could not be loaded.",
    "de": "Ausstehende Einladungen konnten nicht geladen werden."
  },
  {
    "en": "No invitations outstanding — everyone invited has either joined or had their invitation withdrawn. New invitations are delivered by email.",
    "de": "Keine offenen Einladungen. Alle eingeladenen Personen sind entweder beigetreten oder ihre Einladung wurde zurückgezogen. Neue Einladungen werden per E-Mail zugestellt."
  },
  {
    "en": "Invited",
    "de": "Eingeladen"
  },
  {
    "en": "Resent {0}",
    "de": "Erneut gesendet {0}"
  },
  {
    "en": "— resend to renew",
    "de": "– zum Erneuern erneut senden"
  },
  {
    "en": "Resend invitation to {0}",
    "de": "Einladung an {0} erneut senden"
  },
  {
    "en": "Sends a new link by email. The link sent earlier stops working.",
    "de": "Sendet einen neuen Link per E-Mail. Der vorherige Link funktioniert danach nicht mehr."
  },
  {
    "en": "Recent activity could not be loaded.",
    "de": "Letzte Aktivitäten konnten nicht geladen werden."
  },
  {
    "en": "Invite people",
    "de": "Personen einladen"
  },
  {
    "en": "Send someone an invitation to join this workspace. They are delivered",
    "de": "Laden Sie eine Person ein, diesem Arbeitsbereich beizutreten. Die Zustellung erfolgt"
  },
  {
    "en": "by email",
    "de": "per E-Mail"
  },
  {
    "en": ", and the recipient joins by following the link in that message.",
    "de": "; der Empfänger tritt über den Link in dieser Nachricht bei."
  },
  {
    "en": "Workspace overview",
    "de": "Arbeitsbereichsübersicht"
  },
  {
    "en": "Save name",
    "de": "Namen speichern"
  },
  {
    "en": "This workspace's name includes an email address, and members and invited people see it. Give it a name instead.",
    "de": "Der Name dieses Arbeitsbereichs enthält eine E-Mail-Adresse und ist für Mitglieder und eingeladene Personen sichtbar. Vergeben Sie stattdessen einen Namen."
  },
  {
    "en": "Rename workspace",
    "de": "Arbeitsbereich umbenennen"
  },
  {
    "en": "Name",
    "de": "Name"
  },
  {
    "en": "Managed by the workspace owner",
    "de": "Vom Eigentümer des Arbeitsbereichs verwaltet"
  },
  {
    "en": "Organise members",
    "de": "Mitglieder organisieren"
  },
  {
    "en": "How access works here",
    "de": "So funktioniert der Zugriff hier"
  },
  {
    "en": "Invite a person to this workspace",
    "de": "Person in diesen Arbeitsbereich einladen"
  },
  {
    "en": "Send invitation",
    "de": "Einladung senden"
  },
  {
    "en": "Workspace role",
    "de": "Rolle im Arbeitsbereich"
  },
  {
    "en": "Access across this whole workspace. Roles inside a Collaboration Team are separate. Ownership is not granted by invitation — it moves by transfer.",
    "de": "Zugriff im gesamten Arbeitsbereich. Rollen innerhalb eines Zusammenarbeitsteams sind davon getrennt. Eigentümerschaft wird nicht durch Einladungen gewährt, sondern durch Übertragung."
  },
  {
    "en": "Add to a review team now",
    "de": "Jetzt zu einem Prüfungsteam hinzufügen"
  },
  {
    "en": "What each role can do",
    "de": "Befugnisse der einzelnen Rollen"
  },
  {
    "en": "Review escalation",
    "de": "Prüfeskalation"
  },
  {
    "en": "Escalation",
    "de": "Eskalation"
  },
  {
    "en": "This condition follows the review escalation. While the escalation is active it cannot be resolved or suppressed here: resolve or suppress the escalation in Monitoring, and this condition closes with it.",
    "de": "Dieser Zustand folgt der Prüfeskalation. Solange sie aktiv ist, kann der Zustand hier weder erledigt noch unterdrückt werden. Erledigen oder unterdrücken Sie die Eskalation in „Überwachung“; der Zustand wird dann ebenfalls geschlossen."
  },
  {
    "en": "This condition follows the review escalation, which is closed; the condition closes with it.",
    "de": "Dieser Zustand folgt der bereits geschlossenen Prüfeskalation und wird ebenfalls geschlossen."
  },
  {
    "en": "Neither record decides the review or approves evidence.",
    "de": "Keiner der beiden Einträge entscheidet über die Prüfung oder genehmigt Beweismittel."
  },
  {
    "en": "Counted from {0}{1}",
    "de": "Gezählt aus {0}{1}"
  },
  {
    "en": "Workspace records",
    "de": "Datensätze des Arbeitsbereichs"
  },
  {
    "en": "· selected period",
    "de": "· ausgewählter Zeitraum"
  },
  {
    "en": "Data source unavailable — value omitted rather than estimated.",
    "de": "Datenquelle nicht verfügbar – der Wert wird ausgelassen statt geschätzt."
  },
  {
    "en": "Operations Center · Analytics",
    "de": "Operations Center · Analysen"
  },
  {
    "en": "Operational analytics",
    "de": "Betriebliche Analysen"
  },
  {
    "en": "Analytics temporarily unavailable",
    "de": "Analysen vorübergehend nicht verfügbar"
  },
  {
    "en": "The API clamps any window to {0}–{1} days.",
    "de": "Die API begrenzt jeden Zeitraum auf {0}–{1} Tage."
  },
  {
    "en": "day range",
    "de": "Tageszeitraum"
  },
  {
    "en": "How to read this page.",
    "de": "Hinweise zum Lesen dieser Seite."
  },
  {
    "en": "Operations overview",
    "de": "Betriebsübersicht"
  },
  {
    "en": "Workspace pulse: evidence flow, open cases, reviewer headcount.",
    "de": "Arbeitsbereich auf einen Blick: Beweismittelfluss, offene Fälle und Anzahl der Prüfenden."
  },
  {
    "en": "Review queue depth, assignment fill rate, escalation rhythm.",
    "de": "Tiefe der Prüfwarteschlange, Besetzungsquote und Eskalationsverlauf."
  },
  {
    "en": "Governance posture",
    "de": "Governance-Status"
  },
  {
    "en": "Legal-hold state and lifecycle. No legal conclusions — just counts.",
    "de": "Stand und Verlauf rechtlicher Aufbewahrungssperren. Keine rechtlichen Schlussfolgerungen, ausschließlich Anzahlen."
  },
  {
    "en": "Automation health",
    "de": "Zustand der Automatisierung"
  },
  {
    "en": "Artifact readiness",
    "de": "Bereitschaft der Ausgabedateien"
  },
  {
    "en": "Reports + verification packages generated in window.",
    "de": "Im Zeitraum erstellte Berichte und Verifizierungspakete."
  },
  {
    "en": "· Hover \"Workspace records\" on a tile to see exactly what it counts.",
    "de": "· Bewegen Sie den Mauszeiger über „Datensätze des Arbeitsbereichs“ auf einer Kachel, um die genaue Zählgrundlage zu sehen."
  },
  {
    "en": "Only to destinations this workspace registered.",
    "de": "Nur an Ziele, die dieser Arbeitsbereich registriert hat."
  },
  {
    "en": "Operations Center · Automation",
    "de": "Operations Center · Automatisierung"
  },
  {
    "en": "Automation rules",
    "de": "Automatisierungsregeln"
  },
  {
    "en": "Automation temporarily unavailable",
    "de": "Automatisierung vorübergehend nicht verfügbar"
  },
  {
    "en": "enabled",
    "de": "aktiviert"
  },
  {
    "en": "Automation is running.",
    "de": "Die Automatisierung läuft."
  },
  {
    "en": "Enabled rules execute when matching trigger events fire from internal services. Rules are always created disabled by default; flip the enable switch only after reviewing the action config. The webhook action sends only to destinations registered below.",
    "de": "Aktivierte Regeln werden ausgeführt, wenn interne Dienste passende Auslöseereignisse senden. Neue Regeln sind standardmäßig deaktiviert. Aktivieren Sie sie erst nach Prüfung der Aktionskonfiguration. Die Webhook-Aktion sendet nur an die unten registrierten Ziele."
  },
  {
    "en": "Rules",
    "de": "Regeln"
  },
  {
    "en": "View-only access — changing a rule needs the AUTOMATION_MANAGE capability, held by a workspace owner or admin,. Both are required.",
    "de": "Nur Lesezugriff. Regeländerungen erfordern die Befugnis AUTOMATION_MANAGE, die ein Eigentümer oder Administrator des Arbeitsbereichs besitzt. Beide Voraussetzungen müssen erfüllt sein."
  },
  {
    "en": "Requires the AUTOMATION_MANAGE capability (a workspace owner or admin).",
    "de": "Erfordert die Befugnis AUTOMATION_MANAGE (Eigentümer oder Administrator des Arbeitsbereichs)."
  },
  {
    "en": "New rule",
    "de": "Neue Regel"
  },
  {
    "en": "No automation rules configured yet.",
    "de": "Noch keine Automatisierungsregeln eingerichtet."
  },
  {
    "en": "Allowed triggers:",
    "de": "Zulässige Auslöser:"
  },
  {
    "en": ". Allowed actions:",
    "de": ". Zulässige Aktionen:"
  },
  {
    "en": "Create the first rule",
    "de": "Erste Regel erstellen"
  },
  {
    "en": "Trigger",
    "de": "Auslöser"
  },
  {
    "en": "Action",
    "de": "Aktion"
  },
  {
    "en": "Edit automation rule {0}",
    "de": "Automatisierungsregel {0} bearbeiten"
  },
  {
    "en": "Recent runs",
    "de": "Letzte Ausführungen"
  },
  {
    "en": "The rules above are unaffected.",
    "de": "Die oben aufgeführten Regeln bleiben unberührt."
  },
  {
    "en": "No automation runs recorded yet.",
    "de": "Noch keine Automatisierungsausführungen erfasst."
  },
  {
    "en": "Runs appear here after an enabled rule fires.",
    "de": "Ausführungen erscheinen hier, sobald eine aktivierte Regel ausgelöst wurde."
  },
  {
    "en": "When",
    "de": "Zeitpunkt"
  },
  {
    "en": "What rules can respond to and do",
    "de": "Worauf Regeln reagieren und was sie ausführen können"
  },
  {
    "en": "The platform defines these. New triggers and actions arrive with product releases.",
    "de": "Die Plattform legt dies fest. Neue Auslöser und Aktionen werden mit Produktversionen bereitgestellt."
  },
  {
    "en": "Triggers",
    "de": "Auslöser"
  },
  {
    "en": "Analyze multiple evidence items",
    "de": "Mehrere Beweismittel analysieren"
  },
  {
    "en": "+ New Batch Job",
    "de": "+ Neuer Stapelauftrag"
  },
  {
    "en": "Batch Name",
    "de": "Stapelname"
  },
  {
    "en": "e.g., Q1 2026 Review",
    "de": "z. B. Prüfung Q1 2026"
  },
  {
    "en": "Add notes about this batch",
    "de": "Notizen zu diesem Stapel hinzufügen"
  },
  {
    "en": "Evidence IDs (one per line)",
    "de": "Beweismittel-IDs (eine je Zeile)"
  },
  {
    "en": "e.g. abc-123 def-456 ghi-789",
    "de": "z. B. abc-123 def-456 ghi-789"
  },
  {
    "en": "Create & Start Batch",
    "de": "Stapel erstellen und starten"
  },
  {
    "en": "Batch analysis is not included",
    "de": "Die Stapelanalyse ist nicht enthalten"
  },
  {
    "en": "Batch jobs could not be loaded",
    "de": "Stapelaufträge konnten nicht geladen werden"
  },
  {
    "en": "No Batch Jobs",
    "de": "Keine Stapelaufträge"
  },
  {
    "en": "Create Batch Job",
    "de": "Stapelauftrag erstellen"
  },
  {
    "en": "Showing your",
    "de": "Angezeigt werden Ihre"
  },
  {
    "en": "most recent jobs.",
    "de": "neuesten Aufträge."
  },
  {
    "en": "Progress",
    "de": "Fortschritt"
  },
  {
    "en": "Processed",
    "de": "Verarbeitet"
  },
  {
    "en": "Loading summary…",
    "de": "Zusammenfassung wird geladen …"
  },
  {
    "en": "The summary could not be loaded. Try again.",
    "de": "Die Zusammenfassung konnte nicht geladen werden. Versuchen Sie es erneut."
  },
  {
    "en": "This run recorded no metadata breakdown.",
    "de": "Diese Ausführung enthält keine Metadatenaufschlüsselung."
  },
  {
    "en": "View summary",
    "de": "Zusammenfassung ansehen"
  },
  {
    "en": "Export CSV",
    "de": "CSV exportieren"
  },
  {
    "en": "used ·",
    "de": "verwendet ·"
  },
  {
    "en": "remaining",
    "de": "verbleibend"
  },
  {
    "en": "% used",
    "de": "% verwendet"
  },
  {
    "en": "Monitor this workspace's usage and",
    "de": "Überwachen Sie die Nutzung dieses Arbeitsbereichs und"
  },
  {
    "en": "Quotas & usage is not included",
    "de": "Kontingente und Nutzung sind nicht enthalten"
  },
  {
    "en": "Quotas & usage is not available to your role",
    "de": "Kontingente und Nutzung sind für Ihre Rolle nicht verfügbar"
  },
  {
    "en": "Usage could not be loaded",
    "de": "Nutzungsdaten konnten nicht geladen werden"
  },
  {
    "en": "Limits could not be loaded",
    "de": "Grenzwerte konnten nicht geladen werden"
  },
  {
    "en": "Usage activity could not be loaded",
    "de": "Nutzungsaktivität konnte nicht geladen werden"
  },
  {
    "en": "Current Quotas",
    "de": "Aktuelle Kontingente"
  },
  {
    "en": "Team members follow your plan or contract. The other figures are indicative: Billing shows what your plan includes.",
    "de": "Für Teammitglieder gelten Ihr Tarif oder Ihr Vertrag. Die übrigen Werte dienen der Orientierung. „Abrechnung“ zeigt den Umfang Ihres Tarifs."
  },
  {
    "en": "Quotas reset on",
    "de": "Kontingente werden zurückgesetzt am"
  },
  {
    "en": "Illustrative cost estimate",
    "de": "Beispielhafte Kostenschätzung"
  },
  {
    "en": "An illustrative estimate at a fixed list rate. It is not a charge: nothing is billed per analysis.",
    "de": "Beispielhafte Schätzung zu einem festen Listenpreis. Dies ist keine Berechnung: Pro Analyse wird nichts abgerechnet."
  },
  {
    "en": "Estimated total (list rate)",
    "de": "Geschätzter Gesamtbetrag (Listenpreis)"
  },
  {
    "en": "Estimated this month (list rate)",
    "de": "Geschätzt für diesen Monat (Listenpreis)"
  },
  {
    "en": "Active Services",
    "de": "Aktive Dienste"
  },
  {
    "en": "Active API Keys",
    "de": "Aktive API-Schlüssel"
  },
  {
    "en": "Your Active Batch Jobs",
    "de": "Ihre aktiven Stapelaufträge"
  },
  {
    "en": "Evidence Types Analyzed",
    "de": "Analysierte Beweismittelarten"
  },
  {
    "en": "Mark abandoned",
    "de": "Als aufgegeben markieren"
  },
  {
    "en": "Request review",
    "de": "Prüfung anfordern"
  },
  {
    "en": "Reliability operations",
    "de": "Zuverlässigkeitsbetrieb"
  },
  {
    "en": "Switch to a workspace to view reliability data.",
    "de": "Wechseln Sie zu einem Arbeitsbereich, um Zuverlässigkeitsdaten anzusehen."
  },
  {
    "en": "Thresholds and per-status counts are unavailable; the upload sessions below were read separately and are unaffected.",
    "de": "Schwellenwerte und Anzahlen je Status sind nicht verfügbar. Die unten aufgeführten Upload-Sitzungen wurden separat abgerufen und bleiben unberührt."
  },
  {
    "en": "Headlines",
    "de": "Übersichtswerte"
  },
  {
    "en": "Stalled threshold:",
    "de": "Schwellenwert für stockende Vorgänge:"
  },
  {
    "en": "minutes · Abandoned threshold:",
    "de": "Minuten · Schwellenwert für aufgegebene Vorgänge:"
  },
  {
    "en": "hours · Max upload size:",
    "de": "Stunden · Maximale Upload-Größe:"
  },
  {
    "en": "Upload sessions",
    "de": "Upload-Sitzungen"
  },
  {
    "en": "No upload sessions are in",
    "de": "Keine Upload-Sitzungen mit dem Status"
  },
  {
    "en": "Sessions do exist in other states:",
    "de": "Es gibt Sitzungen in anderen Zuständen:"
  },
  {
    "en": "No upload session is in any state in this workspace, so every status here is empty.",
    "de": "In diesem Arbeitsbereich gibt es keinerlei Upload-Sitzungen. Daher ist jeder Status hier leer."
  },
  {
    "en": "· multipart {0}/{1}",
    "de": "· mehrteilig {0}/{1}"
  },
  {
    "en": "· retries {0}",
    "de": "· Wiederholungen {0}"
  },
  {
    "en": "last activity",
    "de": "letzte Aktivität"
  },
  {
    "en": "Queue policies",
    "de": "Warteschlangenrichtlinien"
  },
  {
    "en": "Not read — the reliability summary, which carries these policies, could not be loaded.",
    "de": "Nicht abgerufen: Die Zuverlässigkeitsübersicht, die diese Richtlinien enthält, konnte nicht geladen werden."
  },
  {
    "en": "attempts ·",
    "de": "Versuche ·"
  },
  {
    "en": "backoff from",
    "de": "Wartezeit ab"
  },
  {
    "en": "signed link",
    "de": "signierter Link"
  },
  {
    "en": "Not yet",
    "de": "Noch nicht"
  },
  {
    "en": "Evidence delivery history",
    "de": "Verlauf der Beweismittelübermittlung"
  },
  {
    "en": "Every evidence package this workspace handed to an outside recipient, and whether they actually opened and verified it. Sending is recorded separately from opening — a package that was sent but never opened never reads as delivered.",
    "de": "Alle Beweismittelpakete, die dieser Arbeitsbereich an externe Empfänger übergeben hat, und ob sie tatsächlich geöffnet und verifiziert wurden. Versand und Öffnung werden getrennt erfasst. Ein versandtes, aber nie geöffnetes Paket wird niemals als zugestellt angezeigt."
  },
  {
    "en": "Reading delivery history…",
    "de": "Übermittlungsverlauf wird abgerufen …"
  },
  {
    "en": "That didn't load",
    "de": "Das konnte nicht geladen werden"
  },
  {
    "en": "No packages have been delivered yet",
    "de": "Noch keine Pakete zugestellt"
  },
  {
    "en": "Show older",
    "de": "Ältere anzeigen"
  },
  {
    "en": "Cancel retry",
    "de": "Wiederholungsversuch abbrechen"
  },
  {
    "en": "API keys authenticate machine-to-machine access to the workspace. Webhook endpoints receive event notifications. Keys and signing secrets are shown exactly once at creation — capture them then and store them in your own credential vault.",
    "de": "API-Schlüssel authentifizieren den maschinellen Zugriff auf den Arbeitsbereich. Webhook-Endpunkte empfangen Ereignisbenachrichtigungen. Schlüssel und Signaturgeheimnisse werden bei ihrer Erstellung genau einmal angezeigt. Übernehmen Sie sie dann in Ihren eigenen Zugangsdaten-Tresor."
  },
  {
    "en": "Switch to a workspace to manage integrations.",
    "de": "Wechseln Sie zu einem Arbeitsbereich, um Integrationen zu verwalten."
  },
  {
    "en": "Opens the full workspace activity timeline filtered to integration events.",
    "de": "Öffnet den vollständigen Aktivitätsverlauf des Arbeitsbereichs, gefiltert nach Integrationsereignissen."
  },
  {
    "en": "View all integration activity",
    "de": "Alle Integrationsaktivitäten ansehen"
  },
  {
    "en": "API keys",
    "de": "API-Schlüssel"
  },
  {
    "en": "New API key",
    "de": "Neuer API-Schlüssel"
  },
  {
    "en": "No API keys yet. Create your first key to integrate with the Proovra API.",
    "de": "Noch keine API-Schlüssel. Erstellen Sie Ihren ersten Schlüssel zur Anbindung an die PROOVRA-API."
  },
  {
    "en": "Webhook endpoints",
    "de": "Webhook-Endpunkte"
  },
  {
    "en": "New webhook",
    "de": "Neuer Webhook"
  },
  {
    "en": "No webhook endpoints yet. Receive event notifications when evidence is captured, finalized, or requested.",
    "de": "Noch keine Webhook-Endpunkte. Empfangen Sie Benachrichtigungen, wenn Beweismittel erfasst, finalisiert oder angefordert werden."
  },
  {
    "en": "{0} event type{1}",
    "de": "{0} Ereignistypen",
    "deOne": "{0} Ereignistyp"
  },
  {
    "en": "· failures:",
    "de": "· Fehler:"
  },
  {
    "en": "· last success {0}",
    "de": "· letzter Erfolg {0}"
  },
  {
    "en": "Previous secret",
    "de": "Vorheriges Geheimnis"
  },
  {
    "en": "still signing until",
    "de": "signiert noch bis"
  },
  {
    "en": "Hide deliveries",
    "de": "Zustellungen ausblenden"
  },
  {
    "en": "Deliveries",
    "de": "Zustellungen"
  },
  {
    "en": "Send test",
    "de": "Test senden"
  },
  {
    "en": "Rotate secret",
    "de": "Geheimnis rotieren"
  },
  {
    "en": "Disable",
    "de": "Deaktivieren"
  },
  {
    "en": "Enable",
    "de": "Aktivieren"
  },
  {
    "en": "Health",
    "de": "Funktionszustand"
  },
  {
    "en": "No activity in this workspace yet.",
    "de": "Noch keine Aktivität in diesem Arbeitsbereich."
  },
  {
    "en": "Could not load the latest snapshot. Retrying in the background.",
    "de": "Der neueste Stand konnte nicht geladen werden. Ein erneuter Versuch läuft im Hintergrund."
  },
  {
    "en": "Could not refresh the snapshot just now. Last good values shown — retrying in the background.",
    "de": "Der Stand konnte gerade nicht aktualisiert werden. Die letzten erfolgreich abgerufenen Werte werden angezeigt; im Hintergrund wird erneut versucht."
  },
  {
    "en": "How to verify webhooks",
    "de": "Webhooks verifizieren"
  },
  {
    "en": "Each outbound webhook delivery includes these headers:",
    "de": "Jede ausgehende Webhook-Zustellung enthält diese Header:"
  },
  {
    "en": "X-Proovra-Event",
    "de": "X-Proovra-Event"
  },
  {
    "en": "— event type",
    "de": "– Ereignistyp"
  },
  {
    "en": "X-Proovra-Event-Id",
    "de": "X-Proovra-Event-Id"
  },
  {
    "en": "— unique delivery id",
    "de": "– eindeutige Zustellungs-ID"
  },
  {
    "en": "X-Proovra-Timestamp",
    "de": "X-Proovra-Timestamp"
  },
  {
    "en": "— unix milliseconds",
    "de": "– Unix-Zeit in Millisekunden"
  },
  {
    "en": "X-Proovra-Signature",
    "de": "X-Proovra-Signature"
  },
  {
    "en": "in steady state, or",
    "de": "im Normalbetrieb oder"
  },
  {
    "en": "during a rotation grace window.",
    "de": "während der Übergangsfrist einer Rotation."
  },
  {
    "en": "Verifier (Node.js)",
    "de": "Verifizierer (Node.js)"
  },
  {
    "en": "const entries = signature_header.split(\",\")",
    "de": "const entries = signature_header.split(\",\")"
  },
  {
    "en": ", compute the expected",
    "de": ", berechnen Sie den erwarteten Wert"
  },
  {
    "en": "for your stored raw secret, and accept the request if",
    "de": "für Ihr gespeichertes unverarbeitetes Geheimnis und akzeptieren Sie die Anfrage, wenn"
  },
  {
    "en": "entries.some(...)",
    "de": "entries.some(...)"
  },
  {
    "en": "matches in constant time. Below is a minimal reference implementation using",
    "de": "in konstanter Zeit eine Übereinstimmung feststellt. Unten steht eine minimale Referenzimplementierung mit"
  },
  {
    "en": "crypto.timingSafeEqual",
    "de": "crypto.timingSafeEqual"
  },
  {
    "en": "— it keeps working through a rotation grace window without any code changes because it iterates over every entry.",
    "de": "– sie funktioniert auch während der Übergangsfrist einer Rotation, weil sie jeden Eintrag prüft; Codeänderungen sind dafür nicht erforderlich."
  },
  {
    "en": "Idempotency",
    "de": "Idempotenz"
  },
  {
    "en": "The same event MAY be delivered more than once after a transient failure. Use",
    "de": "Dasselbe Ereignis KANN nach einem vorübergehenden Fehler mehrfach zugestellt werden. Verwenden Sie"
  },
  {
    "en": "as an idempotency key — if you have already processed an event id, ack with 2xx and discard the duplicate. Never trust a duplicate event id twice.",
    "de": "als Idempotenzschlüssel. Haben Sie eine Ereignis-ID bereits verarbeitet, bestätigen Sie mit 2xx und verwerfen Sie das Duplikat. Vertrauen Sie einer doppelten Ereignis-ID niemals zweimal."
  },
  {
    "en": "Timestamp tolerance",
    "de": "Zeitstempeltoleranz"
  },
  {
    "en": "Reject deliveries whose",
    "de": "Lehnen Sie Zustellungen ab, wenn ihr"
  },
  {
    "en": "is older than 5 minutes (or from the future by more than 1 minute) to prevent replay. The reference verifier above already enforces a 5-minute window in both directions.",
    "de": "mehr als 5 Minuten zurückliegt oder mehr als 1 Minute in der Zukunft liegt, um Wiederholungsangriffe zu verhindern. Der obige Referenzverifizierer setzt bereits ein Zeitfenster von 5 Minuten in beide Richtungen durch."
  },
  {
    "en": "Retry behavior",
    "de": "Wiederholungsverhalten"
  },
  {
    "en": "A 5xx response, a 408 or 429, or a network error marks the attempt as failed and schedules an exponential backoff retry. Any other 4xx response is final: the delivery fails at once and is not retried, because a wrong URL or a refused request does not correct itself. Fix the endpoint, then use",
    "de": "Eine 5xx-Antwort, 408 oder 429 oder ein Netzwerkfehler markiert den Versuch als fehlgeschlagen und plant eine Wiederholung mit exponentieller Wartezeit. Andere 4xx-Antworten sind endgültig: Die Zustellung schlägt sofort fehl und wird nicht wiederholt, weil sich eine falsche URL oder eine abgelehnte Anfrage nicht von selbst korrigiert. Korrigieren Sie den Endpunkt und verwenden Sie anschließend"
  },
  {
    "en": "Click",
    "de": "Klicken Sie auf"
  },
  {
    "en": "Test events",
    "de": "Testereignisse"
  },
  {
    "en": "dispatches a synthetic event (",
    "de": "sendet ein synthetisches Ereignis ("
  },
  {
    "en": "webhook.test",
    "de": "webhook.test"
  },
  {
    "en": ") through the same signing and retry path as production traffic. The deliveries panel tags the row so it is easy to recognise. Subscription filters are bypassed — the test always goes to the targeted endpoint as long as it is ACTIVE.",
    "de": ") über denselben Signatur- und Wiederholungsablauf wie im Produktionsbetrieb. Die Zustellungsansicht kennzeichnet den Eintrag entsprechend. Abonnementfilter werden umgangen: Der Test geht immer an den ausgewählten Endpunkt, sofern dieser AKTIV ist."
  },
  {
    "en": "Secret rotation",
    "de": "Geheimnisrotation"
  },
  {
    "en": "header carries two comma-separated entries (",
    "de": "-Header enthält zwei durch Komma getrennte Einträge ("
  },
  {
    "en": ") so receivers can roll the new value into production without dropping events. After the cutoff only the new secret signs. The new raw secret is shown",
    "de": "), damit Empfänger den neuen Wert ohne Ereignisverlust übernehmen können. Nach Ablauf der Frist signiert nur noch das neue Geheimnis. Das neue unverarbeitete Geheimnis wird"
  },
  {
    "en": "exactly once",
    "de": "genau einmal"
  },
  {
    "en": "in the disclosure banner — store it in your own credential vault immediately.",
    "de": "im Offenlegungsbanner angezeigt. Speichern Sie es sofort in Ihrem eigenen Zugangsdaten-Tresor."
  },
  {
    "en": "Verification scheme, multi-sig rotation grace window, idempotency, replay protection, retry/delivery history, test events, and a Node.js reference verifier.",
    "de": "Verifizierungsschema, Übergangsfrist mit mehreren Signaturen bei Rotation, Idempotenz, Wiederholungsschutz, Wiederholungs- und Zustellungsverlauf, Testereignisse und ein Node.js-Referenzverifizierer."
  },
  {
    "en": "Save this",
    "de": "Speichern Sie dieses"
  },
  {
    "en": ". This value is shown exactly once and cannot be recovered. Store it in your own credential vault.",
    "de": ". Dieser Wert wird genau einmal angezeigt und kann nicht wiederhergestellt werden. Speichern Sie ihn in Ihrem eigenen Zugangsdaten-Tresor."
  },
  {
    "en": "The previous key (",
    "de": "Der vorherige Schlüssel ("
  },
  {
    "en": ") will keep working until",
    "de": ") funktioniert weiter bis"
  },
  {
    "en": ". After that moment only the new key above is accepted.",
    "de": ". Danach wird nur noch der oben angezeigte neue Schlüssel akzeptiert."
  },
  {
    "en": "Outbound events will be signed with",
    "de": "Ausgehende Ereignisse werden signiert mit"
  },
  {
    "en": "both",
    "de": "beiden:"
  },
  {
    "en": "the new secret above AND the previous secret (",
    "de": "dem oben angezeigten neuen Geheimnis UND dem vorherigen Geheimnis ("
  },
  {
    "en": ") until",
    "de": ") bis"
  },
  {
    "en": ". The",
    "de": ". Der"
  },
  {
    "en": "header carries a comma-separated list",
    "de": "-Header enthält eine durch Komma getrennte Liste"
  },
  {
    "en": "during the window so receivers can switch over without dropping events. After the cutoff only the new secret signs.",
    "de": "während der Übergangsfrist, damit Empfänger ohne Ereignisverlust umstellen können. Nach Ablauf der Frist signiert nur noch das neue Geheimnis."
  },
  {
    "en": "I've stored it",
    "de": "Ich habe es gespeichert"
  },
  {
    "en": "e.g. Production data sync",
    "de": "z. B. Synchronisierung der Produktionsdaten"
  },
  {
    "en": "What is this key for?",
    "de": "Wofür ist dieser Schlüssel bestimmt?"
  },
  {
    "en": "What is this endpoint for?",
    "de": "Wofür ist dieser Endpunkt bestimmt?"
  },
  {
    "en": "rotation required",
    "de": "Rotation erforderlich"
  },
  {
    "en": "scope",
    "de": "Geltungsbereich"
  },
  {
    "en": "· created",
    "de": "· erstellt"
  },
  {
    "en": "· last used",
    "de": "· zuletzt verwendet"
  },
  {
    "en": "· never used",
    "de": "· noch nie verwendet"
  },
  {
    "en": "expires",
    "de": "läuft ab"
  },
  {
    "en": "(expired)",
    "de": "(abgelaufen)"
  },
  {
    "en": "no expiry",
    "de": "kein Ablaufdatum"
  },
  {
    "en": "· IP allowlist:",
    "de": "· Liste erlaubter IP-Adressen:"
  },
  {
    "en": "entr",
    "de": "Eintr"
  },
  {
    "en": "Previous key",
    "de": "Vorheriger Schlüssel"
  },
  {
    "en": "accepted until",
    "de": "akzeptiert bis"
  },
  {
    "en": "Usage",
    "de": "Nutzung"
  },
  {
    "en": "Expiry",
    "de": "Ablauf"
  },
  {
    "en": "Rotate",
    "de": "Rotieren"
  },
  {
    "en": "Revoking",
    "de": "Der Widerruf von"
  },
  {
    "en": ") stops it from authenticating immediately. This is permanent — issue a new key to replace it.",
    "de": ") beendet dessen Authentifizierung sofort und dauerhaft. Stellen Sie als Ersatz einen neuen Schlüssel aus."
  },
  {
    "en": "e.g. Compromised in incident #1234",
    "de": "z. B. Bei Sicherheitsvorfall Nr. 1234 kompromittiert"
  },
  {
    "en": "Rotate API key",
    "de": "API-Schlüssel rotieren"
  },
  {
    "en": "Generates a new raw key for",
    "de": "Erstellt einen neuen unverarbeiteten Schlüssel für"
  },
  {
    "en": ". The old key (",
    "de": ". Der alte Schlüssel ("
  },
  {
    "en": "Rotation grace window",
    "de": "Übergangsfrist der Rotation"
  },
  {
    "en": "Rotate key",
    "de": "Schlüssel rotieren"
  },
  {
    "en": "Rotate webhook signing secret",
    "de": "Webhook-Signaturgeheimnis rotieren"
  },
  {
    "en": "Generates a new raw signing secret for",
    "de": "Erstellt ein neues unverarbeitetes Signaturgeheimnis für"
  },
  {
    "en": ". During the grace window below, outbound events will be signed with",
    "de": ". Während der folgenden Übergangsfrist werden ausgehende Ereignisse signiert mit"
  },
  {
    "en": "the new secret and the previous secret (",
    "de": "dem neuen und dem vorherigen Geheimnis ("
  },
  {
    "en": ") so receivers can roll the new value into production without dropping events. The new raw secret is shown exactly once after you confirm.",
    "de": "), damit Empfänger den neuen Wert ohne Ereignisverlust übernehmen können. Das neue unverarbeitete Geheimnis wird nach Ihrer Bestätigung genau einmal angezeigt."
  },
  {
    "en": "The",
    "de": "Der"
  },
  {
    "en": "header will carry a comma-separated list",
    "de": "-Header enthält eine durch Komma getrennte Liste"
  },
  {
    "en": "while the window is open. Update your verifier to accept either entry before the cutoff. After the cutoff only the new secret signs.",
    "de": "während der Übergangsfrist. Aktualisieren Sie Ihren Verifizierer rechtzeitig, damit er beide Einträge akzeptiert. Nach Ablauf der Frist signiert nur noch das neue Geheimnis."
  },
  {
    "en": "Manage expiry",
    "de": "Ablauf verwalten"
  },
  {
    "en": "When set,",
    "de": "Wenn festgelegt, weist"
  },
  {
    "en": "auto-rejects every authentication attempt after the chosen moment. Clear it to remove the cap.",
    "de": "jeden Authentifizierungsversuch nach diesem Zeitpunkt automatisch zurück. Entfernen Sie den Wert, um diese Grenze aufzuheben."
  },
  {
    "en": "That moment is in the past — the credential will reject every call as soon as you save.",
    "de": "Dieser Zeitpunkt liegt in der Vergangenheit. Nach dem Speichern lehnt die Zugangsinformation sofort jeden Aufruf ab."
  },
  {
    "en": "Usage —",
    "de": "Nutzung –"
  },
  {
    "en": "Recent calls authenticated by this credential. Limited to the last 50 events.",
    "de": "Letzte Aufrufe, die mit dieser Zugangsinformation authentifiziert wurden. Begrenzt auf die letzten 50 Ereignisse."
  },
  {
    "en": "Loading usage…",
    "de": "Nutzung wird geladen …"
  },
  {
    "en": "No recorded calls yet. The first authenticated request will appear here.",
    "de": "Noch keine Aufrufe erfasst. Die erste authentifizierte Anfrage erscheint hier."
  },
  {
    "en": "· reason:",
    "de": "· Grund:"
  },
  {
    "en": "Recent deliveries (last 25)",
    "de": "Letzte Zustellungen (die letzten 25)"
  },
  {
    "en": "Send test event",
    "de": "Testereignis senden"
  },
  {
    "en": "Loading deliveries…",
    "de": "Zustellungen werden geladen …"
  },
  {
    "en": "No deliveries yet. Send a test event to validate this endpoint.",
    "de": "Noch keine Zustellungen. Senden Sie ein Testereignis, um diesen Endpunkt zu prüfen."
  },
  {
    "en": "test",
    "de": "Test"
  },
  {
    "en": "HTTP",
    "de": "HTTP"
  },
  {
    "en": "· event",
    "de": "· Ereignis"
  },
  {
    "en": "· next attempt",
    "de": "· nächster Versuch"
  },
  {
    "en": "Activity will appear here after this key is created, rotated, used, or revoked.",
    "de": "Aktivität erscheint hier, sobald dieser Schlüssel erstellt, rotiert, verwendet oder widerrufen wird."
  },
  {
    "en": "by",
    "de": "durch"
  },
  {
    "en": "Hide rotation & activity",
    "de": "Rotation und Aktivität ausblenden"
  },
  {
    "en": "Rotation & activity",
    "de": "Rotation und Aktivität"
  },
  {
    "en": "Webhook activity will appear after test events, retries, rotations, or delivery failures.",
    "de": "Webhook-Aktivität erscheint nach Testereignissen, Wiederholungsversuchen, Rotationen oder Zustellungsfehlern."
  },
  {
    "en": "· previous prefix",
    "de": "· vorheriges Präfix"
  },
  {
    "en": "grace until",
    "de": "Übergangsfrist bis"
  },
  {
    "en": "— admin configuration required.",
    "de": "– Administratorkonfiguration erforderlich."
  },
  {
    "en": "endpoint",
    "de": "Endpunkt"
  },
  {
    "en": "failing.",
    "de": "fehlerhaft."
  },
  {
    "en": "code=",
    "de": "code="
  },
  {
    "en": "Integrations are not available on this workspace.",
    "de": "Integrationen sind in diesem Arbeitsbereich nicht verfügbar."
  },
  {
    "en": "reason=",
    "de": "reason="
  },
  {
    "en": "apiKeySecret=",
    "de": "apiKeySecret="
  },
  {
    "en": "cronSecret=",
    "de": "cronSecret="
  },
  {
    "en": "envSource=",
    "de": "envSource="
  },
  {
    "en": "Your recent searches will appear here.",
    "de": "Ihre letzten Suchanfragen erscheinen hier."
  },
  {
    "en": "Saved searches",
    "de": "Gespeicherte Suchanfragen"
  },
  {
    "en": "Saved searches could not be loaded. Reload the page to try again.",
    "de": "Gespeicherte Suchanfragen konnten nicht geladen werden. Laden Sie die Seite erneut."
  },
  {
    "en": "No saved searches yet.",
    "de": "Noch keine gespeicherten Suchanfragen."
  },
  {
    "en": "Search tips",
    "de": "Suchtipps"
  },
  {
    "en": "Search by filename, case name, report title, package, note, or record ID.",
    "de": "Suchen Sie nach Dateiname, Fallname, Berichtstitel, Paket, Notiz oder Datensatz-ID."
  },
  {
    "en": "OCR and transcript text appear in results when available.",
    "de": "OCR- und Transkripttext erscheint in den Ergebnissen, sofern verfügbar."
  },
  {
    "en": "Use the filters on the left to narrow by type, status, case, or date.",
    "de": "Verwenden Sie die Filter links, um nach Typ, Status, Fall oder Datum einzugrenzen."
  },
  {
    "en": "Contact system admin",
    "de": "Systemadministrator kontaktieren"
  },
  {
    "en": "Search across this workspace",
    "de": "In diesem Arbeitsbereich suchen"
  },
  {
    "en": "Search evidence, cases, reports, verification packages and notes. OCR and transcript text appear in results where a record provides them.",
    "de": "Durchsuchen Sie Beweismittel, Fälle, Berichte, Verifizierungspakete und Notizen. OCR- und Transkripttext erscheint, sofern der Datensatz ihn bereitstellt."
  },
  {
    "en": "Search is temporarily unavailable",
    "de": "Suche vorübergehend nicht verfügbar"
  },
  {
    "en": "Retry Connection",
    "de": "Verbindung erneut versuchen"
  },
  {
    "en": "The secure connection to the data indexing service was interrupted. Try refreshing the page or checking your network status.",
    "de": "Die sichere Verbindung zum Indexierungsdienst wurde unterbrochen. Laden Sie die Seite erneut oder prüfen Sie Ihre Netzwerkverbindung."
  },
  {
    "en": "Service Connection Interrupted",
    "de": "Verbindung zum Dienst unterbrochen"
  },
  {
    "en": "We couldn't reach the search service. Check your connection and try again — your evidence data has not been changed.",
    "de": "Der Suchdienst konnte nicht erreicht werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut. Ihre Beweisdaten wurden nicht verändert."
  },
  {
    "en": "Indexing retries automatically. Contact support if records stay missing.",
    "de": "Die Indexierung wird automatisch erneut versucht. Wenden Sie sich an den Support, falls Datensätze dauerhaft fehlen."
  },
  {
    "en": "Preparing workspace search…",
    "de": "Suche im Arbeitsbereich wird vorbereitet …"
  },
  {
    "en": "records are searchable. The rest will not appear until indexing runs again.",
    "de": "Datensätze sind durchsuchbar. Die übrigen erscheinen erst nach einem erneuten Indexierungslauf."
  },
  {
    "en": "The search service could not be reached, so nothing can be said about this workspace's index right now. Try again shortly.",
    "de": "Der Suchdienst konnte nicht erreicht werden. Über den aktuellen Index dieses Arbeitsbereichs lässt sich daher nichts aussagen. Versuchen Sie es in Kürze erneut."
  },
  {
    "en": "This page updates on its own.",
    "de": "Diese Seite aktualisiert sich automatisch."
  },
  {
    "en": "No searchable records yet{0}",
    "de": "Noch keine durchsuchbaren Datensätze{0}"
  },
  {
    "en": "Evidence, cases, reports, packages and notes become searchable once they are created in this workspace.",
    "de": "Beweismittel, Fälle, Berichte, Pakete und Notizen werden nach ihrer Erstellung in diesem Arbeitsbereich durchsuchbar."
  },
  {
    "en": "Search indexing is not progressing",
    "de": "Die Suchindexierung macht keinen Fortschritt"
  },
  {
    "en": "records in this workspace are searchable, and no indexing run is currently making progress.",
    "de": "Datensätze in diesem Arbeitsbereich sind durchsuchbar, und derzeit macht kein Indexierungslauf Fortschritte."
  },
  {
    "en": "Rebuilding will index the outstanding records.",
    "de": "Ein Neuaufbau indexiert die ausstehenden Datensätze."
  },
  {
    "en": "Indexing is retried automatically; the rest will appear once it catches up.",
    "de": "Die Indexierung wird automatisch wiederholt; der Rest erscheint, sobald sie aufgeholt hat."
  },
  {
    "en": "Rename saved view",
    "de": "Gespeicherte Ansicht umbenennen"
  },
  {
    "en": "Search index status unavailable",
    "de": "Status des Suchindexes nicht verfügbar"
  },
  {
    "en": "Save current view",
    "de": "Aktuelle Ansicht speichern"
  },
  {
    "en": "Saved views could not be loaded. Reload the page to try again.",
    "de": "Gespeicherte Ansichten konnten nicht geladen werden. Laden Sie die Seite erneut."
  },
  {
    "en": "Delete saved view",
    "de": "Gespeicherte Ansicht löschen"
  },
  {
    "en": "Related evidence could not be loaded. Select the result again to retry.",
    "de": "Verwandte Beweismittel konnten nicht geladen werden. Wählen Sie das Ergebnis erneut aus."
  },
  {
    "en": "Semantic backfill",
    "de": "Semantische Nachindexierung"
  },
  {
    "en": "Running dry run…",
    "de": "Testlauf läuft …"
  },
  {
    "en": "Run backfill (dry run)",
    "de": "Nachindexierung ausführen (Testlauf)"
  },
  {
    "en": "Would embed",
    "de": "Würde einbetten:"
  },
  {
    "en": "chunk",
    "de": "Textabschnitt"
  },
  {
    "en": "workspace",
    "de": "Arbeitsbereich"
  },
  {
    "en": "Suggestions are unavailable right now. Press Enter to search.",
    "de": "Vorschläge sind derzeit nicht verfügbar. Drücken Sie die Eingabetaste, um zu suchen."
  },
  {
    "en": "Upgrade",
    "de": "Tarif erweitern"
  },
  {
    "en": "Upgrade plan: {0}",
    "de": "Tarif erweitern: {0}"
  },
  {
    "en": "plan ·",
    "de": "Tarif ·"
  },
  {
    "en": "Message a contact",
    "de": "Kontakt benachrichtigen"
  },
  {
    "en": "Messaging contact",
    "de": "Nachrichtenkontakt"
  },
  {
    "en": "Confirmation is decided by the messaging provider and recorded on the server. Turning messaging OFF never requires a code.",
    "de": "Die Bestätigung erfolgt durch den Nachrichtenanbieter und wird auf dem Server erfasst. Zum Ausschalten von Nachrichten ist niemals ein Code erforderlich."
  },
  {
    "en": "Mobile number",
    "de": "Mobilnummer"
  },
  {
    "en": "Include the country code. The number is stored only as a one-way hash — it is never shown back to you in full.",
    "de": "Geben Sie die Landesvorwahl an. Die Nummer wird ausschließlich als Einweg-Hash gespeichert und Ihnen niemals wieder vollständig angezeigt."
  },
  {
    "en": "Sending code…",
    "de": "Code wird gesendet …"
  },
  {
    "en": "Send verification code",
    "de": "Bestätigungscode senden"
  },
  {
    "en": "Start over",
    "de": "Neu beginnen"
  },
  {
    "en": "Code sent to",
    "de": "Code gesendet an"
  },
  {
    "en": "The code expires {0}.",
    "de": "Der Code läuft ab: {0}."
  },
  {
    "en": "The code expires shortly.",
    "de": "Der Code läuft in Kürze ab."
  },
  {
    "en": "Checks used:",
    "de": "Verwendete Prüfversuche:"
  },
  {
    "en": "Verification code",
    "de": "Bestätigungscode"
  },
  {
    "en": "Confirm code",
    "de": "Code bestätigen"
  },
  {
    "en": "Use a different number",
    "de": "Andere Nummer verwenden"
  },
  {
    "en": "Contact confirmed",
    "de": "Kontakt bestätigt"
  },
  {
    "en": "Confirmation was recorded by the server. Choose whether this workspace may message the contact on",
    "de": "Die Bestätigung wurde auf dem Server erfasst. Wählen Sie, ob dieser Arbeitsbereich den Kontakt benachrichtigen darf über"
  },
  {
    "en": "Allow messages",
    "de": "Nachrichten erlauben"
  },
  {
    "en": "Do not message",
    "de": "Keine Nachrichten senden"
  },
  {
    "en": "Add another number",
    "de": "Weitere Nummer hinzufügen"
  },
  {
    "en": "Saved preference — SMS:",
    "de": "Gespeicherte Einstellung – SMS:"
  },
  {
    "en": "; WhatsApp:",
    "de": "; WhatsApp:"
  },
  {
    "en": "· last attempt",
    "de": "· letzter Versuch"
  },
  {
    "en": "Notification preferences",
    "de": "Benachrichtigungseinstellungen"
  },
  {
    "en": "Notification preferences are workspace-scoped. Switch to a workspace to manage your operational notifications.",
    "de": "Benachrichtigungseinstellungen gelten je Arbeitsbereich. Wechseln Sie zu einem Arbeitsbereich, um Ihre betrieblichen Benachrichtigungen zu verwalten."
  },
  {
    "en": "In-app",
    "de": "In der Anwendung"
  },
  {
    "en": "— what appears in your bell and Operations Center.",
    "de": "– Anzeige in der Benachrichtigungsglocke und im Operations Center."
  },
  {
    "en": "— choose immediate delivery or an hourly, daily, or weekly digest per category.",
    "de": "– wählen Sie je Kategorie sofortige Zustellung oder eine stündliche, tägliche oder wöchentliche Zusammenfassung."
  },
  {
    "en": "Critical evidence-integrity alerts always remain enabled in-app.",
    "de": "Kritische Hinweise zur Integrität von Beweismitteln bleiben in der Anwendung immer aktiviert."
  },
  {
    "en": "Preference",
    "de": "Einstellung"
  },
  {
    "en": "{0} email frequency",
    "de": "{0}: E-Mail-Häufigkeit"
  },
  {
    "en": "Organization notification policy",
    "de": "Benachrichtigungsrichtlinie der Organisation"
  },
  {
    "en": "Mandatory in-app",
    "de": "Verpflichtend in der Anwendung"
  },
  {
    "en": "Mandatory email",
    "de": "Verpflichtend per E-Mail"
  },
  {
    "en": "Minimum frequency",
    "de": "Mindesthäufigkeit"
  },
  {
    "en": "{0} mandatory in-app",
    "de": "{0}: verpflichtend in der Anwendung"
  },
  {
    "en": "{0} mandatory email",
    "de": "{0}: verpflichtend per E-Mail"
  },
  {
    "en": "{0} minimum frequency",
    "de": "{0}: Mindesthäufigkeit"
  },
  {
    "en": "Quiet hours & timezone",
    "de": "Ruhezeiten und Zeitzone"
  },
  {
    "en": "Scheduling is not provisioned in this environment.",
    "de": "Die Zeitplanung ist in dieser Umgebung nicht eingerichtet."
  },
  {
    "en": "Save schedule",
    "de": "Zeitplan speichern"
  },
  {
    "en": "Digest emails respect your quiet hours in your local timezone. Critical items may still deliver during quiet hours when the override is on.",
    "de": "E-Mail-Zusammenfassungen berücksichtigen Ihre Ruhezeiten in Ihrer lokalen Zeitzone. Kritische Einträge können bei aktivierter Ausnahme trotzdem während der Ruhezeiten zugestellt werden."
  },
  {
    "en": "Notification timezone",
    "de": "Zeitzone der Benachrichtigungen"
  },
  {
    "en": "Use account timezone —",
    "de": "Zeitzone des Kontos verwenden –"
  },
  {
    "en": "not set, so UTC fallback applies",
    "de": "nicht festgelegt, daher gilt UTC als Ersatz"
  },
  {
    "en": "Workspace timezone",
    "de": "Zeitzone des Arbeitsbereichs"
  },
  {
    "en": "Digests and quiet hours use:",
    "de": "Zusammenfassungen und Ruhezeiten verwenden:"
  },
  {
    "en": "Quiet hours",
    "de": "Ruhezeiten"
  },
  {
    "en": "Enable quiet hours",
    "de": "Ruhezeiten aktivieren"
  },
  {
    "en": "Pause digest delivery during the window below.",
    "de": "Zustellung von Zusammenfassungen im folgenden Zeitraum pausieren."
  },
  {
    "en": "Quiet hours start",
    "de": "Beginn der Ruhezeit"
  },
  {
    "en": "Quiet hours end",
    "de": "Ende der Ruhezeit"
  },
  {
    "en": "Critical override",
    "de": "Ausnahme für kritische Benachrichtigungen"
  },
  {
    "en": "Allow critical notifications during quiet hours",
    "de": "Kritische Benachrichtigungen während der Ruhezeiten erlauben"
  },
  {
    "en": "Critical operational items may bypass quiet hours.",
    "de": "Kritische betriebliche Einträge dürfen Ruhezeiten umgehen."
  },
  {
    "en": "Access & Roles",
    "de": "Zugriff und Rollen"
  },
  {
    "en": "Governance Snapshot",
    "de": "Governance-Übersicht"
  },
  {
    "en": "Billing & Seats",
    "de": "Abrechnung und Plätze"
  },
  {
    "en": "Operational Accountability",
    "de": "Betriebliche Verantwortlichkeit"
  },
  {
    "en": "Workspace Administration",
    "de": "Arbeitsbereichsverwaltung"
  },
  {
    "en": "Personal workspace",
    "de": "Persönlicher Arbeitsbereich"
  },
  {
    "en": "Workspace · {0} members · {1} admins",
    "de": "Arbeitsbereich · Mitglieder: {0} · Administratoren: {1}"
  },
  {
    "en": "pending invite",
    "de": "ausstehende Einladung"
  },
  {
    "en": "Workspace admin tabs",
    "de": "Registerkarten der Arbeitsbereichsverwaltung"
  },
  {
    "en": "Admins / Owner",
    "de": "Administratoren / Eigentümer"
  },
  {
    "en": "Workspace owner:",
    "de": "Eigentümer des Arbeitsbereichs:"
  },
  {
    "en": "· Created",
    "de": "· Erstellt"
  },
  {
    "en": "Manage billing",
    "de": "Abrechnung verwalten"
  },
  {
    "en": "Access & Roles ·",
    "de": "Zugriff und Rollen ·"
  },
  {
    "en": "No active members.",
    "de": "Keine aktiven Mitglieder."
  },
  {
    "en": "Last seen",
    "de": "Zuletzt gesehen"
  },
  {
    "en": "Pending invites ·",
    "de": "Ausstehende Einladungen ·"
  },
  {
    "en": "Policy source:",
    "de": "Richtlinienquelle:"
  },
  {
    "en": "workspace policy row",
    "de": "Richtlinieneintrag des Arbeitsbereichs"
  },
  {
    "en": "platform default",
    "de": "Plattformstandard"
  },
  {
    "en": "· Report downloads:",
    "de": "· Berichtsdownloads:"
  },
  {
    "en": "· Package downloads:",
    "de": "· Paketdownloads:"
  },
  {
    "en": "· Public verify:",
    "de": "· Öffentliche Verifizierung:"
  },
  {
    "en": "Integrations Posture",
    "de": "Integrationsstatus"
  },
  {
    "en": "API credentials",
    "de": "API-Zugangsdaten"
  },
  {
    "en": "Secrets are never surfaced here.",
    "de": "Geheimnisse werden hier niemals angezeigt."
  },
  {
    "en": "Manage in Integrations",
    "de": "Unter „Integrationen“ verwalten"
  },
  {
    "en": "Billing status",
    "de": "Abrechnungsstatus"
  },
  {
    "en": "Seats used",
    "de": "Belegte Plätze"
  },
  {
    "en": "Over seat limit",
    "de": "Platzlimit überschritten"
  },
  {
    "en": "· This panel is read-only and does not change billing.",
    "de": "· Dieser Bereich ist schreibgeschützt und ändert die Abrechnung nicht."
  },
  {
    "en": "Overdue",
    "de": "Überfällig"
  },
  {
    "en": "No recent team activity recorded yet.",
    "de": "Noch keine aktuellen Teamaktivitäten erfasst."
  },
  {
    "en": "Reviewer workload links to",
    "de": "Die Arbeitslast der Prüfenden ist verknüpft mit"
  },
  {
    "en": "Reviewer Ops",
    "de": "Prüfbetrieb"
  },
  {
    "en": ". Browsing this activity feed is not itself recorded.",
    "de": ". Das bloße Ansehen dieses Aktivitätsverlaufs wird nicht erfasst."
  },
  {
    "en": "You do not have permission to administer this workspace.",
    "de": "Sie dürfen diesen Arbeitsbereich nicht administrieren."
  },
  {
    "en": "Workspace not found",
    "de": "Arbeitsbereich nicht gefunden"
  },
  {
    "en": "Spaces",
    "de": "Bereiche"
  },
  {
    "en": "Your Personal Space is your own workspace — your plan applies to it, and the people you invite join it. When someone invites you into their Personal Workspace, it appears under Shared with you. Manage who can access your workspace in",
    "de": "Ihr persönlicher Bereich ist Ihr eigener Arbeitsbereich. Ihr Tarif gilt dafür, und eingeladene Personen treten ihm bei. Wenn jemand Sie in seinen persönlichen Arbeitsbereich einlädt, erscheint dieser unter „Mit Ihnen geteilt“. Verwalten Sie den Zugriff auf Ihren Arbeitsbereich unter"
  },
  {
    "en": ". Organizations come with an Enterprise agreement; their governance lives in",
    "de": ". Organisationen gehören zu einer Enterprise-Vereinbarung; ihre Governance finden Sie unter"
  },
  {
    "en": "Your account",
    "de": "Ihr Konto"
  },
  {
    "en": "Shared with you ·",
    "de": "Mit Ihnen geteilt ·"
  },
  {
    "en": "A Personal Workspace you were invited into",
    "de": "Ein persönlicher Arbeitsbereich, zu dem Sie eingeladen wurden"
  },
  {
    "en": "Your role:",
    "de": "Ihre Rolle:"
  },
  {
    "en": "Your workspaces ·",
    "de": "Ihre Arbeitsbereiche ·"
  },
  {
    "en": "Organizations ·",
    "de": "Organisationen ·"
  },
  {
    "en": "You're not in any organizations.",
    "de": "Sie gehören keiner Organisation an."
  },
  {
    "en": "Manage governance",
    "de": "Governance verwalten"
  },
  {
    "en": "View all organizations",
    "de": "Alle Organisationen ansehen"
  },
  {
    "en": "Account billing",
    "de": "Kontoabrechnung"
  },
  {
    "en": "Legacy workspace diagnostics ·",
    "de": "Diagnose älterer Arbeitsbereiche ·"
  },
  {
    "en": "We detected",
    "de": "Wir haben erkannt:"
  },
  {
    "en": "that look like an older personal workspace created before the Personal Space model existed. These rows are NOT removed automatically. Please review them — if you no longer need a row, archive it from its team detail page.",
    "de": "Sie scheinen aus einem älteren persönlichen Arbeitsbereich vor Einführung des Modells „Persönlicher Bereich“ zu stammen. Diese Einträge werden NICHT automatisch entfernt. Prüfen Sie sie bitte. Nicht mehr benötigte Einträge können Sie auf der jeweiligen Teamdetailseite archivieren."
  },
  {
    "en": "Audit history",
    "de": "Prüfverlauf"
  },
  {
    "en": "Every event is recorded against this workspace with a tamper-evident integrity chain. Filters run on the server.",
    "de": "Jedes Ereignis wird für diesen Arbeitsbereich in einer manipulationsanzeigenden Integritätskette erfasst. Filter werden auf dem Server ausgeführt."
  },
  {
    "en": "Filter by action (exact)",
    "de": "Nach Aktion filtern (exakt)"
  },
  {
    "en": "Filter by action",
    "de": "Nach Aktion filtern"
  },
  {
    "en": "Filter by outcome",
    "de": "Nach Ergebnis filtern"
  },
  {
    "en": "Export",
    "de": "Exportieren"
  },
  {
    "en": "When (UTC)",
    "de": "Zeitpunkt (UTC)"
  },
  {
    "en": "Resource",
    "de": "Ressource"
  },
  {
    "en": "Loading governance state…",
    "de": "Governance-Status wird geladen …"
  },
  {
    "en": "Runtime status: {0}. {1}",
    "de": "Laufzeitstatus: {0}. {1}"
  },
  {
    "en": "Operational runtime summary",
    "de": "Betriebliche Laufzeitübersicht"
  },
  {
    "en": "Runtime ·",
    "de": "Laufzeit ·"
  },
  {
    "en": "Last refresh: {0}",
    "de": "Letzte Aktualisierung: {0}"
  },
  {
    "en": "Loading runtime state…",
    "de": "Laufzeitstatus wird geladen …"
  },
  {
    "en": "Refresh runtime status",
    "de": "Laufzeitstatus aktualisieren"
  },
  {
    "en": "Service impact",
    "de": "Auswirkungen auf den Dienst"
  },
  {
    "en": "Active incidents",
    "de": "Aktive Vorfälle"
  },
  {
    "en": "Reviewer escalations",
    "de": "Prüfeskalationen"
  },
  {
    "en": "Allowed",
    "de": "Erlaubt"
  },
  {
    "en": "Governance warnings",
    "de": "Governance-Warnungen"
  },
  {
    "en": "Runtime dependency:",
    "de": "Laufzeitabhängigkeit:"
  },
  {
    "en": "No reviewer activity in this range.",
    "de": "Keine Prüfaktivitäten in diesem Zeitraum."
  },
  {
    "en": "No governance incidents open.",
    "de": "Keine offenen Governance-Vorfälle."
  },
  {
    "en": "No SLA breaches detected.",
    "de": "Keine SLA-Verletzungen erkannt."
  },
  {
    "en": "No operational activity recorded.",
    "de": "Keine betrieblichen Aktivitäten erfasst."
  },
  {
    "en": "Governance state could not be loaded.",
    "de": "Der Governance-Status konnte nicht geladen werden."
  },
  {
    "en": "Operational timeline could not be loaded. The platform is failing closed — assume activity exists until the timeline is available.",
    "de": "Der betriebliche Aktivitätsverlauf konnte nicht geladen werden. Die Plattform verweigert den Vorgang vorsorglich. Gehen Sie davon aus, dass Aktivitäten existieren, bis der Verlauf verfügbar ist."
  },
  {
    "en": "Loading operational activity…",
    "de": "Betriebliche Aktivitäten werden geladen …"
  },
  {
    "en": "Activity on {0}",
    "de": "Aktivität zu {0}"
  },
  {
    "en": "Governance",
    "de": "Governance"
  },
  {
    "en": "actor {0}",
    "de": "Akteur {0}"
  },
  {
    "en": "actor",
    "de": "Akteur"
  },
  {
    "en": "Service status: {0}",
    "de": "Dienststatus: {0}"
  },
  {
    "en": "Service status",
    "de": "Dienststatus"
  },
  {
    "en": "Service status can't be confirmed right now. We'll keep checking.",
    "de": "Der Dienststatus lässt sich derzeit nicht bestätigen. Wir prüfen weiter."
  },
  {
    "en": "Last checked {0}.",
    "de": "Zuletzt geprüft {0}."
  },
  {
    "en": "Evidence you have already recorded is not changed by a service issue.",
    "de": "Bereits erfasste Beweismittel werden durch ein Dienstproblem nicht verändert."
  },
  {
    "en": "{0}: {1} to {2} over the last {3} samples",
    "de": "{0}: von {1} auf {2} über die letzten {3} Messwerte"
  },
  {
    "en": "collecting samples…",
    "de": "Messwerte werden gesammelt …"
  },
  {
    "en": "Stuck — {0}",
    "de": "Festgefahren – {0}"
  },
  {
    "en": "STUCK",
    "de": "FESTGEFAHREN"
  },
  {
    "en": "active reviews",
    "de": "aktive Prüfungen"
  },
  {
    "en": "Reviewer carries {0} active vs. team mean {1}",
    "de": "Die prüfende Person hat {0} aktive Prüfungen; der Teamdurchschnitt liegt bei {1}"
  },
  {
    "en": "IMBALANCED",
    "de": "UNGLEICH VERTEILT"
  },
  {
    "en": "No activity in {0} days",
    "de": "Keine Aktivität seit {0} Tagen"
  },
  {
    "en": "INACTIVE",
    "de": "INAKTIV"
  },
  {
    "en": "Your own account stays yours: accepting does not convert it, and your Personal Space, personal billing and personal data export are not affected.",
    "de": "Ihr eigenes Konto bleibt Ihr eigenes. Die Annahme wandelt es nicht um und berührt weder Ihren persönlichen Bereich noch Ihre persönliche Abrechnung oder Ihren persönlichen Datenexport."
  },
  {
    "en": "This organization requires signing in through its identity provider to open its workspaces.",
    "de": "Diese Organisation verlangt eine Anmeldung über ihren Identitätsanbieter, um ihre Arbeitsbereiche zu öffnen."
  },
  {
    "en": "This organization manages the accounts it creates itself",
    "de": "Diese Organisation verwaltet die von ihr selbst erstellten Konten"
  },
  {
    "en": "and does not give those accounts a Personal Space",
    "de": "und stellt diesen Konten keinen persönlichen Bereich bereit"
  },
  {
    "en": ". That does not apply to an account you opened yourself.",
    "de": ". Das gilt nicht für ein Konto, das Sie selbst eröffnet haben."
  },
  {
    "en": "Organization administrators can suspend or end your access to the organization and its workspaces.",
    "de": "Organisationsadministratoren können Ihren Zugriff auf die Organisation und ihre Arbeitsbereiche aussetzen oder beenden."
  },
  {
    "en": "Suspend {0}",
    "de": "{0} sperren"
  },
  {
    "en": "Suspend…",
    "de": "Sperren …"
  },
  {
    "en": "Restore {0}",
    "de": "{0} wieder freigeben"
  },
  {
    "en": "This membership was revoked",
    "de": "Diese Mitgliedschaft wurde widerrufen"
  },
  {
    "en": ". Revoking is final; invite the person again to restore access.",
    "de": ". Der Widerruf ist endgültig. Laden Sie die Person erneut ein, um den Zugriff wiederherzustellen."
  },
  {
    "en": "You don't have permission to change member status.",
    "de": "Sie dürfen den Mitgliedschaftsstatus nicht ändern."
  },
  {
    "en": "You can't change your own membership status.",
    "de": "Sie können Ihren eigenen Mitgliedschaftsstatus nicht ändern."
  },
  {
    "en": "Only an owner can suspend or restore another owner.",
    "de": "Nur ein Eigentümer darf einen anderen Eigentümer sperren oder wieder freigeben."
  },
  {
    "en": "Suspend",
    "de": "Sperren"
  },
  {
    "en": "? Their organization access and their access to this organization's workspaces stop immediately, and sessions signed in through this organization's single sign-on end. Their own account and Personal Space are not affected. The membership and its history are kept, and restoring it returns the workspace access this suspension paused.",
    "de": "? Der Zugriff auf die Organisation und ihre Arbeitsbereiche endet sofort; Sitzungen über die zentrale Anmeldung dieser Organisation werden beendet. Das eigene Konto und der persönliche Bereich bleiben unberührt. Mitgliedschaft und Verlauf bleiben erhalten. Die Freigabe stellt den durch diese Sperrung pausierten Arbeitsbereichszugriff wieder her."
  },
  {
    "en": "Reason (recorded on the audit event)",
    "de": "Begründung (wird im Prüfereignis erfasst)"
  },
  {
    "en": "Confirm suspension",
    "de": "Sperrung bestätigen"
  },
  {
    "en": "Keep active",
    "de": "Aktiv lassen"
  },
  {
    "en": "Suspending…",
    "de": "Wird gesperrt …"
  },
  {
    "en": "Suspend workspace {0}",
    "de": "Arbeitsbereich {0} sperren"
  },
  {
    "en": "Resume workspace {0}",
    "de": "Arbeitsbereich {0} fortsetzen"
  },
  {
    "en": "Organization admin access is required to suspend or resume a workspace.",
    "de": "Zum Sperren oder Fortsetzen eines Arbeitsbereichs sind Organisationsadministratorrechte erforderlich."
  },
  {
    "en": "A personal space can't be suspended from here.",
    "de": "Ein persönlicher Bereich kann hier nicht gesperrt werden."
  },
  {
    "en": "? Every active member loses access, anyone working in it is returned to their personal space, and webhook delivery pauses. Evidence, cases and audit history are not deleted, and Resume brings the members back.",
    "de": "? Alle aktiven Mitglieder verlieren den Zugriff. Wer darin arbeitet, kehrt in seinen persönlichen Bereich zurück; Webhook-Zustellungen pausieren. Beweismittel, Fälle und Prüfverlauf werden nicht gelöscht. Beim Fortsetzen erhalten die Mitglieder wieder Zugriff."
  },
  {
    "en": "Keep it running",
    "de": "Weiterlaufen lassen"
  },
  {
    "en": "Organization security policy",
    "de": "Sicherheitsrichtlinie der Organisation"
  },
  {
    "en": "This organization has no provisioned security policy yet. Server enforcement fails closed until a baseline is provisioned.",
    "de": "Für diese Organisation ist noch keine Sicherheitsrichtlinie eingerichtet. Bis eine Basisrichtlinie bereitgestellt ist, verweigert der Server den Zugriff vorsorglich."
  },
  {
    "en": "Provision baseline policy",
    "de": "Basisrichtlinie bereitstellen"
  },
  {
    "en": "Version",
    "de": "Version"
  },
  {
    "en": "High-security mode active",
    "de": "Hochsicherheitsmodus aktiv"
  },
  {
    "en": "MFA requirement",
    "de": "MFA-Anforderung"
  },
  {
    "en": "Who must hold an active second factor to sign in. Change it in",
    "de": "Wer für die Anmeldung einen aktiven zweiten Faktor benötigt. Ändern unter"
  },
  {
    "en": "Security Center → Posture",
    "de": "Security Center → Sicherheitsstatus"
  },
  {
    "en": "Operator notes",
    "de": "Betriebliche Notizen"
  },
  {
    "en": "Why this posture is configured the way it is. Visible to every organization administrator — never store secrets or privileged legal text here.",
    "de": "Warum dieser Sicherheitsstatus so eingerichtet ist. Sichtbar für alle Organisationsadministratoren. Speichern Sie hier niemals Geheimnisse oder rechtlich geschützte vertrauliche Texte."
  },
  {
    "en": "Step-up assurance",
    "de": "Step-up-Sicherheitsniveau"
  },
  {
    "en": "What a member must use to confirm a sensitive action.",
    "de": "Womit ein Mitglied eine sensible Aktion bestätigen muss."
  },
  {
    "en": "When off, codes sent by SMS or WhatsApp no longer confirm sensitive actions. Never applies under phishing-resistant assurance.",
    "de": "Wenn ausgeschaltet, bestätigen per SMS oder WhatsApp gesendete Codes keine sensiblen Aktionen mehr. Bei einem gegen Phishing resistenten Sicherheitsniveau gilt dies niemals."
  },
  {
    "en": "Not allowed",
    "de": "Nicht erlaubt"
  },
  {
    "en": "Maximum IdP sign-in age (seconds)",
    "de": "Maximales Alter der IdP-Anmeldung (Sekunden)"
  },
  {
    "en": "How recent the organization sign-in must be to confirm an action (30–3600).",
    "de": "Wie aktuell die Organisationsanmeldung zur Bestätigung einer Aktion sein muss (30–3600)."
  },
  {
    "en": "Allowed authentication methods",
    "de": "Erlaubte Authentifizierungsmethoden"
  },
  {
    "en": "Save policy",
    "de": "Richtlinie speichern"
  },
  {
    "en": "Unsaved changes",
    "de": "Ungespeicherte Änderungen"
  },
  {
    "en": "{0} member session(s) were revoked.",
    "de": "{0} Mitgliedssitzungen wurden widerrufen.",
    "deOne": "{0} Mitgliedssitzung wurde widerrufen."
  },
  {
    "en": "High-security mode",
    "de": "Hochsicherheitsmodus"
  },
  {
    "en": "✓ All prerequisites met",
    "de": "✓ Alle Voraussetzungen erfüllt"
  },
  {
    "en": "Readiness check unavailable.",
    "de": "Bereitschaftsprüfung nicht verfügbar."
  },
  {
    "en": "Cannot activate — missing prerequisites:",
    "de": "Aktivierung nicht möglich – fehlende Voraussetzungen:"
  },
  {
    "en": "Activate high-security mode",
    "de": "Hochsicherheitsmodus aktivieren"
  },
  {
    "en": "Edit rule · {0}",
    "de": "Regel bearbeiten · {0}"
  },
  {
    "en": "New automation rule",
    "de": "Neue Automatisierungsregel"
  },
  {
    "en": "You have view-only access to automation. Creating and editing rules needs permission to manage automation, which workspace owners and admins hold.",
    "de": "Sie haben nur Lesezugriff auf die Automatisierung. Das Erstellen und Bearbeiten von Regeln erfordert die Verwaltungsberechtigung, die Eigentümer und Administratoren des Arbeitsbereichs besitzen."
  },
  {
    "en": "Rule name (required)",
    "de": "Regelname (erforderlich)"
  },
  {
    "en": "Trigger (required)",
    "de": "Auslöser (erforderlich)"
  },
  {
    "en": "Immutable after creation — create a new rule to change the trigger.",
    "de": "Nach der Erstellung unveränderlich. Erstellen Sie eine neue Regel, um den Auslöser zu ändern."
  },
  {
    "en": "Action (required)",
    "de": "Aktion (erforderlich)"
  },
  {
    "en": "Immutable after creation — the action config below is validated against this action type.",
    "de": "Nach der Erstellung unveränderlich. Die folgende Aktionskonfiguration wird anhand dieses Aktionstyps geprüft."
  },
  {
    "en": "Action config",
    "de": "Aktionskonfiguration"
  },
  {
    "en": "This action type has no editable config in this release.",
    "de": "Dieser Aktionstyp hat in dieser Version keine bearbeitbare Konfiguration."
  },
  {
    "en": "This action needs no extra configuration.",
    "de": "Diese Aktion benötigt keine zusätzliche Konfiguration."
  },
  {
    "en": "The destination list could not be loaded, so enter the destination ID shown under Webhook destinations.",
    "de": "Die Zielliste konnte nicht geladen werden. Geben Sie daher die unter „Webhook-Ziele“ angezeigte Ziel-ID ein."
  },
  {
    "en": "Register a destination under Webhook destinations first.",
    "de": "Registrieren Sie zuerst ein Ziel unter „Webhook-Ziele“."
  },
  {
    "en": "Condition (optional)",
    "de": "Bedingung (optional)"
  },
  {
    "en": "This rule uses a nested all/any condition tree. It is left untouched by this form — saving here will not change it.",
    "de": "Diese Regel verwendet einen verschachtelten Bedingungsbaum mit all/any. Dieses Formular lässt ihn unverändert; das Speichern verändert ihn nicht."
  },
  {
    "en": "Only run when a field matches",
    "de": "Nur ausführen, wenn ein Feld übereinstimmt"
  },
  {
    "en": "Comparison (required)",
    "de": "Vergleich (erforderlich)"
  },
  {
    "en": "Value (required)",
    "de": "Wert (erforderlich)"
  },
  {
    "en": "`in` / `not_in` take a comma-separated list (max 16).",
    "de": "`in` / `not_in` erwarten eine durch Komma getrennte Liste (höchstens 16)."
  },
  {
    "en": "Requires the AUTOMATION_MANAGE capability (workspace owner or admin) on this platform-admin console.",
    "de": "Erfordert die Befugnis AUTOMATION_MANAGE (Eigentümer oder Administrator des Arbeitsbereichs) in dieser Plattformadministrationskonsole."
  },
  {
    "en": "{0} automation rule {1}",
    "de": "{0}: Automatisierungsregel {1}"
  },
  {
    "en": "Webhook destinations",
    "de": "Webhook-Ziele"
  },
  {
    "en": "Where the internal webhook delivery action sends events. A destination starts disabled and receives nothing until it is enabled.",
    "de": "Ziele für Ereignisse der internen Webhook-Zustellungsaktion. Ein Ziel ist anfangs deaktiviert und empfängt erst nach seiner Aktivierung Ereignisse."
  },
  {
    "en": "Add destination",
    "de": "Ziel hinzufügen"
  },
  {
    "en": "Refresh destinations",
    "de": "Ziele aktualisieren"
  },
  {
    "en": "Add a webhook destination",
    "de": "Webhook-Ziel hinzufügen"
  },
  {
    "en": "Loading webhook destinations…",
    "de": "Webhook-Ziele werden geladen …"
  },
  {
    "en": "No webhook destinations registered yet.",
    "de": "Noch keine Webhook-Ziele registriert."
  },
  {
    "en": "Add one before creating a rule that uses the internal webhook delivery action.",
    "de": "Fügen Sie eines hinzu, bevor Sie eine Regel für die interne Webhook-Zustellungsaktion erstellen."
  },
  {
    "en": "Host",
    "de": "Host"
  },
  {
    "en": "Consecutive failures",
    "de": "Aufeinanderfolgende Fehler"
  },
  {
    "en": "Last success",
    "de": "Letzter Erfolg"
  },
  {
    "en": "Never",
    "de": "Noch nie"
  },
  {
    "en": "Last failure",
    "de": "Letzter Fehler"
  },
  {
    "en": "Destination ID",
    "de": "Ziel-ID"
  },
  {
    "en": "· secret fingerprint",
    "de": "· Fingerabdruck des Geheimnisses"
  },
  {
    "en": "{0} destination {1}",
    "de": "{0}: Ziel {1}"
  },
  {
    "en": "Edit destination {0}",
    "de": "Ziel {0} bearbeiten"
  },
  {
    "en": "Edit \"{0}\"",
    "de": "„{0}“ bearbeiten"
  },
  {
    "en": "Destination URL",
    "de": "Ziel-URL"
  },
  {
    "en": "HTTPS only. Private, reserved and local network addresses are refused.",
    "de": "Nur HTTPS. Private, reservierte und lokale Netzwerkadressen werden abgelehnt."
  },
  {
    "en": "New signing secret",
    "de": "Neues Signaturgeheimnis"
  },
  {
    "en": "Signing secret",
    "de": "Signaturgeheimnis"
  },
  {
    "en": "I have stored it — hide",
    "de": "Ich habe es gespeichert – ausblenden"
  },
  {
    "en": "Copied to the clipboard.",
    "de": "In die Zwischenablage kopiert."
  },
  {
    "en": "Team responsibility",
    "de": "Teamverantwortung"
  },
  {
    "en": "Assign to a team",
    "de": "Einem Team zuweisen"
  },
  {
    "en": "Normal priority",
    "de": "Normale Priorität"
  },
  {
    "en": "Overdue — due",
    "de": "Überfällig – fällig"
  },
  {
    "en": "Responsibility coordinates work. It does not change who owns this record or who can open it.",
    "de": "Die Zuständigkeit koordiniert die Arbeit. Sie ändert weder den Eigentümer dieses Datensatzes noch dessen Zugriffsberechtigungen."
  },
  {
    "en": "Assign this record to a team",
    "de": "Diesen Datensatz einem Team zuweisen"
  },
  {
    "en": "Edit {0}'s responsibility",
    "de": "Zuständigkeit von {0} bearbeiten"
  },
  {
    "en": "Team",
    "de": "Team"
  },
  {
    "en": "Assignee",
    "de": "Zuständige Person"
  },
  {
    "en": "Team-level work belongs to the whole team and notifies nobody in particular.",
    "de": "Auf Teamebene gehört die Arbeit dem gesamten Team; es wird keine bestimmte Person benachrichtigt."
  },
  {
    "en": "Who ran a search in this workspace, what the platform returned, and how many results governance or visibility rules withheld. Search wording itself is never stored — only a short non-reversible fingerprint.",
    "de": "Wer in diesem Arbeitsbereich gesucht hat, was die Plattform zurückgegeben hat und wie viele Ergebnisse durch Governance- oder Sichtbarkeitsregeln zurückgehalten wurden. Der Suchtext selbst wird niemals gespeichert, nur ein kurzer, nicht umkehrbarer Fingerabdruck."
  },
  {
    "en": "Withheld results only",
    "de": "Nur zurückgehaltene Ergebnisse"
  },
  {
    "en": "Loading search activity…",
    "de": "Suchaktivität wird geladen …"
  },
  {
    "en": "No searches in this workspace had results withheld.",
    "de": "Keine Suchanfragen in diesem Arbeitsbereich hatten zurückgehaltene Ergebnisse."
  },
  {
    "en": "No searches have been run in this workspace yet.",
    "de": "In diesem Arbeitsbereich wurde noch keine Suche ausgeführt."
  },
  {
    "en": "Surface",
    "de": "Oberfläche"
  },
  {
    "en": "Search fingerprint",
    "de": "Suchfingerabdruck"
  },
  {
    "en": "Returned",
    "de": "Zurückgegeben"
  },
  {
    "en": "Withheld",
    "de": "Zurückgehalten"
  },
  {
    "en": "chars",
    "de": "Zeichen"
  },
  {
    "en": "No search wording",
    "de": "Kein Suchtext"
  },
  {
    "en": "Results withheld",
    "de": "Zurückgehaltene Ergebnisse"
  },
  {
    "en": "Ctrl",
    "de": "Strg"
  },
  {
    "en": "Skip to main content",
    "de": "Zum Hauptinhalt springen"
  },
  {
    "en": "Navigation",
    "de": "Navigation"
  },
  {
    "en": "Unread operational items in this workspace",
    "de": "Ungelesene betriebliche Einträge in diesem Arbeitsbereich"
  },
  {
    "en": "Unread operational items across all your workspaces",
    "de": "Ungelesene betriebliche Einträge in allen Ihren Arbeitsbereichen"
  },
  {
    "en": "Recent notifications",
    "de": "Letzte Benachrichtigungen"
  },
  {
    "en": "All caught up",
    "de": "Alles erledigt"
  },
  {
    "en": "Mark all as read",
    "de": "Alle als gelesen markieren"
  },
  {
    "en": "No recent notifications.",
    "de": "Keine aktuellen Benachrichtigungen."
  },
  {
    "en": "This item is not available.",
    "de": "Dieser Eintrag ist nicht verfügbar."
  },
  {
    "en": "Mark as read: {0}",
    "de": "Als gelesen markieren: {0}"
  },
  {
    "en": "Mark read",
    "de": "Als gelesen markieren"
  },
  {
    "en": "View all notifications →",
    "de": "Alle Benachrichtigungen ansehen →"
  },
  {
    "en": "Limit reached",
    "de": "Limit erreicht"
  },
  {
    "en": "Support access active",
    "de": "Supportzugriff aktiv"
  },
  {
    "en": "You hold support access to",
    "de": "Sie haben Supportzugriff auf"
  },
  {
    "en": ". Its record titles and record owners' email addresses are shown to you in platform search and evidence operations, and each disclosure is recorded against you. It gives no access to the customer's workspace. It ends",
    "de": ". Titel der Datensätze und E-Mail-Adressen ihrer Eigentümer werden Ihnen in der Plattformsuche und im Beweismittelbetrieb angezeigt. Jede Offenlegung wird Ihnen zugeordnet protokolliert. Der Zugriff gewährt keinen Zugang zum Arbeitsbereich des Kunden. Er endet"
  },
  {
    "en": "esc",
    "de": "Esc"
  },
  {
    "en": "Operational breadcrumb",
    "de": "Betrieblicher Navigationspfad"
  },
  {
    "en": "This page is not available",
    "de": "Diese Seite ist nicht verfügbar"
  },
  {
    "en": "Checking whether this area is available in your workspace…",
    "de": "Die Verfügbarkeit dieses Bereichs in Ihrem Arbeitsbereich wird geprüft …"
  },
  {
    "en": "Reload to continue",
    "de": "Zum Fortfahren neu laden"
  },
  {
    "en": "We couldn’t load your workspace",
    "de": "Ihr Arbeitsbereich konnte nicht geladen werden"
  },
  {
    "en": "Your session has ended",
    "de": "Ihre Sitzung ist beendet"
  },
  {
    "en": "Unsaved AI settings",
    "de": "Ungespeicherte KI-Einstellungen"
  },
  {
    "en": "Settings → AI update",
    "de": "Einstellungen → KI-Aktualisierung"
  },
  {
    "en": "Saved. Changes take effect immediately.",
    "de": "Gespeichert. Änderungen gelten sofort."
  },
  {
    "en": "These settings were changed elsewhere. Reload to see the latest, then re-apply your changes.",
    "de": "Diese Einstellungen wurden an anderer Stelle geändert. Laden Sie den aktuellen Stand und wenden Sie Ihre Änderungen erneut an."
  },
  {
    "en": "The settings could not be saved. Please try again.",
    "de": "Die Einstellungen konnten nicht gespeichert werden. Versuchen Sie es erneut."
  },
  {
    "en": "Loading AI settings…",
    "de": "KI-Einstellungen werden geladen …"
  },
  {
    "en": "Support assistant",
    "de": "Supportassistent"
  },
  {
    "en": "Product + evidence-operations assistant (metadata only).",
    "de": "Assistent für Produkt und Beweismittelbetrieb (nur Metadaten)."
  },
  {
    "en": "Capture assistance",
    "de": "Erfassungsunterstützung"
  },
  {
    "en": "Advisory completeness review during capture.",
    "de": "Unverbindliche Vollständigkeitsprüfung während der Erfassung."
  },
  {
    "en": "Evidence categorization",
    "de": "Beweismittelkategorisierung"
  },
  {
    "en": "Metadata-based advisory categorization.",
    "de": "Unterstützende Kategorisierung anhand von Metadaten."
  },
  {
    "en": "Semantic search",
    "de": "Semantische Suche"
  },
  {
    "en": "Embeddings-based retrieval (derived text; opt-in).",
    "de": "Suche mittels Einbettungen (abgeleiteter Text; ausdrückliche Aktivierung)."
  },
  {
    "en": "Content intelligence",
    "de": "Inhaltsanalyse"
  },
  {
    "en": "Derived-text processing (OCR/transcripts) by AI.",
    "de": "KI-Verarbeitung abgeleiteter Texte (OCR/Transkripte)."
  },
  {
    "en": "Case Copilot",
    "de": "Fall-Copilot"
  },
  {
    "en": "Case preparation assistance with validated citations.",
    "de": "Unterstützung bei der Fallvorbereitung mit validierten Zitaten."
  },
  {
    "en": "Reviewer Copilot",
    "de": "Reviewer Copilot"
  },
  {
    "en": "Review preparation; never makes the decision.",
    "de": "Prüfungsvorbereitung; trifft niemals die Entscheidung."
  },
  {
    "en": "Raw content processing",
    "de": "Verarbeitung von Rohinhalten"
  },
  {
    "en": "Allow raw bytes to purpose-specific extractors.",
    "de": "Unverarbeitete Dateiinhalte für zweckgebundene Extraktoren erlauben."
  },
  {
    "en": "Document text extraction.",
    "de": "Textextraktion aus Dokumenten."
  },
  {
    "en": "Transcription",
    "de": "Transkription"
  },
  {
    "en": "Embeddings",
    "de": "Einbettungen"
  },
  {
    "en": "Turn on AI assistance above to choose this.",
    "de": "Aktivieren Sie oben die KI-Unterstützung, um dies auszuwählen."
  },
  {
    "en": "Payment overdue",
    "de": "Zahlung überfällig"
  },
  {
    "en": "Update your payment details in Billing",
    "de": "Aktualisieren Sie Ihre Zahlungsdaten unter „Abrechnung“"
  },
  {
    "en": "Ends",
    "de": "Endet"
  },
  {
    "en": "Renews",
    "de": "Verlängert sich"
  },
  {
    "en": "Privacy notice",
    "de": "Datenschutzhinweise"
  },
  {
    "en": "Cookie policy",
    "de": "Cookie-Richtlinie"
  },
  {
    "en": "Your policy acceptance status could not be checked.",
    "de": "Ihr Richtlinienakzeptanzstatus konnte nicht geprüft werden."
  },
  {
    "en": "Your acceptance could not be recorded. Try again in a moment.",
    "de": "Ihre Zustimmung konnte nicht erfasst werden. Versuchen Sie es gleich erneut."
  },
  {
    "en": "Display name must be 120 characters or fewer.",
    "de": "Der Anzeigename darf höchstens 120 Zeichen enthalten."
  },
  {
    "en": "Profile updated",
    "de": "Profil aktualisiert"
  },
  {
    "en": "Could not save profile. Please try again.",
    "de": "Das Profil konnte nicht gespeichert werden. Versuchen Sie es erneut."
  },
  {
    "en": "English",
    "de": "English"
  },
  {
    "en": "Deutsch",
    "de": "Deutsch"
  },
  {
    "en": "Could not detect your current timezone.",
    "de": "Ihre aktuelle Zeitzone konnte nicht erkannt werden."
  },
  {
    "en": "Preferences saved",
    "de": "Einstellungen gespeichert"
  },
  {
    "en": "Could not save preferences. Please try again.",
    "de": "Die Einstellungen konnten nicht gespeichert werden. Versuchen Sie es erneut."
  },
  {
    "en": "Contract acceptance",
    "de": "Vertragsannahme"
  },
  {
    "en": "Privacy notice acknowledged",
    "de": "Datenschutzhinweise zur Kenntnis genommen"
  },
  {
    "en": "Acknowledgement",
    "de": "Kenntnisnahme"
  },
  {
    "en": "Cookie policy accepted",
    "de": "Cookie-Richtlinie akzeptiert"
  },
  {
    "en": "Consent",
    "de": "Einwilligung"
  },
  {
    "en": "Acceptance",
    "de": "Zustimmung"
  },
  {
    "en": "Ready to download",
    "de": "Zum Download bereit"
  },
  {
    "en": "An export is already active.",
    "de": "Ein Export läuft bereits."
  },
  {
    "en": "Could not request the export.",
    "de": "Der Export konnte nicht angefordert werden."
  },
  {
    "en": "Could not download the export.",
    "de": "Der Export konnte nicht heruntergeladen werden."
  },
  {
    "en": "Your exports could not be loaded, so we can’t show whether one is ready or in progress.",
    "de": "Ihre Exporte konnten nicht geladen werden. Daher lässt sich nicht anzeigen, ob einer bereitsteht oder noch läuft."
  },
  {
    "en": "Blocked — action needed",
    "de": "Blockiert – Handlung erforderlich"
  },
  {
    "en": "Scheduled — cancellation window open",
    "de": "Geplant – Widerrufsfrist läuft"
  },
  {
    "en": "Scheduled",
    "de": "Geplant"
  },
  {
    "en": "Go to Billing",
    "de": "Zur Abrechnung"
  },
  {
    "en": "Manage workspace people",
    "de": "Personen im Arbeitsbereich verwalten"
  },
  {
    "en": "Go to organizations",
    "de": "Zu den Organisationen"
  },
  {
    "en": "Review evidence holds",
    "de": "Aufbewahrungssperren prüfen"
  },
  {
    "en": "Closure is blocked — resolve the items listed above and try again.",
    "de": "Schließung blockiert. Beheben Sie die aufgeführten Punkte und versuchen Sie es erneut."
  },
  {
    "en": "The confirmation phrase does not match.",
    "de": "Der Bestätigungstext stimmt nicht überein."
  },
  {
    "en": "An account closure request is already open.",
    "de": "Ein Antrag auf Kontoschließung ist bereits offen."
  },
  {
    "en": "Could not request account closure.",
    "de": "Die Kontoschließung konnte nicht beantragt werden."
  },
  {
    "en": "Could not cancel the request.",
    "de": "Der Antrag konnte nicht zurückgenommen werden."
  },
  {
    "en": "Type the confirmation phrase exactly as shown to continue.",
    "de": "Geben Sie den Bestätigungstext genau wie angezeigt ein, um fortzufahren."
  },
  {
    "en": "Necessary",
    "de": "Notwendig"
  },
  {
    "en": "Marketing",
    "de": "Marketing"
  },
  {
    "en": "Necessary only",
    "de": "Nur notwendige"
  },
  {
    "en": "The role reference could not be loaded.",
    "de": "Die Rollenübersicht konnte nicht geladen werden."
  },
  {
    "en": "Managed by",
    "de": "Verwaltet durch"
  },
  {
    "en": "Active sessions",
    "de": "Aktive Sitzungen"
  },
  {
    "en": "No workspace is selected",
    "de": "Kein Arbeitsbereich ausgewählt"
  },
  {
    "en": "Choose a workspace, then open its lifecycle again.",
    "de": "Wählen Sie einen Arbeitsbereich und öffnen Sie dessen Lebenszyklus erneut."
  },
  {
    "en": "Loading this workspace’s lifecycle…",
    "de": "Der Lebenszyklus dieses Arbeitsbereichs wird geladen …"
  },
  {
    "en": "This workspace’s lifecycle isn’t available right now.",
    "de": "Der Lebenszyklus dieses Arbeitsbereichs ist derzeit nicht verfügbar."
  },
  {
    "en": "this workspace",
    "de": "dieser Arbeitsbereich"
  },
  {
    "en": "How we collect, use, and protect personal data.",
    "de": "Wie wir personenbezogene Daten erheben, verwenden und schützen."
  },
  {
    "en": "How cookies and similar technologies are used.",
    "de": "Wie Cookies und ähnliche Technologien eingesetzt werden."
  },
  {
    "en": "Data Processing Agreement",
    "de": "Auftragsverarbeitungsvertrag"
  },
  {
    "en": "Our obligations under GDPR and data protection laws.",
    "de": "Unsere Pflichten nach DSGVO und Datenschutzrecht."
  },
  {
    "en": "Third-party service providers we use.",
    "de": "Von uns eingesetzte externe Dienstleister."
  },
  {
    "en": "Missing legal content",
    "de": "Rechtlicher Inhalt fehlt"
  },
  {
    "en": "All statuses",
    "de": "Alle Status"
  },
  {
    "en": "Evidence request sent",
    "de": "Beweismittelanfrage gesendet"
  },
  {
    "en": "Reminder",
    "de": "Erinnerung"
  },
  {
    "en": "Review assignment",
    "de": "Prüfzuweisung"
  },
  {
    "en": "Access removed",
    "de": "Zugriff entfernt"
  },
  {
    "en": "Access suspended",
    "de": "Zugriff gesperrt"
  },
  {
    "en": "Access restored",
    "de": "Zugriff wiederhergestellt"
  },
  {
    "en": "Role changed",
    "de": "Rolle geändert"
  },
  {
    "en": "Ownership received",
    "de": "Eigentümerschaft erhalten"
  },
  {
    "en": "Workspace closed",
    "de": "Arbeitsbereich geschlossen"
  },
  {
    "en": "Unable to load notification log.",
    "de": "Das Benachrichtigungsprotokoll konnte nicht geladen werden."
  },
  {
    "en": "Could not resend.",
    "de": "Erneutes Senden nicht möglich."
  },
  {
    "en": "(no subject)",
    "de": "(kein Betreff)"
  },
  {
    "en": "Sign-in methods, two-factor authentication, active sessions and recent security activity.",
    "de": "Anmeldemethoden, Zwei-Faktor-Authentifizierung, aktive Sitzungen und letzte Sicherheitsaktivitäten."
  },
  {
    "en": "Which updates reach you in-app and by email, plus quiet hours and digest cadence.",
    "de": "Welche Aktualisierungen Sie in der Anwendung und per E-Mail erhalten, einschließlich Ruhezeiten und Häufigkeit der Zusammenfassungen."
  },
  {
    "en": "Manage consent, policy records, data export, and account lifecycle.",
    "de": "Einwilligungen, Richtliniennachweise, Datenexport und Kontolebenszyklus verwalten."
  },
  {
    "en": "Whether AI assistance is available in this workspace, what it may be used for, and the allowance your plan or agreement provides.",
    "de": "Ob KI-Unterstützung in diesem Arbeitsbereich verfügbar ist, wofür sie verwendet werden darf und welches Kontingent Ihr Tarif oder Ihre Vereinbarung vorsieht."
  },
  {
    "en": "Who belongs to this workspace, and how they are invited.",
    "de": "Wer diesem Arbeitsbereich angehört und wie Personen eingeladen werden."
  },
  {
    "en": "How this workspace ends. Workspaces are never deleted: a Personal Workspace closes with its account.",
    "de": "Wie dieser Arbeitsbereich endet. Arbeitsbereiche werden niemals gelöscht. Ein persönlicher Arbeitsbereich schließt gemeinsam mit seinem Konto."
  },
  {
    "en": "How long records are kept, and how they are archived.",
    "de": "Wie lange Datensätze aufbewahrt und wie sie archiviert werden."
  },
  {
    "en": "API access, keys and connected services.",
    "de": "API-Zugriff, Schlüssel und verbundene Dienste."
  },
  {
    "en": "Your plan, seats and storage. Payment is managed on Billing.",
    "de": "Ihr Tarif, Ihre Plätze und Ihr Speicher. Zahlungen verwalten Sie unter „Abrechnung“."
  },
  {
    "en": "Invitations, roles and removals are managed in organization administration, where membership changes are recorded.",
    "de": "Einladungen, Rollen und Entfernungen werden in der Organisationsverwaltung verwaltet; Mitgliedschaftsänderungen werden dort erfasst."
  },
  {
    "en": "Retention schedules, archival and legal holds are governed centrally, so a policy applies the same way to every record it covers.",
    "de": "Aufbewahrungspläne, Archivierung und rechtliche Aufbewahrungssperren werden zentral gesteuert. Eine Richtlinie gilt somit für alle erfassten Datensätze gleichermaßen."
  },
  {
    "en": "API keys, webhook endpoints and connected services are managed together. Keys are shown once when created and never again.",
    "de": "API-Schlüssel, Webhook-Endpunkte und verbundene Dienste werden gemeinsam verwaltet. Schlüssel werden nur einmal bei der Erstellung angezeigt, danach nie wieder."
  },
  {
    "en": "Single sign-on and directory provisioning are configured in the identity console, alongside certificate rotation and connection health.",
    "de": "Zentrale Anmeldung und Verzeichnisbereitstellung werden zusammen mit Zertifikatsrotation und Verbindungszustand in der Identitätskonsole eingerichtet."
  },
  {
    "en": "Everything that happened in this organization — by whom, to what, and when — is recorded in the Audit & Transparency Center. Your own sign-ins and account events are on the Security page.",
    "de": "Alle Vorgänge in dieser Organisation – durch wen, woran und wann – werden im Audit & Transparency Center erfasst. Ihre eigenen Anmeldungen und Kontoereignisse finden Sie auf der Sicherheitsseite."
  },
  {
    "en": "Manage policies",
    "de": "Richtlinien verwalten"
  },
  {
    "en": "Manage SSO",
    "de": "SSO verwalten"
  },
  {
    "en": "View audit log",
    "de": "Prüfprotokoll ansehen"
  },
  {
    "en": "Your role in this workspace does not include reviewer criteria.",
    "de": "Ihre Rolle in diesem Arbeitsbereich umfasst keine Prüfkriterien."
  },
  {
    "en": "The criteria catalog is unavailable right now.",
    "de": "Der Kriterienkatalog ist derzeit nicht verfügbar."
  },
  {
    "en": "That action conflicts with the set's current state (e.g. a draft already exists, or the version is already published).",
    "de": "Diese Aktion widerspricht dem aktuellen Zustand des Katalogs, etwa weil bereits ein Entwurf vorhanden oder die Version schon veröffentlicht ist."
  },
  {
    "en": "Retired",
    "de": "Außer Betrieb"
  },
  {
    "en": "No criteria differences.",
    "de": "Keine Unterschiede zwischen den Kriterien."
  },
  {
    "en": "The draft could not be loaded.",
    "de": "Der Entwurf konnte nicht geladen werden."
  },
  {
    "en": "Version title and every criterion key/title are required.",
    "de": "Ein Versionstitel sowie Schlüssel und Titel jedes Kriteriums sind erforderlich."
  },
  {
    "en": "This draft changed on the server and the latest state could not be loaded.",
    "de": "Der Entwurf wurde auf dem Server geändert; der aktuelle Stand konnte nicht geladen werden."
  },
  {
    "en": "The draft could not be saved.",
    "de": "Der Entwurf konnte nicht gespeichert werden."
  },
  {
    "en": "The latest version could not be loaded.",
    "de": "Die neueste Version konnte nicht geladen werden."
  },
  {
    "en": "Saving as a new draft failed. Reload the latest version and try again.",
    "de": "Das Speichern als neuer Entwurf ist fehlgeschlagen. Laden Sie die neueste Version und versuchen Sie es erneut."
  },
  {
    "en": "Say what the reviewer should check.",
    "de": "Beschreiben Sie, was die prüfende Person kontrollieren soll."
  },
  {
    "en": "Each key must be different.",
    "de": "Jeder Schlüssel muss eindeutig sein."
  },
  {
    "en": "Some fields need attention. Fix the highlighted fields, then create the draft.",
    "de": "Einige Felder benötigen Ihre Aufmerksamkeit. Korrigieren Sie die markierten Felder und erstellen Sie den Entwurf erneut."
  },
  {
    "en": "Could not create the criteria set.",
    "de": "Der Kriterienkatalog konnte nicht erstellt werden."
  },
  {
    "en": "Escape",
    "de": "Escape"
  },
  {
    "en": "Tab",
    "de": "Tab"
  },
  {
    "en": "Granted access — no active billing subscription",
    "de": "Gewährter Zugriff – kein aktives Abrechnungsabonnement"
  },
  {
    "en": "Billed by agreement",
    "de": "Abrechnung nach Vereinbarung"
  },
  {
    "en": "Pay per evidence record",
    "de": "Zahlung je Beweisdatensatz"
  },
  {
    "en": "No subscription",
    "de": "Kein Abonnement"
  },
  {
    "en": "In the last 30 days",
    "de": "In den letzten 30 Tagen"
  },
  {
    "en": "Lifetime",
    "de": "Gesamter Zeitraum"
  },
  {
    "en": "Your agreement sets this allowance.",
    "de": "Ihre Vereinbarung legt dieses Kontingent fest."
  },
  {
    "en": "AI operations",
    "de": "KI-Vorgänge"
  },
  {
    "en": "Resets each month",
    "de": "Wird monatlich zurückgesetzt"
  },
  {
    "en": "Available on Pro and Team",
    "de": "In Pro und Team verfügbar"
  },
  {
    "en": "Rolling 30-day window",
    "de": "Gleitender Zeitraum von 30 Tagen"
  },
  {
    "en": "Collaboration teams",
    "de": "Zusammenarbeitsteams"
  },
  {
    "en": "Unexpected PayPal approval URL",
    "de": "Unerwartete PayPal-Genehmigungs-URL"
  },
  {
    "en": "Unexpected Stripe checkout URL",
    "de": "Unerwartete Stripe-Kaufabwicklungs-URL"
  },
  {
    "en": "Checkout did not return an approval destination",
    "de": "Die Kaufabwicklung hat kein Genehmigungsziel zurückgegeben"
  },
  {
    "en": "We could not start checkout. Please try again in a moment.",
    "de": "Die Kaufabwicklung konnte nicht gestartet werden. Versuchen Sie es gleich erneut."
  },
  {
    "en": "PayPal shows that checkout as approved and being processed. PROOVRA applies it as soon as PayPal completes it — there is nothing to pay again.",
    "de": "PayPal meldet die Kaufabwicklung als genehmigt und in Bearbeitung. PROOVRA übernimmt sie nach Abschluss durch PayPal. Sie müssen nichts erneut bezahlen."
  },
  {
    "en": "We could not resolve the pending PayPal approval. Nothing has changed.",
    "de": "Die ausstehende PayPal-Genehmigung konnte nicht geklärt werden. Es wurde nichts geändert."
  },
  {
    "en": "Choose a size",
    "de": "Größe auswählen"
  },
  {
    "en": "Offer changed",
    "de": "Angebot geändert"
  },
  {
    "en": "Refresh Billing and choose the storage offer again.",
    "de": "Aktualisieren Sie „Abrechnung“ und wählen Sie das Speicherangebot erneut."
  },
  {
    "en": "Buy evidence credits",
    "de": "Beweismittelguthaben kaufen"
  },
  {
    "en": "Choose your plan",
    "de": "Tarif auswählen"
  },
  {
    "en": "Each credit records one more evidence item once your included allowance is used.",
    "de": "Jede Guthabeneinheit ermöglicht einen weiteren Beweismitteleintrag, sobald Ihr enthaltenes Kontingent aufgebraucht ist."
  },
  {
    "en": "Continue to payment",
    "de": "Weiter zur Zahlung"
  },
  {
    "en": "PayPal only right now",
    "de": "Derzeit nur PayPal"
  },
  {
    "en": "Card only right now",
    "de": "Derzeit nur Karte"
  },
  {
    "en": "Access details",
    "de": "Zugriffsdetails"
  },
  {
    "en": "Manage plan",
    "de": "Tarif verwalten"
  },
  {
    "en": "Access until",
    "de": "Zugriff bis"
  },
  {
    "en": "Awaiting confirmation from your payment provider",
    "de": "Bestätigung Ihres Zahlungsanbieters wird erwartet"
  },
  {
    "en": "PayPal ends a subscription immediately: your plan moves to Free when PayPal confirms the cancellation.",
    "de": "PayPal beendet ein Abonnement sofort. Ihr Tarif wechselt zum kostenlosen Tarif, sobald PayPal die Kündigung bestätigt."
  },
  {
    "en": "Your plan will move to Free once your payment provider confirms; we will tell you the exact date then.",
    "de": "Ihr Tarif wechselt zum kostenlosen Tarif, sobald Ihr Zahlungsanbieter dies bestätigt. Das genaue Datum teilen wir Ihnen anschließend mit."
  },
  {
    "en": "Credit or debit card",
    "de": "Kredit- oder Debitkarte"
  },
  {
    "en": "Activated",
    "de": "Aktiviert"
  },
  {
    "en": "Owner invitation pending",
    "de": "Eigentümereinladung ausstehend"
  },
  {
    "en": "An organization owner has been invited and has not completed setup yet.",
    "de": "Ein Organisationseigentümer wurde eingeladen und hat die Einrichtung noch nicht abgeschlossen."
  },
  {
    "en": "Owner setup required",
    "de": "Einrichtung durch den Eigentümer erforderlich"
  },
  {
    "en": "Effective from",
    "de": "Wirksam ab"
  },
  {
    "en": "Term ended",
    "de": "Laufzeit beendet"
  },
  {
    "en": "Term ends",
    "de": "Laufzeit endet"
  },
  {
    "en": "Seats covered",
    "de": "Abgedeckte Plätze"
  },
  {
    "en": "Contracted seats",
    "de": "Vertraglich vereinbarte Plätze"
  },
  {
    "en": "Storage covered",
    "de": "Abgedeckter Speicher"
  },
  {
    "en": "Contracted storage",
    "de": "Vertraglich vereinbarter Speicher"
  },
  {
    "en": "Region on agreement (does not set where data is stored)",
    "de": "Region laut Vereinbarung (legt den Speicherort der Daten nicht fest)"
  },
  {
    "en": "Payments recorded against your organization's agreement.",
    "de": "Im Rahmen Ihrer Organisationsvereinbarung erfasste Zahlungen."
  },
  {
    "en": "No payment has been completed on this account yet. The purchases above appear here once the provider confirms a payment.",
    "de": "Für dieses Konto wurde noch keine Zahlung abgeschlossen. Die oben aufgeführten Käufe erscheinen hier, sobald der Anbieter eine Zahlung bestätigt."
  },
  {
    "en": "Date unavailable",
    "de": "Datum nicht verfügbar"
  },
  {
    "en": "your payment provider",
    "de": "Ihr Zahlungsanbieter"
  },
  {
    "en": "by card",
    "de": "per Karte"
  },
  {
    "en": "with PayPal",
    "de": "mit PayPal"
  },
  {
    "en": "with your payment provider",
    "de": "mit Ihrem Zahlungsanbieter"
  },
  {
    "en": "We could not check this purchase just now. Try again in a moment.",
    "de": "Dieser Kauf konnte gerade nicht geprüft werden. Versuchen Sie es gleich erneut."
  },
  {
    "en": "Abandoning only removes this from PROOVRA's open purchases. It does not cancel anything at the payment provider.",
    "de": "Das Verwerfen entfernt den Kauf nur aus den offenen Käufen in PROOVRA. Beim Zahlungsanbieter wird dadurch nichts gekündigt."
  },
  {
    "en": "We could not abandon this purchase just now. It is still open.",
    "de": "Dieser Kauf konnte gerade nicht verworfen werden. Er bleibt offen."
  },
  {
    "en": "Workspace usage & quotas",
    "de": "Nutzung und Kontingente des Arbeitsbereichs"
  },
  {
    "en": "This workspace's analysis usage and limits.",
    "de": "Analysenutzung und Grenzwerte dieses Arbeitsbereichs."
  },
  {
    "en": "Billing could not be loaded just now.",
    "de": "Die Abrechnung konnte gerade nicht geladen werden."
  },
  {
    "en": "This billing account could not be loaded.",
    "de": "Dieses Abrechnungskonto konnte nicht geladen werden."
  },
  {
    "en": "You left Stripe checkout before paying. Closing it removes it from PROOVRA's open purchases.",
    "de": "Sie haben die Stripe-Kaufabwicklung vor der Zahlung verlassen. Das Schließen entfernt den Vorgang aus den offenen Käufen in PROOVRA."
  },
  {
    "en": "We still could not stop every add-on. Support has been notified and is looking at it.",
    "de": "Es konnten weiterhin nicht alle Erweiterungen beendet werden. Der Support wurde benachrichtigt und prüft den Vorgang."
  },
  {
    "en": "We asked your payment provider again. We will keep retrying until it confirms.",
    "de": "Wir haben Ihren Zahlungsanbieter erneut angefragt und versuchen es weiter, bis er bestätigt."
  },
  {
    "en": "We could not reach your payment provider. Nothing has changed — we will keep retrying automatically.",
    "de": "Ihr Zahlungsanbieter konnte nicht erreicht werden. Es wurde nichts geändert. Wir versuchen es automatisch weiter."
  },
  {
    "en": "Keep it cancelling",
    "de": "Kündigung beibehalten"
  },
  {
    "en": "We could not restart this subscription. Nothing has changed; it is still set to end.",
    "de": "Dieses Abonnement konnte nicht wiederaufgenommen werden. Es wurde nichts geändert; die Beendigung bleibt geplant."
  },
  {
    "en": "unexpected payment page",
    "de": "unerwartete Zahlungsseite"
  },
  {
    "en": "We could not open your payment provider's billing page. Nothing has changed.",
    "de": "Die Abrechnungsseite Ihres Zahlungsanbieters konnte nicht geöffnet werden. Es wurde nichts geändert."
  },
  {
    "en": "Keep subscription",
    "de": "Abonnement behalten"
  },
  {
    "en": "Your plan is cancelled, but a storage add-on could not be stopped. Please contact support — it may still be charging.",
    "de": "Ihr Tarif wurde gekündigt, eine Speichererweiterung konnte jedoch nicht beendet werden. Wenden Sie sich an den Support; sie könnte weiterhin berechnet werden."
  },
  {
    "en": "Cancelled with your payment provider.",
    "de": "Bei Ihrem Zahlungsanbieter gekündigt."
  },
  {
    "en": "We could not confirm this cancellation with your payment provider. Check Billing in a few minutes before trying again.",
    "de": "Die Kündigung konnte beim Zahlungsanbieter nicht bestätigt werden. Prüfen Sie die Abrechnung in einigen Minuten, bevor Sie es erneut versuchen."
  },
  {
    "en": "We checked with your provider and updated this payment.",
    "de": "Wir haben beim Anbieter nachgefragt und diese Zahlung aktualisiert."
  },
  {
    "en": "We couldn't verify this payment with your payment provider. Its status is still pending and nothing was changed in PROOVRA.",
    "de": "Die Zahlung konnte beim Zahlungsanbieter nicht verifiziert werden. Ihr Status bleibt ausstehend; in PROOVRA wurde nichts geändert."
  },
  {
    "en": "Your payment provider could not find this payment attempt. It stays pending in PROOVRA until you re-check it or abandon the local attempt.",
    "de": "Ihr Zahlungsanbieter konnte diesen Zahlungsversuch nicht finden. Er bleibt in PROOVRA ausstehend, bis Sie ihn erneut prüfen oder den lokalen Versuch verwerfen."
  },
  {
    "en": "We could not verify this payment because our connection to the payment provider needs attention. Our team has been notified. Nothing was changed in PROOVRA.",
    "de": "Die Zahlung konnte nicht verifiziert werden, weil unsere Verbindung zum Zahlungsanbieter geprüft werden muss. Unser Team wurde benachrichtigt. In PROOVRA wurde nichts geändert."
  },
  {
    "en": "This payment is still open with your provider. Use Resume payment to finish it.",
    "de": "Diese Zahlung ist beim Anbieter noch offen. Schließen Sie sie über „Zahlung fortsetzen“ ab."
  },
  {
    "en": "Your provider reports no change to this payment.",
    "de": "Ihr Anbieter meldet keine Änderung an dieser Zahlung."
  },
  {
    "en": "We could not check this payment with your provider. Nothing has changed — try again in a moment.",
    "de": "Die Zahlung konnte beim Anbieter nicht geprüft werden. Es wurde nichts geändert. Versuchen Sie es gleich erneut."
  },
  {
    "en": "Stop this payment?",
    "de": "Diese Zahlung stoppen?"
  },
  {
    "en": "We will ask your payment provider to close it. It has not been paid, so nothing is being reversed. The record stays in your billing history.",
    "de": "Wir bitten Ihren Zahlungsanbieter, sie zu schließen. Sie wurde noch nicht bezahlt; es wird daher nichts rückgängig gemacht. Der Eintrag bleibt in Ihrem Abrechnungsverlauf."
  },
  {
    "en": "Stop payment",
    "de": "Zahlung stoppen"
  },
  {
    "en": "Leave it open",
    "de": "Offen lassen"
  },
  {
    "en": "Your provider reports this payment had already finished. Nothing was changed.",
    "de": "Ihr Anbieter meldet, dass diese Zahlung bereits abgeschlossen war. Es wurde nichts geändert."
  },
  {
    "en": "Your provider has closed this payment. Nothing was charged.",
    "de": "Ihr Anbieter hat diese Zahlung geschlossen. Es wurde nichts berechnet."
  },
  {
    "en": "We could not reach your payment provider, so this payment is unchanged in PROOVRA.",
    "de": "Ihr Zahlungsanbieter konnte nicht erreicht werden. Diese Zahlung bleibt in PROOVRA unverändert."
  },
  {
    "en": "This payment attempt was removed from your active Billing view. Nothing was canceled or changed at your payment provider.",
    "de": "Dieser Zahlungsversuch wurde aus Ihrer aktiven Abrechnungsansicht entfernt. Beim Zahlungsanbieter wurde nichts gekündigt oder geändert."
  },
  {
    "en": "Your payment provider told us what actually happened to this payment, so we recorded that instead.",
    "de": "Ihr Zahlungsanbieter hat den tatsächlichen Verlauf dieser Zahlung gemeldet; wir haben stattdessen diesen erfasst."
  },
  {
    "en": "This payment had already finished. Nothing was changed.",
    "de": "Diese Zahlung war bereits abgeschlossen. Es wurde nichts geändert."
  },
  {
    "en": "This payment attempt is unchanged.",
    "de": "Dieser Zahlungsversuch bleibt unverändert."
  },
  {
    "en": "Your payment provider could not be reached. This will remove the attempt from your active Billing view only.",
    "de": "Ihr Zahlungsanbieter konnte nicht erreicht werden. Dies entfernt den Versuch nur aus Ihrer aktiven Abrechnungsansicht."
  },
  {
    "en": "If your provider later confirms a completed payment, PROOVRA will record it.",
    "de": "Bestätigt Ihr Anbieter später eine abgeschlossene Zahlung, erfasst PROOVRA sie."
  },
  {
    "en": "Keep pending",
    "de": "Ausstehend lassen"
  },
  {
    "en": "We could not complete that just now. This payment attempt is unchanged in PROOVRA.",
    "de": "Der Vorgang konnte gerade nicht abgeschlossen werden. Dieser Zahlungsversuch bleibt in PROOVRA unverändert."
  },
  {
    "en": "We could not check with your payment provider. Your billing records are unchanged — try again in a moment.",
    "de": "Ihr Zahlungsanbieter konnte nicht abgefragt werden. Ihre Abrechnungsdaten bleiben unverändert. Versuchen Sie es gleich erneut."
  },
  {
    "en": "Keep current plan",
    "de": "Aktuellen Tarif behalten"
  },
  {
    "en": "We could not confirm this plan change with your payment provider. Check Billing in a few minutes before trying again.",
    "de": "Der Tarifwechsel konnte beim Zahlungsanbieter nicht bestätigt werden. Prüfen Sie die Abrechnung in einigen Minuten, bevor Sie es erneut versuchen."
  },
  {
    "en": "Cancel this storage add-on?",
    "de": "Diese Speichererweiterung kündigen?"
  },
  {
    "en": "It stops renewing at your provider. Evidence already stored is never deleted by cancelling an add-on — but if you are over your remaining capacity you will not be able to record new evidence until you free space or add capacity back.",
    "de": "Die Verlängerung beim Anbieter wird beendet. Bereits gespeicherte Beweismittel werden durch die Kündigung niemals gelöscht. Überschreiten Sie jedoch Ihre verbleibende Kapazität, können Sie erst nach Freigabe von Speicher oder erneuter Erweiterung neue Beweismittel erfassen."
  },
  {
    "en": "Cancel add-on",
    "de": "Erweiterung kündigen"
  },
  {
    "en": "Keep add-on",
    "de": "Erweiterung behalten"
  },
  {
    "en": "Storage add-on cancelled",
    "de": "Speichererweiterung gekündigt"
  },
  {
    "en": "We could not check this purchase just now. Nothing was changed.",
    "de": "Dieser Kauf konnte gerade nicht geprüft werden. Es wurde nichts geändert."
  },
  {
    "en": "We could not abandon this purchase just now. Nothing was changed.",
    "de": "Dieser Kauf konnte gerade nicht verworfen werden. Es wurde nichts geändert."
  },
  {
    "en": "Could not complete the action. Try again.",
    "de": "Die Aktion konnte nicht abgeschlossen werden. Versuchen Sie es erneut."
  },
  {
    "en": "You don't have permission to view this member's removal impact.",
    "de": "Sie dürfen die Auswirkungen der Entfernung dieses Mitglieds nicht ansehen."
  },
  {
    "en": "This member is no longer in the workspace — refresh the page.",
    "de": "Dieses Mitglied gehört dem Arbeitsbereich nicht mehr an. Aktualisieren Sie die Seite."
  },
  {
    "en": "This member still owns active records. Pick a transfer target above before removing.",
    "de": "Dieses Mitglied besitzt noch aktive Datensätze. Wählen Sie vor der Entfernung oben ein Übertragungsziel."
  },
  {
    "en": "That transfer target isn't eligible anymore — refresh and try again.",
    "de": "Dieses Übertragungsziel ist nicht mehr zulässig. Aktualisieren Sie die Seite und versuchen Sie es erneut."
  },
  {
    "en": "You don't have permission to remove members from this workspace.",
    "de": "Sie dürfen keine Mitglieder aus diesem Arbeitsbereich entfernen."
  },
  {
    "en": "case assignment",
    "de": "Fallzuweisung"
  },
  {
    "en": "case assignments",
    "de": "Fallzuweisungen"
  },
  {
    "en": "restricted case",
    "de": "eingeschränkter Fall"
  },
  {
    "en": "restricted cases",
    "de": "eingeschränkte Fälle"
  },
  {
    "en": "They hold no reviews, escalations, case assignments or restricted-case access here.",
    "de": "Diese Person hat hier keine Prüfungen, Eskalationen, Fallzuweisungen oder Zugriffe auf eingeschränkte Fälle."
  },
  {
    "en": "the workspace",
    "de": "der Arbeitsbereich"
  },
  {
    "en": "The offer could not be accepted. Nothing changed.",
    "de": "Das Angebot konnte nicht angenommen werden. Es wurde nichts geändert."
  },
  {
    "en": "Offer declined. Ownership did not change.",
    "de": "Angebot abgelehnt. Die Eigentümerschaft hat sich nicht geändert."
  },
  {
    "en": "The offer could not be declined.",
    "de": "Das Angebot konnte nicht abgelehnt werden."
  },
  {
    "en": "a workspace",
    "de": "ein Arbeitsbereich"
  },
  {
    "en": "External collaborator",
    "de": "Externe mitwirkende Person"
  },
  {
    "en": "(unknown case)",
    "de": "(unbekannter Fall)"
  },
  {
    "en": "an unnamed case",
    "de": "ein unbenannter Fall"
  },
  {
    "en": "Could not load external collaborators.",
    "de": "Externe Mitwirkende konnten nicht geladen werden."
  },
  {
    "en": "The removal was accepted, but the reloaded access review still lists this grant. Reload the page before trying again.",
    "de": "Die Entfernung wurde angenommen, aber die neu geladene Zugriffsprüfung führt diese Freigabe weiterhin auf. Laden Sie vor einem erneuten Versuch die Seite neu."
  },
  {
    "en": "The removal was accepted, but the access review could not be reloaded to confirm it. Reload the page to check.",
    "de": "Die Entfernung wurde angenommen, aber die Zugriffsprüfung konnte zur Bestätigung nicht neu geladen werden. Laden Sie die Seite zur Kontrolle neu."
  },
  {
    "en": "The access could not be removed. Nothing was changed.",
    "de": "Der Zugriff konnte nicht entfernt werden. Es wurde nichts geändert."
  },
  {
    "en": "Closure requested. The cancellation window is now open.",
    "de": "Schließung beantragt. Die Widerrufsfrist läuft jetzt."
  },
  {
    "en": "Closure is blocked — resolve the listed items and try again.",
    "de": "Schließung blockiert. Beheben Sie die aufgeführten Punkte und versuchen Sie es erneut."
  },
  {
    "en": "Could not request closure.",
    "de": "Die Schließung konnte nicht beantragt werden."
  },
  {
    "en": "Closure request cancelled. This workspace stays open.",
    "de": "Schließungsantrag zurückgenommen. Dieser Arbeitsbereich bleibt geöffnet."
  },
  {
    "en": "Workspace reopened. Your owner access is back; other members, API credentials and webhooks stay revoked until you restore them explicitly.",
    "de": "Arbeitsbereich erneut geöffnet. Ihr Eigentümerzugriff ist wiederhergestellt. Andere Mitglieder, API-Zugangsdaten und Webhooks bleiben widerrufen, bis Sie sie ausdrücklich wiederherstellen."
  },
  {
    "en": "You don't have permission to reopen this workspace. Only its owner can.",
    "de": "Sie dürfen diesen Arbeitsbereich nicht erneut öffnen. Das darf nur sein Eigentümer."
  },
  {
    "en": "There is nothing to reopen: either a closure request is still open — cancel that instead — or this workspace was never closed.",
    "de": "Es gibt nichts erneut zu öffnen. Entweder ist noch ein Schließungsantrag offen – nehmen Sie diesen zurück – oder der Arbeitsbereich wurde nie geschlossen."
  },
  {
    "en": "Could not reopen this workspace. Nothing was changed.",
    "de": "Dieser Arbeitsbereich konnte nicht erneut geöffnet werden. Es wurde nichts geändert."
  },
  {
    "en": "Member",
    "de": "Mitglied"
  },
  {
    "en": "Viewer",
    "de": "Betrachter"
  },
  {
    "en": "Other role",
    "de": "Andere Rolle"
  },
  {
    "en": "Nothing they hold is released: their reviews, escalations and case assignments stay with them.",
    "de": "Es wird keine Zuständigkeit freigegeben. Prüfungen, Eskalationen und Fallzuweisungen verbleiben bei dieser Person."
  },
  {
    "en": "other work item",
    "de": "weiterer Arbeitseintrag"
  },
  {
    "en": "other work items",
    "de": "weitere Arbeitseinträge"
  },
  {
    "en": "You no longer have access to this workspace's members. Reload the page or switch workspace.",
    "de": "Sie haben keinen Zugriff mehr auf die Mitglieder dieses Arbeitsbereichs. Laden Sie die Seite neu oder wechseln Sie den Arbeitsbereich."
  },
  {
    "en": "The member list could not be loaded.",
    "de": "Die Mitgliederliste konnte nicht geladen werden."
  },
  {
    "en": "More members could not be loaded. Try again.",
    "de": "Weitere Mitglieder konnten nicht geladen werden. Versuchen Sie es erneut."
  },
  {
    "en": "The member was removed, but the list could not be reloaded to confirm it. Reload the page.",
    "de": "Das Mitglied wurde entfernt, aber die Liste konnte zur Bestätigung nicht neu geladen werden. Laden Sie die Seite neu."
  },
  {
    "en": "The removal was accepted, but the reloaded list still shows this person. Reload the page before trying again.",
    "de": "Die Entfernung wurde angenommen, aber die neu geladene Liste zeigt diese Person weiterhin. Laden Sie vor einem erneuten Versuch die Seite neu."
  },
  {
    "en": "Member removed",
    "de": "Mitglied entfernt"
  },
  {
    "en": "Leave this workspace?",
    "de": "Diesen Arbeitsbereich verlassen?"
  },
  {
    "en": "You lose access to this workspace and everything shared with you in it. Records you own here must be handed over first. Your own account and Personal Space are not affected.",
    "de": "Sie verlieren den Zugriff auf diesen Arbeitsbereich und alle darin mit Ihnen geteilten Inhalte. Eigene Datensätze müssen Sie zuerst übergeben. Ihr eigenes Konto und Ihr persönlicher Bereich bleiben unberührt."
  },
  {
    "en": "Leave workspace",
    "de": "Arbeitsbereich verlassen"
  },
  {
    "en": "You left this workspace.",
    "de": "Sie haben diesen Arbeitsbereich verlassen."
  },
  {
    "en": "You still own evidence or cases in this workspace. Ask an administrator to take them over before you leave.",
    "de": "Sie besitzen noch Beweismittel oder Fälle in diesem Arbeitsbereich. Bitten Sie einen Administrator, sie vor Ihrem Austritt zu übernehmen."
  },
  {
    "en": "You could not leave this workspace.",
    "de": "Sie konnten diesen Arbeitsbereich nicht verlassen."
  },
  {
    "en": "Change role",
    "de": "Rolle ändern"
  },
  {
    "en": "The role change was accepted, but the member list could not be reloaded to confirm it.",
    "de": "Die Rollenänderung wurde angenommen, aber die Mitgliederliste konnte zur Bestätigung nicht neu geladen werden."
  },
  {
    "en": "The role change was accepted, but the reloaded list shows a different role. Reload before trying again.",
    "de": "Die Rollenänderung wurde angenommen, aber die neu geladene Liste zeigt eine andere Rolle. Laden Sie die Seite vor einem erneuten Versuch neu."
  },
  {
    "en": "Search by name",
    "de": "Nach Namen suchen"
  },
  {
    "en": "Nobody here matches that",
    "de": "Keine passende Person"
  },
  {
    "en": "Nobody has access to this workspace yet",
    "de": "Noch niemand hat Zugriff auf diesen Arbeitsbereich"
  },
  {
    "en": "Try a different name, address or status.",
    "de": "Versuchen Sie einen anderen Namen, eine andere Adresse oder einen anderen Status."
  },
  {
    "en": "Try a different name or status.",
    "de": "Versuchen Sie einen anderen Namen oder Status."
  },
  {
    "en": "Invite a colleague to give them access to this workspace's evidence, cases and reports.",
    "de": "Laden Sie einen Kollegen ein, um ihm Zugriff auf Beweismittel, Fälle und Berichte dieses Arbeitsbereichs zu geben."
  },
  {
    "en": "Not in any Collaboration Team yet — no access to team-granted cases or team tasks until added to one.",
    "de": "Noch in keinem Zusammenarbeitsteam. Bis zur Aufnahme besteht kein Zugriff auf durch Teams freigegebene Fälle oder Teamaufgaben."
  },
  {
    "en": "Owner manages",
    "de": "Vom Eigentümer verwaltet"
  },
  {
    "en": "Showing",
    "de": "Angezeigt:"
  },
  {
    "en": "That didn't verify. Try again.",
    "de": "Die Verifizierung ist fehlgeschlagen. Versuchen Sie es erneut."
  },
  {
    "en": "That person already owns this workspace.",
    "de": "Diese Person besitzt diesen Arbeitsbereich bereits."
  },
  {
    "en": "A Personal Workspace belongs to its account and can't change owners.",
    "de": "Ein persönlicher Arbeitsbereich gehört zu seinem Konto; seine Eigentümerschaft kann nicht übertragen werden."
  },
  {
    "en": "This workspace belongs to an organization; its ownership is managed by the organization.",
    "de": "Dieser Arbeitsbereich gehört einer Organisation. Seine Eigentümerschaft wird durch die Organisation verwaltet."
  },
  {
    "en": "This workspace's type couldn't be confirmed, so ownership wasn't transferred. Nothing was changed.",
    "de": "Der Typ dieses Arbeitsbereichs konnte nicht bestätigt werden. Die Eigentümerschaft wurde daher nicht übertragen. Es wurde nichts geändert."
  },
  {
    "en": "You don't have permission to transfer this workspace. Only its owner can.",
    "de": "Sie dürfen diesen Arbeitsbereich nicht übertragen. Das darf nur sein Eigentümer."
  },
  {
    "en": "This workspace no longer exists.",
    "de": "Dieser Arbeitsbereich existiert nicht mehr."
  },
  {
    "en": "Too many verification attempts. Wait a minute and try again.",
    "de": "Zu viele Verifizierungsversuche. Warten Sie eine Minute und versuchen Sie es erneut."
  },
  {
    "en": "Could not transfer ownership. Nothing was changed.",
    "de": "Die Eigentümerschaft konnte nicht übertragen werden. Es wurde nichts geändert."
  },
  {
    "en": "Ownership offer withdrawn. Nothing changed.",
    "de": "Übertragungsangebot zurückgezogen. Es wurde nichts geändert."
  },
  {
    "en": "The offer could not be withdrawn.",
    "de": "Das Angebot konnte nicht zurückgezogen werden."
  },
  {
    "en": "Selected member",
    "de": "Ausgewähltes Mitglied"
  },
  {
    "en": "Choose the member who should own this workspace.",
    "de": "Wählen Sie das Mitglied, das diesen Arbeitsbereich besitzen soll."
  },
  {
    "en": "the new owner",
    "de": "der neue Eigentümer"
  },
  {
    "en": "No active member matches that search.",
    "de": "Kein aktives Mitglied entspricht dieser Suche."
  },
  {
    "en": "the selected member",
    "de": "das ausgewählte Mitglied"
  },
  {
    "en": "That invitation no longer exists. The list has been reloaded.",
    "de": "Diese Einladung existiert nicht mehr. Die Liste wurde neu geladen."
  },
  {
    "en": "This invitation was already resent several times today. Try again tomorrow, or revoke it and send a new one.",
    "de": "Diese Einladung wurde heute bereits mehrfach erneut gesendet. Versuchen Sie es morgen erneut oder widerrufen Sie sie und senden Sie eine neue."
  },
  {
    "en": "Personal Workspace",
    "de": "Persönlicher Arbeitsbereich"
  },
  {
    "en": "Owned Workspace",
    "de": "Eigener Arbeitsbereich"
  },
  {
    "en": "Organization Workspace",
    "de": "Organisationsarbeitsbereich"
  },
  {
    "en": "Invitation sent",
    "de": "Einladung gesendet"
  },
  {
    "en": "Invitation revoked",
    "de": "Einladung widerrufen"
  },
  {
    "en": "Invitation accepted",
    "de": "Einladung angenommen"
  },
  {
    "en": "Person added",
    "de": "Person hinzugefügt"
  },
  {
    "en": "Person removed",
    "de": "Person entfernt"
  },
  {
    "en": "Workspace renamed",
    "de": "Arbeitsbereich umbenannt"
  },
  {
    "en": "Case linked",
    "de": "Fall verknüpft"
  },
  {
    "en": "Case removed",
    "de": "Fall entfernt"
  },
  {
    "en": "Review decision recorded",
    "de": "Prüfentscheidung erfasst"
  },
  {
    "en": "Review stage changed",
    "de": "Prüfphase geändert"
  },
  {
    "en": "Reviewer note added",
    "de": "Prüfnotiz hinzugefügt"
  },
  {
    "en": "Reviewer governance updated",
    "de": "Prüf-Governance aktualisiert"
  },
  {
    "en": "Reviewer SLA policy updated",
    "de": "SLA-Richtlinie der Prüfenden aktualisiert"
  },
  {
    "en": "Workspace reopened",
    "de": "Arbeitsbereich erneut geöffnet"
  },
  {
    "en": "Workspace suspended",
    "de": "Arbeitsbereich gesperrt"
  },
  {
    "en": "Workspace resumed",
    "de": "Arbeitsbereich fortgesetzt"
  },
  {
    "en": "Ownership transferred",
    "de": "Eigentümerschaft übertragen"
  },
  {
    "en": "API key created",
    "de": "API-Schlüssel erstellt"
  },
  {
    "en": "API key revoked",
    "de": "API-Schlüssel widerrufen"
  },
  {
    "en": "API key rotated",
    "de": "API-Schlüssel rotiert"
  },
  {
    "en": "API key expiry changed",
    "de": "Ablauf des API-Schlüssels geändert"
  },
  {
    "en": "Webhook secret rotated",
    "de": "Webhook-Geheimnis rotiert"
  },
  {
    "en": "Webhook test sent",
    "de": "Webhook-Test gesendet"
  },
  {
    "en": "Webhook delivery retried",
    "de": "Webhook-Zustellung erneut versucht"
  },
  {
    "en": "Workspace name updated",
    "de": "Name des Arbeitsbereichs aktualisiert"
  },
  {
    "en": "The invitation could not be resent.",
    "de": "Die Einladung konnte nicht erneut gesendet werden."
  },
  {
    "en": "The invitation was resent, but the invitation list could not be reloaded to confirm it. Reload the page.",
    "de": "Die Einladung wurde erneut gesendet, aber die Einladungsliste konnte zur Bestätigung nicht neu geladen werden. Laden Sie die Seite neu."
  },
  {
    "en": "The resend was accepted, but the reloaded list no longer shows this invitation. Reload before trying again.",
    "de": "Das erneute Senden wurde angenommen, aber die neu geladene Liste zeigt diese Einladung nicht mehr. Laden Sie die Seite vor einem erneuten Versuch neu."
  },
  {
    "en": "this invite",
    "de": "diese Einladung"
  },
  {
    "en": "Invite deleted",
    "de": "Einladung gelöscht"
  },
  {
    "en": "Workspace not found, or you no longer have access to it.",
    "de": "Arbeitsbereich nicht gefunden oder Sie haben keinen Zugriff mehr darauf."
  },
  {
    "en": "Ask the workspace owner about seats.",
    "de": "Fragen Sie den Eigentümer des Arbeitsbereichs nach freien Plätzen."
  },
  {
    "en": "This invitation is being revoked.",
    "de": "Diese Einladung wird widerrufen."
  },
  {
    "en": "this member",
    "de": "dieses Mitglied"
  },
  {
    "en": "status unknown",
    "de": "Status unbekannt"
  },
  {
    "en": "in the selected period",
    "de": "im ausgewählten Zeitraum"
  },
  {
    "en": "Unable to load analytics.",
    "de": "Die Analysen konnten nicht geladen werden."
  },
  {
    "en": "Your session has ended. Sign in again to view operational analytics.",
    "de": "Ihre Sitzung ist beendet. Melden Sie sich erneut an, um betriebliche Analysen anzusehen."
  },
  {
    "en": "Counts taken directly from your workspace records. Nothing is estimated, and nothing here is a prediction or a legal or admissibility score.",
    "de": "Direkt aus Ihren Arbeitsbereichsdatensätzen ermittelte Anzahlen. Nichts wird geschätzt. Die Angaben sind weder Prognosen noch Bewertungen rechtlicher Zulässigkeit oder des Beweiswerts."
  },
  {
    "en": "Running",
    "de": "Läuft"
  },
  {
    "en": "Succeeded",
    "de": "Erfolgreich"
  },
  {
    "en": "Gave up after retries",
    "de": "Nach Wiederholungsversuchen aufgegeben"
  },
  {
    "en": "The run history could not be read.",
    "de": "Der Ausführungsverlauf konnte nicht gelesen werden."
  },
  {
    "en": "Unable to load automation.",
    "de": "Die Automatisierung konnte nicht geladen werden."
  },
  {
    "en": "Your session has ended. Sign in again to view automation rules.",
    "de": "Ihre Sitzung ist beendet. Melden Sie sich erneut an, um Automatisierungsregeln anzusehen."
  },
  {
    "en": "Bounded operational automation. Each rule has a strictly-typed trigger and a strictly-typed action — no scripts, no visual builder, no marketplace. Rules are team-scoped and audited.",
    "de": "Begrenzte betriebliche Automatisierung. Jede Regel hat einen strikt typisierten Auslöser und eine strikt typisierte Aktion. Keine Skripte, kein visueller Baukasten, kein Marktplatz. Regeln gelten für ein Team und werden protokolliert."
  },
  {
    "en": "Rule created. It starts disabled — review it, then enable it.",
    "de": "Regel erstellt. Sie ist zunächst deaktiviert. Prüfen Sie sie und aktivieren Sie sie anschließend."
  },
  {
    "en": "Rule updated.",
    "de": "Regel aktualisiert."
  },
  {
    "en": "Please fill in all required fields",
    "de": "Füllen Sie alle Pflichtfelder aus"
  },
  {
    "en": "Please enter at least one evidence ID",
    "de": "Geben Sie mindestens eine Beweismittel-ID ein"
  },
  {
    "en": "The batch job could not be confirmed. Check the list before trying again.",
    "de": "Der Stapelauftrag konnte nicht bestätigt werden. Prüfen Sie vor einem erneuten Versuch die Liste."
  },
  {
    "en": "Batch job created and processing started",
    "de": "Stapelauftrag erstellt und Verarbeitung gestartet"
  },
  {
    "en": "Cancel this batch job?",
    "de": "Diesen Stapelauftrag abbrechen?"
  },
  {
    "en": "In-progress items will stop. Already completed items keep their results.",
    "de": "Laufende Einträge werden gestoppt. Bereits abgeschlossene Einträge behalten ihre Ergebnisse."
  },
  {
    "en": "Cancel job",
    "de": "Auftrag abbrechen"
  },
  {
    "en": "Keep running",
    "de": "Weiterlaufen lassen"
  },
  {
    "en": "Batch job cancelled",
    "de": "Stapelauftrag abgebrochen"
  },
  {
    "en": "Results exported successfully",
    "de": "Ergebnisse erfolgreich exportiert"
  },
  {
    "en": "Total Jobs",
    "de": "Aufträge insgesamt"
  },
  {
    "en": "All batch jobs",
    "de": "Alle Stapelaufträge"
  },
  {
    "en": "Active Jobs",
    "de": "Aktive Aufträge"
  },
  {
    "en": "Pending or processing",
    "de": "Ausstehend oder in Verarbeitung"
  },
  {
    "en": "Record types",
    "de": "Datensatzarten"
  },
  {
    "en": "The review escalation is still active",
    "de": "Die Prüfeskalation ist weiterhin aktiv"
  },
  {
    "en": "No enforced limit",
    "de": "Kein durchgesetztes Limit"
  },
  {
    "en": "Analysis Calls",
    "de": "Analyseaufrufe"
  },
  {
    "en": "Your Batch Jobs",
    "de": "Ihre Stapelaufträge"
  },
  {
    "en": "API Keys",
    "de": "API-Schlüssel"
  },
  {
    "en": "Team Members",
    "de": "Teammitglieder"
  },
  {
    "en": "No workspace-wide limit",
    "de": "Kein arbeitsbereichsweites Limit"
  },
  {
    "en": "Analyses processed today",
    "de": "Heute verarbeitete Analysen"
  },
  {
    "en": "Analyses processed this week",
    "de": "Diese Woche verarbeitete Analysen"
  },
  {
    "en": "This Month",
    "de": "Diesen Monat"
  },
  {
    "en": "Analyses processed this month",
    "de": "Diesen Monat verarbeitete Analysen"
  },
  {
    "en": "Illustrative list rate",
    "de": "Beispielhafter Listenpreis"
  },
  {
    "en": "Per analysis, an estimate. Not a charge",
    "de": "Schätzung je Analyse, keine Berechnung"
  },
  {
    "en": "The usage activity below loaded; the limits and quota figures could not be read just now.",
    "de": "Die unten angezeigte Nutzungsaktivität wurde geladen. Grenzwerte und Kontingentwerte konnten gerade nicht gelesen werden."
  },
  {
    "en": "The limits below loaded; the usage activity, cost estimate and record types could not be read just now.",
    "de": "Die unten angezeigten Grenzwerte wurden geladen. Nutzungsaktivität, Kostenschätzung und Datensatzarten konnten gerade nicht gelesen werden."
  },
  {
    "en": "Analysis API Calls",
    "de": "Analyse-API-Aufrufe"
  },
  {
    "en": "The reliability summary could not be read.",
    "de": "Die Zuverlässigkeitsübersicht konnte nicht gelesen werden."
  },
  {
    "en": "The upload-session list could not be read.",
    "de": "Die Liste der Upload-Sitzungen konnte nicht gelesen werden."
  },
  {
    "en": "Mark this upload as ABANDONED?",
    "de": "Diesen Upload als AUFGEGEBEN markieren?"
  },
  {
    "en": "Could not mark abandoned.",
    "de": "Die Markierung als aufgegeben ist fehlgeschlagen."
  },
  {
    "en": "Could not request review.",
    "de": "Die Prüfung konnte nicht angefordert werden."
  },
  {
    "en": "Sent, not opened",
    "de": "Gesendet, nicht geöffnet"
  },
  {
    "en": "Opened by recipient",
    "de": "Vom Empfänger geöffnet"
  },
  {
    "en": "Verified by recipient",
    "de": "Vom Empfänger verifiziert"
  },
  {
    "en": "You can't see delivery history",
    "de": "Sie dürfen den Übermittlungsverlauf nicht ansehen"
  },
  {
    "en": "Could not load delivery history.",
    "de": "Der Übermittlungsverlauf konnte nicht geladen werden."
  },
  {
    "en": "Unnamed recipient",
    "de": "Unbenannter Empfänger"
  },
  {
    "en": "What happened",
    "de": "Was passiert ist"
  },
  {
    "en": "Could not load integrations.",
    "de": "Integrationen konnten nicht geladen werden."
  },
  {
    "en": "Could not create API key.",
    "de": "Der API-Schlüssel konnte nicht erstellt werden."
  },
  {
    "en": "Could not revoke key.",
    "de": "Der Schlüssel konnte nicht widerrufen werden."
  },
  {
    "en": "Could not rotate key.",
    "de": "Der Schlüssel konnte nicht rotiert werden."
  },
  {
    "en": "Could not update expiry.",
    "de": "Der Ablauf konnte nicht aktualisiert werden."
  },
  {
    "en": "Could not load usage.",
    "de": "Die Nutzung konnte nicht geladen werden."
  },
  {
    "en": "Could not create webhook.",
    "de": "Der Webhook konnte nicht erstellt werden."
  },
  {
    "en": "Could not rotate secret.",
    "de": "Das Geheimnis konnte nicht rotiert werden."
  },
  {
    "en": "Disable this webhook?",
    "de": "Diesen Webhook deaktivieren?"
  },
  {
    "en": "Subscribers will stop receiving events from this endpoint until it is re-enabled.",
    "de": "Abonnenten empfangen keine Ereignisse von diesem Endpunkt mehr, bis er erneut aktiviert wird."
  },
  {
    "en": "Disable webhook",
    "de": "Webhook deaktivieren"
  },
  {
    "en": "Could not disable webhook.",
    "de": "Der Webhook konnte nicht deaktiviert werden."
  },
  {
    "en": "Re-enable this webhook?",
    "de": "Diesen Webhook erneut aktivieren?"
  },
  {
    "en": "Subscribers will start receiving events again. The signing secret is unchanged — receivers do not need to update anything.",
    "de": "Abonnenten empfangen wieder Ereignisse. Das Signaturgeheimnis bleibt unverändert. Empfänger müssen nichts aktualisieren."
  },
  {
    "en": "Enable webhook",
    "de": "Webhook aktivieren"
  },
  {
    "en": "Could not enable webhook.",
    "de": "Der Webhook konnte nicht aktiviert werden."
  },
  {
    "en": "Could not load deliveries.",
    "de": "Zustellungen konnten nicht geladen werden."
  },
  {
    "en": "Could not retry delivery.",
    "de": "Die Zustellung konnte nicht erneut versucht werden."
  },
  {
    "en": "Cancel the scheduled retry?",
    "de": "Die geplante Wiederholung abbrechen?"
  },
  {
    "en": "Keep retry",
    "de": "Wiederholung beibehalten"
  },
  {
    "en": "Scheduled retry cancelled and confirmed from the saved delivery record.",
    "de": "Geplante Wiederholung abgebrochen und anhand des gespeicherten Zustellungsdatensatzes bestätigt."
  },
  {
    "en": "The cancel was sent, but the delivery could not be reloaded to confirm it. Refresh the deliveries.",
    "de": "Der Abbruch wurde gesendet, aber die Zustellung konnte zur Bestätigung nicht neu geladen werden. Aktualisieren Sie die Zustellungen."
  },
  {
    "en": "This delivery was already sent or finished, so there was no scheduled retry to cancel. The list has been refreshed.",
    "de": "Diese Zustellung wurde bereits gesendet oder abgeschlossen. Es gab daher keine geplante Wiederholung abzubrechen. Die Liste wurde aktualisiert."
  },
  {
    "en": "This delivery no longer exists in this workspace. Refresh the deliveries.",
    "de": "Diese Zustellung existiert in diesem Arbeitsbereich nicht mehr. Aktualisieren Sie die Zustellungen."
  },
  {
    "en": "The scheduled retry could not be cancelled. Try again.",
    "de": "Die geplante Wiederholung konnte nicht abgebrochen werden. Versuchen Sie es erneut."
  },
  {
    "en": "Could not send test event.",
    "de": "Das Testereignis konnte nicht gesendet werden."
  },
  {
    "en": "Could not refresh health metrics.",
    "de": "Die Zustandskennzahlen konnten nicht aktualisiert werden."
  },
  {
    "en": "Webhook signing secret",
    "de": "Webhook-Signaturgeheimnis"
  },
  {
    "en": "API key",
    "de": "API-Schlüssel"
  },
  {
    "en": "Another scheduled retry is being cancelled.",
    "de": "Eine andere geplante Wiederholung wird gerade abgebrochen."
  },
  {
    "en": "Rotated",
    "de": "Rotiert"
  },
  {
    "en": "Expiry updated",
    "de": "Ablauf aktualisiert"
  },
  {
    "en": "Scopes updated",
    "de": "Geltungsbereiche aktualisiert"
  },
  {
    "en": "Scope denied",
    "de": "Geltungsbereich verweigert"
  },
  {
    "en": "Activity could not be loaded. The integration itself is still usable.",
    "de": "Die Aktivität konnte nicht geladen werden. Die Integration selbst ist weiterhin verwendbar."
  },
  {
    "en": "Test event sent",
    "de": "Testereignis gesendet"
  },
  {
    "en": "Delivery retried",
    "de": "Zustellung erneut versucht"
  },
  {
    "en": "Scheduled retry cancelled",
    "de": "Geplante Wiederholung abgebrochen"
  },
  {
    "en": "Secret rotated",
    "de": "Geheimnis rotiert"
  },
  {
    "en": "Integrations are disabled because the API key signing secret is not configured in the running API environment.",
    "de": "Integrationen sind deaktiviert, weil das API-Schlüssel-Signaturgeheimnis in der laufenden API-Umgebung nicht eingerichtet ist."
  },
  {
    "en": "No matching results",
    "de": "Keine passenden Ergebnisse"
  },
  {
    "en": "Nothing matched this query. Try different words, or change the filters on the left.",
    "de": "Keine Übereinstimmung mit dieser Suchanfrage. Versuchen Sie andere Wörter oder ändern Sie die Filter links."
  },
  {
    "en": "Your current access does not include search in this workspace. Ask a workspace admin if you need it.",
    "de": "Ihr aktueller Zugriff umfasst die Suche in diesem Arbeitsbereich nicht. Wenden Sie sich bei Bedarf an einen Administrator des Arbeitsbereichs."
  },
  {
    "en": "Malformed response from search API",
    "de": "Fehlerhafte Antwort der Such-API"
  },
  {
    "en": "Save this view",
    "de": "Diese Ansicht speichern"
  },
  {
    "en": "Save view",
    "de": "Ansicht speichern"
  },
  {
    "en": "Could not save view.",
    "de": "Die Ansicht konnte nicht gespeichert werden."
  },
  {
    "en": "Delete this saved view?",
    "de": "Diese gespeicherte Ansicht löschen?"
  },
  {
    "en": "The view will be removed from your search rail. Existing results are not affected.",
    "de": "Die Ansicht wird aus Ihrer Suchleiste entfernt. Vorhandene Ergebnisse bleiben unberührt."
  },
  {
    "en": "Delete view",
    "de": "Ansicht löschen"
  },
  {
    "en": "Could not delete view.",
    "de": "Die Ansicht konnte nicht gelöscht werden."
  },
  {
    "en": "Could not rename view.",
    "de": "Die Ansicht konnte nicht umbenannt werden."
  },
  {
    "en": "Could not run dry run. The semantic backfill endpoint may not be available on this deployment.",
    "de": "Der Testlauf konnte nicht ausgeführt werden. Der Endpunkt für semantische Nachindexierung ist in dieser Bereitstellung möglicherweise nicht verfügbar."
  },
  {
    "en": "integrity record",
    "de": "Integritätsnachweis"
  },
  {
    "en": "matched metadata",
    "de": "übereinstimmende Metadaten"
  },
  {
    "en": "related evidence",
    "de": "verwandte Beweismittel"
  },
  {
    "en": "Semantic search disabled — keyword mode active",
    "de": "Semantische Suche deaktiviert – Stichwortsuche aktiv"
  },
  {
    "en": "Semantic search unavailable",
    "de": "Semantische Suche nicht verfügbar"
  },
  {
    "en": "Hybrid semantic search active",
    "de": "Hybride semantische Suche aktiv"
  },
  {
    "en": "Semantic search disabled — keyword search active",
    "de": "Semantische Suche deaktiviert – Stichwortsuche aktiv"
  },
  {
    "en": "Semantic search not available — keyword search active",
    "de": "Semantische Suche nicht verfügbar – Stichwortsuche aktiv"
  },
  {
    "en": "Keyword mode",
    "de": "Stichwortmodus"
  },
  {
    "en": "provider offline",
    "de": "Anbieter offline"
  },
  {
    "en": "daily cap reached",
    "de": "Tageslimit erreicht"
  },
  {
    "en": "monthly budget reached",
    "de": "Monatsbudget erreicht"
  },
  {
    "en": "outbound disabled",
    "de": "ausgehende Verarbeitung deaktiviert"
  },
  {
    "en": "feature not enabled",
    "de": "Funktion nicht aktiviert"
  },
  {
    "en": "query too short",
    "de": "Suchanfrage zu kurz"
  },
  {
    "en": "no semantic matches",
    "de": "keine semantischen Treffer"
  },
  {
    "en": "Excluded by indexer:",
    "de": "Vom Indexer ausgeschlossen:"
  },
  {
    "en": "hard-deleted: (n/a — source row absent)",
    "de": "endgültig gelöscht: (nicht verfügbar – Quelldatensatz fehlt)"
  },
  {
    "en": "Free",
    "de": "Kostenlos"
  },
  {
    "en": "Enterprise",
    "de": "Enterprise"
  },
  {
    "en": "Included in plan",
    "de": "Im Tarif enthalten"
  },
  {
    "en": "Requires upgrade",
    "de": "Tariferweiterung erforderlich"
  },
  {
    "en": "Plan unknown",
    "de": "Tarif unbekannt"
  },
  {
    "en": "teams used",
    "de": "Teams verwendet"
  },
  {
    "en": "members used",
    "de": "Mitglieder verwendet"
  },
  {
    "en": "guests used",
    "de": "Gäste verwendet"
  },
  {
    "en": "SMS invites",
    "de": "SMS-Einladungen"
  },
  {
    "en": "Text message (SMS)",
    "de": "Textnachricht (SMS)"
  },
  {
    "en": "The verification request did not complete. Try again in a moment.",
    "de": "Die Verifizierungsanfrage wurde nicht abgeschlossen. Versuchen Sie es gleich erneut."
  },
  {
    "en": "The verification code could not be sent.",
    "de": "Der Bestätigungscode konnte nicht gesendet werden."
  },
  {
    "en": "The code could not be checked.",
    "de": "Der Code konnte nicht geprüft werden."
  },
  {
    "en": "This contact will no longer be messaged on that channel.",
    "de": "Dieser Kontakt erhält über diesen Kanal keine Nachrichten mehr."
  },
  {
    "en": "You do not have permission to change communication preferences in this workspace.",
    "de": "Sie dürfen die Kommunikationseinstellungen dieses Arbeitsbereichs nicht ändern."
  },
  {
    "en": "The preference could not be saved.",
    "de": "Die Einstellung konnte nicht gespeichert werden."
  },
  {
    "en": "This workspace's plan no longer includes secure intake, so the invitation was not sent again.",
    "de": "Der Tarif dieses Arbeitsbereichs umfasst keine sichere Einreichung mehr. Die Einladung wurde daher nicht erneut gesendet."
  },
  {
    "en": "This request is cancelled or closed, so the message was not sent again.",
    "de": "Diese Anfrage ist abgebrochen oder geschlossen. Die Nachricht wurde daher nicht erneut gesendet."
  },
  {
    "en": "This message is already being sent.",
    "de": "Diese Nachricht wird bereits gesendet."
  },
  {
    "en": "This message was retried recently. Try again later.",
    "de": "Für diese Nachricht wurde kürzlich ein erneuter Versuch gestartet. Versuchen Sie es später erneut."
  },
  {
    "en": "The retry was attempted but the email provider did not accept it.",
    "de": "Die Wiederholung wurde versucht, aber der E-Mail-Anbieter hat sie nicht angenommen."
  },
  {
    "en": "The delivery could not be retried right now.",
    "de": "Die Zustellung konnte gerade nicht erneut versucht werden."
  },
  {
    "en": "Immediate",
    "de": "Sofort"
  },
  {
    "en": "Hourly digest",
    "de": "Stündliche Zusammenfassung"
  },
  {
    "en": "Daily digest",
    "de": "Tägliche Zusammenfassung"
  },
  {
    "en": "Weekly digest",
    "de": "Wöchentliche Zusammenfassung"
  },
  {
    "en": "Evidence integrity & verification",
    "de": "Beweismittelintegrität und Verifizierung"
  },
  {
    "en": "Collaboration",
    "de": "Zusammenarbeit"
  },
  {
    "en": "Discussion threads assigned to you",
    "de": "Ihnen zugewiesene Diskussionsstränge"
  },
  {
    "en": "Reviewer workflow assignments",
    "de": "Prüfworkflow-Zuweisungen"
  },
  {
    "en": "Escalations routed to you",
    "de": "An Sie geleitete Eskalationen"
  },
  {
    "en": "Evidence integrity failures & review SLA deadlines",
    "de": "Beweismittelintegritätsfehler und SLA-Prüffristen"
  },
  {
    "en": "Evidence request updates",
    "de": "Aktualisierungen zu Beweismittelanfragen"
  },
  {
    "en": "Governance / destruction updates",
    "de": "Governance- und Vernichtungsaktualisierungen"
  },
  {
    "en": "Required governance duty — always shown in the app",
    "de": "Verpflichtende Governance-Aufgabe – immer in der Anwendung angezeigt"
  },
  {
    "en": "Managed by your organization — always on.",
    "de": "Von Ihrer Organisation verwaltet – immer aktiviert."
  },
  {
    "en": "In-app + topbar surface when a reviewer @-mentions you in a workspace discussion.",
    "de": "Anzeige in der Anwendung und in der Kopfzeile, wenn eine prüfende Person Sie in einer Arbeitsbereichsdiskussion per @ erwähnt."
  },
  {
    "en": "In-app + topbar surface when a discussion thread is assigned to you.",
    "de": "Anzeige in der Anwendung und in der Kopfzeile, wenn Ihnen ein Diskussionsstrang zugewiesen wird."
  },
  {
    "en": "Notified when a reviewer-ops workflow is assigned to you.",
    "de": "Benachrichtigung, wenn Ihnen ein Prüfbetriebsworkflow zugewiesen wird."
  },
  {
    "en": "Notified when an escalation is routed to you.",
    "de": "Benachrichtigung, wenn eine Eskalation an Sie geleitet wird."
  },
  {
    "en": "Notified when an evidence request you own has new activity.",
    "de": "Benachrichtigung bei neuer Aktivität zu einer Beweismittelanfrage in Ihrer Zuständigkeit."
  },
  {
    "en": "Notified when a governance event (destruction, retention) affects scope you own.",
    "de": "Benachrichtigung, wenn ein Governance-Ereignis (Vernichtung, Aufbewahrung) Ihren Zuständigkeitsbereich betrifft."
  },
  {
    "en": "Could not load notification preferences.",
    "de": "Die Benachrichtigungseinstellungen konnten nicht geladen werden."
  },
  {
    "en": "Could not save preference.",
    "de": "Die Einstellung konnte nicht gespeichert werden."
  },
  {
    "en": "Could not save frequency.",
    "de": "Die Häufigkeit konnte nicht gespeichert werden."
  },
  {
    "en": "means your organization’s policy controls that setting.",
    "de": "bedeutet, dass die Richtlinie Ihrer Organisation diese Einstellung steuert."
  },
  {
    "en": "Managed by your organization — email delivery is required.",
    "de": "Von Ihrer Organisation verwaltet – E-Mail-Zustellung ist verpflichtend."
  },
  {
    "en": "Could not load the organization notification policy.",
    "de": "Die Benachrichtigungsrichtlinie der Organisation konnte nicht geladen werden."
  },
  {
    "en": "Could not save the policy.",
    "de": "Die Richtlinie konnte nicht gespeichert werden."
  },
  {
    "en": "No minimum",
    "de": "Keine Mindesthäufigkeit"
  },
  {
    "en": "Could not load the notification schedule.",
    "de": "Der Benachrichtigungszeitplan konnte nicht geladen werden."
  },
  {
    "en": "Could not save the notification schedule.",
    "de": "Der Benachrichtigungszeitplan konnte nicht gespeichert werden."
  },
  {
    "en": "Quiet hours and digest scheduling aren’t provisioned in this environment yet. Your other preferences still work.",
    "de": "Ruhezeiten und die Planung von Zusammenfassungen sind in dieser Umgebung noch nicht eingerichtet. Ihre anderen Einstellungen funktionieren weiterhin."
  },
  {
    "en": "Unable to load workspace administration.",
    "de": "Die Arbeitsbereichsverwaltung konnte nicht geladen werden."
  },
  {
    "en": "Role Matrix",
    "de": "Rollenmatrix"
  },
  {
    "en": "Active legal holds",
    "de": "Aktive rechtliche Aufbewahrungssperren"
  },
  {
    "en": "Active retention policies",
    "de": "Aktive Aufbewahrungsrichtlinien"
  },
  {
    "en": "Pending destruction reviews",
    "de": "Ausstehende Vernichtungsprüfungen"
  },
  {
    "en": "This section returned partial data. Some metrics may be missing.",
    "de": "Dieser Bereich hat unvollständige Daten zurückgegeben. Einige Kennzahlen können fehlen."
  },
  {
    "en": "This section is temporarily unavailable. Retry shortly.",
    "de": "Dieser Bereich ist vorübergehend nicht verfügbar. Versuchen Sie es in Kürze erneut."
  },
  {
    "en": "from now",
    "de": "ab jetzt"
  },
  {
    "en": "We couldn't open that workspace. Your access may have changed — refresh and try again.",
    "de": "Dieser Arbeitsbereich konnte nicht geöffnet werden. Ihr Zugriff könnte sich geändert haben. Aktualisieren Sie die Seite und versuchen Sie es erneut."
  },
  {
    "en": "Legacy workspace",
    "de": "Älterer Arbeitsbereich"
  },
  {
    "en": "Audit history is not available.",
    "de": "Der Prüfverlauf ist nicht verfügbar."
  },
  {
    "en": "Audit export is not available.",
    "de": "Der Prüfprotokollexport ist nicht verfügbar."
  },
  {
    "en": "Loading audit history…",
    "de": "Prüfverlauf wird geladen …"
  },
  {
    "en": "Any outcome",
    "de": "Jedes Ergebnis"
  },
  {
    "en": "Success",
    "de": "Erfolg"
  },
  {
    "en": "Denied",
    "de": "Verweigert"
  },
  {
    "en": "Error",
    "de": "Fehler"
  },
  {
    "en": "Acceptable",
    "de": "Akzeptabel"
  },
  {
    "en": "Last resort",
    "de": "Letztes Mittel"
  },
  {
    "en": "Not recommended",
    "de": "Nicht empfohlen"
  },
  {
    "en": "Governance state could not be loaded — action blocked until snapshot recovers.",
    "de": "Der Governance-Status konnte nicht geladen werden. Die Aktion bleibt bis zur Wiederherstellung der Übersicht blockiert."
  },
  {
    "en": "Export eligibility unavailable",
    "de": "Exportzulässigkeit nicht verfügbar"
  },
  {
    "en": "Package eligibility unavailable",
    "de": "Paketzulässigkeit nicht verfügbar"
  },
  {
    "en": "Governance state could not be loaded — action blocked until the snapshot recovers.",
    "de": "Der Governance-Status konnte nicht geladen werden. Die Aktion bleibt bis zur Wiederherstellung der Übersicht blockiert."
  },
  {
    "en": "Retry from this page in a moment. If the issue persists, the governance snapshot endpoint may be degraded — contact support.",
    "de": "Versuchen Sie es gleich auf dieser Seite erneut. Besteht das Problem weiter, könnte der Governance-Übersichtsendpunkt beeinträchtigt sein. Kontaktieren Sie den Support."
  },
  {
    "en": "Export blocked",
    "de": "Export blockiert"
  },
  {
    "en": "Verification package blocked",
    "de": "Verifizierungspaket blockiert"
  },
  {
    "en": "Release the active legal hold from the governance surface before retrying.",
    "de": "Heben Sie die aktive rechtliche Aufbewahrungssperre in der Governance-Oberfläche auf und versuchen Sie es erneut."
  },
  {
    "en": "An active destruction review must resolve before exports proceed.",
    "de": "Eine aktive Vernichtungsprüfung muss abgeschlossen sein, bevor Exporte fortgesetzt werden."
  },
  {
    "en": "Workspace policy disallows this action. Update the policy from the governance surface.",
    "de": "Die Arbeitsbereichsrichtlinie untersagt diese Aktion. Aktualisieren Sie die Richtlinie in der Governance-Oberfläche."
  },
  {
    "en": "Storage governance reports drift between the database flag and the object-lock state. Resolve from the governance surface before retrying. This is a storage-state finding, not a content-integrity claim.",
    "de": "Die Speicher-Governance meldet eine Abweichung zwischen dem Datenbankkennzeichen und dem Object-Lock-Zustand. Klären Sie dies vor einem erneuten Versuch in der Governance-Oberfläche. Dies betrifft den Speicherzustand und ist keine Aussage zur Inhaltsintegrität."
  },
  {
    "en": "Resolve from the governance surface before retrying.",
    "de": "Klären Sie dies vor einem erneuten Versuch in der Governance-Oberfläche."
  },
  {
    "en": "Degraded",
    "de": "Beeinträchtigt"
  },
  {
    "en": "Status pending",
    "de": "Status ausstehend"
  },
  {
    "en": "No active signals.",
    "de": "Keine aktiven Signale."
  },
  {
    "en": "Service status unavailable — treat as unknown.",
    "de": "Dienststatus nicht verfügbar – als unbekannt behandeln."
  },
  {
    "en": "No service impact.",
    "de": "Keine Dienstauswirkungen."
  },
  {
    "en": "Incident endpoint unavailable — treat as unknown.",
    "de": "Vorfallsendpunkt nicht verfügbar – als unbekannt behandeln."
  },
  {
    "en": "No open incidents.",
    "de": "Keine offenen Vorfälle."
  },
  {
    "en": "Escalation endpoint unavailable — treat as unknown.",
    "de": "Eskalationsendpunkt nicht verfügbar – als unbekannt behandeln."
  },
  {
    "en": "Unknown — treat as blocked",
    "de": "Unbekannt – als blockiert behandeln"
  },
  {
    "en": "No review workflow",
    "de": "Kein Prüfworkflow"
  },
  {
    "en": "Bound",
    "de": "Gebunden"
  },
  {
    "en": "Not bound",
    "de": "Nicht gebunden"
  },
  {
    "en": "Storage governance drift",
    "de": "Abweichung bei der Speicher-Governance"
  },
  {
    "en": "No data yet",
    "de": "Noch keine Daten"
  },
  {
    "en": "Pipeline pending",
    "de": "Verarbeitung ausstehend"
  },
  {
    "en": "Background work is in flight — results will appear shortly.",
    "de": "Eine Hintergrundverarbeitung läuft. Die Ergebnisse erscheinen in Kürze."
  },
  {
    "en": "Pipeline failed",
    "de": "Verarbeitung fehlgeschlagen"
  },
  {
    "en": "A recent background job failed and no fresh results are available.",
    "de": "Ein kürzlich ausgeführter Hintergrundauftrag ist fehlgeschlagen. Es stehen keine neuen Ergebnisse bereit."
  },
  {
    "en": "Worker unavailable",
    "de": "Worker nicht verfügbar"
  },
  {
    "en": "Disabled by configuration",
    "de": "Durch Konfiguration deaktiviert"
  },
  {
    "en": "Permission restricted",
    "de": "Berechtigung eingeschränkt"
  },
  {
    "en": "Your role does not include access to this data scope.",
    "de": "Ihre Rolle umfasst keinen Zugriff auf diesen Datenbereich."
  },
  {
    "en": "Wrong scope",
    "de": "Falscher Kontext"
  },
  {
    "en": "This page expects a different workspace or record context.",
    "de": "Diese Seite erwartet einen anderen Arbeitsbereichs- oder Datensatzkontext."
  },
  {
    "en": "API error",
    "de": "API-Fehler"
  },
  {
    "en": "Feature not configured",
    "de": "Funktion nicht eingerichtet"
  },
  {
    "en": "No provider is bound to this capability yet.",
    "de": "Dieser Funktion ist noch kein Anbieter zugeordnet."
  },
  {
    "en": "Capability unavailable",
    "de": "Funktion nicht verfügbar"
  },
  {
    "en": "This view is not available in your current workspace configuration.",
    "de": "Diese Ansicht ist in der aktuellen Arbeitsbereichskonfiguration nicht verfügbar."
  },
  {
    "en": "No active escalations",
    "de": "Keine aktiven Eskalationen"
  },
  {
    "en": "No open escalations",
    "de": "Keine offenen Eskalationen"
  },
  {
    "en": "No acknowledged escalations",
    "de": "Keine bestätigten Eskalationen"
  },
  {
    "en": "No reassigned escalations",
    "de": "Keine neu zugewiesenen Eskalationen"
  },
  {
    "en": "No resolved escalations",
    "de": "Keine erledigten Eskalationen"
  },
  {
    "en": "No suppressed escalations",
    "de": "Keine unterdrückten Eskalationen"
  },
  {
    "en": "No escalations yet",
    "de": "Noch keine Eskalationen"
  },
  {
    "en": "Nothing is open, acknowledged or reassigned right now. An escalation appears here when a review passes its SLA deadline or someone raises one.",
    "de": "Derzeit ist nichts offen, bestätigt oder neu zugewiesen. Eine Eskalation erscheint, wenn eine Prüfung ihre SLA-Frist überschreitet oder jemand eine Eskalation auslöst."
  },
  {
    "en": "No escalation has been acknowledged and left unresolved.",
    "de": "Keine Eskalation wurde bestätigt und anschließend unerledigt belassen."
  },
  {
    "en": "No escalation is currently reassigned to another person.",
    "de": "Derzeit ist keine Eskalation einer anderen Person neu zugewiesen."
  },
  {
    "en": "No escalation has been resolved yet.",
    "de": "Noch keine Eskalation wurde erledigt."
  },
  {
    "en": "No escalation has been suppressed.",
    "de": "Keine Eskalation wurde unterdrückt."
  },
  {
    "en": "This workspace has never had an escalation. One appears when a review passes its SLA deadline or someone raises one.",
    "de": "In diesem Arbeitsbereich gab es noch nie eine Eskalation. Sie entsteht bei Überschreitung einer SLA-Prüffrist oder wenn jemand sie auslöst."
  },
  {
    "en": "at this severity.",
    "de": "bei diesem Schweregrad."
  },
  {
    "en": "View the review SLA policy",
    "de": "SLA-Prüfrichtlinie ansehen"
  },
  {
    "en": "Assign reviews",
    "de": "Prüfungen zuweisen"
  },
  {
    "en": "View runbooks",
    "de": "Runbooks ansehen"
  },
  {
    "en": "Balanced",
    "de": "Ausgeglichen"
  },
  {
    "en": "Overloaded",
    "de": "Überlastet"
  },
  {
    "en": "That membership no longer exists. The roster has been reloaded.",
    "de": "Diese Mitgliedschaft existiert nicht mehr. Die Mitgliederübersicht wurde neu geladen."
  },
  {
    "en": "This membership changed while you were looking at it. The roster has been reloaded — review it and try again.",
    "de": "Diese Mitgliedschaft hat sich während der Anzeige geändert. Die Mitgliederübersicht wurde neu geladen. Prüfen Sie sie und versuchen Sie es erneut."
  },
  {
    "en": "This membership is not suspended, so there is nothing to restore.",
    "de": "Diese Mitgliedschaft ist nicht gesperrt. Es gibt daher nichts wieder freizugeben."
  },
  {
    "en": "A workspace this person returns to has no seat or group place left. Free one, then restore again.",
    "de": "Einem Arbeitsbereich, zu dem diese Person zurückkehrt, fehlt ein Platz oder Gruppenplatz. Schaffen Sie einen freien Platz und versuchen Sie die Freigabe erneut."
  },
  {
    "en": "Could not suspend this member. Nothing was changed.",
    "de": "Dieses Mitglied konnte nicht gesperrt werden. Es wurde nichts geändert."
  },
  {
    "en": "Could not restore this member. Nothing was changed.",
    "de": "Dieses Mitglied konnte nicht wieder freigegeben werden. Es wurde nichts geändert."
  },
  {
    "en": "Give a reason — it is recorded on the audit event.",
    "de": "Geben Sie eine Begründung an. Sie wird im Prüfereignis erfasst."
  },
  {
    "en": "This workspace is no longer bound to this organization. The list has been reloaded.",
    "de": "Dieser Arbeitsbereich ist nicht mehr mit dieser Organisation verbunden. Die Liste wurde neu geladen."
  },
  {
    "en": "This workspace is not suspended, so there is nothing to resume.",
    "de": "Dieser Arbeitsbereich ist nicht gesperrt. Es gibt daher nichts fortzusetzen."
  },
  {
    "en": "This workspace is already suspended.",
    "de": "Dieser Arbeitsbereich ist bereits gesperrt."
  },
  {
    "en": "Resuming would exceed the workspace's seats or a Collaboration Team's member limit. Free a seat first; nobody was reactivated.",
    "de": "Die Fortsetzung würde das Platzlimit des Arbeitsbereichs oder das Mitgliederlimit eines Zusammenarbeitsteams überschreiten. Schaffen Sie zuerst einen freien Platz. Niemand wurde reaktiviert."
  },
  {
    "en": "Could not suspend this workspace. Nothing was changed.",
    "de": "Dieser Arbeitsbereich konnte nicht gesperrt werden. Es wurde nichts geändert."
  },
  {
    "en": "Could not resume this workspace. Nothing was changed.",
    "de": "Dieser Arbeitsbereich konnte nicht fortgesetzt werden. Es wurde nichts geändert."
  },
  {
    "en": "Standard",
    "de": "Standard"
  },
  {
    "en": "Any enrolled factor: passkey, organization sign-in, authenticator app, or (if allowed) an SMS code.",
    "de": "Jeder eingerichtete Faktor: Passkey, Organisationsanmeldung, Authentifizierungs-App oder – falls erlaubt – SMS-Code."
  },
  {
    "en": "Only a passkey / security key, or an organization sign-in whose authentication context is listed below.",
    "de": "Nur Passkey/Sicherheitsschlüssel oder eine Organisationsanmeldung mit einem unten aufgeführten Authentifizierungskontext."
  },
  {
    "en": "Admins only",
    "de": "Nur Administratoren"
  },
  {
    "en": "Reviewers and above",
    "de": "Prüfende und höher"
  },
  {
    "en": "All members",
    "de": "Alle Mitglieder"
  },
  {
    "en": "High-risk actions only",
    "de": "Nur Aktionen mit hohem Risiko"
  },
  {
    "en": "Max session age (seconds)",
    "de": "Maximales Sitzungsalter (Sekunden)"
  },
  {
    "en": "Absolute session lifetime before re-authentication.",
    "de": "Absolute Sitzungsdauer bis zur erneuten Authentifizierung."
  },
  {
    "en": "Idle timeout (seconds)",
    "de": "Inaktivitätslimit (Sekunden)"
  },
  {
    "en": "Inactivity window before the session is invalidated.",
    "de": "Inaktivitätszeitraum bis zur Ungültigkeit der Sitzung."
  },
  {
    "en": "Concurrent session limit",
    "de": "Limit gleichzeitiger Sitzungen"
  },
  {
    "en": "Maximum simultaneous active sessions per user.",
    "de": "Maximale Anzahl gleichzeitig aktiver Sitzungen je Benutzer."
  },
  {
    "en": "Step-up interval (seconds)",
    "de": "Step-up-Intervall (Sekunden)"
  },
  {
    "en": "How often a fresh step-up challenge is required.",
    "de": "Wie häufig eine neue Step-up-Bestätigung erforderlich ist."
  },
  {
    "en": "Reviewer session timeout (seconds)",
    "de": "Sitzungszeitlimit für Prüfende (Sekunden)"
  },
  {
    "en": "Contributor session timeout (seconds)",
    "de": "Sitzungszeitlimit für Mitwirkende (Sekunden)"
  },
  {
    "en": "Require SSO",
    "de": "SSO verlangen"
  },
  {
    "en": "All members must authenticate through the organization's SSO IdP.",
    "de": "Alle Mitglieder müssen sich über den SSO-Identitätsanbieter der Organisation authentifizieren."
  },
  {
    "en": "Require managed identity",
    "de": "Verwaltete Identität verlangen"
  },
  {
    "en": "Only provisioned (SCIM/IdP) identities may access.",
    "de": "Nur bereitgestellte Identitäten (SCIM/IdP) dürfen zugreifen."
  },
  {
    "en": "Disable Personal space",
    "de": "Persönlichen Bereich deaktivieren"
  },
  {
    "en": "Members may not use a Personal workspace under this organization.",
    "de": "Mitglieder dürfen innerhalb dieser Organisation keinen persönlichen Arbeitsbereich verwenden."
  },
  {
    "en": "SSO marked ready",
    "de": "SSO als bereit markiert"
  },
  {
    "en": "Operator marker that SSO configuration has been verified end to end.",
    "de": "Betriebliche Kennzeichnung einer durchgängig geprüften SSO-Konfiguration."
  },
  {
    "en": "SCIM marked ready",
    "de": "SCIM als bereit markiert"
  },
  {
    "en": "Operator marker that SCIM provisioning has been verified end to end.",
    "de": "Betriebliche Kennzeichnung einer durchgängig geprüften SCIM-Bereitstellung."
  },
  {
    "en": "Allowed email domains",
    "de": "Erlaubte E-Mail-Domains"
  },
  {
    "en": "One per line. Empty means no domain restriction is applied.",
    "de": "Eine je Zeile. Leer bedeutet keine Domainbeschränkung."
  },
  {
    "en": "example.com subsidiary.example.com",
    "de": "example.com subsidiary.example.com"
  },
  {
    "en": "Restricted IP ranges",
    "de": "Eingeschränkte IP-Bereiche"
  },
  {
    "en": "One CIDR per line. Empty means no network restriction is applied.",
    "de": "Ein CIDR-Bereich je Zeile. Leer bedeutet keine Netzwerkbeschränkung."
  },
  {
    "en": "Unsaved organization security policy changes",
    "de": "Ungespeicherte Änderungen der Organisationssicherheitsrichtlinie"
  },
  {
    "en": "Security policy updated.",
    "de": "Sicherheitsrichtlinie aktualisiert."
  },
  {
    "en": "Step-up cancelled — no change was saved.",
    "de": "Step-up abgebrochen. Es wurde keine Änderung gespeichert."
  },
  {
    "en": "The policy was changed elsewhere. Reload and reapply your change.",
    "de": "Die Richtlinie wurde an anderer Stelle geändert. Laden Sie sie neu und wenden Sie Ihre Änderung erneut an."
  },
  {
    "en": "Activate an SSO connection before requiring SSO. Without one, nobody in this organization could sign in.",
    "de": "Aktivieren Sie eine SSO-Verbindung, bevor Sie SSO verlangen. Ohne Verbindung könnte sich niemand in dieser Organisation anmelden."
  },
  {
    "en": "Each restricted range must be an IP address or a CIDR block, such as 203.0.113.0/24.",
    "de": "Jeder eingeschränkte Bereich muss eine IP-Adresse oder ein CIDR-Block sein, beispielsweise 203.0.113.0/24."
  },
  {
    "en": "These ranges do not include the address you are connected from, so saving them would lock you out.",
    "de": "Diese Bereiche enthalten Ihre aktuelle Verbindungsadresse nicht. Durch das Speichern würden Sie sich aussperren."
  },
  {
    "en": "High-security mode activated.",
    "de": "Hochsicherheitsmodus aktiviert."
  },
  {
    "en": "Step-up cancelled — high-security mode was not activated.",
    "de": "Step-up abgebrochen. Der Hochsicherheitsmodus wurde nicht aktiviert."
  },
  {
    "en": "High-security prerequisites are not met.",
    "de": "Die Voraussetzungen für den Hochsicherheitsmodus sind nicht erfüllt."
  },
  {
    "en": "Baseline security policy provisioned.",
    "de": "Basis-Sicherheitsrichtlinie eingerichtet."
  },
  {
    "en": "Step-up cancelled — no policy was provisioned.",
    "de": "Step-up abgebrochen. Es wurde keine Richtlinie eingerichtet."
  },
  {
    "en": "Recipient user id",
    "de": "Benutzer-ID des Empfängers"
  },
  {
    "en": "Notification template",
    "de": "Benachrichtigungsvorlage"
  },
  {
    "en": "Recipient role",
    "de": "Empfängerrolle"
  },
  {
    "en": "Assignee user id (optional)",
    "de": "Benutzer-ID der zuständigen Person (optional)"
  },
  {
    "en": "SLA hours (optional)",
    "de": "SLA-Stunden (optional)"
  },
  {
    "en": "Severity",
    "de": "Schweregrad"
  },
  {
    "en": "Owner user id (optional)",
    "de": "Benutzer-ID des Eigentümers (optional)"
  },
  {
    "en": "Reviewer user id",
    "de": "Benutzer-ID der prüfenden Person"
  },
  {
    "en": "Review role (optional)",
    "de": "Prüfrolle (optional)"
  },
  {
    "en": "Comment body",
    "de": "Kommentartext"
  },
  {
    "en": "Visibility",
    "de": "Sichtbarkeit"
  },
  {
    "en": "Webhook destination",
    "de": "Webhook-Ziel"
  },
  {
    "en": "Event type",
    "de": "Ereignistyp"
  },
  {
    "en": "Metadata keys to pass through (optional, comma separated)",
    "de": "Weiterzureichende Metadatenschlüssel (optional, durch Komma getrennt)"
  },
  {
    "en": "This action type is not supported by this form yet. Pick another action.",
    "de": "Dieser Aktionstyp wird von diesem Formular noch nicht unterstützt. Wählen Sie eine andere Aktion."
  },
  {
    "en": "Condition field is required.",
    "de": "Das Bedingungsfeld ist erforderlich."
  },
  {
    "en": "Condition field must be 80 characters or fewer.",
    "de": "Das Bedingungsfeld darf höchstens 80 Zeichen enthalten."
  },
  {
    "en": "Pick an allowed comparison.",
    "de": "Wählen Sie einen zulässigen Vergleich."
  },
  {
    "en": "Condition value is required.",
    "de": "Ein Bedingungswert ist erforderlich."
  },
  {
    "en": "This comparison needs a whole number.",
    "de": "Dieser Vergleich benötigt eine ganze Zahl."
  },
  {
    "en": "Value must be between -1,000,000 and 1,000,000.",
    "de": "Der Wert muss zwischen -1.000.000 und 1.000.000 liegen."
  },
  {
    "en": "Enter at least one comma-separated value.",
    "de": "Geben Sie mindestens einen durch Komma getrennten Wert ein."
  },
  {
    "en": "At most 16 values.",
    "de": "Höchstens 16 Werte."
  },
  {
    "en": "Each value must be 120 characters or fewer.",
    "de": "Jeder Wert darf höchstens 120 Zeichen enthalten."
  },
  {
    "en": "Value must be 120 characters or fewer.",
    "de": "Der Wert darf höchstens 120 Zeichen enthalten."
  },
  {
    "en": "Saving changes…",
    "de": "Änderungen werden gespeichert …"
  },
  {
    "en": "Creating rule…",
    "de": "Regel wird erstellt …"
  },
  {
    "en": "Rule name is required.",
    "de": "Ein Regelname ist erforderlich."
  },
  {
    "en": "Rule name must be 120 characters or fewer.",
    "de": "Der Regelname darf höchstens 120 Zeichen enthalten."
  },
  {
    "en": "Description must be 500 characters or fewer.",
    "de": "Die Beschreibung darf höchstens 500 Zeichen enthalten."
  },
  {
    "en": "Choose a trigger.",
    "de": "Wählen Sie einen Auslöser."
  },
  {
    "en": "Choose an action.",
    "de": "Wählen Sie eine Aktion."
  },
  {
    "en": "Rule created. New rules always start disabled — review the action config, then enable it.",
    "de": "Regel erstellt. Neue Regeln sind zunächst immer deaktiviert. Prüfen Sie die Aktionskonfiguration und aktivieren Sie sie anschließend."
  },
  {
    "en": "You don't have permission to change automation rules in this workspace. Ask a workspace owner or admin.",
    "de": "Sie dürfen die Automatisierungsregeln dieses Arbeitsbereichs nicht ändern. Wenden Sie sich an einen Eigentümer oder Administrator."
  },
  {
    "en": "That rule is no longer available in this workspace. Refresh the list and try again.",
    "de": "Diese Regel ist in diesem Arbeitsbereich nicht mehr verfügbar. Aktualisieren Sie die Liste und versuchen Sie es erneut."
  },
  {
    "en": "The service rejected these details. Review the trigger, action and condition values and try again.",
    "de": "Der Dienst hat diese Angaben abgelehnt. Prüfen Sie Auslöser, Aktion und Bedingungswerte und versuchen Sie es erneut."
  },
  {
    "en": "We couldn't save this rule. Please try again.",
    "de": "Diese Regel konnte nicht gespeichert werden. Versuchen Sie es erneut."
  },
  {
    "en": "We couldn't create this rule. Please try again.",
    "de": "Diese Regel konnte nicht erstellt werden. Versuchen Sie es erneut."
  },
  {
    "en": "No destinations registered",
    "de": "Keine Ziele registriert"
  },
  {
    "en": "Destination no longer registered",
    "de": "Ziel nicht mehr registriert"
  },
  {
    "en": "Create rule",
    "de": "Regel erstellen"
  },
  {
    "en": "Rule enabled.",
    "de": "Regel aktiviert."
  },
  {
    "en": "Rule disabled.",
    "de": "Regel deaktiviert."
  },
  {
    "en": "You don't have permission to enable or disable automation rules here.",
    "de": "Sie dürfen Automatisierungsregeln hier weder aktivieren noch deaktivieren."
  },
  {
    "en": "That rule is no longer available in this workspace. Refresh the list.",
    "de": "Diese Regel ist in diesem Arbeitsbereich nicht mehr verfügbar. Aktualisieren Sie die Liste."
  },
  {
    "en": "Not yet enabled",
    "de": "Noch nicht aktiviert"
  },
  {
    "en": "it is not a valid web address",
    "de": "keine gültige Webadresse"
  },
  {
    "en": "it must start with https://",
    "de": "muss mit https:// beginnen"
  },
  {
    "en": "it must not contain a user name or password",
    "de": "darf weder Benutzernamen noch Passwort enthalten"
  },
  {
    "en": "it must use the standard HTTPS port",
    "de": "muss den Standard-HTTPS-Port verwenden"
  },
  {
    "en": "it points at this machine",
    "de": "verweist auf diesen Rechner"
  },
  {
    "en": "its host name could not be resolved",
    "de": "Hostname konnte nicht aufgelöst werden"
  },
  {
    "en": "it points at a private or reserved network address",
    "de": "verweist auf eine private oder reservierte Netzwerkadresse"
  },
  {
    "en": "You do not have access to this workspace's webhook destinations. This is not an empty list.",
    "de": "Sie haben keinen Zugriff auf die Webhook-Ziele dieses Arbeitsbereichs. Dies ist keine leere Liste."
  },
  {
    "en": "Enable destination",
    "de": "Ziel aktivieren"
  },
  {
    "en": "Disable destination",
    "de": "Ziel deaktivieren"
  },
  {
    "en": "The current secret stops working immediately: deliveries signed from now on use the new one, and your receiver will reject them until it is updated. The new secret is shown once.",
    "de": "Das aktuelle Geheimnis wird sofort ungültig. Ab jetzt signierte Zustellungen verwenden das neue; Ihr Empfänger lehnt sie bis zu seiner Aktualisierung ab. Das neue Geheimnis wird einmal angezeigt."
  },
  {
    "en": "Change address",
    "de": "Adresse ändern"
  },
  {
    "en": "Change the name or the address to save.",
    "de": "Ändern Sie den Namen oder die Adresse, um zu speichern."
  },
  {
    "en": "clipboard unavailable",
    "de": "Zwischenablage nicht verfügbar"
  },
  {
    "en": "Team responsibility couldn't be loaded.",
    "de": "Die Teamzuständigkeit konnte nicht geladen werden."
  },
  {
    "en": "Removed from that team.",
    "de": "Aus der Zuständigkeit dieses Teams entfernt."
  },
  {
    "en": "Could not remove the team's responsibility.",
    "de": "Die Teamzuständigkeit konnte nicht entfernt werden."
  },
  {
    "en": "Responsibility updated.",
    "de": "Zuständigkeit aktualisiert."
  },
  {
    "en": "Team member",
    "de": "Teammitglied"
  },
  {
    "en": "Could not save this team responsibility.",
    "de": "Diese Teamzuständigkeit konnte nicht gespeichert werden."
  },
  {
    "en": "Normal",
    "de": "Normal"
  },
  {
    "en": "We couldn't load search activity.",
    "de": "Die Suchaktivität konnte nicht geladen werden."
  },
  {
    "en": "Search audit log",
    "de": "Suchprüfprotokoll"
  },
  {
    "en": "Available on a higher plan",
    "de": "In einem höheren Tarif verfügbar"
  },
  {
    "en": "Review plans",
    "de": "Tarife ansehen"
  },
  {
    "en": "View workspace admins",
    "de": "Arbeitsbereichsadministratoren ansehen"
  },
  {
    "en": "Request access from your admin",
    "de": "Zugriff bei Ihrem Administrator anfragen"
  },
  {
    "en": "Workspace owner action required",
    "de": "Aktion des Arbeitsbereichseigentümers erforderlich"
  },
  {
    "en": "This feature is only available in workspaces. Create one, or switch into a workspace you already belong to.",
    "de": "Diese Funktion ist nur in Arbeitsbereichen verfügbar. Erstellen Sie einen oder wechseln Sie in einen Arbeitsbereich, dem Sie bereits angehören."
  },
  {
    "en": "This feature is temporarily unavailable",
    "de": "Diese Funktion ist vorübergehend nicht verfügbar"
  },
  {
    "en": "We could not take your last payment. Update your payment details in Billing to keep your paid plan.",
    "de": "Ihre letzte Zahlung konnte nicht eingezogen werden. Aktualisieren Sie Ihre Zahlungsdaten unter „Abrechnung“, um Ihren kostenpflichtigen Tarif zu behalten."
  },
  {
    "en": "Paid plan paused: payment overdue",
    "de": "Kostenpflichtiger Tarif pausiert: Zahlung überfällig"
  },
  {
    "en": "Your last payment was not received and the grace period has ended, so paid actions are paused. Your records stay readable. Open Billing to settle the payment.",
    "de": "Ihre letzte Zahlung ist nicht eingegangen und die Nachfrist ist abgelaufen. Kostenpflichtige Aktionen sind daher pausiert. Ihre Datensätze bleiben lesbar. Öffnen Sie „Abrechnung“, um die Zahlung zu begleichen."
  },
  {
    "en": "Paid plan needs attention",
    "de": "Kostenpflichtiger Tarif benötigt Aufmerksamkeit"
  },
  {
    "en": "Your plan is set to end",
    "de": "Ihr Tarif ist zur Beendigung vorgemerkt"
  },
  {
    "en": "Notification marked as read.",
    "de": "Benachrichtigung als gelesen markiert."
  },
  {
    "en": "Notification dismissed.",
    "de": "Benachrichtigung verworfen."
  },
  {
    "en": "Could not mark that notification as read.",
    "de": "Diese Benachrichtigung konnte nicht als gelesen markiert werden."
  },
  {
    "en": "Could not dismiss that notification.",
    "de": "Diese Benachrichtigung konnte nicht verworfen werden."
  },
  {
    "en": "Nothing left to mark as read.",
    "de": "Nichts mehr als gelesen zu markieren."
  },
  {
    "en": "Notifications marked as read.",
    "de": "Benachrichtigungen als gelesen markiert."
  },
  {
    "en": "Could not mark notifications as read.",
    "de": "Benachrichtigungen konnten nicht als gelesen markiert werden."
  },
  {
    "en": "an unknown time",
    "de": "ein unbekannter Zeitpunkt"
  },
  {
    "en": "Not loaded",
    "de": "Nicht geladen"
  },
  {
    "en": "This page could not be loaded because PROOVRA could not be reached. Nothing about your access has changed. Check your connection and try again.",
    "de": "Diese Seite konnte nicht geladen werden, weil PROOVRA nicht erreichbar war. Ihr Zugriff hat sich nicht geändert. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut."
  },
  {
    "en": "Reload page",
    "de": "Seite neu laden"
  },
  {
    "en": "Platform administration only",
    "de": "Nur Plattformadministration"
  },
  {
    "en": "This surface is restricted to platform administrators.",
    "de": "Diese Oberfläche ist ausschließlich für Plattformadministratoren vorgesehen."
  },
  {
    "en": "Back to home",
    "de": "Zur Startseite"
  },
  {
    "en": "Browse all tools",
    "de": "Alle Werkzeuge durchsuchen"
  },
  {
    "en": "This surface is not available",
    "de": "Diese Oberfläche ist nicht verfügbar"
  },
  {
    "en": "Related tools",
    "de": "Verwandte Werkzeuge"
  },
  {
    "en": "Create an account",
    "de": "Konto erstellen"
  },
  {
    "en": "I’ve signed in — continue here",
    "de": "Ich habe mich angemeldet – hier fortfahren"
  },
  {
    "en": "Access until {0}",
    "de": "Zugriff bis {0}"
  },
  {
    "en": "Billing is managed by {0}'s administrators.",
    "de": "Die Abrechnung wird von den Administratoren von {0} verwaltet."
  },
  {
    "en": "{0} (partial translation)",
    "de": "{0} (teilweise übersetzt)"
  },
  {
    "en": "The {0} action failed.",
    "de": "Die Aktion {0} ist fehlgeschlagen."
  },
  {
    "en": "Added \"{0}\" — {1}{2}",
    "de": "„{0}“ hinzugefügt – {1}{2}"
  },
  {
    "en": "Changed \"{0}\" — {1}{2} → {3}{4}",
    "de": "„{0}“ geändert – {1}{2} → {3}{4}"
  },
  {
    "en": "Removed \"{0}\" — {1}",
    "de": "„{0}“ entfernt – {1}"
  },
  {
    "en": "{0} above the {1} limit",
    "de": "{0} über dem Limit von {1}"
  },
  {
    "en": "{0} included · {1} added",
    "de": "{0} enthalten · {1} hinzugefügt"
  },
  {
    "en": "Each credit records one more evidence item once your included allowance is used. {0}",
    "de": "Jede Guthabeneinheit ermöglicht einen weiteren Beweismitteleintrag, sobald Ihr enthaltenes Kontingent aufgebraucht ist. {0}"
  },
  {
    "en": "Continue with {0}",
    "de": "Mit {0} fortfahren"
  },
  {
    "en": "Paid by {0}",
    "de": "Bezahlt durch {0}"
  },
  {
    "en": "Awaiting confirmation from {0}",
    "de": "Bestätigung von {0} wird erwartet"
  },
  {
    "en": "Expected {0}",
    "de": "Erwartet {0}"
  },
  {
    "en": "Takes effect on {0}.",
    "de": "Wird am {0} wirksam."
  },
  {
    "en": "Started {0}",
    "de": "Begonnen {0}"
  },
  {
    "en": "(started {0})",
    "de": "(begonnen {0})"
  },
  {
    "en": "A storage purchase is already open {0}{1}. Check it before buying again, so you are not billed twice.",
    "de": "Ein Speicherkauf ist bereits offen {0}{1}. Prüfen Sie diesen vor einem erneuten Kauf, um eine doppelte Berechnung zu vermeiden."
  },
  {
    "en": "Restart {0}?",
    "de": "{0} wiederaufnehmen?"
  },
  {
    "en": "You have paid through {0}; where the provider supports it you keep {1} until then, and we will confirm the exact date after they answer.",
    "de": "Sie haben bis {0} bezahlt. Soweit der Anbieter dies unterstützt, behalten Sie {1} bis dahin. Nach seiner Antwort bestätigen wir das genaue Datum."
  },
  {
    "en": "Cancelled. You keep access until {0}.",
    "de": "Gekündigt. Sie behalten den Zugriff bis {0}."
  },
  {
    "en": "Your change to {0} is pending with your payment provider and is expected on {1}.",
    "de": "Ihr Wechsel zu {0} ist beim Zahlungsanbieter ausstehend und wird für {1} erwartet."
  },
  {
    "en": "Your change to {0} is pending with your payment provider.",
    "de": "Ihr Wechsel zu {0} ist beim Zahlungsanbieter ausstehend."
  },
  {
    "en": "You are on {0}.",
    "de": "Ihr Tarif ist {0}."
  },
  {
    "en": "You will move to {0} on {1}. Nothing changes until then.",
    "de": "Sie wechseln am {1} zu {0}. Bis dahin ändert sich nichts."
  },
  {
    "en": "{0} in progress",
    "de": "{0} in Bearbeitung"
  },
  {
    "en": "User {0}",
    "de": "Benutzer {0}"
  },
  {
    "en": "{0} they hold will go back to the queue ({1} {2} in progress)",
    "de": "{0} in der Zuständigkeit dieser Person gehen zurück in die Warteschlange ({1} {2} in Bearbeitung)"
  },
  {
    "en": "{0} will be unassigned",
    "de": "{0}: Zuweisung wird aufgehoben"
  },
  {
    "en": "{0} will end",
    "de": "{0} endet"
  },
  {
    "en": "their access to {0} will end",
    "de": "der Zugriff auf {0} endet"
  },
  {
    "en": "When they are removed, {0}.",
    "de": "Bei der Entfernung gilt: {0}."
  },
  {
    "en": "You now own {0}, including its billing responsibility.",
    "de": "Sie besitzen jetzt {0}, einschließlich der Verantwortung für die Abrechnung."
  },
  {
    "en": "{0} no longer has access to {1}.",
    "de": "{0} hat keinen Zugriff mehr auf {1}."
  },
  {
    "en": "{0} will go back to the queue ({1} {2} in progress)",
    "de": "{0} gehen zurück in die Warteschlange ({1} {2} in Bearbeitung)"
  },
  {
    "en": "{0} will be released",
    "de": "{0} werden freigegeben"
  },
  {
    "en": "Change {0} to {1}?",
    "de": "Rolle von {0} zu {1} ändern?"
  },
  {
    "en": "{0} is now {1}",
    "de": "{0} hat jetzt die Rolle {1}"
  },
  {
    "en": "{0} now owns {1}. Billing ownership moved with it; you remain a member.",
    "de": "{0} besitzt jetzt {1}. Die Abrechnungseigentümerschaft wurde mit übertragen; Sie bleiben Mitglied."
  },
  {
    "en": "Invitation sent to {0}.",
    "de": "Einladung an {0} gesendet."
  },
  {
    "en": "Invitation resent to {0}. The previous link no longer works.",
    "de": "Einladung an {0} erneut gesendet. Der vorherige Link funktioniert nicht mehr."
  },
  {
    "en": "{0} will no longer be able to accept the invitation link.",
    "de": "{0} kann den Einladungslink anschließend nicht mehr annehmen."
  },
  {
    "en": "Last {0} days",
    "de": "Letzte {0} Tage"
  },
  {
    "en": "{0} (not performed yet)",
    "de": "{0} (noch nicht ausgeführt)"
  },
  {
    "en": "The batch job was created but did not start. Press Create & Start again to start it — no second job is created. {0}",
    "de": "Der Stapelauftrag wurde erstellt, aber nicht gestartet. Drücken Sie erneut „Stapel erstellen und starten“. Es wird kein zweiter Auftrag erstellt. {0}"
  },
  {
    "en": "Upload session {0}… is marked abandoned. It no longer appears in the automatic recovery sweep.",
    "de": "Die Upload-Sitzung {0}… ist als aufgegeben markiert. Sie erscheint nicht mehr im automatischen Wiederherstellungslauf."
  },
  {
    "en": "The cancel was sent, but the delivery now shows as {0}. Refresh the deliveries to check.",
    "de": "Der Abbruch wurde gesendet, aber die Zustellung hat jetzt den Status {0}. Aktualisieren Sie die Zustellungen zur Kontrolle."
  },
  {
    "en": "for {0}",
    "de": "für {0}"
  },
  {
    "en": "for \"{0}\"",
    "de": "für „{0}“"
  },
  {
    "en": "Revoked reason: {0}",
    "de": "Widerrufsgrund: {0}"
  },
  {
    "en": "in \"{0}\"",
    "de": "in „{0}“"
  },
  {
    "en": "Semantic search unavailable: {0}",
    "de": "Semantische Suche nicht verfügbar: {0}"
  },
  {
    "en": "Hybrid semantic search fell back to keyword — {0}",
    "de": "Hybride semantische Suche ist auf Stichwortsuche zurückgefallen – {0}"
  },
  {
    "en": "Per-day chunks: {0} / {1}",
    "de": "Textabschnitte je Tag: {0} / {1}"
  },
  {
    "en": "Month-to-date: EUR {0} / {1}",
    "de": "Im laufenden Monat: EUR {0} / {1}"
  },
  {
    "en": "API DB {0} @ {1}:{2} • {3}",
    "de": "API-Datenbank {0} @ {1}:{2} • {3}"
  },
  {
    "en": "Indexable evidence: {0}",
    "de": "Indexierbare Beweismittel: {0}"
  },
  {
    "en": "in trash: {0}",
    "de": "im Papierkorb: {0}"
  },
  {
    "en": "pending destruction: {0}",
    "de": "Vernichtung ausstehend: {0}"
  },
  {
    "en": "{0} requires {1} or higher; current plan unavailable",
    "de": "{0} erfordert {1} oder höher; aktueller Tarif nicht verfügbar"
  },
  {
    "en": "{0} is not available right now (requires {1} or higher; current plan {2})",
    "de": "{0} ist derzeit nicht verfügbar (erfordert {1} oder höher; aktueller Tarif: {2})"
  },
  {
    "en": "{0} is included in your {1} plan",
    "de": "{0} ist in Ihrem Tarif {1} enthalten"
  },
  {
    "en": "{0} requires {1} or higher; current plan {2}",
    "de": "{0} erfordert {1} oder höher; aktueller Tarif: {2}"
  },
  {
    "en": "Exported the newest {0} events. Older events exist; narrow the filters to export them.",
    "de": "Die neuesten {0} Ereignisse wurden exportiert. Es gibt ältere Ereignisse. Grenzen Sie die Filter ein, um diese zu exportieren."
  },
  {
    "en": "Exported {0} event{1}.",
    "de": "{0} Ereignisse exportiert."
  },
  {
    "en": "{0} (score {1}, confidence {2})",
    "de": "{0} (Wert {1}, Konfidenz {2})"
  },
  {
    "en": "{0} active signal(s).",
    "de": "{0} aktive Signale."
  },
  {
    "en": "Active ({0})",
    "de": "Aktiv ({0})"
  },
  {
    "en": "Reviewer {0}…",
    "de": "Prüfende Person {0}…"
  },
  {
    "en": "Keep the reason under {0} characters.",
    "de": "Die Begründung muss kürzer als {0} Zeichen sein."
  },
  {
    "en": "{0} is suspended. Their access to this organization's workspaces is paused, and sessions signed in through this organization's single sign-on end; their own account and Personal Space are not affected.",
    "de": "{0} ist gesperrt. Der Zugriff auf die Arbeitsbereiche dieser Organisation ist pausiert, und Sitzungen über deren zentrale Anmeldung werden beendet. Das eigene Konto und der persönliche Bereich bleiben unberührt."
  },
  {
    "en": "{0} is active again, with the workspace access the suspension paused.",
    "de": "{0} ist wieder aktiv und hat den durch die Sperrung pausierten Arbeitsbereichszugriff zurückerhalten."
  },
  {
    "en": "{0} is suspended. {1} member{2} lost access and webhook delivery is paused. Evidence and audit history are untouched.",
    "de": "{0} ist gesperrt. {1} Mitglieder haben den Zugriff verloren; Webhook-Zustellungen pausieren. Beweismittel und Prüfverlauf bleiben unberührt."
  },
  {
    "en": "{0} is active again. {1} member{2} regained access; webhooks stay disabled until you re-enable them.",
    "de": "{0} ist wieder aktiv. {1} Mitglieder haben wieder Zugriff; Webhooks bleiben bis zur erneuten Aktivierung deaktiviert."
  },
  {
    "en": "{0} is required.",
    "de": "{0} ist erforderlich."
  },
  {
    "en": "{0} must be a valid id (UUID).",
    "de": "{0} muss eine gültige ID (UUID) sein."
  },
  {
    "en": "{0} must be a whole number.",
    "de": "{0} muss eine ganze Zahl sein."
  },
  {
    "en": "{0} must be between {1} and {2}.",
    "de": "{0} muss zwischen {1} und {2} liegen."
  },
  {
    "en": "{0} is not an allowed value.",
    "de": "{0} ist kein zulässiger Wert."
  },
  {
    "en": "{0}: at most {1} values.",
    "de": "{0}: höchstens {1} Werte."
  },
  {
    "en": "{0}: each value must be {1} characters or fewer.",
    "de": "{0}: jeder Wert darf höchstens {1} Zeichen enthalten."
  },
  {
    "en": "{0} must be {1} characters or fewer.",
    "de": "{0} darf höchstens {1} Zeichen enthalten."
  },
  {
    "en": "We couldn't {0} this rule. Please try again.",
    "de": "Diese Regel konnte nicht geändert werden ({0}). Versuchen Sie es erneut."
  },
  {
    "en": "This URL was rejected: {0}. Use a public HTTPS address.",
    "de": "Diese URL wurde abgelehnt: {0}. Verwenden Sie eine öffentliche HTTPS-Adresse."
  },
  {
    "en": "Enable \"{0}\"?",
    "de": "„{0}“ aktivieren?"
  },
  {
    "en": "Disable \"{0}\"?",
    "de": "„{0}“ deaktivieren?"
  },
  {
    "en": "\"{0}\" is enabled and confirmed from the saved record. Deliveries resume from now.",
    "de": "„{0}“ ist aktiviert; dies wurde anhand des gespeicherten Datensatzes bestätigt. Zustellungen werden ab jetzt fortgesetzt."
  },
  {
    "en": "\"{0}\" is disabled and confirmed from the saved record. No further events will be sent to it.",
    "de": "„{0}“ ist deaktiviert; dies wurde anhand des gespeicherten Datensatzes bestätigt. Es werden keine weiteren Ereignisse dorthin gesendet."
  },
  {
    "en": "\"{0}\" was added and confirmed from the saved record. It starts disabled — enable it when your receiver is ready.",
    "de": "„{0}“ wurde hinzugefügt; dies wurde anhand des gespeicherten Datensatzes bestätigt. Das Ziel ist zunächst deaktiviert. Aktivieren Sie es, wenn Ihr Empfänger bereit ist."
  },
  {
    "en": "Send \"{0}\" events to a new address?",
    "de": "Ereignisse von „{0}“ an eine neue Adresse senden?"
  },
  {
    "en": "\"{0}\" was saved and confirmed from the saved record.",
    "de": "„{0}“ wurde gespeichert; dies wurde anhand des gespeicherten Datensatzes bestätigt."
  },
  {
    "en": "Runtime {0}",
    "de": "Laufzeit {0}"
  },
  {
    "en": "We could not take your last payment. Your paid plan continues until {0} while the payment is retried; update your payment details in Billing to keep it.",
    "de": "Ihre letzte Zahlung konnte nicht eingezogen werden. Ihr kostenpflichtiger Tarif bleibt bis {0} bestehen, während die Zahlung erneut versucht wird. Aktualisieren Sie Ihre Zahlungsdaten unter „Abrechnung“, um ihn zu behalten."
  },
  {
    "en": "{0} notifications marked as read.",
    "de": "{0} Benachrichtigungen als gelesen markiert."
  },
  {
    "en": "in {0} min",
    "de": "in {0} Min."
  },
  {
    "en": "in {0}h {1}m",
    "de": "in {0} Std. {1} Min."
  },
  {
    "en": "in {0}h",
    "de": "in {0} Std."
  },
  {
    "en": "Workspace role for {0}",
    "de": "Rolle im Arbeitsbereich für {0}"
  },
  {
    "en": "Select the new owner…",
    "de": "Neuen Eigentümer auswählen …"
  },
  {
    "en": "is",
    "de": "ist"
  },
  {
    "en": "are",
    "de": "sind"
  },
  {
    "en": "Organise existing workspace members into operational groups for cases, evidence and work.",
    "de": "Organisieren Sie Mitglieder des Arbeitsbereichs in Teams für Fälle, Beweismittel und Aufgaben."
  },
  {
    "en": "No external collaborators. Everyone with access to this workspace is a member of it.",
    "de": "Keine externen Mitwirkenden. Alle Personen mit Zugriff sind Mitglieder dieses Arbeitsbereichs."
  },
  {
    "en": "Members keep their access, including adding and changing records, if the owner's plan is lowered or cancelled. Remove anyone who should no longer have access.",
    "de": "Mitglieder behalten ihren Zugriff, einschließlich des Hinzufügens und Änderns von Datensätzen, wenn der Inhaber den Tarif herabstuft oder kündigt. Entfernen Sie Personen, die keinen Zugriff mehr haben sollen."
  },
  {
    "en": "There is no limit on the total number of members in this workspace. Limits apply to each Collaboration Team, not to the workspace as a whole.",
    "de": "Die Gesamtzahl der Mitglieder dieses Arbeitsbereichs ist unbegrenzt. Grenzen gelten je Zusammenarbeitsteam, nicht für den gesamten Arbeitsbereich."
  },
  {
    "en": "A case restricted to named people is hidden from everyone not on its access list, including the workspace owner and admins. They cannot see it unless they are given access.",
    "de": "Ein auf bestimmte Personen beschränkter Fall ist für alle außerhalb seiner Zugriffsliste unsichtbar, auch für den Inhaber und Administratoren. Sie können ihn erst sehen, wenn ihnen Zugriff gewährt wird."
  }
] as const;
