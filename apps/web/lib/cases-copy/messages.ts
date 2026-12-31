/** Owned case UI only; customer content and protocol values stay unchanged. */
export const CASE_MESSAGES = [
  {"en": "gap", "de": "Lücke"},
  {"en": "incident", "de": "Vorfall"},
  {"en": "overdue", "de": "überfällig"},
  {"en": "gov block", "de": "Governance-Sperre"},
  {"en": "The case summary couldn't load. Other tabs may still work. Try reloading the page; if this section stays empty, the case summary data may be temporarily unavailable.", "de": "Die Fallübersicht konnte nicht geladen werden. Andere Registerkarten funktionieren möglicherweise weiterhin. Laden Sie die Seite neu. Bleibt der Bereich leer, sind die Übersichtsdaten möglicherweise vorübergehend nicht verfügbar."},
  {"en": "Operational events appear here as evidence is linked, reviews progress, holds are placed, and exports are generated. The timeline orders events deterministically by occurrence time.", "de": "Hier erscheinen Ereignisse beim Verknüpfen von Beweismitteln, bei Prüfschritten, Sperren und Exporten. Die Reihenfolge richtet sich eindeutig nach dem Ereigniszeitpunkt."},
  {"en": "The relationship graph is populated when reviewers explicitly link evidence (e.g., 'primary', 'supporting', 'derived') or when the analyzer detects similarity. Empty here means no relationships have been recorded — not that the underlying evidence is unrelated.", "de": "Das Diagramm zeigt explizite Verknüpfungen durch Prüfende (z. B. primär, unterstützend, abgeleitet) oder erkannte Ähnlichkeiten. Eine leere Ansicht bedeutet nur, dass keine Beziehungen erfasst wurden. Ein Zusammenhang ist dennoch möglich."},
  {"en": "Related", "de": "Verwandt"},
  {"en": "Duplicate", "de": "Duplikat"},
  {"en": "Derived", "de": "Abgeleitet"},
  {"en": "No legal or retention holds apply to this case or its evidence. Place a hold when you need to stop records being deleted or destroyed.", "de": "Für diesen Fall und seine Beweismittel gelten keine rechtlichen oder Aufbewahrungssperren. Setzen Sie eine Sperre, um das Löschen oder Vernichten zu verhindern."},
  {"en": "Decisions and escalations appear here once people act on linked evidence. Sensitive decisions (approval, rejection) may require an additional confirmation step when configured by your team.", "de": "Entscheidungen und Eskalationen erscheinen hier nach Aktionen an verknüpften Beweismitteln. Je nach Teameinstellung können Freigaben und Ablehnungen eine weitere Bestätigung erfordern."},
  {"en": "Start a discussion from an evidence record in this case. Discussion threads, case-level comments, reviewer comments, and evidence annotations all surface here once they exist. Activity is workspace-scoped and audit-safe — it never appears on public verify pages.", "de": "Starten Sie eine Diskussion über einen Beweisdatensatz dieses Falls. Hier erscheinen Diskussionen, Fallkommentare, Prüfkommentare und Anmerkungen. Diese Aktivitäten sind auf den Arbeitsbereich beschränkt, werden nachvollziehbar protokolliert und erscheinen niemals auf öffentlichen Verifizierungsseiten."},
  {"en": "Audit visibility consolidates custody events, integrity snapshots, and lifecycle counts. Quiet here means no recorded changes — not that the matter is inactive. Recent activity from the broader workspace appears in the Timeline tab.", "de": "Die Prüfübersicht bündelt Ereignisse der Beweismittelkette, Integritätsstände und Lebenszykluszahlen. Eine leere Ansicht bedeutet, dass keine Änderungen erfasst wurden. Der Vorgang kann weiterhin aktiv sein. Aktuelle Aktivitäten des Arbeitsbereichs finden Sie im Zeitverlauf."},
  {"en": "Remove access", "de": "Zugriff entziehen"},
  {"en": "Active assignments", "de": "Aktive Zuweisungen"},
  {"en": "Active case holds", "de": "Aktive Fallsperren"},
  {"en": "Affected evidence holds", "de": "Betroffene Beweismittelsperren"},
  {"en": "Choose an existing evidence record from this workspace to link to this case.", "de": "Wählen Sie in diesem Arbeitsbereich einen vorhandenen Datensatz aus, den Sie mit dem Fall verknüpfen möchten."},
  {"en": "Create a new investigation matter in this workspace.", "de": "Legen Sie in diesem Arbeitsbereich einen neuen Untersuchungsfall an."},
  {"en": "Custody events (30d)", "de": "Ereignisse der Beweismittelkette (30 Tage)"},
  {"en": "Linked evidence", "de": "Verknüpfte Beweismittel"},
  {"en": "Member to give access", "de": "Mitglied für die Zugriffsfreigabe"},
  {"en": "Open escalations", "de": "Offene Eskalationen"},
  {"en": "Pending deliverables", "de": "Ausstehende Ergebnisse"},
  {"en": "Recently linked", "de": "Zuletzt verknüpft"},
  {"en": "Report PDFs ready", "de": "Verfügbare PDF-Berichte"},
  {"en": "Verification Package ZIPs ready", "de": "Verfügbare Prüfpakete (ZIP)"},
  {"en": ". Drill into individual tabs for the underlying records.", "de": ". Die zugehörigen Datensätze finden Sie auf den einzelnen Registerkarten."},
  {"en": "Try clearing filters or searching for a different case name.", "de": "Setzen Sie die Filter zurück oder suchen Sie nach einem anderen Fallnamen."},
  {"en": "Create a case to group related evidence for an incident, claim, project, or review.", "de": "Erstellen Sie einen Fall, um Beweismittel zu einem Vorfall, Schaden, Projekt oder einer Prüfung zu bündeln."},
  {"en": "No evidence linked yet. Use Link evidence to choose workspace evidence for this matter.", "de": "Noch keine Beweismittel verknüpft. Wählen Sie unter „Beweismittel verknüpfen“ Beweismittel aus dem Arbeitsbereich für diesen Fall aus."},
  {"en": "Group related evidence into simple workspaces for incidents, claims, projects, or reviews.", "de": "Bündeln Sie zusammengehörige Beweismittel für Vorfälle, Schäden, Projekte oder Prüfungen in übersichtlichen Arbeitsbereichen."},
  {"en": "You do not have access to this workspace's evidence. Ask a workspace administrator for access.", "de": "Sie haben keinen Zugriff auf die Beweismittel dieses Arbeitsbereichs. Bitten Sie die Administration des Arbeitsbereichs um Zugriff."},
  {"en": "No one has been given individual access, so every active member of this workspace can open this case.", "de": "Es wurden keine individuellen Zugriffsrechte vergeben. Alle aktiven Mitglieder dieses Arbeitsbereichs können den Fall öffnen."},
  {"en": "Only the case owner, the people below and the members of the Collaboration Teams below can open this case.", "de": "Nur der Fallinhaber, die unten aufgeführten Personen und die Mitglieder der genannten Teams können diesen Fall öffnen."},
  {"en": "No evidence requests for this matter. Issue a request from the intake operations surface to drive structured evidence collection.", "de": "Für diesen Fall gibt es keine Beweismittelanfragen. Erstellen Sie im Bereich für Einreichungen eine Anfrage, um Beweismittel strukturiert zu erfassen."},
  {"en": "Link workspace evidence to this matter, or issue an Evidence Request via the intake operations surface. Evidence linked here forms the operational basis for review, hold, and export decisions.", "de": "Verknüpfen Sie Beweismittel aus dem Arbeitsbereich mit diesem Fall oder erstellen Sie im Bereich für Einreichungen eine Beweismittelanfrage. Die verknüpften Beweismittel sind die Grundlage für Entscheidungen zu Prüfung, Aufbewahrungssperre und Export."},
  {"en": "Report PDFs and Verification Package ZIPs are generated per-evidence after finalization. When ready, they appear here with their version + generation time. The Report PDF and the Verification Package ZIP are separate artifacts — neither is a substitute for the other.", "de": "Nach Abschluss werden für jedes Beweismittel ein PDF-Bericht und ein Verifizierungspaket im ZIP-Format erstellt. Sobald sie bereitstehen, erscheinen sie hier mit Version und Erstellungszeit. Die beiden Dateien sind eigenständig und ersetzen einander nicht."},
  {"en": "The risk projection is a deterministic, explainable rollup of integrity, custody, review, escalation, SLA, governance, and export-readiness signals. It refreshes periodically; if it is unavailable here, retry shortly. The matter's evidence remains operational regardless of this projection.", "de": "Die Risikoprognose fasst Signale zu Integrität, Beweismittelkette, Prüfung, Eskalation, SLA, Governance und Exportbereitschaft nach festen, nachvollziehbaren Regeln zusammen. Sie wird regelmäßig aktualisiert. Ist sie nicht verfügbar, versuchen Sie es in Kürze erneut. Die Beweismittel des Falls bleiben unabhängig davon nutzbar."},
  {"en": "See every record of this case in Search", "de": "Alle Datensätze dieses Falls in der Suche anzeigen"},
  {"en": "Write a private note for this case", "de": "Private Notiz zu diesem Fall schreiben"},
  {"en": "Reason for this bulk action", "de": "Grund für diese Sammelaktion"},
  {
    "en": "Unable to load matter queue.",
    "de": "Die Fallübersicht konnte nicht geladen werden."
  },
  {
    "en": "More cases could not be loaded.",
    "de": "Weitere Fälle konnten nicht geladen werden."
  },
  {
    "en": "View your evidence",
    "de": "Ihre Beweismittel anzeigen"
  },
  {
    "en": "Generate a report",
    "de": "Bericht erstellen"
  },
  {
    "en": "Switch or create a workspace",
    "de": "Arbeitsbereich wechseln oder erstellen"
  },
  {
    "en": "Refreshed",
    "de": "Aktualisiert"
  },
  {
    "en": "Updating…",
    "de": "Wird aktualisiert …"
  },
  {
    "en": "This workspace's plan doesn't include cases",
    "de": "Der Tarif dieses Arbeitsbereichs enthält keine Fälle"
  },
  {
    "en": "View plans",
    "de": "Tarife anzeigen"
  },
  {
    "en": "No cases yet — use the Create case button above, or link evidence into an existing case.",
    "de": "Noch keine Fälle – verwenden Sie oben „Fall erstellen“ oder verknüpfen Sie Beweismittel mit einem bestehenden Fall."
  },
  {
    "en": "Load more cases",
    "de": "Weitere Fälle laden"
  },
  {
    "en": "Investigating",
    "de": "In Untersuchung"
  },
  {
    "en": "On hold",
    "de": "Zurückgestellt"
  },
  {
    "en": "Resolved",
    "de": "Geklärt"
  },
  {
    "en": "Closed",
    "de": "Abgeschlossen"
  },
  {
    "en": "All cases",
    "de": "Alle Fälle"
  },
  {
    "en": "Filter by status",
    "de": "Nach Status filtern"
  },
  {
    "en": "Search cases, owners, IDs, or references…",
    "de": "Fälle, Verantwortliche, IDs oder Referenzen suchen …"
  },
  {
    "en": "Search cases, owners, IDs, or references",
    "de": "Fälle, Verantwortliche, IDs oder Referenzen suchen"
  },
  {
    "en": "Any risk",
    "de": "Alle Risikostufen"
  },
  {
    "en": "Risk level",
    "de": "Risikostufe"
  },
  {
    "en": "Archive",
    "de": "Archivieren"
  },
  {
    "en": "You do not have access to this case",
    "de": "Sie haben keinen Zugriff auf diesen Fall"
  },
  {
    "en": "Not allowed from its current status",
    "de": "Beim aktuellen Status nicht zulässig"
  },
  {
    "en": "Case no longer exists",
    "de": "Der Fall existiert nicht mehr"
  },
  {
    "en": "Blocked by an active legal hold",
    "de": "Durch einen aktiven Legal Hold gesperrt"
  },
  {
    "en": "Skipped",
    "de": "Übersprungen"
  },
  {
    "en": "That selection is no longer current. Reselect the cases.",
    "de": "Diese Auswahl ist nicht mehr aktuell. Wählen Sie die Fälle erneut aus."
  },
  {
    "en": "Could not apply the bulk action.",
    "de": "Die Sammelaktion konnte nicht ausgeführt werden."
  },
  {
    "en": "Cases · {0}",
    "de": "Fälle · {0}"
  },
  {
    "en": "Cases aren't included in this plan",
    "de": "Fälle sind in diesem Tarif nicht enthalten"
  },
  {
    "en": "This workspace's plan doesn't include cases. Your evidence records remain available — upgrade to group them into cases.",
    "de": "Der Tarif dieses Arbeitsbereichs enthält keine Fälle. Ihre Beweisdatensätze bleiben verfügbar – wechseln Sie den Tarif, um sie in Fällen zu organisieren."
  },
  {
    "en": "No cases yet",
    "de": "Noch keine Fälle"
  },
  {
    "en": "No cases match these filters",
    "de": "Keine Fälle entsprechen diesen Filtern"
  },
  {
    "en": "Status",
    "de": "Status"
  },
  {
    "en": "Owner",
    "de": "Verantwortlich"
  },
  {
    "en": "Readiness",
    "de": "Bereitschaft"
  },
  {
    "en": "Last updated",
    "de": "Zuletzt aktualisiert"
  },
  {
    "en": "Select all cases in view",
    "de": "Alle angezeigten Fälle auswählen"
  },
  {
    "en": "Select cases",
    "de": "Fälle auswählen"
  },
  {
    "en": "Bulk action",
    "de": "Sammelaktion"
  },
  {
    "en": "Reason (optional, recorded in the audit trail)",
    "de": "Grund (optional, wird im Prüfprotokoll aufgezeichnet)"
  },
  {
    "en": "Applying…",
    "de": "Wird ausgeführt …"
  },
  {
    "en": "Clear",
    "de": "Leeren"
  },
  {
    "en": "applied",
    "de": "angewendet"
  },
  {
    "en": "· {0} not applied (see rows)",
    "de": "· {0} nicht angewendet (siehe Zeilen)"
  },
  {
    "en": "Select case {0}",
    "de": "Fall {0} auswählen"
  },
  {
    "en": "Open case {0}",
    "de": "Fall {0} öffnen"
  },
  {
    "en": "No records",
    "de": "Keine Datensätze"
  },
  {
    "en": "Legal preservation",
    "de": "Rechtliche Aufbewahrung"
  },
  {
    "en": "Owner · {0}",
    "de": "Verantwortlich · {0}"
  },
  {
    "en": "Archive \"{0}\"?",
    "de": "„{0}“ archivieren?"
  },
  {
    "en": "Archiving marks this case as archived and unassigns everyone currently assigned to it. Linked evidence, reports and packages are preserved and unchanged.",
    "de": "Beim Archivieren wird dieser Fall als archiviert markiert und alle aktuellen Zuweisungen werden aufgehoben. Verknüpfte Beweismittel, Berichte und Pakete bleiben unverändert erhalten."
  },
  {
    "en": "Archive case",
    "de": "Fall archivieren"
  },
  {
    "en": "Case archived.",
    "de": "Fall archiviert."
  },
  {
    "en": "Could not archive case.",
    "de": "Der Fall konnte nicht archiviert werden."
  },
  {
    "en": "Delete \"{0}\"?",
    "de": "„{0}“ löschen?"
  },
  {
    "en": "This deletes the case workspace only. Preserved evidence records remain in the Evidence Library; they are unlinked from this case, not destroyed.",
    "de": "Hiermit wird nur der Fallarbeitsbereich gelöscht. Gesicherte Beweisdatensätze bleiben in der Beweismittelbibliothek erhalten; ihre Verknüpfung mit diesem Fall wird aufgehoben, sie werden nicht vernichtet."
  },
  {
    "en": "The case's notes are deleted with it, and if the case is restricted, its records become visible to everyone in the workspace who can read records.",
    "de": "Die Notizen des Falls werden mitgelöscht. Ist der Fall eingeschränkt, werden seine Datensätze für alle Personen im Arbeitsbereich sichtbar, die Datensätze lesen dürfen."
  },
  {
    "en": "Delete case",
    "de": "Fall löschen"
  },
  {
    "en": "Case deleted.",
    "de": "Fall gelöscht."
  },
  {
    "en": "Could not delete case.",
    "de": "Der Fall konnte nicht gelöscht werden."
  },
  {
    "en": "Case actions",
    "de": "Fallaktionen"
  },
  {
    "en": "Rename",
    "de": "Umbenennen"
  },
  {
    "en": "Change status",
    "de": "Status ändern"
  },
  {
    "en": "No risk signals",
    "de": "Keine Risikosignale"
  },
  {
    "en": "Evidence gap",
    "de": "Beweislücke"
  },
  {
    "en": "Open incident",
    "de": "Offener Vorfall"
  },
  {
    "en": "Workflow overdue",
    "de": "Ablauf überfällig"
  },
  {
    "en": "Active workflow",
    "de": "Aktiver Ablauf"
  },
  {
    "en": "Integrity failed",
    "de": "Integrität fehlgeschlagen"
  },
  {
    "en": "Integrity review",
    "de": "Integritätsprüfung"
  },
  {
    "en": "Governance blocker",
    "de": "Governance-Hindernis"
  },
  {
    "en": "Reviewer overload",
    "de": "Überlastung der Prüfenden"
  },
  {
    "en": "Audit gap",
    "de": "Prüflücke"
  },
  {
    "en": "Package missing",
    "de": "Paket fehlt"
  },
  {
    "en": "Report missing",
    "de": "Bericht fehlt"
  },
  {
    "en": "Custody concern",
    "de": "Bedenken zur Beweismittelkette"
  },
  {
    "en": "Your cases",
    "de": "Ihre Fälle"
  },
  {
    "en": "Investigation Matters",
    "de": "Untersuchungsfälle"
  },
  {
    "en": "Sign in required",
    "de": "Anmeldung erforderlich"
  },
  {
    "en": "Permission required",
    "de": "Berechtigung erforderlich"
  },
  {
    "en": "Sign in to view the matter queue.",
    "de": "Melden Sie sich an, um die Fallübersicht anzuzeigen."
  },
  {
    "en": "Matter queue temporarily unavailable",
    "de": "Fallübersicht vorübergehend nicht verfügbar"
  },
  {
    "en": "{0}m ago",
    "de": "vor {0} Min."
  },
  {
    "en": "{0}h ago",
    "de": "vor {0} Std."
  },
  {
    "en": "{0}d ago",
    "de": "vor {0} Tagen",
    "deOne": "vor {0} Tag"
  },
  {
    "en": "Only a workspace Owner or Admin, or the case owner, can change who has access to this case.",
    "de": "Nur die Eigentümerin bzw. der Eigentümer oder ein Admin des Arbeitsbereichs oder die fallverantwortliche Person darf den Zugriff auf diesen Fall ändern."
  },
  {
    "en": "This case does not belong to a team workspace, so there is no one to give access to.",
    "de": "Dieser Fall gehört zu keinem Team-Arbeitsbereich. Deshalb kann hier niemandem Zugriff erteilt werden."
  },
  {
    "en": "Workspace member",
    "de": "Mitglied des Arbeitsbereichs"
  },
  {
    "en": "Who has access to this case could not be loaded.",
    "de": "Die Zugriffsliste dieses Falls konnte nicht geladen werden."
  },
  {
    "en": "Workspace members could not be loaded.",
    "de": "Die Mitglieder des Arbeitsbereichs konnten nicht geladen werden."
  },
  {
    "en": "Collaboration Teams could not be loaded.",
    "de": "Die Zusammenarbeitsteams konnten nicht geladen werden."
  },
  {
    "en": "Reload the page to confirm the last access change before making another.",
    "de": "Laden Sie die Seite neu, um die letzte Zugriffsänderung vor einer weiteren Änderung zu bestätigen."
  },
  {
    "en": "Choose a workspace member first.",
    "de": "Wählen Sie zuerst ein Mitglied des Arbeitsbereichs aus."
  },
  {
    "en": "This person already has individual access.",
    "de": "Diese Person hat bereits individuellen Zugriff."
  },
  {
    "en": "The case owner always has access.",
    "de": "Die fallverantwortliche Person hat immer Zugriff."
  },
  {
    "en": "You are not on that list, so you will no longer be able to open this case unless you give yourself access too.",
    "de": "Sie stehen nicht auf dieser Liste und können diesen Fall daher nicht mehr öffnen, sofern Sie sich nicht ebenfalls Zugriff erteilen."
  },
  {
    "en": "Restrict this case to named people?",
    "de": "Diesen Fall auf namentlich aufgeführte Personen beschränken?"
  },
  {
    "en": "Give access and restrict",
    "de": "Zugriff erteilen und einschränken"
  },
  {
    "en": "{0} now has access to this case. The list was reloaded.",
    "de": "{0} hat jetzt Zugriff auf diesen Fall. Die Liste wurde neu geladen."
  },
  {
    "en": "Access was accepted, but the reloaded list does not show it. Reload the page before trying again.",
    "de": "Der Zugriff wurde angenommen, wird aber in der neu geladenen Liste nicht angezeigt. Laden Sie die Seite vor einem erneuten Versuch neu."
  },
  {
    "en": "Access was given, but the list could not be reloaded to confirm it. You may no longer be able to open this case. Reload the page.",
    "de": "Der Zugriff wurde erteilt, konnte jedoch nicht durch erneutes Laden der Liste bestätigt werden. Möglicherweise können Sie diesen Fall nicht mehr öffnen. Laden Sie die Seite neu."
  },
  {
    "en": "Access could not be given.",
    "de": "Der Zugriff konnte nicht erteilt werden."
  },
  {
    "en": "{0} will no longer have individual access to this case.",
    "de": "{0} hat danach keinen individuellen Zugriff mehr auf diesen Fall."
  },
  {
    "en": "The removal was accepted, but the reloaded list still shows it. Reload the page before trying again.",
    "de": "Die Entfernung wurde angenommen, der Zugriff wird aber in der neu geladenen Liste weiterhin angezeigt. Laden Sie die Seite vor einem erneuten Versuch neu."
  },
  {
    "en": "{0} no longer has individual access. The list was reloaded.",
    "de": "{0} hat keinen individuellen Zugriff mehr. Die Liste wurde neu geladen."
  },
  {
    "en": "The removal was sent, but the list could not be reloaded to confirm it. Reload the page.",
    "de": "Die Entfernung wurde gesendet, konnte aber nicht durch erneutes Laden der Liste bestätigt werden. Laden Sie die Seite neu."
  },
  {
    "en": "Access could not be removed.",
    "de": "Der Zugriff konnte nicht entfernt werden."
  },
  {
    "en": "Restrict this case to a Collaboration Team?",
    "de": "Diesen Fall auf ein Zusammenarbeitsteam beschränken?"
  },
  {
    "en": "Access could not be given to that team.",
    "de": "Diesem Team konnte kein Zugriff erteilt werden."
  },
  {
    "en": "{0} no longer has access through the team. The list was reloaded.",
    "de": "{0} hat keinen Zugriff mehr über das Team. Die Liste wurde neu geladen."
  },
  {
    "en": "The team's access could not be removed.",
    "de": "Der Zugriff des Teams konnte nicht entfernt werden."
  },
  {
    "en": "Who can open this case",
    "de": "Wer diesen Fall öffnen kann"
  },
  {
    "en": "Loading who has access…",
    "de": "Zugriffsliste wird geladen …"
  },
  {
    "en": "Access list unavailable",
    "de": "Zugriffsliste nicht verfügbar"
  },
  {
    "en": "This case is restricted and no one is on its access list right now, so only the case owner can open it. Give someone access to let them open it too.",
    "de": "Dieser Fall ist eingeschränkt und seine Zugriffsliste ist derzeit leer. Nur die fallverantwortliche Person kann ihn öffnen. Erteilen Sie weiteren Personen Zugriff, damit auch sie ihn öffnen können."
  },
  {
    "en": "· added",
    "de": "· hinzugefügt"
  },
  {
    "en": "Removing…",
    "de": "Wird entfernt …"
  },
  {
    "en": "· Collaboration Team",
    "de": "· Zusammenarbeitsteam"
  },
  {
    "en": "· archived — grants no access while archived",
    "de": "· archiviert – gewährt während der Archivierung keinen Zugriff"
  },
  {
    "en": "Open to the whole workspace",
    "de": "Für den gesamten Arbeitsbereich zugänglich"
  },
  {
    "en": "Active workspace members",
    "de": "Aktive Mitglieder des Arbeitsbereichs"
  },
  {
    "en": "Loading workspace members…",
    "de": "Mitglieder werden geladen …"
  },
  {
    "en": "This workspace has no active members.",
    "de": "Dieser Arbeitsbereich hat keine aktiven Mitglieder."
  },
  {
    "en": "Give a workspace member access",
    "de": "Einem Mitglied des Arbeitsbereichs Zugriff erteilen"
  },
  {
    "en": "Giving access…",
    "de": "Zugriff wird erteilt …"
  },
  {
    "en": "Give access",
    "de": "Zugriff erteilen"
  },
  {
    "en": "Give a Collaboration Team access",
    "de": "Einem Zusammenarbeitsteam Zugriff erteilen"
  },
  {
    "en": "Loading Collaboration Teams…",
    "de": "Zusammenarbeitsteams werden geladen …"
  },
  {
    "en": "No other active Collaboration Team in this workspace can be given access.",
    "de": "Es gibt kein weiteres aktives Zusammenarbeitsteam in diesem Arbeitsbereich, dem Zugriff erteilt werden kann."
  },
  {
    "en": "Collaboration Team",
    "de": "Zusammenarbeitsteam"
  },
  {
    "en": "Choose a team",
    "de": "Team auswählen"
  },
  {
    "en": "Choose a Collaboration Team first.",
    "de": "Wählen Sie zuerst ein Zusammenarbeitsteam aus."
  },
  {
    "en": "Give team access",
    "de": "Teamzugriff erteilen"
  },
  {
    "en": "At-a-glance matter posture",
    "de": "Fallstatus auf einen Blick"
  },
  {
    "en": "Operational chronology",
    "de": "Betriebliche Chronologie"
  },
  {
    "en": "Graph",
    "de": "Graph"
  },
  {
    "en": "Evidence relationships",
    "de": "Beziehungen zwischen Beweismitteln"
  },
  {
    "en": "Holds",
    "de": "Aufbewahrungssperren"
  },
  {
    "en": "Legal + retention holds",
    "de": "Rechtliche und aufbewahrungsbezogene Sperren"
  },
  {
    "en": "Decisions",
    "de": "Entscheidungen"
  },
  {
    "en": "Review decision history",
    "de": "Verlauf der Prüfentscheidungen"
  },
  {
    "en": "Risk",
    "de": "Risiko"
  },
  {
    "en": "Operational risk surface",
    "de": "Betriebliche Risikoübersicht"
  },
  {
    "en": "Discussion & Activity",
    "de": "Diskussion und Aktivität"
  },
  {
    "en": "Discussion threads, comments, and activity",
    "de": "Diskussionen, Kommentare und Aktivitäten"
  },
  {
    "en": "Assignments",
    "de": "Zuweisungen"
  },
  {
    "en": "Ownership + escalation routing",
    "de": "Verantwortung und Eskalationswege"
  },
  {
    "en": "Access",
    "de": "Zugriff"
  },
  {
    "en": "Investigation profile",
    "de": "Untersuchungsprofil"
  },
  {
    "en": "Profile · checklist · indicators · export",
    "de": "Profil · Checkliste · Indikatoren · Export"
  },
  {
    "en": "Operational traceability",
    "de": "Betriebliche Nachvollziehbarkeit"
  },
  {
    "en": "Export",
    "de": "Export"
  },
  {
    "en": "Report + Package readiness",
    "de": "Bereitschaft von Bericht und Paket"
  },
  {
    "en": "Rename, status and deletion",
    "de": "Umbenennen, Status und Löschung"
  },
  {
    "en": "Matter workspace unavailable.",
    "de": "Fallarbeitsbereich nicht verfügbar."
  },
  {
    "en": "Evidence linked as {0}. The matter was reloaded.",
    "de": "Beweismittel als {0} verknüpft. Der Fall wurde neu geladen."
  },
  {
    "en": "The link was accepted, but the reloaded matter does not list the evidence. Reload the page before linking again.",
    "de": "Die Verknüpfung wurde angenommen, das Beweismittel fehlt aber im neu geladenen Fall. Laden Sie die Seite vor einer erneuten Verknüpfung neu."
  },
  {
    "en": "The link was sent, but the matter could not be reloaded to confirm it. Reload the page before making another change.",
    "de": "Die Verknüpfung wurde gesendet, konnte aber nicht durch erneutes Laden des Falls bestätigt werden. Laden Sie die Seite vor einer weiteren Änderung neu."
  },
  {
    "en": "This evidence is already linked to the matter.",
    "de": "Dieses Beweismittel ist bereits mit dem Fall verknüpft."
  },
  {
    "en": "The evidence could not be linked.",
    "de": "Das Beweismittel konnte nicht verknüpft werden."
  },
  {
    "en": "Unlink this evidence from the matter?",
    "de": "Die Verknüpfung dieses Beweismittels mit dem Fall aufheben?"
  },
  {
    "en": "\"{0}\" is removed from this matter only. The evidence record itself, its custody history and its outputs are kept.",
    "de": "„{0}“ wird nur aus diesem Fall entfernt. Der Beweisdatensatz selbst, seine Beweismittelkette und seine Ausgaben bleiben erhalten."
  },
  {
    "en": "Unlink evidence",
    "de": "Beweisverknüpfung aufheben"
  },
  {
    "en": "The unlink was accepted, but the reloaded matter still lists the evidence. Reload the page before trying again.",
    "de": "Die Aufhebung wurde angenommen, das Beweismittel wird aber im neu geladenen Fall weiterhin aufgeführt. Laden Sie die Seite vor einem erneuten Versuch neu."
  },
  {
    "en": "Evidence unlinked from the matter. The matter was reloaded.",
    "de": "Beweisverknüpfung aufgehoben. Der Fall wurde neu geladen."
  },
  {
    "en": "The unlink was sent, but the matter could not be reloaded to confirm it. Reload the page before making another change.",
    "de": "Die Aufhebung wurde gesendet, konnte aber nicht durch erneutes Laden des Falls bestätigt werden. Laden Sie die Seite vor einer weiteren Änderung neu."
  },
  {
    "en": "The evidence could not be unlinked.",
    "de": "Die Beweisverknüpfung konnte nicht aufgehoben werden."
  },
  {
    "en": "Loading matter workspace…",
    "de": "Fallarbeitsbereich wird geladen …"
  },
  {
    "en": "Loading matter workspace",
    "de": "Fallarbeitsbereich wird geladen"
  },
  {
    "en": "Matter workspace unavailable",
    "de": "Fallarbeitsbereich nicht verfügbar"
  },
  {
    "en": "Reload the page to confirm the last evidence change before making another.",
    "de": "Laden Sie die Seite neu, um die letzte Beweismitteländerung vor einer weiteren Änderung zu bestätigen."
  },
  {
    "en": "Your role on this case does not allow linking evidence.",
    "de": "Ihre Rolle in diesem Fall erlaubt keine Verknüpfung von Beweismitteln."
  },
  {
    "en": "Your role on this case does not allow unlinking evidence.",
    "de": "Ihre Rolle in diesem Fall erlaubt keine Aufhebung von Beweisverknüpfungen."
  },
  {
    "en": "Priority",
    "de": "Priorität"
  },
  {
    "en": "View evidence in Search",
    "de": "Beweismittel in der Suche anzeigen"
  },
  {
    "en": "Case sections",
    "de": "Fallbereiche"
  },
  {
    "en": "This section is degraded",
    "de": "Dieser Bereich ist eingeschränkt verfügbar"
  },
  {
    "en": "Filter {0}… ( / to focus, Esc to clear)",
    "de": "{0} filtern … (/ zum Fokussieren, Esc zum Leeren)"
  },
  {
    "en": "g + letter to jump tabs (g+e Evidence, g+t Timeline, g+a Audit, g+x Export). / to filter. Esc to clear.",
    "de": "g + Buchstabe zum Wechseln der Tabs (g+e Beweismittel, g+t Zeitleiste, g+a Prüfprotokoll, g+x Export). / zum Filtern. Esc zum Leeren."
  },
  {
    "en": "g+key · / filter · Esc",
    "de": "g+Taste · / filtern · Esc"
  },
  {
    "en": "Case summary unavailable",
    "de": "Fallzusammenfassung nicht verfügbar"
  },
  {
    "en": "Sampled",
    "de": "Stichprobe"
  },
  {
    "en": "Link evidence",
    "de": "Beweismittel verknüpfen"
  },
  {
    "en": "Could not load requests.",
    "de": "Anfragen konnten nicht geladen werden."
  },
  {
    "en": "No evidence linked yet",
    "de": "Noch keine Beweismittel verknüpft"
  },
  {
    "en": "Evidence requests (",
    "de": "Beweismittelanfragen ("
  },
  {
    "en": "· {0} needs more info",
    "de": "· {0} benötigt weitere Angaben"
  },
  {
    "en": "Loading requests…",
    "de": "Anfragen werden geladen …"
  },
  {
    "en": "required",
    "de": "erforderlich"
  },
  {
    "en": "% complete",
    "de": "% abgeschlossen"
  },
  {
    "en": "· needs more info",
    "de": "· weitere Angaben erforderlich"
  },
  {
    "en": "· review-ready",
    "de": "· prüfbereit"
  },
  {
    "en": "Linked evidence (",
    "de": "Verknüpfte Beweismittel ("
  },
  {
    "en": "Showing the newest",
    "de": "Die neuesten"
  },
  {
    "en": "Title",
    "de": "Titel"
  },
  {
    "en": "Link role",
    "de": "Verknüpfungsrolle"
  },
  {
    "en": "Artifacts",
    "de": "Artefakte"
  },
  {
    "en": "Actions",
    "de": "Aktionen"
  },
  {
    "en": "Report PDF",
    "de": "PDF-Bericht"
  },
  {
    "en": "· Verification Package ZIP",
    "de": "· Verifizierungspaket ZIP"
  },
  {
    "en": "Unlink {0}",
    "de": "Verknüpfung von {0} aufheben"
  },
  {
    "en": "Unlink",
    "de": "Verknüpfung aufheben"
  },
  {
    "en": "Attached directly",
    "de": "Direkt angehängt"
  },
  {
    "en": "No events recorded yet",
    "de": "Noch keine Ereignisse aufgezeichnet"
  },
  {
    "en": "No relationships mapped yet",
    "de": "Noch keine Beziehungen erfasst"
  },
  {
    "en": "relationships across",
    "de": "Beziehungen zwischen"
  },
  {
    "en": "linked items. The interactive graph view lives in the Investigation Graph surface.",
    "de": "verknüpften Elementen. Die interaktive Graphenansicht befindet sich im Untersuchungsgraphen."
  },
  {
    "en": "No holds active",
    "de": "Keine aktiven Aufbewahrungssperren"
  },
  {
    "en": "Manage legal holds",
    "de": "Legal Holds verwalten"
  },
  {
    "en": "Case-level holds",
    "de": "Aufbewahrungssperren auf Fallebene"
  },
  {
    "en": "No case-level holds.",
    "de": "Keine Aufbewahrungssperren auf Fallebene."
  },
  {
    "en": "· placed",
    "de": "· eingerichtet"
  },
  {
    "en": "· released {0}",
    "de": "· aufgehoben {0}"
  },
  {
    "en": "Evidence-level holds (",
    "de": "Aufbewahrungssperren auf Beweismittelebene ("
  },
  {
    "en": "No evidence-level holds inherited or applied.",
    "de": "Keine geerbten oder angewendeten Aufbewahrungssperren auf Beweismittelebene."
  },
  {
    "en": "Audit readiness score:",
    "de": "Prüfbereitschaftswert:"
  },
  {
    "en": "blockers).",
    "de": "Hindernisse)."
  },
  {
    "en": "No review decisions yet",
    "de": "Noch keine Prüfentscheidungen"
  },
  {
    "en": "Active workflows (",
    "de": "Aktive Abläufe ("
  },
  {
    "en": "No active review workflows.",
    "de": "Keine aktiven Prüfabläufe."
  },
  {
    "en": "· priority",
    "de": "· Priorität"
  },
  {
    "en": "· due {0}",
    "de": "· fällig {0}"
  },
  {
    "en": "Open escalations (",
    "de": "Offene Eskalationen ("
  },
  {
    "en": "No open escalations.",
    "de": "Keine offenen Eskalationen."
  },
  {
    "en": "Risk projection unavailable",
    "de": "Risikoprojektion nicht verfügbar"
  },
  {
    "en": "Risk level:",
    "de": "Risikostufe:"
  },
  {
    "en": "(score {0})",
    "de": "(Wert {0})"
  },
  {
    "en": "Recommended next operational action:",
    "de": "Empfohlene nächste betriebliche Maßnahme:"
  },
  {
    "en": "No reason codes recorded.",
    "de": "Keine Begründungscodes aufgezeichnet."
  },
  {
    "en": ". This projection is operational decision support — it never asserts factual truth, authorship, or legal status.",
    "de": ". Diese Projektion unterstützt betriebliche Entscheidungen – sie trifft keine Aussagen über Tatsachenwahrheit, Urheberschaft oder Rechtsstatus."
  },
  {
    "en": "Could not load threads.",
    "de": "Diskussionen konnten nicht geladen werden."
  },
  {
    "en": "No discussion activity yet",
    "de": "Noch keine Diskussionsaktivität"
  },
  {
    "en": "Discussion threads (",
    "de": "Diskussionen ("
  },
  {
    "en": "Loading threads…",
    "de": "Diskussionen werden geladen …"
  },
  {
    "en": "No discussion threads on linked evidence yet. Reviewers can open a thread from any evidence's Discussion tab to coordinate operationally without leaving the matter context.",
    "de": "Noch keine Diskussionen zu verknüpften Beweismitteln. Prüfende können im Diskussionstab eines Beweismittels eine Diskussion zur betrieblichen Abstimmung im Fallkontext eröffnen."
  },
  {
    "en": "· escalated",
    "de": "· eskaliert"
  },
  {
    "en": "· updated",
    "de": "· aktualisiert"
  },
  {
    "en": "Case-level comments (",
    "de": "Kommentare auf Fallebene ("
  },
  {
    "en": "No case-level comments.",
    "de": "Keine Kommentare auf Fallebene."
  },
  {
    "en": "resolved",
    "de": "geklärt"
  },
  {
    "en": "Loading older notes…",
    "de": "Ältere Notizen werden geladen …"
  },
  {
    "en": "Unresolved reviewer comments (",
    "de": "Ungeklärte Kommentare von Prüfenden ("
  },
  {
    "en": "No unresolved reviewer comments.",
    "de": "Keine ungeklärten Kommentare von Prüfenden."
  },
  {
    "en": "Cases outside a team workspace do not support assignments.",
    "de": "Fälle außerhalb eines Team-Arbeitsbereichs unterstützen keine Zuweisungen."
  },
  {
    "en": "You need a manage-level role to change assignments.",
    "de": "Sie benötigen eine Verwaltungsrolle, um Zuweisungen zu ändern."
  },
  {
    "en": "Unable to add the assignment.",
    "de": "Die Zuweisung konnte nicht hinzugefügt werden."
  },
  {
    "en": "Unable to remove the assignment.",
    "de": "Die Zuweisung konnte nicht entfernt werden."
  },
  {
    "en": "Assign teammate",
    "de": "Teammitglied zuweisen"
  },
  {
    "en": "Active assignments (",
    "de": "Aktive Zuweisungen ("
  },
  {
    "en": "No assignments yet",
    "de": "Noch keine Zuweisungen"
  },
  {
    "en": "Assign a teammate to this case using the button above. The assignment history shows here once someone is assigned.",
    "de": "Weisen Sie diesem Fall über die Schaltfläche oben ein Teammitglied zu. Danach erscheint hier der Zuweisungsverlauf."
  },
  {
    "en": "No one is assigned to this case yet. A workspace Owner or Admin (or the case OWNER) can assign teammates.",
    "de": "Diesem Fall ist noch niemand zugewiesen. Die Eigentümerin bzw. der Eigentümer oder ein Admin des Arbeitsbereichs (oder die fallverantwortliche Person) kann Teammitglieder zuweisen."
  },
  {
    "en": "· assigned",
    "de": "· zugewiesen"
  },
  {
    "en": "Unassign",
    "de": "Zuweisung aufheben"
  },
  {
    "en": "History (",
    "de": "Verlauf ("
  },
  {
    "en": "· removed",
    "de": "· entfernt"
  },
  {
    "en": "No audit activity in the last 30 days",
    "de": "Keine Prüfaktivität in den letzten 30 Tagen"
  },
  {
    "en": "Lifecycle states",
    "de": "Lebenszykluszustände"
  },
  {
    "en": "No lifecycle state breakdown available.",
    "de": "Keine Aufschlüsselung nach Lebenszykluszuständen verfügbar."
  },
  {
    "en": "Verification statuses",
    "de": "Verifizierungsstatus"
  },
  {
    "en": "No verification status breakdown available.",
    "de": "Keine Aufschlüsselung nach Verifizierungsstatus verfügbar."
  },
  {
    "en": "Integrity snapshots (",
    "de": "Integritätsaufnahmen ("
  },
  {
    "en": "No integrity snapshots recorded.",
    "de": "Keine Integritätsaufnahmen aufgezeichnet."
  },
  {
    "en": "No deliverables ready",
    "de": "Keine fertigen Ausgaben"
  },
  {
    "en": "Report PDFs (",
    "de": "PDF-Berichte ("
  },
  {
    "en": "No Report PDFs generated.",
    "de": "Keine PDF-Berichte erstellt."
  },
  {
    "en": "Verification Package ZIPs (",
    "de": "Verifizierungspakete ZIP ("
  },
  {
    "en": "No Verification Package ZIPs generated.",
    "de": "Keine Verifizierungspakete ZIP erstellt."
  },
  {
    "en": "External review links (",
    "de": "Externe Prüflinks ("
  },
  {
    "en": "No external review links.",
    "de": "Keine externen Prüflinks."
  },
  {
    "en": "UTC",
    "de": "UTC"
  },
  {
    "en": "The filter searches only the newest notes shown here.",
    "de": "Der Filter durchsucht nur die neuesten hier angezeigten Notizen."
  },
  {
    "en": "Load older notes",
    "de": "Ältere Notizen laden"
  },
  {
    "en": "Unable to load assignment candidates.",
    "de": "Zuweisungskandidaten konnten nicht geladen werden."
  },
  {
    "en": "Unable to load more candidates.",
    "de": "Weitere Kandidaten konnten nicht geladen werden."
  },
  {
    "en": "Add assignment",
    "de": "Zuweisung hinzufügen"
  },
  {
    "en": "Select a workspace member",
    "de": "Mitglied des Arbeitsbereichs auswählen"
  },
  {
    "en": "This member already holds that case role",
    "de": "Dieses Mitglied hat diese Fallrolle bereits"
  },
  {
    "en": "Adding…",
    "de": "Wird hinzugefügt …"
  },
  {
    "en": "Personal cases do not support assignments. Switch to a workspace.",
    "de": "Persönliche Fälle unterstützen keine Zuweisungen. Wechseln Sie zu einem Arbeitsbereich."
  },
  {
    "en": "Search by name or email",
    "de": "Nach Name oder E-Mail suchen"
  },
  {
    "en": "No workspace members match the search.",
    "de": "Keine Mitglieder entsprechen der Suche."
  },
  {
    "en": "Workspace members",
    "de": "Mitglieder des Arbeitsbereichs"
  },
  {
    "en": "(no name on record)",
    "de": "(kein Name hinterlegt)"
  },
  {
    "en": "Already assigned as {0}",
    "de": "Bereits als {0} zugewiesen"
  },
  {
    "en": "Load more candidates",
    "de": "Weitere Kandidaten laden"
  },
  {
    "en": "Role",
    "de": "Rolle"
  },
  {
    "en": "This user already holds the",
    "de": "Diese Person hat bereits die Rolle"
  },
  {
    "en": "role on this case.",
    "de": "in diesem Fall."
  },
  {
    "en": "Note (optional, ≤ 400 characters)",
    "de": "Notiz (optional, höchstens 400 Zeichen)"
  },
  {
    "en": "Why this assignment? Any handoff notes?",
    "de": "Grund für diese Zuweisung? Hinweise für die Übergabe?"
  },
  {
    "en": "Unsaved new case",
    "de": "Neuer, ungespeicherter Fall"
  },
  {
    "en": "Case name is required.",
    "de": "Ein Fallname ist erforderlich."
  },
  {
    "en": "Case name must be 120 characters or fewer.",
    "de": "Der Fallname darf höchstens 120 Zeichen lang sein."
  },
  {
    "en": "Could not create case",
    "de": "Der Fall konnte nicht erstellt werden"
  },
  {
    "en": "Creating…",
    "de": "Wird erstellt …"
  },
  {
    "en": "Case name",
    "de": "Fallname"
  },
  {
    "en": "e.g. Insurance claim #4823",
    "de": "z. B. Versicherungsfall Nr. 4823"
  },
  {
    "en": "You can rename the case from its workspace at any time. Evidence, assignments, and comments are added after creation.",
    "de": "Sie können den Fall jederzeit im Fallarbeitsbereich umbenennen. Beweismittel, Zuweisungen und Kommentare werden nach dem Erstellen hinzugefügt."
  },
  {
    "en": "Request ID:",
    "de": "Anfrage-ID:"
  },
  {
    "en": "Related material",
    "de": "Zugehöriges Material"
  },
  {
    "en": "Derived from other evidence",
    "de": "Aus anderen Beweismitteln abgeleitet"
  },
  {
    "en": "Context only",
    "de": "Nur Kontext"
  },
  {
    "en": "Unable to load evidence.",
    "de": "Beweismittel konnten nicht geladen werden."
  },
  {
    "en": "Unable to load more evidence.",
    "de": "Weitere Beweismittel konnten nicht geladen werden."
  },
  {
    "en": "Select the evidence to link.",
    "de": "Wählen Sie das zu verknüpfende Beweismittel aus."
  },
  {
    "en": "Link evidence to this matter",
    "de": "Beweismittel mit diesem Fall verknüpfen"
  },
  {
    "en": "Linking…",
    "de": "Wird verknüpft …"
  },
  {
    "en": "Search evidence by title",
    "de": "Beweismittel nach Titel suchen"
  },
  {
    "en": "Loading evidence…",
    "de": "Beweismittel werden geladen …"
  },
  {
    "en": "No evidence matches the search.",
    "de": "Keine Beweismittel entsprechen der Suche."
  },
  {
    "en": "Workspace evidence",
    "de": "Beweismittel des Arbeitsbereichs"
  },
  {
    "en": "Already linked",
    "de": "Bereits verknüpft"
  },
  {
    "en": "No report",
    "de": "Kein Bericht"
  },
  {
    "en": "Load more evidence",
    "de": "Weitere Beweismittel laden"
  },
  {
    "en": "Reason / note (optional, ≤ 400 characters)",
    "de": "Grund / Notiz (optional, höchstens 400 Zeichen)"
  },
  {
    "en": "Why is this evidence linked to the matter?",
    "de": "Warum wird dieses Beweismittel mit dem Fall verknüpft?"
  },
  {
    "en": "Tab",
    "de": "Tab"
  },
  {
    "en": "Could not change status. Please try again.",
    "de": "Der Status konnte nicht geändert werden. Bitte versuchen Sie es erneut."
  },
  {
    "en": "Change case status",
    "de": "Fallstatus ändern"
  },
  {
    "en": "Changing…",
    "de": "Wird geändert …"
  },
  {
    "en": "This updates case organization only. Linked evidence, reports, verification packages, notes, custody history, and audit records remain unchanged.",
    "de": "Hiermit wird nur die Fallorganisation aktualisiert. Verknüpfte Beweismittel, Berichte, Verifizierungspakete, Notizen, die Beweismittelkette und Prüfprotokolle bleiben unverändert."
  },
  {
    "en": "This change is audited. If the case has an active legal hold, moving it to Closed or Archived is refused, with an explanation.",
    "de": "Diese Änderung wird protokolliert. Ein aktiver Legal Hold verhindert den Wechsel zu „Abgeschlossen“ oder „Archiviert“; der Grund wird angezeigt."
  },
  {
    "en": "Reason (optional, ≤ 400 characters)",
    "de": "Grund (optional, höchstens 400 Zeichen)"
  },
  {
    "en": "Operator-readable reason. Helps future readers understand the timeline.",
    "de": "Ein verständlicher Grund erleichtert später die Einordnung der Zeitleiste."
  },
  {
    "en": "Work complete",
    "de": "Arbeit abgeschlossen"
  },
  {
    "en": "Finalised",
    "de": "Finalisiert"
  },
  {
    "en": "Unable to load the case right now. Try again.",
    "de": "Der Fall kann derzeit nicht geladen werden. Versuchen Sie es erneut."
  },
  {
    "en": "Loading case…",
    "de": "Fall wird geladen …"
  },
  {
    "en": "Loading case",
    "de": "Fall wird geladen"
  },
  {
    "en": "Your session has ended.",
    "de": "Ihre Sitzung ist abgelaufen."
  },
  {
    "en": "Sign in again to open this case.",
    "de": "Melden Sie sich erneut an, um diesen Fall zu öffnen."
  },
  {
    "en": "Your role can't open this case.",
    "de": "Ihre Rolle erlaubt keinen Zugriff auf diesen Fall."
  },
  {
    "en": "Your role in this workspace doesn't include opening cases. Ask a workspace owner or administrator to change your role.",
    "de": "Ihre Rolle in diesem Arbeitsbereich erlaubt keinen Zugriff auf Fälle. Bitten Sie die Eigentümerin bzw. den Eigentümer oder einen Admin, Ihre Rolle zu ändern."
  },
  {
    "en": "Back to cases",
    "de": "Zurück zu den Fällen"
  },
  {
    "en": "Case not found, or you aren't on its access list",
    "de": "Fall nicht gefunden oder kein Zugriff"
  },
  {
    "en": "It may have been deleted, or it hasn't been shared with you. If you expected to see it, ask the case owner to add you.",
    "de": "Der Fall wurde möglicherweise gelöscht oder nicht für Sie freigegeben. Wenn Sie Zugriff erwarten, bitten Sie die fallverantwortliche Person, Sie hinzuzufügen."
  },
  {
    "en": "Case unavailable",
    "de": "Fall nicht verfügbar"
  },
  {
    "en": "records.",
    "de": "Datensätze."
  },
  {
    "en": "Case assignments",
    "de": "Fallzuweisungen"
  },
  {
    "en": "Could not link the selected evidence record.",
    "de": "Der ausgewählte Beweisdatensatz konnte nicht verknüpft werden."
  },
  {
    "en": "Could not link the {0} selected evidence records.",
    "de": "Die {0} ausgewählten Beweisdatensätze konnten nicht verknüpft werden."
  },
  {
    "en": "Evidence linked to case.",
    "de": "Beweismittel mit dem Fall verknüpft."
  },
  {
    "en": "{0} evidence records linked to case.",
    "de": "{0} Beweisdatensätze mit dem Fall verknüpft.",
    "deOne": "{0} Beweisdatensatz mit dem Fall verknüpft."
  },
  {
    "en": "{0} evidence record{1} linked. {2} could not be linked.",
    "de": "{0} Beweisdatensätze verknüpft. {2} konnten nicht verknüpft werden."
  },
  {
    "en": "Breadcrumb",
    "de": "Brotkrumennavigation"
  },
  {
    "en": "Ref",
    "de": "Ref."
  },
  {
    "en": "{0} evidence records",
    "de": "{0} Beweisdatensätze",
    "deOne": "{0} Beweisdatensatz"
  },
  {
    "en": "CASE ID :",
    "de": "FALL-ID:"
  },
  {
    "en": "Copy case ID",
    "de": "Fall-ID kopieren"
  },
  {
    "en": "Case ID copied.",
    "de": "Fall-ID kopiert."
  },
  {
    "en": "Linked to this case",
    "de": "Mit diesem Fall verknüpft"
  },
  {
    "en": "Report + package present",
    "de": "Bericht und Paket vorhanden"
  },
  {
    "en": "Records with a package",
    "de": "Datensätze mit Paket"
  },
  {
    "en": "Reference",
    "de": "Referenz"
  },
  {
    "en": "Quick actions",
    "de": "Schnellaktionen"
  },
  {
    "en": "Add evidence before reports and packages can be produced.",
    "de": "Fügen Sie zuerst Beweismittel hinzu, bevor Berichte und Pakete erstellt werden können."
  },
  {
    "en": "View reports & packages",
    "de": "Berichte und Pakete anzeigen"
  },
  {
    "en": "What needs attention",
    "de": "Handlungsbedarf"
  },
  {
    "en": "No evidence linked yet. Add evidence to begin building this case workspace.",
    "de": "Noch keine Beweismittel verknüpft. Fügen Sie Beweismittel hinzu, um diesen Fallarbeitsbereich aufzubauen."
  },
  {
    "en": "No open issues. Reports and packages are up to date.",
    "de": "Keine offenen Probleme. Berichte und Pakete sind aktuell."
  },
  {
    "en": "This removes the evidence from this case only. The evidence record itself will remain preserved.",
    "de": "Hiermit wird nur die Verknüpfung mit diesem Fall aufgehoben. Der Beweisdatensatz selbst bleibt gesichert."
  },
  {
    "en": "Evidence removed from this case.",
    "de": "Beweismittel aus diesem Fall entfernt."
  },
  {
    "en": "Could not remove evidence.",
    "de": "Beweismittel konnten nicht entfernt werden."
  },
  {
    "en": "No evidence linked yet.",
    "de": "Noch keine Beweismittel verknüpft."
  },
  {
    "en": "Use",
    "de": "Verwenden Sie"
  },
  {
    "en": "above to link files, photos, videos, or documents to this case.",
    "de": "oben, um Dateien, Fotos, Videos oder Dokumente mit diesem Fall zu verknüpfen."
  },
  {
    "en": "Search linked evidence by name, type, or record ID",
    "de": "Verknüpfte Beweismittel nach Name, Typ oder Datensatz-ID suchen"
  },
  {
    "en": "Search linked evidence",
    "de": "Verknüpfte Beweismittel suchen"
  },
  {
    "en": "Report not available",
    "de": "Bericht nicht verfügbar"
  },
  {
    "en": "Package not available",
    "de": "Paket nicht verfügbar"
  },
  {
    "en": "No linked evidence matches your search.",
    "de": "Keine verknüpften Beweismittel entsprechen Ihrer Suche."
  },
  {
    "en": "You do not have access to this workspace's evidence.",
    "de": "Sie haben keinen Zugriff auf die Beweismittel dieses Arbeitsbereichs."
  },
  {
    "en": "Could not load available evidence.",
    "de": "Verfügbare Beweismittel konnten nicht geladen werden."
  },
  {
    "en": "One evidence record could not be linked. It is still selected — try again.",
    "de": "Ein Beweisdatensatz konnte nicht verknüpft werden. Er ist weiterhin ausgewählt – versuchen Sie es erneut."
  },
  {
    "en": "{0} evidence records could not be linked. They are still selected — try again.",
    "de": "{0} Beweisdatensätze konnten nicht verknüpft werden. Sie sind weiterhin ausgewählt – versuchen Sie es erneut."
  },
  {
    "en": "Select one or more evidence records",
    "de": "Einen oder mehrere Beweisdatensätze auswählen"
  },
  {
    "en": "{0} evidence records selected",
    "de": "{0} Beweisdatensätze ausgewählt",
    "deOne": "{0} Beweisdatensatz ausgewählt"
  },
  {
    "en": "Link evidence to case",
    "de": "Beweismittel mit dem Fall verknüpfen"
  },
  {
    "en": "Link selected evidence",
    "de": "Ausgewählte Beweismittel verknüpfen"
  },
  {
    "en": "Link {0} selected evidence records",
    "de": "{0} ausgewählte Beweisdatensätze verknüpfen"
  },
  {
    "en": "Choose an existing evidence record from this workspace.",
    "de": "Wählen Sie einen bestehenden Beweisdatensatz aus diesem Arbeitsbereich aus."
  },
  {
    "en": "Search evidence by name, type, or record ID",
    "de": "Beweismittel nach Name, Typ oder Datensatz-ID suchen"
  },
  {
    "en": "Search attachable evidence",
    "de": "Verknüpfbare Beweismittel suchen"
  },
  {
    "en": "Loading available evidence…",
    "de": "Verfügbare Beweismittel werden geladen …"
  },
  {
    "en": "No available evidence to link. Upload or capture evidence first, then return to this case.",
    "de": "Keine Beweismittel zum Verknüpfen verfügbar. Laden Sie zuerst Beweismittel hoch oder erfassen Sie welche und kehren Sie dann zu diesem Fall zurück."
  },
  {
    "en": "No matching evidence found. Try a different name or record ID.",
    "de": "Keine passenden Beweismittel gefunden. Versuchen Sie einen anderen Namen oder eine andere Datensatz-ID."
  },
  {
    "en": "Add evidence first to generate reports and verification packages.",
    "de": "Fügen Sie zuerst Beweismittel hinzu, um Berichte und Verifizierungspakete zu erstellen."
  },
  {
    "en": "Open the evidence record to generate missing deliverables.",
    "de": "Öffnen Sie den Beweisdatensatz, um fehlende Ausgaben zu erstellen."
  },
  {
    "en": "Reports & verification packages",
    "de": "Berichte und Verifizierungspakete"
  },
  {
    "en": "Note added.",
    "de": "Notiz hinzugefügt."
  },
  {
    "en": "Could not add note.",
    "de": "Die Notiz konnte nicht hinzugefügt werden."
  },
  {
    "en": "Note marked as resolved.",
    "de": "Notiz als geklärt markiert."
  },
  {
    "en": "Could not resolve note.",
    "de": "Die Notiz konnte nicht geklärt werden."
  },
  {
    "en": "Delete this note?",
    "de": "Diese Notiz löschen?"
  },
  {
    "en": "Notes are private workspace notes. Deleting removes it from the case. Linked evidence, reports, and verification packages are not affected.",
    "de": "Notizen sind private Arbeitsbereichsnotizen. Beim Löschen wird diese Notiz aus dem Fall entfernt. Verknüpfte Beweismittel, Berichte und Verifizierungspakete sind nicht betroffen."
  },
  {
    "en": "Delete note",
    "de": "Notiz löschen"
  },
  {
    "en": "Note deleted.",
    "de": "Notiz gelöscht."
  },
  {
    "en": "Could not delete note.",
    "de": "Die Notiz konnte nicht gelöscht werden."
  },
  {
    "en": "Private case notes",
    "de": "Private Fallnotizen"
  },
  {
    "en": "Notes are private workspace notes. They do not change the recorded evidence integrity state.",
    "de": "Notizen sind private Arbeitsbereichsnotizen. Sie ändern den aufgezeichneten Integritätsstatus der Beweismittel nicht."
  },
  {
    "en": "Add note",
    "de": "Notiz hinzufügen"
  },
  {
    "en": "You don't have permission to add notes on this case.",
    "de": "Sie haben keine Berechtigung, diesem Fall Notizen hinzuzufügen."
  },
  {
    "en": "No notes yet.",
    "de": "Noch keine Notizen."
  },
  {
    "en": "Notes you add appear here, newest activity first.",
    "de": "Ihre Notizen erscheinen hier, die neueste Aktivität zuerst."
  },
  {
    "en": "· resolved {0}",
    "de": "· geklärt {0}"
  },
  {
    "en": "Mark resolved",
    "de": "Als geklärt markieren"
  },
  {
    "en": "Case name updated.",
    "de": "Fallname aktualisiert."
  },
  {
    "en": "Could not rename case.",
    "de": "Der Fall konnte nicht umbenannt werden."
  },
  {
    "en": "Change this case from {0} to {1}?{2} Linked evidence, reports, verification packages, notes, and audit history remain unchanged.",
    "de": "Diesen Fall von {0} zu {1} ändern?{2} Verknüpfte Beweismittel, Berichte, Verifizierungspakete, Notizen und der Prüfverlauf bleiben unverändert."
  },
  {
    "en": "Everyone currently assigned to this case is unassigned.",
    "de": "Alle aktuellen Zuweisungen zu diesem Fall werden aufgehoben."
  },
  {
    "en": "Case status updated.",
    "de": "Fallstatus aktualisiert."
  },
  {
    "en": "Could not change status.",
    "de": "Der Fallstatus konnte nicht geändert werden."
  },
  {
    "en": "Delete this case?",
    "de": "Diesen Fall löschen?"
  },
  {
    "en": "Deleting this case will not delete preserved evidence records. Evidence remains available in the Evidence Library unless separately archived or restricted.",
    "de": "Beim Löschen dieses Falls werden gesicherte Beweisdatensätze nicht gelöscht. Beweismittel bleiben in der Beweismittelbibliothek verfügbar, sofern sie nicht gesondert archiviert oder eingeschränkt werden."
  },
  {
    "en": "Case deleted. Evidence records were preserved.",
    "de": "Fall gelöscht. Beweisdatensätze wurden erhalten."
  },
  {
    "en": "Case details",
    "de": "Falldetails"
  },
  {
    "en": "Rename this case. The name appears everywhere the case is referenced.",
    "de": "Benennen Sie diesen Fall um. Der Name erscheint überall dort, wo auf den Fall verwiesen wird."
  },
  {
    "en": "Only a workspace owner or admin can rename this case.",
    "de": "Nur die Eigentümerin bzw. der Eigentümer oder ein Admin des Arbeitsbereichs darf diesen Fall umbenennen."
  },
  {
    "en": "Save",
    "de": "Speichern"
  },
  {
    "en": "Status & lifecycle",
    "de": "Status und Lebenszyklus"
  },
  {
    "en": "Use status to organize this case. Evidence integrity, reports, packages, custody, and retention are unchanged.",
    "de": "Verwenden Sie den Status zur Organisation dieses Falls. Integrität, Berichte, Pakete, Beweismittelkette und Aufbewahrung der Beweismittel bleiben unverändert."
  },
  {
    "en": "{0} evidence record{1} will be unlinked from this case but kept in the library.",
    "de": "{0} Beweisdatensätze werden von diesem Fall getrennt, bleiben jedoch in der Bibliothek erhalten."
  },
  {
    "en": "Only a workspace owner or admin can delete this case.",
    "de": "Nur die Eigentümerin bzw. der Eigentümer oder ein Admin des Arbeitsbereichs darf diesen Fall löschen."
  },
  {
    "en": "Unknown",
    "de": "Unbekannt"
  },
  {
    "en": "No evidence yet — add evidence to start working on this case.",
    "de": "Noch keine Beweismittel – fügen Sie Beweismittel hinzu, um diesen Fall zu bearbeiten."
  },
  {
    "en": "{0} evidence records still need their reports generated.",
    "de": "Für {0} Beweisdatensätze müssen noch Berichte erstellt werden."
  },
  {
    "en": "{0} evidence records still need their verification packages generated.",
    "de": "Für {0} Beweisdatensätze müssen noch Verifizierungspakete erstellt werden."
  },
  {
    "en": "{0} evidence records have integrity issues that need review.",
    "de": "{0} Beweisdatensätze haben Integritätsprobleme, die geprüft werden müssen."
  },
  {
    "en": "Jan",
    "de": "Jan."
  },
  {
    "en": "Feb",
    "de": "Feb."
  },
  {
    "en": "Apr",
    "de": "Apr."
  },
  {
    "en": "Jun",
    "de": "Juni"
  },
  {
    "en": "Jul",
    "de": "Juli"
  },
  {
    "en": "Aug",
    "de": "Aug."
  },
  {
    "en": "Sep",
    "de": "Sept."
  },
  {
    "en": "Nov",
    "de": "Nov."
  },
  {
    "en": "Could not load older notes.",
    "de": "Ältere Notizen konnten nicht geladen werden."
  },
  {
    "en": "Case status",
    "de": "Fallstatus"
  }
] as const;
