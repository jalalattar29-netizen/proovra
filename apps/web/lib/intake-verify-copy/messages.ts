/** Display-only translations. Canonical consent, file bytes and wire values stay unchanged. */
export const INTAKE_VERIFY_MESSAGES = [
  {"en": "evidence", "de": "Beweismittel"},
  {"en": "“via PROOVRA” is always appended so the recipient can verify who sent it.", "de": "„via PROOVRA“ wird immer angefügt, damit der Empfänger den Absender überprüfen kann."},
  {"en": "Role:", "de": "Rolle:"},
  {"en": "Kind:", "de": "Art:"},
  {"en": "Size:", "de": "Größe:"},
  {"en": "Duration:", "de": "Dauer:"},
  {"en": "Purpose: package seal ·", "de": "Zweck: Paketsiegel ·"},
  {"en": "Supersedes", "de": "Ersetzt"},
  {"en": "original", "de": "Original"},
  {"en": "Submission", "de": "Einreichung"},
  {"en": "Consent", "de": "Einwilligung"},
  {"en": "Device", "de": "Gerät"},
  {"en": "Digital Signature", "de": "Digitale Signatur"},
  {"en": "Signer", "de": "Unterzeichner"},
  {"en": "Resources", "de": "Ressourcen"},
  {"en": "Size", "de": "Größe"},
  {"en": "Valid", "de": "Gültig"},
  {"en": "Verified", "de": "Verifiziert"},
  {"en": "Captured", "de": "Erfasst"},
  {"en": "Single evidence item completed", "de": "Erfassung des einzelnen Beweismittels abgeschlossen"},
  {"en": "Multipart evidence package completed", "de": "Erfassung des mehrteiligen Beweismittelpakets abgeschlossen"},
  {"en": "Verification report generated", "de": "Verifizierungsbericht erstellt"},
  {"en": "Verification package download recorded", "de": "Download des Verifizierungspakets protokolliert"},
  {"en": "Verification package download recorded.", "de": "Download des Verifizierungspakets protokolliert."},
  {"en": "Technical verification checked", "de": "Technische Verifizierung geprüft"},
  {"en": "OpenTimestamps failed", "de": "OpenTimestamps-Verankerung fehlgeschlagen"},
  {"en": "Upload authorization recorded", "de": "Upload autorisiert"},
  {"en": "Evidence locked", "de": "Beweismittel gesperrt"},
  {"en": "Report signed", "de": "Bericht signiert"},
  {"en": "Digital signature applied", "de": "Digitale Signatur angebracht"},
  {"en": "Verification package created", "de": "Verifizierungspaket erstellt"},
  {"en": "Review ready", "de": "Bereit zur Prüfung"},
  {"en": "Signature applied", "de": "Signatur angebracht"},
  {"en": "Anchor Mode: {0}", "de": "Verankerungsmodus: {0}"},
  {"en": "Anchor: {0}", "de": "Verankerung: {0}"},
  {"en": "Reviewer summary version: {0}", "de": "Version der Prüfzusammenfassung: {0}"},
  {"en": "Submitted by: {0}", "de": "Eingereicht von: {0}"},
  {"en": "Identity: {0}", "de": "Identität: {0}"},
  {"en": "Provider: {0}", "de": "Anbieter: {0}"},
  {"en": "Size: {0} bytes", "de": "Größe: {0} Byte"},
  {"en": "Mode: {0}", "de": "Modus: {0}"},
  {"en": "Items: {0}", "de": "Elemente: {0}"},
  {"en": "Key: {0}", "de": "Schlüssel: {0}"},
  {"en": "Timestamp: {0}", "de": "Zeitstempel: {0}"},
  {"en": "Type: {0}", "de": "Typ: {0}"},
  {"en": "{0} Events", "de": "{0} Ereignisse"},
  {"en": "{0} Event", "de": "{0} Ereignis"},
  {"en": "PROOVRA records how and when material was received and preserved. It does not establish that the content is true, who authored it, the identity of people shown, or that events occurred as depicted. Legal admissibility and evidentiary weight require separate review.", "de": "PROOVRA dokumentiert, wie und wann Material eingegangen ist und gesichert wurde. Daraus geht nicht hervor, ob der Inhalt wahr ist, wer ihn erstellt hat, wer die abgebildeten Personen sind oder ob die Ereignisse wie dargestellt stattgefunden haben. Die rechtliche Zulässigkeit und der Beweiswert sind gesondert zu prüfen."},
  {"en": "PROOVRA did not observe how, when or by whom the file was created, or whether it was edited before it was received.", "de": "PROOVRA hat nicht beobachtet, wie, wann oder von wem die Datei erstellt und ob sie vor dem Eingang bearbeitet wurde."},
  {"en": "Upload authorization recorded (presigned URL issued; bytes not yet confirmed)", "de": "Upload autorisiert (vorsignierte URL ausgestellt, Dateneingang noch nicht bestätigt)"},
  {"en": "Verify Reference Issued", "de": "Verifizierungsreferenz ausgestellt"},
  {"en": "Verify reference issued", "de": "Verifizierungsreferenz ausgestellt"},
  {"en": "Verification Reference Accessed", "de": "Verifizierungsreferenz aufgerufen"},
  {"en": "Events", "de": "Ereignisse"},
  {"en": "{0} events", "de": "{0} Ereignisse"},
  {"en": "{0} event", "de": "{0} Ereignis"},
  {"en": "Check each signal's status and the technical appendix before relying on this record for a specific purpose.", "de": "Prüfen Sie den Status jedes Signals und den technischen Anhang, bevor Sie sich für einen bestimmten Zweck auf diesen Datensatz stützen."},
  {"en": "Do not rely on the preserved bytes until the failed file-integrity, record-signature or custody check is reviewed.", "de": "Verlassen Sie sich erst auf die gesicherten Daten, wenn die fehlgeschlagene Prüfung der Dateiintegrität, der Signatur oder der Beweismittelkette überprüft wurde."},
  {"en": "The RFC 3161 timestamp is not validated; do not rely on it as a trusted timestamp.", "de": "Der Zeitstempel nach RFC 3161 wurde nicht validiert. Behandeln Sie ihn daher nicht als vertrauenswürdig."},
  {"en": "Information:", "de": "Hinweis:"},
  {"en": "Attention:", "de": "Achtung:"},
  {"en": "Access activity changed after the report snapshot", "de": "Seit Erstellung des Berichts wurden weitere Zugriffe erfasst"},
  {"en": "Later viewing, download, or verification activity was recorded after the fixed report or package snapshot. This is an activity difference, not by itself an integrity failure.", "de": "Nach Erstellung des Berichts oder Pakets wurden weitere Aufrufe, Downloads oder Prüfungen erfasst. Diese Aktivitäten allein weisen nicht auf eine Verletzung der Integrität hin."},
  {"en": "Record", "de": "Datensatz"},
  {"en": "Items", "de": "Elemente"},
  {"en": "Issued artifacts", "de": "Ausgestellte Berichte und Pakete"},
  {"en": "Bitcoin anchoring (OpenTimestamps)", "de": "Bitcoin-Verankerung (OpenTimestamps)"},
  {"en": "Single item", "de": "Einzelelement"},
  {"en": "Single item · {0}", "de": "Einzelelement · {0}"},
  {"en": "Immutable retention verified", "de": "Unveränderbare Aufbewahrung bestätigt"},
  {"en": "Immutable retention recorded", "de": "Unveränderbare Aufbewahrung dokumentiert"},
  {"en": "{0} forensic events recorded; hash chain verified", "de": "Erfasste forensische Ereignisse: {0}. Hash-Kette geprüft und bestätigt"},
  {"en": "{0} forensic events recorded; hash chain not checked in this evaluation", "de": "Erfasste forensische Ereignisse: {0}. Die Hash-Kette wurde bei dieser Prüfung nicht überprüft"},
  {"en": "{0} forensic events recorded", "de": "Erfasste forensische Ereignisse: {0}"},
  {"en": "Any signal marked “Not checked” was not independently verified.", "de": "Mit „Nicht geprüft“ gekennzeichnete Signale wurden nicht unabhängig überprüft."},
  {"en": "Uploaded to PROOVRA, not captured by PROOVRA.", "de": "Auf PROOVRA hochgeladen, aber nicht mit PROOVRA erfasst."},
  {"en": "PROOVRA did not observe creation or editing before submission. Not established: how, when and by whom the files were created, and any editing before submission.", "de": "PROOVRA hat die Erstellung und Bearbeitung vor der Übermittlung nicht beobachtet. Wie, wann und von wem die Dateien erstellt und ob sie vor der Übermittlung bearbeitet wurden, ist nicht belegt."},
  {"en": "The record's permanent PROOVRA verification page. Disclosure: Verification only — the complete verification result is shown and the record's content is withheld.", "de": "Dauerhafte PROOVRA-Verifizierungsseite des Datensatzes. Freigabe nur zur Verifizierung. Das vollständige Prüfergebnis wird angezeigt, der Inhalt des Datensatzes bleibt ausgeblendet."},
  {"en": "Files were submitted through PROOVRA Web Upload. PROOVRA observed receipt, preservation and integrity from intake onward. Creation, authorship and editing before submission were not observed.", "de": "Die Dateien wurden über die PROOVRA-Weboberfläche hochgeladen. PROOVRA dokumentierte den Eingang und überwachte ab diesem Zeitpunkt die Aufbewahrung und Integrität. Erstellung, Urheberschaft und vorherige Bearbeitungen wurden nicht beobachtet."},
  {"en": "Evidence Created", "de": "Beweismittel angelegt"},
  {"en": "Evidence record created.", "de": "Beweismitteldatensatz angelegt."},
  {"en": "Identity Snapshot Recorded", "de": "Identitätsdaten zum Erfassungszeitpunkt dokumentiert"},
  {"en": "Identity snapshot recorded", "de": "Identitätsdaten zum Erfassungszeitpunkt dokumentiert"},
  {"en": "Upload Authorized", "de": "Upload autorisiert"},
  {"en": "Upload Started", "de": "Upload gestartet"},
  {"en": "Upload Completed", "de": "Upload abgeschlossen"},
  {"en": "Upload completed", "de": "Upload abgeschlossen"},
  {"en": "Cryptographic signature applied", "de": "Kryptografische Signatur angebracht"},
  {"en": "Timestamp Applied", "de": "Zeitstempel hinzugefügt"},
  {"en": "Timestamp applied", "de": "Zeitstempel hinzugefügt"},
  {"en": "Timestamp Failed", "de": "Zeitstempel fehlgeschlagen"},
  {"en": "Evidence Completed", "de": "Erfassung abgeschlossen"},
  {"en": "Evidence completed", "de": "Erfassung abgeschlossen"},
  {"en": "Evidence Locked", "de": "Beweismittel gesperrt"},
  {"en": "Ots Applied", "de": "OpenTimestamps-Nachweis hinzugefügt"},
  {"en": "Ots applied", "de": "OpenTimestamps-Nachweis hinzugefügt"},
  {"en": "OTS Applied", "de": "OpenTimestamps-Nachweis hinzugefügt"},
  {"en": "Report Identity Context Recorded", "de": "Identitätskontext für den Bericht erfasst"},
  {"en": "Report identity context recorded", "de": "Identitätskontext für den Bericht erfasst"},
  {"en": "Report Generated", "de": "Bericht erstellt"},
  {"en": "Report generated", "de": "Bericht erstellt"},
  {"en": "Verification report generated.", "de": "Verifizierungsbericht erstellt."},
  {"en": "Review Ready", "de": "Bereit zur Prüfung"},
  {"en": "Evidence marked review ready", "de": "Beweismittel als prüfbereit gekennzeichnet"},
  {"en": "Report Pdf Signed", "de": "PDF-Bericht signiert"},
  {"en": "Report pdf signed", "de": "PDF-Bericht signiert"},
  {"en": "Report PDF Signed", "de": "PDF-Bericht signiert"},
  {"en": "Verification Package Generated", "de": "Verifizierungspaket erstellt"},
  {"en": "Verification package generated", "de": "Verifizierungspaket erstellt"},
  {"en": "Verification Reference Issued", "de": "Verifizierungsreferenz ausgestellt"},
  {"en": "Verification reference issued", "de": "Verifizierungsreferenz ausgestellt"},
  {"en": "Original Downloaded", "de": "Original heruntergeladen"},
  {"en": "Report Downloaded", "de": "Bericht heruntergeladen"},
  {"en": "Verification Package Downloaded", "de": "Verifizierungspaket heruntergeladen"},
  {"en": "Verification Performed", "de": "Verifizierung durchgeführt"},
  {"en": "Evidence Viewed", "de": "Beweismittel angesehen"},
  {"en": "Public Verify Viewed", "de": "Öffentliche Verifizierungsseite aufgerufen"},
  {"en": "Document Evidence", "de": "Dokument"},
  {"en": "Uploaded to PROOVRA", "de": "Auf PROOVRA hochgeladen"},
  {"en": "Withheld by the record’s disclosure policy", "de": "Gemäß den Freigaberegeln des Datensatzes ausgeblendet"},
  {"en": "Results: Live (recomputed at request time)", "de": "Live-Ergebnisse (bei jeder Anfrage neu berechnet)"},
  {"en": "Core integrity verified", "de": "Kernintegrität verifiziert"},
  {"en": "Signature verified", "de": "Signatur verifiziert"},
  {"en": "Evidence record created", "de": "Beweismitteldatensatz erstellt"},
  {"en": "Timestamp token and certificate chain validated; qualified-service status was not independently evaluated.", "de": "Zeitstempeltoken und Zertifikatskette wurden validiert. Ob der Dienst qualifiziert ist, wurde nicht unabhängig geprüft."},
  {"en": "RFC 3161 timestamp validated. Timestamp token and certificate chain validated; qualified-service status was not independently evaluated.", "de": "Zeitstempel nach RFC 3161 validiert. Zeitstempeltoken und Zertifikatskette wurden validiert. Ob der Dienst qualifiziert ist, wurde nicht unabhängig geprüft."},
  {"en":"Links you moved out of the default view.","de":"Links, die Sie aus der Standardansicht entfernt haben."},
  {"en":"A link can appear in more than one count — these are filters, not a breakdown of the total.","de":"Ein Link kann mehrfach gezählt werden. Die Filter ergeben zusammen keine Gesamtsumme."},
  {"en":"Actions","de":"Aktionen"},
  {"en":"Catch-all for anything — photos, documents, or a quick description.","de":"Für Fotos, Dokumente oder eine kurze Beschreibung."},
  {"en":"Ask for photos and short videos only — no documents required.","de":"Nur Fotos und kurze Videos anfordern. Dokumente sind nicht erforderlich."},
  {"en":"Ask for documents — PDFs, scans, or clear photos of paperwork.","de":"Dokumente als PDF, Scan oder gut lesbares Foto anfordern."},
  {"en":"One submission. The contributor may add a name or email, but is not asked for one.","de":"Eine Einreichung. Name oder E-Mail-Adresse können freiwillig angegeben werden. Beides wird nicht abgefragt."},
  {"en":"Reuse and contributor identity are one setting in PROOVRA — each option below states both.","de":"Jede Option legt fest, wie oft der Link nutzbar ist und welche Angaben zur Person erfasst werden."},
  {"en":"Photos","de":"Fotos"},
  {"en":"Documents","de":"Dokumente"},
  {"en": "Maximum files per submission", "de": "Maximale Dateianzahl pro Einreichung"},
  {"en": "This page checked", "de": "Seite geprüft"},
  {"en": "Accepted file types", "de": "Zulässige Dateitypen"},
  {"en": "Accepts:", "de": "Akzeptiert:"},
  {"en": "Attestation recorded by PROOVRA", "de": "Bestätigung von PROOVRA erfasst"},
  {"en": "Block hash", "de": "Block-Hash"},
  {"en": "Canonical Fingerprint Hash", "de": "Hash des kanonischen Fingerabdrucks"},
  {"en": "Capture Device", "de": "Aufnahmegerät"},
  {"en": "Checked against Bitcoin", "de": "Mit der Bitcoin-Blockchain abgeglichen"},
  {"en": "Consent or disclosure text", "de": "Einwilligungs- oder Hinweistext"},
  {"en": "Contributors can only upload the types you allow.", "de": "Einreichende können nur zugelassene Dateitypen hochladen."},
  {"en": "Customer ID (optional)", "de": "Kunden-ID (optional)"},
  {"en": "Delivery Channel", "de": "Zustellkanal"},
  {"en": "Disclosure profile", "de": "Offenlegungsprofil"},
  {"en": "Disclosure:", "de": "Offenlegung:"},
  {"en": "EXIF Original Capture Time", "de": "Ursprüngliche Aufnahmezeit (EXIF)"},
  {"en": "Event Hash", "de": "Ereignis-Hash"},
  {"en": "Expires in (hours)", "de": "Gültigkeitsdauer (Stunden)"},
  {"en": "How should the link reach them?", "de": "Wie soll der Link zugestellt werden?"},
  {"en": "How should the link work?", "de": "Wie soll der Link funktionieren?"},
  {"en": "Identity at capture", "de": "Identität bei der Erfassung"},
  {"en": "Issued with", "de": "Ausgestellt mit"},
  {"en": "Issued:", "de": "Ausgestellt:"},
  {"en": "Link expires in", "de": "Link läuft ab in"},
  {"en": "Location collection", "de": "Standorterfassung"},
  {"en": "Now:", "de": "Jetzt:"},
  {"en": "OTS proof SHA-256", "de": "SHA-256 des OTS-Nachweises"},
  {"en": "Only the channel you pick is used. PROOVRA never sends on two channels at once.", "de": "PROOVRA verwendet nur den gewählten Kanal und versendet nie über zwei Kanäle gleichzeitig."},
  {"en": "OpenTimestamps Proof", "de": "OpenTimestamps-Nachweis"},
  {"en": "Operating system", "de": "Betriebssystem"},
  {"en": "Optional. Shown to the contributor before they upload.", "de": "Optional. Dieser Text erscheint vor dem Hochladen."},
  {"en": "Package completeness", "de": "Vollständigkeit des Pakets"},
  {"en": "Package file SHA-256", "de": "SHA-256 der Paketdatei"},
  {"en": "Package issued", "de": "Paket ausgestellt"},
  {"en": "Package seal", "de": "Paketsiegel"},
  {"en": "Package version", "de": "Paketversion"},
  {"en": "Prev Hash", "de": "Vorheriger Hash"},
  {"en": "Public Key", "de": "Öffentlicher Schlüssel"},
  {"en": "Recipient email", "de": "E-Mail-Adresse des Empfängers"},
  {"en": "Recipient phone", "de": "Telefonnummer des Empfängers"},
  {"en": "Recorded access events", "de": "Protokollierte Zugriffe"},
  {"en": "Reference issued", "de": "Referenz ausgestellt"},
  {"en": "Reference:", "de": "Referenz:"},
  {"en": "Report issued", "de": "Bericht ausgestellt"},
  {"en": "Request appears from", "de": "Absender der Anfrage"},
  {"en": "Required:", "de": "Erforderlich:"},
  {"en": "Results:", "de": "Ergebnisse:"},
  {"en": "Seal key", "de": "Siegelschlüssel"},
  {"en": "Shown in the request before “via PROOVRA”.", "de": "Erscheint in der Anfrage vor „via PROOVRA“."},
  {"en": "Stored file last rechecked", "de": "Gespeicherte Datei zuletzt geprüft"},
  {"en": "Submission Status", "de": "Einreichungsstatus"},
  {"en": "Submitted through", "de": "Eingereicht über"},
  {"en": "Superseded by", "de": "Ersetzt durch"},
  {"en": "Technical review materials", "de": "Technische Prüfunterlagen"},
  {"en": "Transaction ID", "de": "Transaktions-ID"},
  {"en": "Validated:", "de": "Validiert:"},
  {"en": "What are you asking for?", "de": "Was möchten Sie anfordern?"},
  {"en": "A later package of the same profile was issued:", "de": "Ein neueres Paket mit demselben Profil wurde ausgestellt:"},
  {"en": "Your organization's identifier for this customer.", "de": "Die Kundenkennung in Ihrer Organisation."},
  {"en": "Nothing has been sent for this link — it is shared manually.", "de": "Für diesen Link wurde nichts versendet. Sie teilen ihn selbst."},
  {"en": "International format with country code, for example +14155550123.", "de": "Internationales Format mit Ländervorwahl, z. B. +14155550123."},
  {"en": "No report or verification package has been issued for this record.", "de": "Für diesen Datensatz wurde weder ein Bericht noch ein Verifizierungspaket ausgestellt."},
  {"en": "Public blockchain anchoring snapshot for independent timing context.", "de": "Momentaufnahme der öffentlichen Blockchain-Verankerung zur unabhängigen zeitlichen Einordnung."},
  {"en": "If you need to send more files, contact the sender for a new upload link.", "de": "Für weitere Dateien bitten Sie den Absender um einen neuen Upload-Link."},
  {"en": "Event hashes are shown in forensic review mode for chain-continuity review.", "de": "Im forensischen Prüfmodus sehen Sie die Ereignis-Hashwerte, um die lückenlose Verkettung zu prüfen."},
  {"en": "Every link is still here — the current search and filters just exclude all of them.", "de": "Alle Links sind noch vorhanden. Die aktuelle Suche und die Filter schließen sie jedoch alle aus."},
  {"en": "Email, SMS and WhatsApp attempts for this link will appear here as soon as one is made.", "de": "Versandversuche per E-Mail, SMS und WhatsApp erscheinen hier ab dem ersten Versuch."},
  {"en": "No message is sent for a copy-link request. The secure link is shown once, immediately after you create it.", "de": "Beim Kopieren eines Links wird keine Nachricht versendet. Der sichere Link erscheint nur einmal, direkt nach dem Erstellen."},
  {"en": "Nothing is sent for a copy-link request. You'll get the secure link once, right after it is created, to share however you want.", "de": "Beim Kopieren eines Links wird nichts versendet. Der sichere Link erscheint einmalig direkt nach dem Erstellen. Sie können ihn anschließend selbst teilen."},
  {"en": "A reviewer-facing read of the recorded evidence record. Public Verify exposes the materials shared on that record — nothing more.", "de": "Ansicht des erfassten Datensatzes für Prüfende. Die öffentliche Verifizierung zeigt ausschließlich die dafür freigegebenen Materialien."},
  {"en": "Optional. Shown to the recipient as the “Reference” line of an emailed link — for example “Claim 4842”. Do not put internal remarks here.", "de": "Optional. Erscheint beim Empfänger in der E-Mail mit dem Link als „Referenz“, etwa „Schaden 4842“. Geben Sie hier keine internen Bemerkungen ein."},
  {"en": "Check the link you were sent for typos or expired characters. If the problem persists, the workspace that sent the link can issue a new one.", "de": "Prüfen Sie den zugesandten Link auf Tippfehler und darauf, ob er abgelaufen ist. Besteht das Problem weiter, kann der absendende Arbeitsbereich einen neuen Link ausstellen."},
  {"en": "These details were reported by the capture client and checked for shape when the record was sealed. PROOVRA does not independently prove them.", "de": "Die Erfassungsanwendung hat diese Angaben gemeldet. Bei der Versiegelung wurde ihr Format geprüft. PROOVRA bestätigt ihre Richtigkeit nicht unabhängig."},
  {"en": "A public verification record may expose selected review materials depending on what was recorded, shared, and supported for the evidence record.", "de": "Welche Prüfmaterialien öffentlich sichtbar sind, hängt davon ab, was für den Beweismitteldatensatz erfasst, freigegeben und unterstützt wurde."},
  {"en": "Record metadata as returned for this page. It identifies the preserved record and is separate from the cryptographic proof and from the custody chain.", "de": "Die für diese Seite abgerufenen Metadaten identifizieren den aufbewahrten Datensatz. Sie sind vom kryptografischen Nachweis und der Beweismittelkette getrennt."},
  {"en": "A reviewer has marked this request as needing more information. Check the checklist below for the items they still need, then upload or re-upload as required.", "de": "Bei der Prüfung wurden weitere Informationen angefordert. Sehen Sie in der Checkliste nach, was noch fehlt, und laden Sie die betreffenden Dateien erstmals oder erneut hoch."},
  {"en": "External intake links aren't turned on for your account yet. Contact your IT administrator or your PROOVRA support contact to enable this feature for your workspace.", "de": "Externe Erfassungslinks sind für Ihr Konto noch nicht aktiviert. Wenden Sie sich zur Freischaltung für Ihren Arbeitsbereich an Ihre IT-Administration oder den PROOVRA-Support."},
  {"en": "Public verification exposes recorded technical and operational context. Final factual, legal, procedural, or expert conclusions remain the responsibility of qualified reviewers.", "de": "Die öffentliche Verifizierung zeigt die erfassten technischen und betrieblichen Angaben. Für abschließende sachliche, rechtliche, verfahrensbezogene oder fachliche Schlussfolgerungen bleiben qualifizierte Prüfende verantwortlich."},
  {"en": "This identifies the package file only. It is not a verification of the evidence inside it: open the package record to see its seal key, then check the package with the commands in its README.", "de": "Diese Angabe identifiziert nur die Paketdatei. Sie verifiziert die enthaltenen Beweismittel nicht. Öffnen Sie den Paketdatensatz, um den Siegel-Schlüssel einzusehen, und prüfen Sie das Paket mit den Befehlen aus der README-Datei."},
  {"en": "Access activity (page views, downloads, verification requests) is stated as a count and its latest occurrence. It is not part of the forensic chain and does not change any verification status.", "de": "Für Seitenaufrufe, Downloads und Verifizierungsanfragen sehen Sie die Anzahl und den jeweils letzten Zeitpunkt. Diese Zugriffe gehören nicht zur forensischen Beweismittelkette und ändern keinen Verifizierungsstatus."},
  {"en": "Removing a file is not available on this link yet. Every file listed above is still included and will be sent if you submit. If you do not want to send one of them, do not submit; contact the sender instead.", "de": "Über diesen Link können Sie noch keine Dateien entfernen. Beim Absenden werden alle oben aufgeführten Dateien übermittelt. Wenn Sie eine davon nicht senden möchten, senden Sie das Formular nicht ab und wenden Sie sich an den Absender."},
  {"en": "Files you upload are sent directly to the workspace that issued this link and recorded against this request. PROOVRA stores a fingerprint of each file so it can later be shown that nothing changed after you sent it.", "de": "Hochgeladene Dateien gehen direkt an den Arbeitsbereich, der diesen Link ausgestellt hat, und werden dieser Anfrage zugeordnet. PROOVRA speichert für jede Datei einen Fingerabdruck, damit sich spätere Änderungen feststellen lassen."},
  {"en": "A key found only inside a package vouches for nothing: anyone can reseal an altered package with their own key. This page states what PROOVRA recorded about the package it issued, so you can bind your copy to PROOVRA.", "de": "Ein Schlüssel, der nur im Paket selbst enthalten ist, bietet keine Gewähr. Jeder kann ein verändertes Paket mit einem eigenen Schlüssel neu versiegeln. Hier sehen Sie, was PROOVRA zum ausgestellten Paket erfasst hat, und können Ihre Kopie damit abgleichen."},
  {"en": "Location comes from the contributor's own browser, only after they tap Share. It is stored on the submitted evidence and labelled “Contributor browser permission” — it records what their device reported, not proof of where they were.", "de": "Der Standort stammt aus dem Browser der einreichenden Person und wird erst nach Auswahl von „Teilen“ übermittelt. Er wird beim Beweismittel unter „Browserfreigabe der einreichenden Person“ gespeichert. Die Gerätemeldung belegt nicht den tatsächlichen Aufenthaltsort der Person."},
  {"en": "Built for review across functions.", "de": "Für die abteilungsübergreifende Prüfung entwickelt."},
  {"en": "Waiting for your browser&hellip;", "de": "Warten auf den Browser…"},
  {"en": "The workspace asked for more", "de": "Der Arbeitsbereich hat weitere Angaben angefordert"},
  {"en": "Out of scope", "de": "Außerhalb des Geltungsbereichs"},
  {"en": "Whether a redacted copy of this record has been published, and what was reviewed before it was.", "de": "Hier sehen Sie, ob eine geschwärzte Kopie dieses Datensatzes veröffentlicht wurde und was vor der Veröffentlichung geprüft wurde."},
  {"en": "Use the verification reference (pvr_…) or the QR code printed in the current report, or ask the record's owner for its verification link.", "de": "Verwenden Sie die Verifizierungsreferenz (pvr_…) oder den im aktuellen Bericht abgedruckten QR-Code, oder bitten Sie die datensatzverantwortliche Person um den Verifizierungslink."},
  {"en": "The digest recorded for the file does not match the digest in the signed fingerprint.", "de": "Der für die Datei aufgezeichnete Digest stimmt nicht mit dem Digest im signierten Fingerabdruck überein."},
  {"en": "The trusted timestamp did not validate: either none was obtained when this record was finalized, or its imprint does not match the recorded digest. A timestamp cannot be issued later for that moment.", "de": "Der vertrauenswürdige Zeitstempel wurde nicht erfolgreich validiert: Entweder wurde bei der Finalisierung dieses Datensatzes kein Zeitstempel bezogen, oder sein Hash-Abdruck stimmt nicht mit dem aufgezeichneten Digest überein. Für diesen Zeitpunkt kann nachträglich kein Zeitstempel ausgestellt werden."},
  {"en": "No report has been issued for this record.", "de": "Für diesen Datensatz wurde kein Bericht ausgestellt."},
  {"en": "No verification package has been issued for this record.", "de": "Für diesen Datensatz wurde kein Verifizierungspaket ausgestellt."},
  {"en": "No trusted timestamp was issued for this record.", "de": "Für diesen Datensatz wurde kein vertrauenswürdiger Zeitstempel ausgestellt."},
  {"en": "Trusted timestamp (RFC 3161)", "de": "Vertrauenswürdiger Zeitstempel (RFC 3161)"},
  {"en": "SHA-256 of the original:", "de": "SHA-256 des Originals:"},
  {"en": "{0} It is sealed by a key carried inside the package; PROOVRA did not record that key for this package, so the seal alone does not show the package came from PROOVRA.", "de": "{0} Sie ist mit einem im Paket enthaltenen Schlüssel versiegelt. PROOVRA hat diesen Schlüssel für dieses Paket nicht aufgezeichnet. Das Siegel allein belegt daher nicht, dass das Paket von PROOVRA stammt."},
  {
    "en": "The upload was refused ({0}). Retry to send this file again.",
    "de": "Der Upload wurde abgelehnt ({0}). Versuchen Sie erneut, diese Datei zu senden."
  },
  {
    "en": "no answer",
    "de": "keine Antwort"
  },
  {
    "en": "The connection dropped while sending this file. Retry to send it again.",
    "de": "Die Verbindung wurde beim Senden unterbrochen. Versuchen Sie es erneut."
  },
  {
    "en": "This link is limiting how fast files are sent, and the wait ran long. Retry to continue.",
    "de": "Dieser Link begrenzt die Upload-Geschwindigkeit, und die Wartezeit wurde überschritten. Versuchen Sie es erneut."
  },
  {
    "en": "PROOVRA is busy right now. Retry in a moment.",
    "de": "PROOVRA ist derzeit ausgelastet. Versuchen Sie es gleich erneut."
  },
  {
    "en": "This file could not be read in this browser. Try choosing it again.",
    "de": "Diese Datei konnte in diesem Browser nicht gelesen werden. Wählen Sie sie erneut aus."
  },
  {
    "en": "PROOVRA · Secure intake",
    "de": "PROOVRA · Sichere Einreichung"
  },
  {
    "en": "Support ID",
    "de": "Support-ID"
  },
  {
    "en": "Copied",
    "de": "Kopiert"
  },
  {
    "en": "Too many requests. Please wait a moment and try again.",
    "de": "Zu viele Anfragen. Warten Sie kurz und versuchen Sie es erneut."
  },
  {
    "en": "We couldn't reach PROOVRA. Check your connection and try again.",
    "de": "PROOVRA konnte nicht erreicht werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut."
  },
  {
    "en": "Please enter a display name to continue.",
    "de": "Geben Sie einen Anzeigenamen ein, um fortzufahren."
  },
  {
    "en": "Please accept the consent disclosure before uploading.",
    "de": "Akzeptieren Sie vor dem Hochladen die Einwilligungserklärung."
  },
  {
    "en": "This submission has already been completed. Please contact the sender if you need to add more files.",
    "de": "Diese Einreichung ist bereits abgeschlossen. Wenden Sie sich an den Absender, wenn Sie weitere Dateien hinzufügen möchten."
  },
  {
    "en": "This link can't be used from your current network. Please contact the sender.",
    "de": "Dieser Link kann aus Ihrem aktuellen Netzwerk nicht verwendet werden. Wenden Sie sich an den Absender."
  },
  {
    "en": "These files are larger than this link accepts. Remove a file or contact the sender.",
    "de": "Die Dateien überschreiten das Limit dieses Links. Entfernen Sie eine Datei oder wenden Sie sich an den Absender."
  },
  {
    "en": "This file type isn't accepted by this upload link. Check the accepted file types and try a different file.",
    "de": "Dieser Dateityp wird über diesen Link nicht akzeptiert. Prüfen Sie die zulässigen Dateitypen und wählen Sie eine andere Datei."
  },
  {
    "en": "A file with that position already exists. Please try the upload again.",
    "de": "Eine Datei an dieser Position ist bereits vorhanden. Versuchen Sie den Upload erneut."
  },
  {
    "en": "These files were added more than 24 hours ago and were not submitted in time, so they are no longer held and nothing was submitted. Please add your files again, then submit.",
    "de": "Diese Dateien wurden vor mehr als 24 Stunden hinzugefügt und nicht rechtzeitig eingereicht. Sie werden nicht mehr vorgehalten; es wurde nichts eingereicht. Fügen Sie Ihre Dateien erneut hinzu und reichen Sie sie dann ein."
  },
  {
    "en": "We couldn't find what you were trying to access. Try refreshing the page.",
    "de": "Der angeforderte Inhalt wurde nicht gefunden. Laden Sie die Seite neu."
  },
  {
    "en": "Your submission isn't quite ready yet. Make sure every required file is uploaded, then try again.",
    "de": "Ihre Einreichung ist noch nicht bereit. Stellen Sie sicher, dass alle erforderlichen Dateien hochgeladen sind, und versuchen Sie es erneut."
  },
  {
    "en": "We couldn't complete this upload. Your files are still here — please try again.",
    "de": "Der Upload konnte nicht abgeschlossen werden. Ihre Dateien sind noch hier – versuchen Sie es erneut."
  },
  {
    "en": "Something about that file wasn't accepted. Try a different file, or rename it and try again.",
    "de": "Diese Datei wurde nicht akzeptiert. Wählen Sie eine andere Datei oder benennen Sie sie um und versuchen Sie es erneut."
  },
  {
    "en": "This upload link was disabled by the sender. Contact them if you still need to submit.",
    "de": "Der Absender hat diesen Upload-Link deaktiviert. Wenden Sie sich an ihn, wenn Sie noch etwas einreichen müssen."
  },
  {
    "en": "Uploads are temporarily unavailable. Your files haven't been sent — wait a moment and try again.",
    "de": "Uploads sind vorübergehend nicht verfügbar. Ihre Dateien wurden nicht gesendet. Warten Sie kurz und versuchen Sie es erneut."
  },
  {
    "en": "This request can't be opened right now. Contact the sender.",
    "de": "Diese Anfrage kann derzeit nicht geöffnet werden. Wenden Sie sich an den Absender."
  },
  {
    "en": "This step can't be completed right now. Refresh the page and try again, or contact the sender if it keeps happening.",
    "de": "Dieser Schritt kann derzeit nicht abgeschlossen werden. Laden Sie die Seite neu und versuchen Sie es erneut. Wenden Sie sich bei anhaltenden Problemen an den Absender."
  },
  {
    "en": "We couldn't find this upload session. Refresh the page or open the link again to start a new session.",
    "de": "Diese Upload-Sitzung wurde nicht gefunden. Laden Sie die Seite neu oder öffnen Sie den Link erneut, um eine neue Sitzung zu starten."
  },
  {
    "en": "This intake can't accept evidence right now. Nothing is wrong with your file — please contact the sender.",
    "de": "Diese Anfrage kann derzeit keine Beweismittel entgegennehmen. An Ihrer Datei liegt es nicht – wenden Sie sich an den Absender."
  },
  {
    "en": "We couldn't accept your consent details. Please review them and submit again.",
    "de": "Ihre Einwilligungsangaben wurden nicht akzeptiert. Prüfen Sie sie und senden Sie sie erneut."
  },
  {
    "en": "We couldn't submit these files. Your uploads are still here — try Submit again, or contact the sender with the support ID below.",
    "de": "Die Dateien konnten nicht eingereicht werden. Ihre Uploads sind noch hier. Versuchen Sie erneut einzureichen oder nennen Sie dem Absender die Support-ID unten."
  },
  {
    "en": "Location details look malformed. Skip sharing location or try again.",
    "de": "Die Standortangaben scheinen fehlerhaft formatiert zu sein. Überspringen Sie die Standortfreigabe oder versuchen Sie es erneut."
  },
  {
    "en": "We couldn't complete that. Please try again, or contact the sender.",
    "de": "Der Vorgang konnte nicht abgeschlossen werden. Versuchen Sie es erneut oder wenden Sie sich an den Absender."
  },
  {
    "en": "Video",
    "de": "Video"
  },
  {
    "en": "Audio",
    "de": "Audio"
  },
  {
    "en": "Preparing…",
    "de": "Wird vorbereitet …"
  },
  {
    "en": "Uploading…",
    "de": "Wird hochgeladen …"
  },
  {
    "en": "Connection problem — trying again in {0} s",
    "de": "Verbindungsproblem – erneuter Versuch in {0} s"
  },
  {
    "en": "Connection problem — trying again",
    "de": "Verbindungsproblem – erneuter Versuch"
  },
  {
    "en": "Waiting — this link limits how fast files are sent. Continuing in {0} s",
    "de": "Bitte warten – dieser Link begrenzt die Upload-Geschwindigkeit. Weiter in {0} s"
  },
  {
    "en": "Waiting — this link limits how fast files are sent",
    "de": "Bitte warten – dieser Link begrenzt die Upload-Geschwindigkeit"
  },
  {
    "en": "This file could not be uploaded.",
    "de": "Diese Datei konnte nicht hochgeladen werden."
  },
  {
    "en": "File {0}",
    "de": "Datei {0}"
  },
  {
    "en": "This file did not finish uploading. Remove it, then add it again.",
    "de": "Der Upload dieser Datei wurde nicht abgeschlossen. Entfernen Sie die Datei und fügen Sie sie erneut hinzu."
  },
  {
    "en": "Add a file to continue.",
    "de": "Fügen Sie eine Datei hinzu, um fortzufahren."
  },
  {
    "en": "{0} file{1} could not be uploaded. Retry or remove {2} to continue.",
    "de": "Nicht hochgeladene Dateien: {0}. Wiederholen Sie den Upload oder entfernen Sie die betroffenen Dateien, um fortzufahren."
  },
  {
    "en": "Removing a file…",
    "de": "Datei wird entfernt …"
  },
  {
    "en": "Assign a file to: {0}.",
    "de": "Ordnen Sie eine Datei diesem Schritt zu: {0}."
  },
  {
    "en": "Your browser does not support location sharing.",
    "de": "Ihr Browser unterstützt keine Standortfreigabe."
  },
  {
    "en": "Enter a valid email address, or leave it empty.",
    "de": "Geben Sie eine gültige E-Mail-Adresse ein oder lassen Sie das Feld leer."
  },
  {
    "en": "Check the name and email you entered, then try again.",
    "de": "Prüfen Sie den eingegebenen Namen und die E-Mail-Adresse und versuchen Sie es erneut."
  },
  {
    "en": "Unable to record consent in this browser.",
    "de": "Die Einwilligung konnte in diesem Browser nicht aufgezeichnet werden."
  },
  {
    "en": "Please upload at least one file before submitting.",
    "de": "Laden Sie vor der Einreichung mindestens eine Datei hoch."
  },
  {
    "en": "Some required materials are missing: {0}.",
    "de": "Einige erforderliche Materialien fehlen: {0}."
  },
  {
    "en": "see workflow steps",
    "de": "siehe Ablaufschritte"
  },
  {
    "en": "{0} Support ID: {1}",
    "de": "{0} Support-ID: {1}"
  },
  {
    "en": "Opening the secure intake link…",
    "de": "Sicherer Einreichungslink wird geöffnet …"
  },
  {
    "en": "Already submitted",
    "de": "Bereits eingereicht"
  },
  {
    "en": "This link has already been used. Your earlier submission was received and the workspace can review it.",
    "de": "Dieser Link wurde bereits verwendet. Ihre frühere Einreichung wurde empfangen und kann im Arbeitsbereich geprüft werden."
  },
  {
    "en": "This link can't be opened",
    "de": "Dieser Link kann nicht geöffnet werden"
  },
  {
    "en": "This link cannot be opened.",
    "de": "Dieser Link kann nicht geöffnet werden."
  },
  {
    "en": "If you still need to submit evidence, contact the workspace that sent you this link — they can issue a new one.",
    "de": "Wenn Sie noch Beweismittel einreichen müssen, wenden Sie sich an den Arbeitsbereich, von dem der Link stammt. Dort kann ein neuer Link erstellt werden."
  },
  {
    "en": "For security, this link briefly limits repeated requests. Wait a minute, then try again.",
    "de": "Aus Sicherheitsgründen begrenzt dieser Link wiederholte Anfragen kurzzeitig. Warten Sie eine Minute und versuchen Sie es erneut."
  },
  {
    "en": "Submission completed",
    "de": "Einreichung abgeschlossen"
  },
  {
    "en": "Your files have been sent securely and recorded against this request. The workspace that issued the link will review them.",
    "de": "Ihre Dateien wurden sicher übermittelt und dieser Anfrage zugeordnet. Der Arbeitsbereich, von dem der Link stammt, wird sie prüfen."
  },
  {
    "en": "Nothing further is needed from you. You can close this window.",
    "de": "Sie müssen nichts weiter tun und können dieses Fenster schließen."
  },
  {
    "en": "Before you upload",
    "de": "Vor dem Hochladen"
  },
  {
    "en": "Upload evidence",
    "de": "Beweismittel hochladen"
  },
  {
    "en": "This link expires",
    "de": "Dieser Link läuft ab"
  },
  {
    "en": "Your identity will not be recorded.",
    "de": "Ihre Identität wird nicht aufgezeichnet."
  },
  {
    "en": "This can't be accepted right now",
    "de": "Dies kann derzeit nicht akzeptiert werden"
  },
  {
    "en": "Something went wrong",
    "de": "Ein Fehler ist aufgetreten"
  },
  {
    "en": "What happens with your files",
    "de": "Was mit Ihren Dateien geschieht"
  },
  {
    "en": "This link is anonymous: your identity is not recorded with the submission.",
    "de": "Dieser Link ist anonym: Ihre Identität wird nicht zusammen mit der Einreichung aufgezeichnet."
  },
  {
    "en": "Your name or email is recorded with the submission only if you enter it below, so the sender knows who responded.",
    "de": "Ihr Name oder Ihre E-Mail-Adresse wird nur dann mit der Einreichung aufgezeichnet, wenn Sie diese Angaben unten eingeben, damit der Absender Ihre Antwort zuordnen kann."
  },
  {
    "en": "The name you choose below is recorded with the submission.",
    "de": "Der unten gewählte Name wird mit der Einreichung aufgezeichnet."
  },
  {
    "en": "The terms you are accepting",
    "de": "Die Bedingungen, denen Sie zustimmen"
  },
  {
    "en": "Display name",
    "de": "Anzeigename"
  },
  {
    "en": "The name shown with your submission",
    "de": "Der bei Ihrer Einreichung angezeigte Name"
  },
  {
    "en": "This is the only identity recorded with your submission. Choose any name you like — your real name is not requested.",
    "de": "Dies ist die einzige Identitätsangabe, die mit Ihrer Einreichung aufgezeichnet wird. Wählen Sie einen beliebigen Namen – Ihr echter Name wird nicht verlangt."
  },
  {
    "en": "Your acknowledgement",
    "de": "Ihre Bestätigung"
  },
  {
    "en": "I have read and accept the terms above.",
    "de": "Ich habe die obigen Bedingungen gelesen und akzeptiere sie."
  },
  {
    "en": "Associate my submission with the name or email I enter below.",
    "de": "Meine Einreichung dem unten eingegebenen Namen oder der E-Mail-Adresse zuordnen."
  },
  {
    "en": "Optional. The sender uses it to know who responded.",
    "de": "Optional. Der Absender verwendet diese Angabe, um Ihre Antwort zuzuordnen."
  },
  {
    "en": "Your name (optional)",
    "de": "Ihr Name (optional)"
  },
  {
    "en": "Your email (optional)",
    "de": "Ihre E-Mail-Adresse (optional)"
  },
  {
    "en": "Leave both empty to submit without your name or email.",
    "de": "Lassen Sie beide Felder leer, um ohne Namen oder E-Mail-Adresse einzureichen."
  },
  {
    "en": "Continuing…",
    "de": "Weiterleitung …"
  },
  {
    "en": "Accept and continue",
    "de": "Akzeptieren und fortfahren"
  },
  {
    "en": "Accept the terms above to continue.",
    "de": "Akzeptieren Sie die obigen Bedingungen, um fortzufahren."
  },
  {
    "en": "You were asked to provide",
    "de": "Sie wurden gebeten, Folgendes bereitzustellen"
  },
  {
    "en": "Please respond by",
    "de": "Bitte antworten Sie bis"
  },
  {
    "en": "What this request needs",
    "de": "Was für diese Anfrage benötigt wird"
  },
  {
    "en": "Accepted file types:",
    "de": "Zulässige Dateitypen:"
  },
  {
    "en": "Photo, Video, Audio, Document",
    "de": "Foto, Video, Audio, Dokument"
  },
  {
    "en": "Up to {0} file{1} per submission, each up to {2}, {3} in total.",
    "de": "Bis zu {0} Dateien pro Einreichung, jeweils bis zu {2}, insgesamt {3}."
  },
  {
    "en": "{0} more file{1} and {2} left.",
    "de": "Noch mögliche Dateien: {0}. Verbleibender Speicherumfang: {2}."
  },
  {
    "en": "Tap to choose, or drop files here — you can add more than one",
    "de": "Zum Auswählen tippen oder Dateien hier ablegen – Sie können mehrere hinzufügen"
  },
  {
    "en": "Optional",
    "de": "Optional"
  },
  {
    "en": "Map to step…",
    "de": "Schritt zuordnen …"
  },
  {
    "en": "Still needed:",
    "de": "Noch erforderlich:"
  },
  {
    "en": "Submitting…",
    "de": "Wird eingereicht …"
  },
  {
    "en": "Submit evidence",
    "de": "Beweismittel einreichen"
  },
  {
    "en": "Add location context",
    "de": "Standortkontext hinzufügen"
  },
  {
    "en": "This request requires location before submission.",
    "de": "Für diese Anfrage ist vor der Einreichung ein Standort erforderlich."
  },
  {
    "en": "Sharing your location is optional and can help the requester understand where the files were submitted from.",
    "de": "Die Standortfreigabe ist optional. Sie kann der anfragenden Stelle helfen einzuordnen, von wo die Dateien eingereicht wurden."
  },
  {
    "en": "Share location",
    "de": "Standort freigeben"
  },
  {
    "en": "Not now",
    "de": "Jetzt nicht"
  },
  {
    "en": "Location captured",
    "de": "Standort erfasst"
  },
  {
    "en": "(accuracy {0} m).",
    "de": "(Genauigkeit {0} m)."
  },
  {
    "en": "Continue without location",
    "de": "Ohne Standort fortfahren"
  },
  {
    "en": "Submit files securely",
    "de": "Dateien sicher einreichen"
  },
  {
    "en": "Submissions now go through the secure intake page.",
    "de": "Einreichungen erfolgen jetzt über die sichere Einreichungsseite."
  },
  {
    "en": "Continue to the secure intake page",
    "de": "Weiter zur sicheren Einreichungsseite"
  },
  {
    "en": "Unable to load intake links.",
    "de": "Einreichungslinks konnten nicht geladen werden."
  },
  {
    "en": "Couldn't disable that link.",
    "de": "Dieser Link konnte nicht deaktiviert werden."
  },
  {
    "en": "Couldn't disable that link",
    "de": "Dieser Link konnte nicht deaktiviert werden"
  },
  {
    "en": "The link was not changed. Try again in a moment.",
    "de": "Der Link wurde nicht geändert. Versuchen Sie es gleich erneut."
  },
  {
    "en": "Couldn't restore that link from the archive.",
    "de": "Dieser Link konnte nicht aus dem Archiv wiederhergestellt werden."
  },
  {
    "en": "Couldn't archive that link.",
    "de": "Dieser Link konnte nicht archiviert werden."
  },
  {
    "en": "Couldn't restore that link from the archive",
    "de": "Dieser Link konnte nicht aus dem Archiv wiederhergestellt werden"
  },
  {
    "en": "Couldn't archive that link",
    "de": "Dieser Link konnte nicht archiviert werden"
  },
  {
    "en": "External intake links",
    "de": "Externe Einreichungslinks"
  },
  {
    "en": "Secure links that let people outside your workspace upload photos, videos, audio, or documents — without an account.",
    "de": "Sichere Links, über die Personen außerhalb Ihres Arbeitsbereichs Fotos, Videos, Audio oder Dokumente ohne Konto hochladen können."
  },
  {
    "en": "Links in",
    "de": "Links in"
  },
  {
    "en": "New intake link",
    "de": "Neuer Einreichungslink"
  },
  {
    "en": "Contributors submit files without ever accessing this workspace. You control the channel, expiry, accepted file types, and whether a link stays live.",
    "de": "Beitragende reichen Dateien ein, ohne auf diesen Arbeitsbereich zuzugreifen. Sie steuern Kanal, Ablauf, zulässige Dateitypen und die Aktivität des Links."
  },
  {
    "en": "New intake links aren't included in your current plan.",
    "de": "Neue Einreichungslinks sind in Ihrem aktuellen Tarif nicht enthalten."
  },
  {
    "en": "You can still review, disable and archive the links you already have. To create links again, change plan in",
    "de": "Sie können bestehende Links weiterhin prüfen, deaktivieren und archivieren. Um wieder Links zu erstellen, ändern Sie den Tarif unter"
  },
  {
    "en": "Close {0}",
    "de": "{0} schließen"
  },
  {
    "en": "Link ID",
    "de": "Link-ID"
  },
  {
    "en": "Link type",
    "de": "Linktyp"
  },
  {
    "en": "Customer ID",
    "de": "Kunden-ID"
  },
  {
    "en": "Not set",
    "de": "Nicht festgelegt"
  },
  {
    "en": "Recipient",
    "de": "Empfänger"
  },
  {
    "en": "No recipient",
    "de": "Kein Empfänger"
  },
  {
    "en": "Channel",
    "de": "Kanal"
  },
  {
    "en": "Submissions used",
    "de": "Genutzte Einreichungen"
  },
  {
    "en": "Expired",
    "de": "Abgelaufen"
  },
  {
    "en": "Disabled",
    "de": "Deaktiviert"
  },
  {
    "en": "Delivery",
    "de": "Zustellung"
  },
  {
    "en": "via",
    "de": "über"
  },
  {
    "en": "attempt",
    "de": "Versuch"
  },
  {
    "en": "across",
    "de": "über"
  },
  {
    "en": "channel",
    "de": "Kanal"
  },
  {
    "en": "Open delivery history",
    "de": "Zustellungsverlauf öffnen"
  },
  {
    "en": "Activity",
    "de": "Aktivität"
  },
  {
    "en": "Submissions",
    "de": "Einreichungen"
  },
  {
    "en": "submitted ·",
    "de": "eingereicht ·"
  },
  {
    "en": "in progress ·",
    "de": "in Bearbeitung ·"
  },
  {
    "en": "evidence record",
    "de": "Beweisdatensatz"
  },
  {
    "en": "produced.",
    "de": "erstellt."
  },
  {
    "en": "View submissions",
    "de": "Einreichungen anzeigen"
  },
  {
    "en": "The secure link is shown once, immediately after creation, and is never stored or shown again. Contributors submit files without accessing this workspace.",
    "de": "Der sichere Link wird nur einmal unmittelbar nach dem Erstellen angezeigt. Er wird nie gespeichert oder erneut angezeigt. Beitragende reichen Dateien ein, ohne auf diesen Arbeitsbereich zuzugreifen."
  },
  {
    "en": "Working…",
    "de": "Wird bearbeitet …"
  },
  {
    "en": "Restore from archive",
    "de": "Aus dem Archiv wiederherstellen"
  },
  {
    "en": "Disable link",
    "de": "Link deaktivieren"
  },
  {
    "en": "Disabling refuses everyone holding the link. It cannot be undone.",
    "de": "Nach der Deaktivierung wird jede Person mit diesem Link abgewiesen. Dies lässt sich nicht rückgängig machen."
  },
  {
    "en": "View details",
    "de": "Details anzeigen"
  },
  {
    "en": "Delivery history",
    "de": "Zustellungsverlauf"
  },
  {
    "en": "Could not show the full recipient contact.",
    "de": "Die vollständigen Kontaktdaten konnten nicht angezeigt werden."
  },
  {
    "en": "Masked — use Show full contact to see it (the reveal is recorded)",
    "de": "Maskiert – verwenden Sie „Vollständigen Kontakt anzeigen“, um die Angaben einzusehen (die Anzeige wird protokolliert)"
  },
  {
    "en": "Masked — you do not have permission to view the full address",
    "de": "Maskiert – Sie haben keine Berechtigung, die vollständige Adresse einzusehen"
  },
  {
    "en": "Masked — you do not have permission to view the full number",
    "de": "Maskiert – Sie haben keine Berechtigung, die vollständige Nummer einzusehen"
  },
  {
    "en": "Manual link",
    "de": "Manueller Link"
  },
  {
    "en": "Hide full contact",
    "de": "Vollständigen Kontakt ausblenden"
  },
  {
    "en": "Show full contact",
    "de": "Vollständigen Kontakt anzeigen"
  },
  {
    "en": "Delivery status:",
    "de": "Zustellungsstatus:"
  },
  {
    "en": "Contributor activity:",
    "de": "Aktivität der beitragenden Person:"
  },
  {
    "en": "Latest",
    "de": "Neueste"
  },
  {
    "en": "View (",
    "de": "Anzeigen ("
  },
  {
    "en": "Recipient & reference",
    "de": "Empfänger und Referenz"
  },
  {
    "en": "Status",
    "de": "Status"
  },
  {
    "en": "Add a recipient phone number to the link before sending.",
    "de": "Fügen Sie dem Link vor dem Senden eine Empfängertelefonnummer hinzu."
  },
  {
    "en": "Add a recipient email address to the link before sending.",
    "de": "Fügen Sie dem Link vor dem Senden eine Empfänger-E-Mail-Adresse hinzu."
  },
  {
    "en": "This link has been disabled.",
    "de": "Dieser Link wurde deaktiviert."
  },
  {
    "en": "This link has already expired.",
    "de": "Dieser Link ist bereits abgelaufen."
  },
  {
    "en": "Messaging isn't configured on this deployment. Copy the link instead.",
    "de": "Der Nachrichtenversand ist auf dieser Bereitstellung nicht eingerichtet. Kopieren Sie stattdessen den Link."
  },
  {
    "en": "Secure intake is not included in this workspace's plan.",
    "de": "Die sichere Einreichung ist im Tarif dieses Arbeitsbereichs nicht enthalten."
  },
  {
    "en": "Already sending — check again in a moment.",
    "de": "Wird bereits gesendet – prüfen Sie den Status gleich erneut."
  },
  {
    "en": "Couldn't send the link.",
    "de": "Der Link konnte nicht gesendet werden."
  },
  {
    "en": "Secure link created",
    "de": "Sicherer Link erstellt"
  },
  {
    "en": "This link is shown once. Copy or send it now — after you close this dialog the only way to share it is to create a new link.",
    "de": "Dieser Link wird einmal angezeigt. Kopieren oder senden Sie ihn jetzt. Nach dem Schließen dieses Dialogs können Sie ihn nur teilen, indem Sie einen neuen Link erstellen."
  },
  {
    "en": "Close secure link dialog",
    "de": "Dialog für sicheren Link schließen"
  },
  {
    "en": "Handed to the provider via",
    "de": "An den Anbieter übergeben über"
  },
  {
    "en": ". Track it under Delivery history on the link.",
    "de": ". Verfolgen Sie den Status im Zustellungsverlauf des Links."
  },
  {
    "en": "Delivery failed on",
    "de": "Zustellung fehlgeschlagen über"
  },
  {
    "en": ". The link itself was created: copy it below, or retry from Delivery history.",
    "de": ". Der Link wurde erstellt: Kopieren Sie ihn unten oder versuchen Sie es über den Zustellungsverlauf erneut."
  },
  {
    "en": "Nothing was sent — you chose to share this link yourself.",
    "de": "Es wurde nichts gesendet – Sie haben gewählt, den Link selbst zu teilen."
  },
  {
    "en": "Secure link",
    "de": "Sicherer Link"
  },
  {
    "en": "Copy link",
    "de": "Link kopieren"
  },
  {
    "en": "Anyone with this link can upload until it expires. Ask the recipient not to forward it.",
    "de": "Jede Person mit diesem Link kann bis zu dessen Ablauf hochladen. Bitten Sie den Empfänger, ihn nicht weiterzuleiten."
  },
  {
    "en": "Queued for",
    "de": "Zur Zustellung eingereiht über"
  },
  {
    "en": "delivery. Track it under Delivery history.",
    "de": ". Verfolgen Sie den Status im Zustellungsverlauf."
  },
  {
    "en": "Send by email",
    "de": "Per E-Mail senden"
  },
  {
    "en": "Send by SMS",
    "de": "Per SMS senden"
  },
  {
    "en": "Done",
    "de": "Fertig"
  },
  {
    "en": "Any channel",
    "de": "Alle Kanäle"
  },
  {
    "en": "Any lifecycle",
    "de": "Alle Lebenszykluszustände"
  },
  {
    "en": "Any delivery state",
    "de": "Alle Zustellungszustände"
  },
  {
    "en": "Search by request, recipient, or link id",
    "de": "Nach Anfrage, Empfänger oder Link-ID suchen"
  },
  {
    "en": "Search intake links",
    "de": "Einreichungslinks suchen"
  },
  {
    "en": "Filter by delivery channel",
    "de": "Nach Zustellungskanal filtern"
  },
  {
    "en": "Filter by lifecycle",
    "de": "Nach Lebenszyklus filtern"
  },
  {
    "en": "Filter by delivery state",
    "de": "Nach Zustellungszustand filtern"
  },
  {
    "en": "Sort intake links",
    "de": "Einreichungslinks sortieren"
  },
  {
    "en": "Pagination",
    "de": "Seitennavigation"
  },
  {
    "en": "Rows per page",
    "de": "Zeilen pro Seite"
  },
  {
    "en": "Previous",
    "de": "Zurück"
  },
  {
    "en": "Page",
    "de": "Seite"
  },
  {
    "en": "Next",
    "de": "Weiter"
  },
  {
    "en": "Loading intake links",
    "de": "Einreichungslinks werden geladen"
  },
  {
    "en": "Loading intake links…",
    "de": "Einreichungslinks werden geladen …"
  },
  {
    "en": "Refreshing intake links…",
    "de": "Einreichungslinks werden aktualisiert …"
  },
  {
    "en": "No intake links yet",
    "de": "Noch keine Einreichungslinks"
  },
  {
    "en": "Create a secure upload link to request evidence from someone outside your workspace — a client, a witness, a contractor. They upload without an account and never see your workspace.",
    "de": "Erstellen Sie einen sicheren Upload-Link, um Beweismittel von Personen außerhalb Ihres Arbeitsbereichs anzufordern, etwa von Kunden, Zeugen oder Auftragnehmern. Diese laden ohne Konto hoch und sehen Ihren Arbeitsbereich nicht."
  },
  {
    "en": "Start from a common request",
    "de": "Mit einer häufigen Anfrage beginnen"
  },
  {
    "en": "No intake links match these filters",
    "de": "Keine Einreichungslinks entsprechen diesen Filtern"
  },
  {
    "en": "Couldn't load intake links",
    "de": "Einreichungslinks konnten nicht geladen werden"
  },
  {
    "en": "You don't have access to intake links here",
    "de": "Sie haben hier keinen Zugriff auf Einreichungslinks"
  },
  {
    "en": "Managing external intake links needs an admin or owner role in this workspace. Ask a workspace owner to grant access.",
    "de": "Die Verwaltung externer Einreichungslinks erfordert die Rolle Admin oder Eigentümer in diesem Arbeitsbereich. Bitten Sie die Eigentümerin bzw. den Eigentümer um Zugriff."
  },
  {
    "en": "Not enabled yet",
    "de": "Noch nicht aktiviert"
  },
  {
    "en": "Dismiss error",
    "de": "Fehler ausblenden"
  },
  {
    "en": "Couldn't load delivery history.",
    "de": "Der Zustellungsverlauf konnte nicht geladen werden."
  },
  {
    "en": "Retry failed.",
    "de": "Der erneute Versuch ist fehlgeschlagen."
  },
  {
    "en": "Loading delivery history…",
    "de": "Zustellungsverlauf wird geladen …"
  },
  {
    "en": "Nothing sent yet",
    "de": "Noch nichts gesendet"
  },
  {
    "en": "To",
    "de": "An"
  },
  {
    "en": "· attempt",
    "de": "· Versuch"
  },
  {
    "en": "Sent {0}",
    "de": "Gesendet {0}"
  },
  {
    "en": "Delivered {0}",
    "de": "Zugestellt {0}"
  },
  {
    "en": "Failed {0}",
    "de": "Fehlgeschlagen {0}"
  },
  {
    "en": "Next retry {0}",
    "de": "Nächster Versuch {0}"
  },
  {
    "en": "No provider timestamps recorded.",
    "de": "Keine Anbieterzeitstempel aufgezeichnet."
  },
  {
    "en": "This message carried the secure link, which cannot be sent again. To send a working link, disable this link and create a new one.",
    "de": "Diese Nachricht enthielt den sicheren Link, der nicht erneut gesendet werden kann. Deaktivieren Sie diesen Link und erstellen Sie einen neuen, um einen funktionierenden Link zu senden."
  },
  {
    "en": "Retry now",
    "de": "Jetzt erneut versuchen"
  },
  {
    "en": "Submitted",
    "de": "Eingereicht"
  },
  {
    "en": "Opened",
    "de": "Geöffnet"
  },
  {
    "en": "Upload started",
    "de": "Upload gestartet"
  },
  {
    "en": "Upload complete",
    "de": "Upload abgeschlossen"
  },
  {
    "en": "Abandoned",
    "de": "Abgebrochen"
  },
  {
    "en": "Revoked",
    "de": "Widerrufen"
  },
  {
    "en": "Couldn't load submissions.",
    "de": "Einreichungen konnten nicht geladen werden."
  },
  {
    "en": "Loading submissions…",
    "de": "Einreichungen werden geladen …"
  },
  {
    "en": "total ·",
    "de": "insgesamt ·"
  },
  {
    "en": "No submissions yet",
    "de": "Noch keine Einreichungen"
  },
  {
    "en": "The link is ready. Nothing has been uploaded through it so far.",
    "de": "Der Link ist bereit. Darüber wurde bisher nichts hochgeladen."
  },
  {
    "en": "Anonymous",
    "de": "Anonym"
  },
  {
    "en": "Submission #",
    "de": "Einreichung Nr."
  },
  {
    "en": "Contributor",
    "de": "Beitragende Person"
  },
  {
    "en": "Not opened",
    "de": "Nicht geöffnet"
  },
  {
    "en": "This session is closed; no evidence record was produced.",
    "de": "Diese Sitzung ist geschlossen; es wurde kein Beweisdatensatz erstellt."
  },
  {
    "en": "Your business",
    "de": "Ihr Unternehmen"
  },
  {
    "en": "Checking provider…",
    "de": "Anbieter wird geprüft …"
  },
  {
    "en": "Not configured on this deployment",
    "de": "Auf dieser Bereitstellung nicht eingerichtet"
  },
  {
    "en": "PROOVRA via {0}",
    "de": "PROOVRA über {0}"
  },
  {
    "en": "Message preview",
    "de": "Nachrichtenvorschau"
  },
  {
    "en": "Appears from",
    "de": "Angezeigter Absender"
  },
  {
    "en": "Sent via",
    "de": "Gesendet über"
  },
  {
    "en": "Goes to",
    "de": "Empfänger"
  },
  {
    "en": "Subject",
    "de": "Betreff"
  },
  {
    "en": "Preview only. Nothing is sent until you create the link, and the secure link shown as",
    "de": "Nur Vorschau. Erst beim Erstellen des Links wird etwas gesendet. Der sichere Link, hier dargestellt als"
  },
  {
    "en": "is generated at that moment.",
    "de": "wird in diesem Moment erzeugt."
  },
  {
    "en": "No account is required to upload. Ask the recipient not to forward the link.",
    "de": "Zum Hochladen ist kein Konto erforderlich. Bitten Sie den Empfänger, den Link nicht weiterzuleiten."
  },
  {
    "en": "Carrier rules add the STOP opt-out line to SMS.",
    "de": "Mobilfunkvorgaben ergänzen SMS um die Abmeldezeile STOP."
  },
  {
    "en": "A workspace template. Its collection rules follow the settings below.",
    "de": "Eine Arbeitsbereichsvorlage. Ihre Erfassungsregeln richten sich nach den folgenden Einstellungen."
  },
  {
    "en": "Suggested file types:",
    "de": "Vorgeschlagene Dateitypen:"
  },
  {
    "en": ". You can change them in step 3.",
    "de": ". Sie können diese in Schritt 3 ändern."
  },
  {
    "en": "This request type doesn't support this link type.",
    "de": "Dieser Anfragetyp unterstützt diesen Linktyp nicht."
  },
  {
    "en": "A neutral sender name. Best when the request should not name you.",
    "de": "Ein neutraler Absendername. Geeignet, wenn die Anfrage Ihren Namen nicht nennen soll."
  },
  {
    "en": "Workspace name",
    "de": "Name des Arbeitsbereichs"
  },
  {
    "en": "Shows “{0} via PROOVRA”.",
    "de": "Zeigt „{0} über PROOVRA“ an."
  },
  {
    "en": "Custom name",
    "de": "Eigener Name"
  },
  {
    "en": "Smith &amp; Partners",
    "de": "Smith &amp; Partners"
  },
  {
    "en": "Custom…",
    "de": "Benutzerdefiniert …"
  },
  {
    "en": "Contributors must share location before submitting. If their device cannot provide it, they can still submit and the submission records that location was unavailable.",
    "de": "Beitragende müssen vor der Einreichung ihren Standort freigeben. Kann ihr Gerät keinen Standort liefern, können sie trotzdem einreichen; dabei wird aufgezeichnet, dass der Standort nicht verfügbar war."
  },
  {
    "en": "Expires {0} in your local time. Stored and sent as UTC.",
    "de": "Läuft am {0} in Ihrer Ortszeit ab. Wird als UTC gespeichert und gesendet."
  },
  {
    "en": "Between {0} and {1} hours.",
    "de": "Zwischen {0} und {1} Stunden."
  },
  {
    "en": "Asking for",
    "de": "Angefordert"
  },
  {
    "en": "Recipient label",
    "de": "Empfängerbezeichnung"
  },
  {
    "en": "— none —",
    "de": "— keine —"
  },
  {
    "en": "You share the link yourself",
    "de": "Sie teilen den Link selbst"
  },
  {
    "en": "{0} via PROOVRA",
    "de": "{0} über PROOVRA"
  },
  {
    "en": "Collection rules",
    "de": "Erfassungsregeln"
  },
  {
    "en": "Maximum files",
    "de": "Maximale Dateianzahl"
  },
  {
    "en": "{0} per submission (the maximum)",
    "de": "{0} pro Einreichung (Höchstwert)"
  },
  {
    "en": "{0} per submission",
    "de": "{0} pro Einreichung"
  },
  {
    "en": "Accepted types",
    "de": "Zulässige Typen"
  },
  {
    "en": "Consent text",
    "de": "Einwilligungstext"
  },
  {
    "en": "Discard this intake link?",
    "de": "Diesen Einreichungslink verwerfen?"
  },
  {
    "en": "You've entered details that haven't been used yet. Closing now discards them — nothing has been created or sent.",
    "de": "Sie haben Angaben eingegeben, die noch nicht verwendet wurden. Beim Schließen werden sie verworfen – es wurde nichts erstellt oder gesendet."
  },
  {
    "en": "Keep editing",
    "de": "Weiter bearbeiten"
  },
  {
    "en": "· step",
    "de": "· Schritt"
  },
  {
    "en": "Step {0}: {1}{2}",
    "de": "Schritt {0}: {1}{2}"
  },
  {
    "en": "(current)",
    "de": "(aktuell)"
  },
  {
    "en": "Back",
    "de": "Zurück"
  },
  {
    "en": "Create secure link",
    "de": "Sicheren Link erstellen"
  },
  {
    "en": "Create and send",
    "de": "Erstellen und senden"
  },
  {
    "en": "(required)",
    "de": "(erforderlich)"
  },
  {
    "en": "Close new intake link",
    "de": "Neuen Einreichungslink schließen"
  },
  {
    "en": "Demo verification link copied to clipboard.",
    "de": "Demo-Verifizierungslink in die Zwischenablage kopiert."
  },
  {
    "en": "Could not copy. This is a demo link.",
    "de": "Kopieren nicht möglich. Dies ist ein Demo-Link."
  },
  {
    "en": "Demo verification link:",
    "de": "Demo-Verifizierungslink:"
  },
  {
    "en": "Collapse",
    "de": "Einklappen"
  },
  {
    "en": "Expand",
    "de": "Ausklappen"
  },
  {
    "en": "event hash:",
    "de": "Ereignis-Hash:"
  },
  {
    "en": "prev hash:",
    "de": "Vorheriger Hash:"
  },
  {
    "en": "previous hash:",
    "de": "Vorheriger Hash:"
  },
  {
    "en": "No additional event summary provided.",
    "de": "Keine zusätzliche Ereigniszusammenfassung bereitgestellt."
  },
  {
    "en": "Timestamped Digest / Canonical Package Digest",
    "de": "Zeitgestempelter Digest / kanonischer Paket-Digest"
  },
  {
    "en": "Timestamped Digest / Original File SHA-256",
    "de": "Zeitgestempelter Digest / SHA-256 der Originaldatei"
  },
  {
    "en": "Report snapshot",
    "de": "Berichtsstand"
  },
  {
    "en": "Verification package snapshot",
    "de": "Stand des Verifizierungspakets"
  },
  {
    "en": "Live (recomputed at request time)",
    "de": "Aktueller Stand (bei der Anfrage neu berechnet)"
  },
  {
    "en": "Operational projection",
    "de": "Betriebliche Projektion"
  },
  {
    "en": "Offline package review",
    "de": "Offline-Paketprüfung"
  },
  {
    "en": "Unrecognized source",
    "de": "Unbekannte Quelle"
  },
  {
    "en": "Snapshot generated:",
    "de": "Stand erstellt:"
  },
  {
    "en": "Live observed:",
    "de": "Aktueller Stand beobachtet:"
  },
  {
    "en": "May have advanced since snapshot:",
    "de": "Kann sich seit dem gespeicherten Stand weiterentwickelt haben:"
  },
  {
    "en": "Package Integrity",
    "de": "Paketintegrität"
  },
  {
    "en": "Forensic Chain",
    "de": "Forensische Beweismittelkette"
  },
  {
    "en": "Access Activity",
    "de": "Zugriffsaktivität"
  },
  {
    "en": "This verification link is no longer active",
    "de": "Dieser Verifizierungslink ist nicht mehr aktiv"
  },
  {
    "en": "Too many checks in a short time",
    "de": "Zu viele Prüfungen in kurzer Zeit"
  },
  {
    "en": "Please wait a minute and reload this page.",
    "de": "Warten Sie eine Minute und laden Sie diese Seite neu."
  },
  {
    "en": "Anchoring status checked: {0}",
    "de": "Verankerungsstatus geprüft: {0}"
  },
  {
    "en": "Anchoring status checked",
    "de": "Verankerungsstatus geprüft"
  },
  {
    "en": "Too many checks in a short time. Wait a minute, then check the anchoring status again. The status shown has not changed.",
    "de": "Zu viele Prüfungen in kurzer Zeit. Warten Sie eine Minute und prüfen Sie den Verankerungsstatus erneut. Der angezeigte Status wurde nicht geändert."
  },
  {
    "en": "The anchoring status could not be checked. The status shown has not changed.",
    "de": "Der Verankerungsstatus konnte nicht geprüft werden. Der angezeigte Status wurde nicht geändert."
  },
  {
    "en": "Verification failed",
    "de": "Prüfung fehlgeschlagen"
  },
  {
    "en": "Evidence Title",
    "de": "Beweismitteltitel"
  },
  {
    "en": "Evidence Type",
    "de": "Beweismitteltyp"
  },
  {
    "en": "Evidence Structure",
    "de": "Beweismittelstruktur"
  },
  {
    "en": "Acquisition",
    "de": "Übernahme"
  },
  {
    "en": "Created At",
    "de": "Erstellt am"
  },
  {
    "en": "Server received at",
    "de": "Vom Server empfangen am"
  },
  {
    "en": "Uploaded At",
    "de": "Hochgeladen am"
  },
  {
    "en": "Signed At",
    "de": "Signiert am"
  },
  {
    "en": "Last meaningful verification",
    "de": "Letzte inhaltlich relevante Verifizierung"
  },
  {
    "en": "Last public verify page view",
    "de": "Letzter Aufruf der öffentlichen Verifizierungsseite"
  },
  {
    "en": "Current public verify page view",
    "de": "Aktueller Aufruf der öffentlichen Verifizierungsseite"
  },
  {
    "en": "Timestamp provider",
    "de": "Zeitstempelanbieter"
  },
  {
    "en": "Timestamp time",
    "de": "Zeitstempelzeit"
  },
  {
    "en": "Timestamp serial",
    "de": "Zeitstempel-Seriennummer"
  },
  {
    "en": "Timestamp hash algorithm",
    "de": "Zeitstempel-Hashalgorithmus"
  },
  {
    "en": "Signing key",
    "de": "Signaturschlüssel"
  },
  {
    "en": "Signing key version",
    "de": "Version des Signaturschlüssels"
  },
  {
    "en": "OTS calendars submitted to",
    "de": "OTS-Kalender, bei denen eingereicht wurde"
  },
  {
    "en": "OTS calendar",
    "de": "OTS-Kalender"
  },
  {
    "en": "Verification link copied",
    "de": "Verifizierungslink kopiert"
  },
  {
    "en": "Share link copied",
    "de": "Freigabelink kopiert"
  },
  {
    "en": "PROOVRA — Integrity in Every Evidence",
    "de": "PROOVRA – Integrität für jedes Beweismittel"
  },
  {
    "en": "Back to Home",
    "de": "Zur Startseite"
  },
  {
    "en": "Each verification signal as PROOVRA's records and stored proofs show it, the record's facts, its issued reports and packages, and its forensic custody chain.",
    "de": "Jedes Verifizierungssignal gemäß den PROOVRA-Aufzeichnungen und gespeicherten Nachweisen, die Fakten zum Datensatz, seine ausgestellten Berichte und Pakete sowie seine forensische Beweismittelkette."
  },
  {
    "en": "Verification reference:",
    "de": "Verifizierungsreferenz:"
  },
  {
    "en": "Verification Failed",
    "de": "Verifizierung fehlgeschlagen"
  },
  {
    "en": "Try Again",
    "de": "Erneut versuchen"
  },
  {
    "en": "Evidence Not Found",
    "de": "Beweismittel nicht gefunden"
  },
  {
    "en": "Verification Matrix",
    "de": "Verifizierungsmatrix"
  },
  {
    "en": "What was checked, signal by signal",
    "de": "Was geprüft wurde – Signal für Signal"
  },
  {
    "en": "Recorded Location",
    "de": "Aufgezeichneter Standort"
  },
  {
    "en": "Latitude (device-reported)",
    "de": "Breitengrad (vom Gerät gemeldet)"
  },
  {
    "en": "Longitude (device-reported)",
    "de": "Längengrad (vom Gerät gemeldet)"
  },
  {
    "en": "Accuracy radius (device-reported)",
    "de": "Genauigkeitsradius (vom Gerät gemeldet)"
  },
  {
    "en": "Device-reported time",
    "de": "Vom Gerät gemeldete Zeit"
  },
  {
    "en": "Technical Review Materials",
    "de": "Materialien für die technische Prüfung"
  },
  {
    "en": "The raw hashes, signatures, package seal, forensic custody chain and access activity behind the verification matrix above.",
    "de": "Die unverarbeiteten Hashwerte, Signaturen, das Paketsiegel, die forensische Beweismittelkette und die Zugriffsaktivität hinter der obigen Verifizierungsmatrix."
  },
  {
    "en": "Forensic Review Mode",
    "de": "Forensischer Prüfmodus"
  },
  {
    "en": "Enable to expand raw hashes, signatures, public key material, custody hashes, and timestamp proof fields.",
    "de": "Aktivieren Sie diesen Modus, um unverarbeitete Hashwerte, Signaturen, öffentliche Schlüssel, Hashwerte der Beweismittelkette und Zeitstempelnachweise einzublenden."
  },
  {
    "en": "Disable Forensic Mode",
    "de": "Forensischen Modus deaktivieren"
  },
  {
    "en": "Enable Forensic Mode",
    "de": "Forensischen Modus aktivieren"
  },
  {
    "en": "Canonical Package Digest (SHA-256)",
    "de": "Kanonischer Paket-Digest (SHA-256)"
  },
  {
    "en": "File Digest (SHA-256)",
    "de": "Datei-Digest (SHA-256)"
  },
  {
    "en": "Original File SHA-256",
    "de": "SHA-256 der Originaldatei"
  },
  {
    "en": "Canonical package digest copied",
    "de": "Kanonischer Paket-Digest kopiert"
  },
  {
    "en": "File digest copied",
    "de": "Datei-Digest kopiert"
  },
  {
    "en": "Multipart integrity boundary",
    "de": "Integritätsgrenze mehrteiliger Beweismittel"
  },
  {
    "en": "This record was timestamped before the timestamped digest was stored separately.",
    "de": "Dieser Datensatz erhielt einen Zeitstempel, bevor der zeitgestempelte Digest gesondert gespeichert wurde."
  },
  {
    "en": "Timestamp request note",
    "de": "Hinweis zur Zeitstempelanfrage"
  },
  {
    "en": "Package verification scope",
    "de": "Umfang der Paketverifizierung"
  },
  {
    "en": "Package integrity is separate from evidence integrity. Evidence integrity verifies the preserved evidence state; the package seal and completeness state whether the exported bundle is bound by its signature and carries what it lists. A record's verification does not depend on one: the fingerprint, signature, timestamp, anchoring and custody materials are stated on this page.",
    "de": "Paketintegrität und Beweismittelintegrität sind getrennt. Die Beweismittelintegrität prüft den gesicherten Beweismittelzustand. Paketsiegel und Vollständigkeitsstatus geben an, ob das exportierte Paket durch seine Signatur gebunden ist und die aufgeführten Inhalte enthält. Die Verifizierung eines Datensatzes hängt nicht von einem Paket ab: Fingerabdruck, Signatur, Zeitstempel, Verankerung und Materialien zur Beweismittelkette werden auf dieser Seite ausgewiesen."
  },
  {
    "en": "{0} forensic event{1} recorded.",
    "de": "Aufgezeichnete forensische Ereignisse: {0}."
  },
  {
    "en": "Custody chain check:",
    "de": "Prüfung der Beweismittelkette:"
  },
  {
    "en": "No forensic custody events were returned in this response.",
    "de": "In dieser Antwort wurden keine forensischen Verwahrungsereignisse zurückgegeben."
  },
  {
    "en": "Forensic chain — evidence events",
    "de": "Forensische Beweismittelkette – Beweismittelereignisse"
  },
  {
    "en": "Forensic chain — administrative events",
    "de": "Forensische Beweismittelkette – administrative Ereignisse"
  },
  {
    "en": "Copy this record’s permanent verification link to share it.",
    "de": "Kopieren Sie den dauerhaften Verifizierungslink dieses Datensatzes, um ihn zu teilen."
  },
  {
    "en": "This page was opened through a reviewer share link. Copying it copies that share link, which may expire; it is not the record’s permanent verification link.",
    "de": "Diese Seite wurde über einen Freigabelink für Prüfende geöffnet. Beim Kopieren wird dieser möglicherweise ablaufende Freigabelink kopiert, nicht der dauerhafte Verifizierungslink des Datensatzes."
  },
  {
    "en": "Copy Verification Link",
    "de": "Verifizierungslink kopieren"
  },
  {
    "en": "Copy This Share Link",
    "de": "Diesen Freigabelink kopieren"
  },
  {
    "en": "Checking anchoring status…",
    "de": "Verankerungsstatus wird geprüft …"
  },
  {
    "en": "Check Latest Anchoring Status",
    "de": "Aktuellen Verankerungsstatus prüfen"
  },
  {
    "en": "Your browser did not allow copying. Select the link below and copy it manually.",
    "de": "Ihr Browser hat das Kopieren nicht erlaubt. Wählen Sie den Link unten aus und kopieren Sie ihn manuell."
  },
  {
    "en": "Verification matrix unavailable",
    "de": "Verifizierungsmatrix nicht verfügbar"
  },
  {
    "en": "Each signal is stated in exactly one status: Verified, Failed, Not checked, Not applicable or Unavailable.",
    "de": "Für jedes Signal wird genau ein Status angegeben: Verifiziert, Fehlgeschlagen, Nicht geprüft, Nicht anwendbar oder Nicht verfügbar."
  },
  {
    "en": "A signal marked “Not checked” was not independently verified. Bitcoin anchoring is Verified only when PROOVRA",
    "de": "Ein als „Nicht geprüft“ markiertes Signal wurde nicht unabhängig verifiziert. Die Bitcoin-Verankerung gilt nur dann als verifiziert, wenn PROOVRA"
  },
  {
    "en": "independently checked the OpenTimestamps proof against the Bitcoin main chain; a Bitcoin attestation that was",
    "de": "den OpenTimestamps-Nachweis unabhängig gegen die Bitcoin-Hauptkette geprüft hat. Eine Bitcoin-Attestierung, die"
  },
  {
    "en": "recorded but not checked reads “Attestation recorded” and is Not checked. A failed or unchecked timestamp or",
    "de": "aufgezeichnet, aber nicht geprüft wurde, wird als „Attestierung aufgezeichnet“ mit dem Status „Nicht geprüft“ angezeigt. Ein fehlgeschlagener oder ungeprüfter Zeitstempel bzw. eine ungeprüfte"
  },
  {
    "en": "Bitcoin attestation does not by itself invalidate core hashes, signatures, custody records, or preserved originals.",
    "de": "Bitcoin-Attestierung macht die grundlegenden Hashwerte, Signaturen, Verwahrungsaufzeichnungen oder gesicherten Originale nicht für sich allein ungültig."
  },
  {
    "en": "Reviewer Action",
    "de": "Maßnahme der prüfenden Person"
  },
  {
    "en": "Copy {0}",
    "de": "{0} kopieren"
  },
  {
    "en": "Not recorded",
    "de": "Nicht aufgezeichnet"
  },
  {
    "en": "This record’s verification facts",
    "de": "Verifizierungsfakten dieses Datensatzes"
  },
  {
    "en": "No report issued",
    "de": "Kein Bericht ausgestellt"
  },
  {
    "en": "Submitter identity",
    "de": "Identität der einreichenden Person"
  },
  {
    "en": "Organization verification:",
    "de": "Organisationsverifizierung:"
  },
  {
    "en": "Identity at report time{0}",
    "de": "Identität zum Berichtszeitpunkt{0}"
  },
  {
    "en": "Identity level:",
    "de": "Identitätsstufe:"
  },
  {
    "en": "Sign-in method:",
    "de": "Anmeldemethode:"
  },
  {
    "en": "Disclosure",
    "de": "Offenlegung"
  },
  {
    "en": "Every verification check is shown.",
    "de": "Jede Verifizierungsprüfung wird angezeigt."
  },
  {
    "en": "Item names, roles and safe previews are shown with every verification check.",
    "de": "Elementnamen, Rollen und sichere Vorschauen werden mit jeder Verifizierungsprüfung angezeigt."
  },
  {
    "en": "Title, item names, previews, capture details and location:",
    "de": "Titel, Elementnamen, Vorschauen, Erfassungsdetails und Standort:"
  },
  {
    "en": "Recorded location:",
    "de": "Aufgezeichneter Standort:"
  },
  {
    "en": "Original files are not offered on this page.",
    "de": "Originaldateien werden auf dieser Seite nicht angeboten."
  },
  {
    "en": "Text",
    "de": "Text"
  },
  {
    "en": "Item inventory",
    "de": "Elementübersicht"
  },
  {
    "en": "Each preserved item, by position. Item content and names are withheld; the SHA-256 lets you compare a copy you hold.",
    "de": "Jedes gesicherte Element nach Position. Inhalt und Namen werden nicht offengelegt. Über SHA-256 können Sie eine vorhandene Kopie vergleichen."
  },
  {
    "en": "Item",
    "de": "Element"
  },
  {
    "en": "Kind",
    "de": "Art"
  },
  {
    "en": "Approx. size",
    "de": "Ungefähre Größe"
  },
  {
    "en": "SHA-256",
    "de": "SHA-256"
  },
  {
    "en": "Item {0}",
    "de": "Element {0}"
  },
  {
    "en": "Capture record (system-generated)",
    "de": "Erfassungsdatensatz (systemgeneriert)"
  },
  {
    "en": "Recording part (technical)",
    "de": "Aufzeichnungsteil (technisch)"
  },
  {
    "en": "item {0}",
    "de": "Element {0}"
  },
  {
    "en": "Open preserved item",
    "de": "Gesichertes Element öffnen"
  },
  {
    "en": "Package manifest",
    "de": "Paketmanifest"
  },
  {
    "en": "Manifest signature",
    "de": "Manifestsignatur"
  },
  {
    "en": "Manifest digest",
    "de": "Manifest-Digest"
  },
  {
    "en": "Checksum index",
    "de": "Prüfsummenverzeichnis"
  },
  {
    "en": "Audit export",
    "de": "Prüfprotokollexport"
  },
  {
    "en": "Custody export",
    "de": "Export der Beweismittelkette"
  },
  {
    "en": "Access export",
    "de": "Export der Zugriffsaktivität"
  },
  {
    "en": "Verification Package Integrity",
    "de": "Integrität des Verifizierungspakets"
  },
  {
    "en": "Package integrity unavailable in this response.",
    "de": "Paketintegrität ist in dieser Antwort nicht verfügbar."
  },
  {
    "en": "(format {0})",
    "de": "(Format {0})"
  },
  {
    "en": "Package contents",
    "de": "Paketinhalt"
  },
  {
    "en": "Present",
    "de": "Vorhanden"
  },
  {
    "en": "Not present",
    "de": "Nicht vorhanden"
  },
  {
    "en": "Since the issued artifact",
    "de": "Seit Ausstellung des Artefakts"
  },
  {
    "en": "Review required since the issued artifact",
    "de": "Prüfung seit Ausstellung des Artefakts erforderlich"
  },
  {
    "en": "Changed since the issued artifact",
    "de": "Seit Ausstellung des Artefakts geändert"
  },
  {
    "en": "Verified by PROOVRA against Bitcoin since the report was issued",
    "de": "Seit Ausstellung des Berichts von PROOVRA gegen Bitcoin verifiziert"
  },
  {
    "en": "Bitcoin attestation recorded since the report was issued",
    "de": "Bitcoin-Attestierung seit Ausstellung des Berichts aufgezeichnet"
  },
  {
    "en": "At issue (",
    "de": "Bei Ausstellung ("
  },
  {
    "en": ". The issued artifact keeps what it stated.",
    "de": ". Das ausgestellte Artefakt behält seine damaligen Angaben."
  },
  {
    "en": "{0} (minimum {1})",
    "de": "{0} (mindestens {1})"
  },
  {
    "en": "Report and package history",
    "de": "Berichts- und Paketverlauf"
  },
  {
    "en": "Each report or package states what was true when it was issued, and is never rewritten. Legitimate changes since then are noted beside it.",
    "de": "Jeder Bericht und jedes Paket hält den Stand zum Zeitpunkt seiner Ausstellung fest und wird nie nachträglich umgeschrieben. Berechtigte spätere Änderungen werden daneben vermerkt."
  },
  {
    "en": "The Bitcoin attestation was checked against the Bitcoin main chain after this artifact was issued.",
    "de": "Die Bitcoin-Attestierung wurde nach Ausstellung dieses Artefakts gegen die Bitcoin-Hauptkette geprüft."
  },
  {
    "en": "A Bitcoin attestation was recorded after this artifact was issued.",
    "de": "Nach Ausstellung dieses Artefakts wurde eine Bitcoin-Attestierung aufgezeichnet."
  },
  {
    "en": "{0} states the trusted timestamp as not validated; it was validated on {1} from the timestamp token retained at intake.",
    "de": "{0} weist den vertrauenswürdigen Zeitstempel als nicht validiert aus. Er wurde am {1} anhand des beim Eingang aufbewahrten Zeitstempeltokens validiert."
  },
  {
    "en": "The verification reference was issued after this artifact. That is an administrative event; it does not change what the artifact states.",
    "de": "Die Verifizierungsreferenz wurde nach diesem Artefakt ausgestellt. Dies ist ein administratives Ereignis und ändert seine Angaben nicht."
  },
  {
    "en": "— issued",
    "de": "— ausgestellt"
  },
  {
    "en": "(time not recorded)",
    "de": "(Zeitpunkt nicht aufgezeichnet)"
  },
  {
    "en": "Stated at issue — Bitcoin anchoring:",
    "de": "Angabe bei Ausstellung – Bitcoin-Verankerung:"
  },
  {
    "en": "Changes since {0} was issued",
    "de": "Änderungen seit Ausstellung von {0}"
  },
  {
    "en": "A newer report is available from the record’s owner.",
    "de": "Ein neuerer Bericht ist bei der datensatzverantwortlichen Person verfügbar."
  },
  {
    "en": "A newer verification package is available from the record’s owner.",
    "de": "Ein neueres Verifizierungspaket ist bei der datensatzverantwortlichen Person verfügbar."
  },
  {
    "en": "events)",
    "de": "Ereignisse)"
  },
  {
    "en": "Access activity",
    "de": "Zugriffsaktivität"
  },
  {
    "en": "None recorded",
    "de": "Keine aufgezeichnet"
  },
  {
    "en": "Captured site (domain)",
    "de": "Erfasste Website (Domain)"
  },
  {
    "en": "Capture client",
    "de": "Erfassungsclient"
  },
  {
    "en": "PROOVRA browser extension",
    "de": "PROOVRA-Browsererweiterung"
  },
  {
    "en": "PROOVRA app",
    "de": "PROOVRA-App"
  },
  {
    "en": "Capture window",
    "de": "Erfassungszeitraum"
  },
  {
    "en": "Page changed during capture",
    "de": "Seite während der Erfassung geändert"
  },
  {
    "en": "Yes",
    "de": "Ja"
  },
  {
    "en": "Limitations detected",
    "de": "Festgestellte Einschränkungen"
  },
  {
    "en": "Capture details reported by the capture client",
    "de": "Vom Erfassungsclient gemeldete Erfassungsdetails"
  },
  {
    "en": "The capture client reported this capture as not complete.",
    "de": "Der Erfassungsclient hat diese Erfassung als unvollständig gemeldet."
  },
  {
    "en": "Primary reviewer preview",
    "de": "Primäre Prüfvorschau"
  },
  {
    "en": "Supporting reviewer preview",
    "de": "Unterstützende Prüfvorschau"
  },
  {
    "en": "Download-only access",
    "de": "Zugriff nur zum Herunterladen"
  },
  {
    "en": "Metadata-only access",
    "de": "Zugriff nur auf Metadaten"
  },
  {
    "en": "Evidence content is not directly exposed here",
    "de": "Beweisinhalte werden hier nicht direkt offengelegt"
  },
  {
    "en": "Listen to the preserved audio item through controlled verification access. Original evidence remains separately preserved with the recorded integrity state.",
    "de": "Hören Sie das gesicherte Audioelement über den kontrollierten Verifizierungszugriff an. Das ursprüngliche Beweismittel bleibt mit dem aufgezeichneten Integritätsstatus gesondert gesichert."
  },
  {
    "en": "{0} first page",
    "de": "{0}, erste Seite"
  },
  {
    "en": "Text-based evidence is best opened in a dedicated tab so reviewers can inspect the original preserved file directly.",
    "de": "Textbasierte Beweismittel lassen sich am besten in einem eigenen Tab öffnen, damit Prüfende die gesicherte Originaldatei direkt einsehen können."
  },
  {
    "en": "Open text evidence",
    "de": "Textbeweismittel öffnen"
  },
  {
    "en": "Open preserved file",
    "de": "Gesicherte Datei öffnen"
  },
  {
    "en": "Multipart evidence package",
    "de": "Mehrteiliges Beweismittelpaket"
  },
  {
    "en": "Single evidence item",
    "de": "Einzelnes Beweismittel"
  },
  {
    "en": "Evidence Content Review",
    "de": "Prüfung der Beweisinhalte"
  },
  {
    "en": "{0} review surface",
    "de": "{0}-Prüfansicht"
  },
  {
    "en": "Evidence review surface",
    "de": "Beweismittel-Prüfansicht"
  },
  {
    "en": "Reviewer access note",
    "de": "Hinweis zum Prüfzugriff"
  },
  {
    "en": "Evidence items",
    "de": "Beweismittelelemente"
  },
  {
    "en": "Screen recording • Primary evidence",
    "de": "Bildschirmaufzeichnung • Hauptbeweismittel"
  },
  {
    "en": "Selected Evidence Item",
    "de": "Ausgewähltes Beweismittelelement"
  },
  {
    "en": "No item selected",
    "de": "Kein Element ausgewählt"
  },
  {
    "en": "Access role:",
    "de": "Zugriffsrolle:"
  },
  {
    "en": "Stored as:",
    "de": "Gespeichert als:"
  },
  {
    "en": "technical parts (digests listed under Technical parts)",
    "de": "technische Teile (Digests unter „Technische Teile“ aufgeführt)"
  },
  {
    "en": "SHA-256:",
    "de": "SHA-256:"
  },
  {
    "en": "Open preserved evidence",
    "de": "Gesichertes Beweismittel öffnen"
  },
  {
    "en": "Download evidence",
    "de": "Beweismittel herunterladen"
  },
  {
    "en": "Technical parts (",
    "de": "Technische Teile ("
  },
  {
    "en": "Stored files that make up the record. They are technical material, not separate evidence items; each keeps its own SHA-256.",
    "de": "Gespeicherte Dateien, aus denen der Datensatz besteht. Es handelt sich um technisches Material und nicht um eigenständige Beweismittelelemente. Jeder Teil behält seinen eigenen SHA-256-Wert."
  },
  {
    "en": "— stored part",
    "de": "— gespeicherter Teil"
  },
  {
    "en": "The package file PROOVRA issued has SHA-256 {0}.",
    "de": "Die von PROOVRA ausgestellte Paketdatei hat den SHA-256-Wert {0}."
  },
  {
    "en": "{0} It is sealed: every file, including the report, is bound by one signature, made by the key whose fingerprint is {1} — compare it with signingKeyFingerprint in the package's package-seal.sig.",
    "de": "{0} Sie ist versiegelt: Jede Datei einschließlich des Berichts ist durch eine einzige Signatur gebunden. Diese wurde mit dem Schlüssel mit dem Fingerabdruck {1} erstellt – vergleichen Sie ihn mit signingKeyFingerprint in der Datei package-seal.sig des Pakets."
  },
  {
    "en": "Verification matrix",
    "de": "Verifizierungsmatrix"
  },
  {
    "en": "Record permanently deleted",
    "de": "Datensatz endgültig gelöscht"
  },
  {
    "en": "This record was permanently deleted after its retention ended. This page remains as a minimal record that it existed; the evidence and its artifacts are no longer held, so they cannot be verified here.",
    "de": "Dieser Datensatz wurde nach Ablauf seiner Aufbewahrungsfrist endgültig gelöscht. Diese Seite bleibt als minimaler Existenznachweis erhalten. Beweismittel und Artefakte werden nicht mehr vorgehalten und können hier daher nicht verifiziert werden."
  },
  {
    "en": "Verification page withdrawn",
    "de": "Verifizierungsseite zurückgezogen"
  },
  {
    "en": "This verification page was withdrawn following a legal, privacy or security action. Its reference is preserved and will never point to another record.",
    "de": "Diese Verifizierungsseite wurde aufgrund einer rechtlichen, datenschutzbezogenen oder sicherheitsbezogenen Maßnahme zurückgezogen. Ihre Referenz bleibt erhalten und wird niemals auf einen anderen Datensatz verweisen."
  },
  {
    "en": "Temporarily unavailable",
    "de": "Vorübergehend nicht verfügbar"
  },
  {
    "en": "This verification page is temporarily unavailable. Try again later.",
    "de": "Diese Verifizierungsseite ist vorübergehend nicht verfügbar. Versuchen Sie es später erneut."
  },
  {
    "en": "Record retained",
    "de": "Datensatz aufbewahrt"
  },
  {
    "en": "The record's owner has removed it from active use. It remains preserved under its retention protection and is no longer shown as an active record.",
    "de": "Die datensatzverantwortliche Person hat ihn aus der aktiven Nutzung genommen. Er bleibt durch seinen Aufbewahrungsschutz gesichert und wird nicht mehr als aktiver Datensatz angezeigt."
  },
  {
    "en": "Record not sealed",
    "de": "Datensatz nicht versiegelt"
  },
  {
    "en": "This record has no recorded seal (content digest and signature), so there is nothing PROOVRA can verify on this page yet.",
    "de": "Für diesen Datensatz ist kein Siegel (Inhalts-Digest und Signatur) aufgezeichnet. PROOVRA kann auf dieser Seite daher noch nichts verifizieren."
  },
  {
    "en": "This link format has been retired",
    "de": "Dieses Linkformat wird nicht mehr verwendet"
  },
  {
    "en": "Verification reference",
    "de": "Verifizierungsreferenz"
  },
  {
    "en": "Latest report issued:",
    "de": "Neuester Bericht ausgestellt:"
  },
  {
    "en": "Record signing key:",
    "de": "Signaturschlüssel des Datensatzes:"
  },
  {
    "en": "(version",
    "de": "(Version"
  },
  {
    "en": "Signing key fingerprint (SHA-256):",
    "de": "Signaturschlüssel-Fingerabdruck (SHA-256):"
  },
  {
    "en": "Storage protection:",
    "de": "Speicherschutz:"
  },
  {
    "en": "Object Lock retention",
    "de": "Object-Lock-Aufbewahrung"
  },
  {
    "en": "until {0}",
    "de": "bis {0}"
  },
  {
    "en": "This verification link stops working on {0}.",
    "de": "Dieser Verifizierungslink funktioniert bis {0}."
  },
  {
    "en": "PROOVRA's signed fingerprint matches the digest recorded at finalization, the signature over it is valid, and the recorded custody chain is intact. These checks are made over PROOVRA's records; the stored original is not re-read on this page — see the stored file recheck below, and compare the SHA-256 with your own copy.",
    "de": "Der signierte PROOVRA-Fingerabdruck stimmt mit dem bei der Finalisierung aufgezeichneten Digest überein. Die Signatur darüber ist gültig und die aufgezeichnete Beweismittelkette ist intakt. Diese Prüfungen betreffen PROOVRA-Aufzeichnungen. Das gespeicherte Original wird auf dieser Seite nicht erneut gelesen – beachten Sie die erneute Dateiprüfung unten und vergleichen Sie den SHA-256-Wert mit Ihrer eigenen Kopie."
  },
  {
    "en": "The stored original does not match the digest in the signed fingerprint, or it is no longer available at its recorded version. Do not rely on this record until it has been investigated.",
    "de": "Das gespeicherte Original stimmt nicht mit dem Digest im signierten Fingerabdruck überein oder ist in der aufgezeichneten Version nicht mehr verfügbar. Verlassen Sie sich bis zur Untersuchung nicht auf diesen Datensatz."
  },
  {
    "en": "At least one integrity check did not pass.",
    "de": "Mindestens eine Integritätsprüfung war nicht erfolgreich."
  },
  {
    "en": "The integrity checks could not all be performed.",
    "de": "Nicht alle Integritätsprüfungen konnten durchgeführt werden."
  },
  {
    "en": "A trusted timestamp was issued ({0}). PROOVRA validated the authority's signature and certificate chain when it was issued, and the token certifies the recorded digest. {1}",
    "de": "Ein vertrauenswürdiger Zeitstempel wurde ausgestellt ({0}). PROOVRA validierte bei der Ausstellung die Signatur und Zertifikatskette der Stelle. Das Token bestätigt den aufgezeichneten Digest. {1}"
  },
  {
    "en": "A timestamp token was obtained, but it could not be validated because no timestamp trust anchor was available. It is not presented as a trusted timestamp.",
    "de": "Ein Zeitstempeltoken wurde bezogen, konnte jedoch mangels Zeitstempel-Vertrauensanker nicht validiert werden. Es wird nicht als vertrauenswürdiger Zeitstempel dargestellt."
  },
  {
    "en": "A timestamp token was recorded ({0}) before PROOVRA validated timestamp tokens, and it has not been validated since. It is not presented as a trusted timestamp.",
    "de": "Ein Zeitstempeltoken wurde aufgezeichnet ({0}), bevor PROOVRA Zeitstempeltoken validierte, und seitdem nicht validiert. Es wird nicht als vertrauenswürdiger Zeitstempel dargestellt."
  },
  {
    "en": "A timestamp token was issued ({0}). Its imprint was not stored with this record, so it could not be compared here — this is not a mismatch. The authority's signature on the token is not validated by this page.",
    "de": "Ein Zeitstempeltoken wurde ausgestellt ({0}). Sein Hash-Abdruck wurde nicht mit diesem Datensatz gespeichert und konnte hier deshalb nicht verglichen werden – dies ist keine Abweichung. Diese Seite validiert die Signatur der ausstellenden Stelle auf dem Token nicht."
  },
  {
    "en": "A timestamp token was issued ({0}) and its imprint matches the recorded digest. The authority's signature on the token is not validated by this page.",
    "de": "Ein Zeitstempeltoken wurde ausgestellt ({0}) und sein Hash-Abdruck stimmt mit dem aufgezeichneten Digest überein. Diese Seite validiert die Signatur der ausstellenden Stelle auf dem Token nicht."
  },
  {
    "en": "The timestamp has not been completed yet.",
    "de": "Der Zeitstempel ist noch nicht abgeschlossen."
  },
  {
    "en": "(minimum {0})",
    "de": "(mindestens {0})"
  },
  {
    "en": "Evidence verification",
    "de": "Beweismittelverifizierung"
  },
  {
    "en": "This page shows what the verification checks establish about the original evidence. It does not show the evidence itself or any document about it.",
    "de": "Diese Seite zeigt, was die Verifizierungsprüfungen über das ursprüngliche Beweismittel feststellen. Sie zeigt weder das Beweismittel selbst noch ein Dokument darüber."
  },
  {
    "en": "Original evidence",
    "de": "Ursprüngliches Beweismittel"
  },
  {
    "en": "Server received at (PROOVRA server clock):",
    "de": "Vom Server empfangen am (PROOVRA-Serveruhr):"
  },
  {
    "en": "Device-declared capture time (reported by the capture client, not proven):",
    "de": "Vom Gerät angegebene Erfassungszeit (vom Erfassungsclient gemeldet, nicht bewiesen):"
  },
  {
    "en": "Capture time not available",
    "de": "Erfassungszeit nicht verfügbar"
  },
  {
    "en": "Finalized and signed (server):",
    "de": "Finalisiert und signiert (Server):"
  },
  {
    "en": "Signed fingerprint hash:",
    "de": "Hash des signierten Fingerabdrucks:"
  },
  {
    "en": "Issued materials",
    "de": "Ausgestellte Materialien"
  },
  {
    "en": "Issued",
    "de": "Ausgestellt"
  },
  {
    "en": "Version {0} issued {1}{2}",
    "de": "Version {0}, ausgestellt {1}{2}"
  },
  {
    "en": "; its SHA-256 is {0}, so a copy can be checked.",
    "de": "; der SHA-256-Wert ist {0}, sodass eine Kopie geprüft werden kann."
  },
  {
    "en": "Certifies report version {0}; assembled {1}.{2}{3}",
    "de": "Bestätigt Berichtsversion {0}; zusammengestellt {1}.{2}{3}"
  },
  {
    "en": "PROOVRA did not check this seal against a registered PROOVRA key; check it with the package's README.",
    "de": "PROOVRA hat dieses Siegel nicht gegen einen registrierten PROOVRA-Schlüssel geprüft. Prüfen Sie es anhand der README-Datei des Pakets."
  },
  {
    "en": "The latest report has no verification package yet.",
    "de": "Für den neuesten Bericht gibt es noch kein Verifizierungspaket."
  },
  {
    "en": "“Issued” means the document exists and its digest is recorded. This page does not check or show its contents; those are available only to people the evidence owner authorizes.",
    "de": "„Ausgestellt“ bedeutet, dass das Dokument existiert und sein Digest aufgezeichnet ist. Diese Seite prüft oder zeigt seinen Inhalt nicht. Dieser steht nur Personen zur Verfügung, die von der beweismittelverantwortlichen Person autorisiert wurden."
  },
  {
    "en": "Checked",
    "de": "Geprüft"
  },
  {
    "en": "Legal review",
    "de": "Rechtliche Prüfung"
  },
  {
    "en": "Inspect verification context during matter assessment or external disclosure.",
    "de": "Verifizierungskontext bei der Fallbewertung oder externen Offenlegung einsehen."
  },
  {
    "en": "Compliance review",
    "de": "Compliance-Prüfung"
  },
  {
    "en": "Walk through recorded materials when audit or governance inquiries arise.",
    "de": "Aufgezeichnete Materialien bei Prüfungs- oder Governance-Anfragen durchgehen."
  },
  {
    "en": "Claims review",
    "de": "Schadensprüfung"
  },
  {
    "en": "Examine evidence in insurance, warranty, or liability assessment workflows.",
    "de": "Beweismittel bei Versicherungs-, Gewährleistungs- oder Haftungsprüfungen untersuchen."
  },
  {
    "en": "Use the read-only view during internal escalation or post-incident handling.",
    "de": "Die schreibgeschützte Ansicht bei internen Eskalationen oder der Nachbearbeitung von Vorfällen nutzen."
  },
  {
    "en": "External disclosure",
    "de": "Externe Offenlegung"
  },
  {
    "en": "Share a reviewer-facing record without granting account access.",
    "de": "Einen Datensatz für Prüfende teilen, ohne Kontozugriff zu gewähren."
  },
  {
    "en": "Technical verification",
    "de": "Technische Verifizierung"
  },
  {
    "en": "Inspect hashes, signatures, and verification materials independently.",
    "de": "Hashwerte, Signaturen und Verifizierungsmaterialien unabhängig prüfen."
  },
  {
    "en": "For reviewers and organizations",
    "de": "Für Prüfende und Organisationen"
  },
  {
    "en": "This file is empty, so it cannot be a verification package. Nothing was sent.",
    "de": "Diese Datei ist leer und kann daher kein Verifizierungspaket sein. Es wurde nichts gesendet."
  },
  {
    "en": "This file is not a ZIP archive, so it cannot be a PROOVRA verification package. Nothing was sent.",
    "de": "Diese Datei ist kein ZIP-Archiv und kann daher kein PROOVRA-Verifizierungspaket sein. Es wurde nichts gesendet."
  },
  {
    "en": "This file could not be read in this browser, so nothing was checked or sent. Choose the package ZIP again, or try another browser.",
    "de": "Diese Datei konnte in diesem Browser nicht gelesen werden. Es wurde nichts geprüft oder gesendet. Wählen Sie das Paket-ZIP erneut aus oder verwenden Sie einen anderen Browser."
  },
  {
    "en": "The package record could not be loaded.",
    "de": "Der Paketdatensatz konnte nicht geladen werden."
  },
  {
    "en": "Check a package by file",
    "de": "Paket anhand einer Datei prüfen"
  },
  {
    "en": "Hold a PROOVRA verification package ZIP with no package ID to type, such as an older package? Choose it here. It is hashed in this browser; only its SHA-256 is sent to PROOVRA, never the file.",
    "de": "Sie haben ein PROOVRA-Verifizierungspaket als ZIP, aber keine Paket-ID zum Eingeben, etwa bei einem älteren Paket? Wählen Sie es hier aus. Sein Hash wird in diesem Browser berechnet. Nur der SHA-256-Wert wird an PROOVRA gesendet, niemals die Datei."
  },
  {
    "en": "Package ZIP",
    "de": "Paket-ZIP"
  },
  {
    "en": "Computing SHA-256…",
    "de": "SHA-256 wird berechnet …"
  },
  {
    "en": "Looking up this SHA-256…",
    "de": "Dieser SHA-256-Wert wird gesucht …"
  },
  {
    "en": "This file is larger than any PROOVRA verification package can be, so it was not read and nothing was sent.",
    "de": "Diese Datei überschreitet die maximal mögliche Größe eines PROOVRA-Verifizierungspakets. Sie wurde nicht gelesen und es wurde nichts gesendet."
  },
  {
    "en": "No PROOVRA package record matches this file.",
    "de": "Kein PROOVRA-Paketdatensatz entspricht dieser Datei."
  },
  {
    "en": "The file may have been changed after it was issued, or it is not a package PROOVRA issued. SHA-256",
    "de": "Die Datei wurde möglicherweise nach der Ausstellung geändert oder ist kein von PROOVRA ausgestelltes Paket. SHA-256"
  },
  {
    "en": "Registered PROOVRA package",
    "de": "Registriertes PROOVRA-Paket"
  },
  {
    "en": "is byte-for-byte a verification package PROOVRA issued: package ID",
    "de": "ist bytegenau ein von PROOVRA ausgestelltes Verifizierungspaket: Paket-ID"
  },
  {
    "en": ", issued",
    "de": ", ausgestellt"
  },
  {
    "en": "at a time that was not recorded",
    "de": "zu einem nicht aufgezeichneten Zeitpunkt"
  },
  {
    "en": "Open the package record",
    "de": "Paketdatensatz öffnen"
  },
  {
    "en": "Review whether the inspected record matches the recorded fingerprint and integrity materials.",
    "de": "Prüfen, ob der untersuchte Datensatz zum aufgezeichneten Fingerabdruck und den Integritätsmaterialien passt."
  },
  {
    "en": "Custody context",
    "de": "Kontext der Beweismittelkette"
  },
  {
    "en": "Inspect custody events, access activity, review activity, and handling context where available.",
    "de": "Verwahrungsereignisse, Zugriffs- und Prüfaktivitäten sowie den Umgang mit dem Material einsehen, soweit verfügbar."
  },
  {
    "en": "Timing context",
    "de": "Zeitlicher Kontext"
  },
  {
    "en": "Review timestamp, OpenTimestamps, or anchoring context where enabled and recorded.",
    "de": "Zeitstempel-, OpenTimestamps- oder Verankerungskontext prüfen, soweit aktiviert und aufgezeichnet."
  },
  {
    "en": "Review materials",
    "de": "Prüfmaterialien"
  },
  {
    "en": "Open reviewer-facing reports, verification summaries, and supporting materials where shared.",
    "de": "Berichte, Verifizierungszusammenfassungen und unterstützende Materialien für Prüfende öffnen, soweit freigegeben."
  },
  {
    "en": "Access boundaries",
    "de": "Zugriffsgrenzen"
  },
  {
    "en": "See only the materials made available through the public verification route.",
    "de": "Nur die über den öffentlichen Verifizierungszugang bereitgestellten Materialien sehen."
  },
  {
    "en": "Technical details",
    "de": "Technische Details"
  },
  {
    "en": "Inspect hashes, signatures, metadata, storage-protection indicators, and verification status where available.",
    "de": "Hashwerte, Signaturen, Metadaten, Speicherschutzindikatoren und Verifizierungsstatus einsehen, soweit verfügbar."
  },
  {
    "en": "What it opens",
    "de": "Verfügbare Ansichten"
  },
  {
    "en": "What Public Verify opens.",
    "de": "Was die öffentliche Verifizierung zugänglich macht."
  },
  {
    "en": "SHA-256 Fingerprints",
    "de": "SHA-256-Fingerabdrücke"
  },
  {
    "en": "Verification Materials May Include",
    "de": "Mögliche Verifizierungsmaterialien"
  },
  {
    "en": "Start reviewing a verification record.",
    "de": "Mit der Prüfung eines Verifizierungsdatensatzes beginnen."
  },
  {
    "en": "Review a PROOVRA verification token online.",
    "de": "Ein PROOVRA-Verifizierungstoken online prüfen."
  },
  {
    "en": "Open Verification",
    "de": "Verifizierung öffnen"
  },
  {
    "en": "Read-only verification",
    "de": "Schreibgeschützte Verifizierung"
  },
  {
    "en": "No account required",
    "de": "Kein Konto erforderlich"
  },
  {
    "en": "Reviewer-facing record",
    "de": "Datensatz für Prüfende"
  },
  {
    "en": "Public verification token",
    "de": "Öffentliches Verifizierungstoken"
  },
  {
    "en": "Inspect recorded integrity and custody context.",
    "de": "Aufgezeichnete Integrität und Beweismittelkontext einsehen."
  },
  {
    "en": "Review available reports, timestamps, signatures, and supporting materials.",
    "de": "Verfügbare Berichte, Zeitstempel, Signaturen und unterstützende Materialien prüfen."
  },
  {
    "en": "Public Verify",
    "de": "Öffentliche Verifizierung"
  },
  {
    "en": "Review digital evidence through a verification-first record.",
    "de": "Digitale Beweismittel anhand eines verifizierungsorientierten Datensatzes prüfen."
  },
  {
    "en": "No account required.",
    "de": "Kein Konto erforderlich."
  },
  {
    "en": "Open a PROOVRA verification token or public verification ID to inspect recorded integrity state, custody context, timing context, access activity, and supporting verification materials where available.",
    "de": "Öffnen Sie ein PROOVRA-Verifizierungstoken oder eine öffentliche Verifizierungs-ID, um den aufgezeichneten Integritätsstatus, die Beweismittelkette, den zeitlichen Kontext, die Zugriffsaktivität und verfügbare unterstützende Verifizierungsmaterialien einzusehen."
  },
  {
    "en": "Open verification",
    "de": "Verifizierung öffnen"
  },
  {
    "en": "Boundary notice.",
    "de": "Hinweis zu den Grenzen."
  },
  {
    "en": "PROOVRA verifies recorded technical and workflow materials. It does not determine factual truth, authorship, identity, legal admissibility, or evidentiary weight.",
    "de": "PROOVRA verifiziert aufgezeichnete technische Materialien und Ablaufdaten. Es entscheidet nicht über Tatsachenwahrheit, Urheberschaft, Identität, rechtliche Zulässigkeit oder Beweiswert."
  },
  {
    "en": "Enter verification token",
    "de": "Verifizierungstoken eingeben"
  },
  {
    "en": "Paste the token from a PROOVRA report or shared verification record.",
    "de": "Fügen Sie das Token aus einem PROOVRA-Bericht oder einem freigegebenen Verifizierungsdatensatz ein."
  },
  {
    "en": "Verification token or public verification ID",
    "de": "Verifizierungstoken oder öffentliche Verifizierungs-ID"
  },
  {
    "en": "Paste token here",
    "de": "Token hier einfügen"
  },
  {
    "en": "Enter a verification token to continue.",
    "de": "Geben Sie ein Verifizierungstoken ein, um fortzufahren."
  },
  {
    "en": "Paste a PROOVRA verification link or reference (pvr_…).",
    "de": "Fügen Sie einen PROOVRA-Verifizierungslink oder eine Referenz (pvr_…) ein."
  },
  {
    "en": "This opens a read-only verification view. It does not modify the evidence record.",
    "de": "Dies öffnet eine schreibgeschützte Verifizierungsansicht. Der Beweisdatensatz wird nicht geändert."
  },
  {
    "en": "Factual truth",
    "de": "Tatsachenwahrheit"
  },
  {
    "en": "Authorship",
    "de": "Urheberschaft"
  },
  {
    "en": "Intent",
    "de": "Absicht"
  },
  {
    "en": "Legal admissibility",
    "de": "Rechtliche Zulässigkeit"
  },
  {
    "en": "Evidentiary weight",
    "de": "Beweiswert"
  },
  {
    "en": "Court acceptance",
    "de": "Gerichtliche Anerkennung"
  },
  {
    "en": "Whether a real-world event happened",
    "de": "Ob ein tatsächliches Ereignis stattgefunden hat"
  },
  {
    "en": "What PROOVRA does not decide",
    "de": "Was PROOVRA nicht entscheidet"
  },
  {
    "en": "Public verification exposes context.",
    "de": "Die öffentliche Verifizierung macht Kontext zugänglich."
  },
  {
    "en": "It does not decide outcomes.",
    "de": "Sie entscheidet nicht über Ergebnisse."
  },
  {
    "en": "Not issued",
    "de": "Nicht ausgestellt"
  },
  {
    "en": "Not checked",
    "de": "Nicht geprüft"
  },
  {
    "en": "Bound to PROOVRA",
    "de": "An PROOVRA gebunden"
  },
  {
    "en": "Key revoked",
    "de": "Schlüssel widerrufen"
  },
  {
    "en": "Key not registered",
    "de": "Schlüssel nicht registriert"
  },
  {
    "en": "Key mismatch",
    "de": "Schlüssel stimmt nicht überein"
  },
  {
    "en": "Not sealed",
    "de": "Nicht versiegelt"
  },
  {
    "en": "This file could not be read in this browser, so nothing was compared. Choose the package ZIP again, or try another browser.",
    "de": "Diese Datei konnte in diesem Browser nicht gelesen werden. Es wurde nichts verglichen. Wählen Sie das Paket-ZIP erneut aus oder verwenden Sie einen anderen Browser."
  },
  {
    "en": "Check a verification package with PROOVRA",
    "de": "Ein Verifizierungspaket mit PROOVRA prüfen"
  },
  {
    "en": "Loading the package record…",
    "de": "Paketdatensatz wird geladen …"
  },
  {
    "en": "No PROOVRA package record matches this package ID. Check the ID in the package's README.",
    "de": "Kein PROOVRA-Paketdatensatz entspricht dieser Paket-ID. Prüfen Sie die ID in der README-Datei des Pakets."
  },
  {
    "en": "Package ID",
    "de": "Paket-ID"
  },
  {
    "en": ", certifying",
    "de": ", zur Bestätigung von"
  },
  {
    "en": "report version {0}",
    "de": "Berichtsversion {0}"
  },
  {
    "en": "a report whose version was not recorded",
    "de": "einem Bericht, dessen Version nicht aufgezeichnet wurde"
  },
  {
    "en": "This package was issued before package IDs were sealed inside packages.",
    "de": "Dieses Paket wurde ausgestellt, bevor Paket-IDs innerhalb der Pakete versiegelt wurden."
  },
  {
    "en": "· key",
    "de": "· Schlüssel"
  },
  {
    "en": "version",
    "de": "Version"
  },
  {
    "en": "· fingerprint",
    "de": "· Fingerabdruck"
  },
  {
    "en": "· valid from",
    "de": "· gültig ab"
  },
  {
    "en": "· rotated to version {0}",
    "de": "· rotiert auf Version {0}"
  },
  {
    "en": "· revoked {0}",
    "de": "· widerrufen {0}"
  },
  {
    "en": "The package records a seal key with fingerprint",
    "de": "Das Paket enthält einen Siegelschlüssel mit dem Fingerabdruck"
  },
  {
    "en": "Check your copy",
    "de": "Ihre Kopie prüfen"
  },
  {
    "en": "Choose the package ZIP you hold. It is hashed in this browser and is not uploaded.",
    "de": "Wählen Sie Ihr Paket-ZIP aus. Sein Hash wird in diesem Browser berechnet; die Datei wird nicht hochgeladen."
  },
  {
    "en": "Matches",
    "de": "Stimmt überein"
  },
  {
    "en": "Does not match",
    "de": "Stimmt nicht überein"
  },
  {
    "en": "Your copy is byte-for-byte the package PROOVRA issued. Check its seal with the commands in its README.",
    "de": "Ihre Kopie entspricht bytegenau dem von PROOVRA ausgestellten Paket. Prüfen Sie das Siegel mit den Befehlen in seiner README-Datei."
  },
  {
    "en": "Your copy is not the package PROOVRA issued under this ID.",
    "de": "Ihre Kopie entspricht nicht dem unter dieser ID von PROOVRA ausgestellten Paket."
  },
  {
    "en": "PROOVRA recorded no digest to compare with.",
    "de": "PROOVRA hat keinen Digest für einen Vergleich aufgezeichnet."
  },
  {
    "en": "Related packages",
    "de": "Zugehörige Pakete"
  },
  {
    "en": "No other package was issued with this one.",
    "de": "Mit diesem Paket wurde kein weiteres ausgestellt."
  },
  {
    "en": "Report v{0}",
    "de": "Bericht V{0}"
  },
  {
    "en": "Earlier package",
    "de": "Früheres Paket"
  },
  {
    "en": "Later package",
    "de": "Späteres Paket"
  },
  {
    "en": "Current",
    "de": "Aktuell"
  },
  {
    "en": ". A later package does not alter this one; check its seal with the commands in its README.",
    "de": ". Ein späteres Paket ändert dieses Paket nicht. Prüfen Sie das Siegel mit den Befehlen in seiner README-Datei."
  },
  {
    "en": "Not provided",
    "de": "Nicht bereitgestellt"
  },
  {
    "en": "Waived",
    "de": "Erlassen"
  },
  {
    "en": "Reviewer rejected — please re-upload",
    "de": "Von prüfender Person abgelehnt – bitte erneut hochladen"
  },
  {
    "en": "(up to {0})",
    "de": "(bis zu {0})"
  },
  {
    "en": "This intake accepts free-form uploads. Use the file picker below to add evidence — the workspace will review whatever you provide.",
    "de": "Diese Anfrage akzeptiert frei zusammengestellte Uploads. Fügen Sie unten über die Dateiauswahl Beweismittel hinzu. Im Arbeitsbereich wird geprüft, was Sie bereitstellen."
  },
  {
    "en": "Location capture required",
    "de": "Standorterfassung erforderlich"
  },
  {
    "en": "Capture fresh — do not reuse old files",
    "de": "Neu erfassen – keine alten Dateien wiederverwenden"
  },
  {
    "en": "— reviewer rejected the previous file. Please upload a replacement.",
    "de": "— die prüfende Person hat die vorherige Datei abgelehnt. Laden Sie einen Ersatz hoch."
  },
  {
    "en": "— not yet provided.",
    "de": "— noch nicht bereitgestellt."
  },
  {
    "en": "Completion",
    "de": "Vollständigkeit"
  },
  {
    "en": "Required items remaining",
    "de": "Noch erforderliche Elemente"
  },
  {
    "en": "Direct Upload",
    "de": "Direkter Upload"
  },
  {
    "en": "PROOVRA Web Application",
    "de": "PROOVRA-Webanwendung"
  },
  {
    "en": "Public Secure Link",
    "de": "Öffentlicher sicherer Link"
  },
  {
    "en": "Secure Intake Link",
    "de": "Sicherer Einreichungslink"
  },
  {
    "en": "Evidence Acquisition",
    "de": "Beweismittelübernahme"
  },
  {
    "en": "Accepted",
    "de": "Akzeptiert"
  },
  {
    "en": "Capture device",
    "de": "Erfassungsgerät"
  },
  {
    "en": "A device signature was supplied but did not verify.",
    "de": "Eine Gerätesignatur wurde bereitgestellt, konnte aber nicht verifiziert werden."
  },
  {
    "en": "A device signature was supplied in an invalid form.",
    "de": "Eine Gerätesignatur wurde in ungültiger Form bereitgestellt."
  },
  {
    "en": "A device signature was supplied by an unregistered device.",
    "de": "Eine Gerätesignatur stammt von einem nicht registrierten Gerät."
  },
  {
    "en": "A device signature used an unsupported algorithm.",
    "de": "Eine Gerätesignatur verwendet einen nicht unterstützten Algorithmus."
  },
  {
    "en": "How this record was acquired",
    "de": "Wie dieser Datensatz übernommen wurde"
  },
  {
    "en": "Recorded later from this record's secure intake session, not at the moment it was created.",
    "de": "Nachträglich aus der sicheren Einreichungssitzung dieses Datensatzes aufgezeichnet, nicht zum Zeitpunkt seiner Erstellung."
  },
  {
    "en": "Submitted in a server-issued capture session",
    "de": "In einer vom Server ausgestellten Erfassungssitzung eingereicht"
  },
  {
    "en": "opened {0}",
    "de": "geöffnet {0}"
  },
  {
    "en": "and completed {0}",
    "de": "und abgeschlossen {0}"
  },
  {
    "en": "{0} file digest{1} declared by the app matched what PROOVRA received.",
    "de": "Von der App angegebene Datei-Digests, die mit den von PROOVRA empfangenen Daten übereinstimmten: {0}."
  },
  {
    "en": "A device signature was supplied.",
    "de": "Eine Gerätesignatur wurde bereitgestellt."
  },
  {
    "en": "The platform's device attestation was verified by PROOVRA.",
    "de": "Die Geräteattestierung der Plattform wurde von PROOVRA verifiziert."
  },
  {
    "en": "Device integrity was not independently verified.",
    "de": "Die Geräteintegrität wurde nicht unabhängig verifiziert."
  },
  {
    "en": "PROOVRA established integrity on its server at",
    "de": "PROOVRA stellte die Integrität auf seinem Server fest am"
  },
  {
    "en": "original file",
    "de": "Originaldatei"
  },
  {
    "en": "· {0} capture record{1}",
    "de": "· Erfassungsdatensätze: {0}"
  },
  {
    "en": "· {0} derived review item{1} (generated by PROOVRA, not originals)",
    "de": "· Abgeleitete Prüfelemente: {0} (von PROOVRA erstellt, keine Originale)"
  },
  {
    "en": "The original file is never changed. A redacted copy is produced alongside it.",
    "de": "Die Originaldatei wird niemals geändert. Eine geschwärzte Kopie wird daneben erstellt."
  },
  {
    "en": "A redacted copy is a separate file. It is not the original record.",
    "de": "Eine geschwärzte Kopie ist eine eigenständige Datei und nicht der ursprüngliche Datensatz."
  },
  {
    "en": "Redactions are approved by a person. PROOVRA records that decision; it does not make it.",
    "de": "Schwärzungen werden von einer Person genehmigt. PROOVRA zeichnet diese Entscheidung auf und trifft sie nicht selbst."
  },
  {
    "en": "Redacted copy published",
    "de": "Geschwärzte Kopie veröffentlicht"
  },
  {
    "en": "Version {0}",
    "de": "Version {0}"
  },
  {
    "en": "Published on",
    "de": "Veröffentlicht am"
  },
  {
    "en": "Approvals recorded",
    "de": "Aufgezeichnete Genehmigungen"
  },
  {
    "en": "Video frames reviewed",
    "de": "Geprüfte Videobilder"
  },
  {
    "en": "Redaction",
    "de": "Schwärzung"
  },
  {
    "en": "Document_Contract.pdf",
    "de": "Document_Contract.pdf"
  },
  {
    "en": "May 17, 2026 09:14:22 UTC",
    "de": "May 17, 2026 09:14:22 UTC"
  },
  {
    "en": "May 18, 2026 14:36:45 UTC",
    "de": "May 18, 2026 14:36:45 UTC"
  },
  {
    "en": "Withheld by the record's disclosure policy",
    "de": "Durch die Offenlegungsrichtlinie des Datensatzes zurückgehalten"
  },
  {
    "en": "May 17, 2026 09:15:22 UTC",
    "de": "May 17, 2026 09:15:22 UTC"
  },
  {
    "en": "May 18, 2026 13:21 UTC",
    "de": "May 18, 2026 13:21 UTC"
  },
  {
    "en": "Signatures",
    "de": "Signaturen"
  },
  {
    "en": "Timestamps",
    "de": "Zeitstempel"
  },
  {
    "en": "OpenTimestamp",
    "de": "OpenTimestamp"
  },
  {
    "en": "File Name",
    "de": "Dateiname"
  },
  {
    "en": "File Size",
    "de": "Dateigröße"
  },
  {
    "en": "Verification ID",
    "de": "Verifizierungs-ID"
  },
  {
    "en": "Verified On",
    "de": "Verifiziert am"
  },
  {
    "en": "Integrity State",
    "de": "Integritätsstatus"
  },
  {
    "en": "TSA Timestamp",
    "de": "TSA-Zeitstempel"
  },
  {
    "en": "Storage Protection",
    "de": "Speicherschutz"
  },
  {
    "en": "Key Signals",
    "de": "Zentrale Signale"
  },
  {
    "en": "Quick actions — demo only, not interactive",
    "de": "Schnellaktionen – nur Demo, nicht interaktiv"
  },
  {
    "en": "Quick Actions",
    "de": "Schnellaktionen"
  },
  {
    "en": "Download sample report",
    "de": "Beispielbericht herunterladen"
  },
  {
    "en": "Download evidence package",
    "de": "Beweismittelpaket herunterladen"
  },
  {
    "en": "Copy verification link",
    "de": "Verifizierungslink kopieren"
  },
  {
    "en": "Share with reviewer",
    "de": "Mit prüfender Person teilen"
  },
  {
    "en": "Recorded Integrity State",
    "de": "Aufgezeichneter Integritätsstatus"
  },
  {
    "en": "Cryptographic fingerprint captured at evidence intake. Compared on each verification request.",
    "de": "Beim Beweismitteleingang erfasster kryptografischer Fingerabdruck. Wird bei jeder Verifizierungsanfrage verglichen."
  },
  {
    "en": "Algorithm",
    "de": "Algorithmus"
  },
  {
    "en": "Digest",
    "de": "Digest"
  },
  {
    "en": "Captured At",
    "de": "Erfasst am"
  },
  {
    "en": "Last Check",
    "de": "Letzte Prüfung"
  },
  {
    "en": "Digital Signature Review",
    "de": "Prüfung der digitalen Signatur"
  },
  {
    "en": "Signature materials, signer identity, and trust chain associated with the record.",
    "de": "Signaturmaterialien, Unterzeichneridentität und zugehörige Vertrauenskette des Datensatzes."
  },
  {
    "en": "Certificate Authority",
    "de": "Zertifizierungsstelle"
  },
  {
    "en": "Chain Status",
    "de": "Kettenstatus"
  },
  {
    "en": "TSA · trusted-time-1.example",
    "de": "TSA · trusted-time-1.example"
  },
  {
    "en": "TSA · trusted-time-2.example",
    "de": "TSA · trusted-time-2.example"
  },
  {
    "en": "May 17, 2026 09:15:24 UTC",
    "de": "May 17, 2026 09:15:24 UTC"
  },
  {
    "en": "Internal sealing record",
    "de": "Interne Versiegelungsaufzeichnung"
  },
  {
    "en": "May 17, 2026 09:15:28 UTC",
    "de": "May 17, 2026 09:15:28 UTC"
  },
  {
    "en": "TSA Timestamp Evidence",
    "de": "TSA-Zeitstempelnachweis"
  },
  {
    "en": "Timestamps issued by trusted RFC 3161 time authorities and matched at verification time.",
    "de": "Von vertrauenswürdigen RFC-3161-Zeitstempelstellen ausgestellte Zeitstempel, die zum Verifizierungszeitpunkt abgeglichen wurden."
  },
  {
    "en": "Time",
    "de": "Zeit"
  },
  {
    "en": "OpenTimestamps Anchoring",
    "de": "OpenTimestamps-Verankerung"
  },
  {
    "en": "Calendars",
    "de": "Kalender"
  },
  {
    "en": "Confirmed Block Height",
    "de": "Bestätigte Blockhöhe"
  },
  {
    "en": "Network",
    "de": "Netzwerk"
  },
  {
    "en": "Result",
    "de": "Ergebnis"
  },
  {
    "en": "May 17, 09:14 UTC",
    "de": "May 17, 09:14 UTC"
  },
  {
    "en": "Hash Generated",
    "de": "Hash erzeugt"
  },
  {
    "en": "May 17, 09:15 UTC",
    "de": "May 17, 09:15 UTC"
  },
  {
    "en": "TSA Recorded",
    "de": "TSA aufgezeichnet"
  },
  {
    "en": "Signature Applied",
    "de": "Signatur angewendet"
  },
  {
    "en": "May 17, 09:16 UTC",
    "de": "May 17, 09:16 UTC"
  },
  {
    "en": "Sealed",
    "de": "Versiegelt"
  },
  {
    "en": "May 18, 14:36 UTC",
    "de": "May 18, 14:36 UTC"
  },
  {
    "en": "Custody Trail (sample of",
    "de": "Beweismittelkette (Auszug aus"
  },
  {
    "en": "Event",
    "de": "Ereignis"
  },
  {
    "en": "Actor",
    "de": "Akteur"
  },
  {
    "en": "Access activity is recorded separately from forensic custody events and shown here only in aggregate.",
    "de": "Zugriffsaktivitäten werden getrennt von forensischen Verwahrungsereignissen aufgezeichnet und hier nur zusammengefasst angezeigt."
  },
  {
    "en": "Access events",
    "de": "Zugriffsereignisse"
  },
  {
    "en": "Latest access",
    "de": "Letzter Zugriff"
  },
  {
    "en": "Who opened the page is withheld by the record's disclosure policy.",
    "de": "Wer die Seite geöffnet hat, wird durch die Offenlegungsrichtlinie des Datensatzes zurückgehalten."
  },
  {
    "en": "Original file",
    "de": "Originaldatei"
  },
  {
    "en": "Disclosure package",
    "de": "Offenlegungspaket"
  },
  {
    "en": "Signature blob",
    "de": "Signaturdaten"
  },
  {
    "en": "TSA response",
    "de": "TSA-Antwort"
  },
  {
    "en": "Supporting Materials",
    "de": "Unterstützende Materialien"
  },
  {
    "en": "Generated Reports",
    "de": "Erstellte Berichte"
  },
  {
    "en": "Reviewer-facing report outputs for",
    "de": "Berichtsausgaben für Prüfende zu"
  },
  {
    "en": "Reviewer-ready PDF summarizing integrity state, timestamps, custody, and access.",
    "de": "PDF für Prüfende mit einer Zusammenfassung von Integritätsstatus, Zeitstempeln, Beweismittelkette und Zugriffen."
  },
  {
    "en": "View PDF",
    "de": "PDF anzeigen"
  },
  {
    "en": "Disclosure ZIP containing the original file, signature blob, TSA response, and audit trail.",
    "de": "Offenlegungs-ZIP mit Originaldatei, Signaturdaten, TSA-Antwort und Prüfprotokoll."
  },
  {
    "en": "View package",
    "de": "Paket anzeigen"
  },
  {
    "en": "Sample record — not interactive",
    "de": "Beispieldatensatz – nicht interaktiv"
  },
  {
    "en": "Interactive record walkthrough",
    "de": "Interaktiver Rundgang durch einen Datensatz"
  },
  {
    "en": "Explore a verification record step by step.",
    "de": "Einen Verifizierungsdatensatz Schritt für Schritt erkunden."
  },
  {
    "en": "Demo record ·",
    "de": "Demo-Datensatz ·"
  },
  {
    "en": "Integrity Overview",
    "de": "Integritätsübersicht"
  },
  {
    "en": "File Integrity",
    "de": "Dateiintegrität"
  },
  {
    "en": "Review recorded file state, hash values, and verification results.",
    "de": "Aufgezeichneten Dateizustand, Hashwerte und Verifizierungsergebnisse prüfen."
  },
  {
    "en": "Signature Review",
    "de": "Signaturprüfung"
  },
  {
    "en": "Inspect digital signatures and validate the trust chain.",
    "de": "Digitale Signaturen einsehen und die Vertrauenskette validieren."
  },
  {
    "en": "Timestamp Validation",
    "de": "Zeitstempelvalidierung"
  },
  {
    "en": "Validate timestamps from trusted time authorities (TSA).",
    "de": "Zeitstempel vertrauenswürdiger Zeitstempelstellen (TSA) validieren."
  },
  {
    "en": "Custody Timeline",
    "de": "Zeitleiste der Beweismittelkette"
  },
  {
    "en": "Accessed",
    "de": "Zugegriffen"
  },
  {
    "en": "Reviewed",
    "de": "Geprüft"
  },
  {
    "en": "Exported",
    "de": "Exportiert"
  },
  {
    "en": "See the complete lifecycle and custody events in order.",
    "de": "Den vollständigen Lebenszyklus und die Verwahrungsereignisse in ihrer Reihenfolge einsehen."
  },
  {
    "en": "See how often the verification page was opened, and when it was last opened.",
    "de": "Sehen, wie oft die Verifizierungsseite geöffnet wurde und wann zuletzt."
  },
  {
    "en": "Original File",
    "de": "Originaldatei"
  },
  {
    "en": "Access supporting files, metadata, and verification materials.",
    "de": "Unterstützende Dateien, Metadaten und Verifizierungsmaterialien einsehen."
  },
  {
    "en": "What a reviewer sees",
    "de": "Was Prüfende sehen"
  },
  {
    "en": "Comprehensive visibility into every signal.",
    "de": "Umfassender Einblick in jedes Signal."
  },
  {
    "en": "See a verification record",
    "de": "Einen Verifizierungsdatensatz"
  },
  {
    "en": "in action.",
    "de": "in Aktion erleben."
  },
  {
    "en": "Explore a real verification record to see how PROOVRA presents integrity signals, timestamps, custody history, access activity, and supporting review materials.",
    "de": "Erkunden Sie einen echten Verifizierungsdatensatz und sehen Sie, wie PROOVRA Integritätssignale, Zeitstempel, Beweismittelkette, Zugriffsaktivität und unterstützende Prüfmaterialien darstellt."
  },
  {
    "en": "TSA & OpenTimestamp",
    "de": "TSA und OpenTimestamp"
  },
  {
    "en": "Reviewer Context",
    "de": "Prüfkontext"
  },
  {
    "en": "Report Output",
    "de": "Berichtsausgabe"
  },
  {
    "en": "This is a read-only demo. No data is modified.",
    "de": "Dies ist eine schreibgeschützte Demo. Es werden keine Daten geändert."
  },
  {
    "en": "Want a guided walkthrough?",
    "de": "Sie wünschen eine geführte Vorstellung?"
  },
  {
    "en": "Request a personalized demo and see how PROOVRA fits your review workflow.",
    "de": "Fordern Sie eine persönliche Demo an und erfahren Sie, wie PROOVRA zu Ihrem Prüfablauf passt."
  },
  {
    "en": "Evidence is captured and a secure record is created.",
    "de": "Beweismittel werden erfasst und ein sicherer Datensatz wird erstellt."
  },
  {
    "en": "A cryptographic hash represents the file.",
    "de": "Ein kryptografischer Hash repräsentiert die Datei."
  },
  {
    "en": "The record is timestamped by trusted time sources.",
    "de": "Der Datensatz erhält einen Zeitstempel von vertrauenswürdigen Zeitquellen."
  },
  {
    "en": "Digital signatures bind the record and metadata.",
    "de": "Digitale Signaturen binden Datensatz und Metadaten."
  },
  {
    "en": "Review Activity",
    "de": "Prüfaktivität"
  },
  {
    "en": "Reviewers access and interact with the record.",
    "de": "Prüfende greifen auf den Datensatz zu und arbeiten damit."
  },
  {
    "en": "Record lifecycle timeline",
    "de": "Zeitleiste des Datensatzlebenszyklus"
  },
  {
    "en": "From capture to reviewer-ready.",
    "de": "Von der Erfassung bis zur Prüfung."
  },
  {
    "en": "Verification Record",
    "de": "Verifizierungsdatensatz"
  },
  {
    "en": "Open the full reviewer-facing verification record.",
    "de": "Den vollständigen Verifizierungsdatensatz für Prüfende öffnen."
  },
  {
    "en": "Open record",
    "de": "Datensatz öffnen"
  },
  {
    "en": "View the generated PDF report.",
    "de": "Den erstellten PDF-Bericht anzeigen."
  },
  {
    "en": "View report",
    "de": "Bericht anzeigen"
  },
  {
    "en": "Download the disclosure package with all materials.",
    "de": "Das Offenlegungspaket mit allen Materialien herunterladen."
  },
  {
    "en": "Example Verification Record",
    "de": "Beispiel eines Verifizierungsdatensatzes"
  },
  {
    "en": "PDF",
    "de": "PDF"
  },
  {
    "en": "Verified on",
    "de": "Verifiziert am"
  },
  {
    "en": "View full sample verification",
    "de": "Vollständiges Verifizierungsbeispiel anzeigen"
  },
  {
    "en": "Related Outputs",
    "de": "Zugehörige Ausgaben"
  },
  {
    "en": "Recorded integrity state",
    "de": "Aufgezeichneter Integritätsstatus"
  },
  {
    "en": "Custody metadata",
    "de": "Metadaten zur Beweismittelkette"
  },
  {
    "en": "Storage-protection indicators",
    "de": "Speicherschutzindikatoren"
  },
  {
    "en": "Supporting review materials",
    "de": "Unterstützende Prüfmaterialien"
  },
  {
    "en": "What verification does — and does not — establish.",
    "de": "Was die Verifizierung feststellt – und was nicht."
  },
  {
    "en": "PROOVRA verifies:",
    "de": "PROOVRA verifiziert:"
  },
  {
    "en": "PROOVRA does not independently establish:",
    "de": "PROOVRA stellt nicht unabhängig fest:"
  },
  {
    "en": "These determinations remain subject to legal, judicial, administrative, or expert assessment.",
    "de": "Diese Feststellungen bleiben einer rechtlichen, gerichtlichen, behördlichen oder sachverständigen Beurteilung vorbehalten."
  },
  {
    "en": "Not configured on this deployment.",
    "de": "Auf dieser Bereitstellung nicht eingerichtet."
  },
  {
    "en": "This link can still accept submissions.",
    "de": "Dieser Link kann weiterhin Einreichungen entgegennehmen."
  },
  {
    "en": "Hidden from the default view. Archiving does not change public access.",
    "de": "Aus der Standardansicht ausgeblendet. Archivieren ändert den öffentlichen Zugriff nicht."
  },
  {
    "en": "Link disabled",
    "de": "Link deaktiviert"
  },
  {
    "en": "This link can no longer accept submissions.",
    "de": "Dieser Link kann keine Einreichungen mehr entgegennehmen."
  },
  {
    "en": "The expiry time passed, or every allowed submission has been used.",
    "de": "Der Ablaufzeitpunkt wurde überschritten oder alle zulässigen Einreichungen wurden genutzt."
  },
  {
    "en": "Disable this intake link?",
    "de": "Diesen Einreichungslink deaktivieren?"
  },
  {
    "en": "Anyone holding this link will be refused immediately. This cannot be undone — the link cannot be re-enabled. Submissions already received are kept.",
    "de": "Jede Person mit diesem Link wird sofort abgewiesen. Dies lässt sich nicht rückgängig machen; der Link kann nicht erneut aktiviert werden. Bereits empfangene Einreichungen bleiben erhalten."
  },
  {
    "en": "Disabling…",
    "de": "Wird deaktiviert …"
  },
  {
    "en": "Nobody has opened this link yet.",
    "de": "Dieser Link wurde noch von niemandem geöffnet."
  },
  {
    "en": "The link was opened but no upload has started.",
    "de": "Der Link wurde geöffnet, aber noch kein Upload gestartet."
  },
  {
    "en": "An upload is in progress and has not been submitted.",
    "de": "Ein Upload läuft und wurde noch nicht eingereicht."
  },
  {
    "en": "At least one contributor completed a submission.",
    "de": "Mindestens eine beitragende Person hat eine Einreichung abgeschlossen."
  },
  {
    "en": "Manual",
    "de": "Manuell"
  },
  {
    "en": "Shared manually — this link was created to copy and send yourself, so no message was dispatched.",
    "de": "Manuell geteilt – dieser Link wurde zum eigenständigen Kopieren und Versenden erstellt. Es wurde keine Nachricht versendet."
  },
  {
    "en": "Not sent",
    "de": "Nicht gesendet"
  },
  {
    "en": "No message was sent — the link is shared manually.",
    "de": "Es wurde keine Nachricht gesendet – der Link wird manuell geteilt."
  },
  {
    "en": "With provider",
    "de": "Beim Anbieter"
  },
  {
    "en": "Queued with the provider — the provider accepted the message and has not handed it off yet.",
    "de": "Beim Anbieter eingereiht – der Anbieter hat die Nachricht angenommen, aber noch nicht weitergeleitet."
  },
  {
    "en": "Sent to provider",
    "de": "An Anbieter gesendet"
  },
  {
    "en": "The provider accepted the send; delivery is not confirmed.",
    "de": "Der Anbieter hat den Versand angenommen; die Zustellung ist nicht bestätigt."
  },
  {
    "en": "The provider confirmed delivery to the recipient.",
    "de": "Der Anbieter hat die Zustellung an den Empfänger bestätigt."
  },
  {
    "en": "The provider rejected or could not deliver the message.",
    "de": "Der Anbieter hat die Nachricht abgelehnt oder konnte sie nicht zustellen."
  },
  {
    "en": "Delivery failed and another attempt is scheduled.",
    "de": "Die Zustellung ist fehlgeschlagen und ein weiterer Versuch ist geplant."
  },
  {
    "en": "Undelivered",
    "de": "Nicht zugestellt"
  },
  {
    "en": "Total links",
    "de": "Links insgesamt"
  },
  {
    "en": "Every intake link in this workspace, including archived ones.",
    "de": "Alle Einreichungslinks in diesem Arbeitsbereich einschließlich archivierter Links."
  },
  {
    "en": "Links that can still accept a submission right now.",
    "de": "Links, die jetzt noch eine Einreichung entgegennehmen können."
  },
  {
    "en": "Links where at least one contributor completed a submission.",
    "de": "Links, über die mindestens eine beitragende Person eine Einreichung abgeschlossen hat."
  },
  {
    "en": "Links a contributor opened but has not submitted through yet.",
    "de": "Links, die geöffnet wurden, über die aber noch nichts eingereicht wurde."
  },
  {
    "en": "Failed delivery",
    "de": "Zustellung fehlgeschlagen"
  },
  {
    "en": "Links whose most recent outbound message failed to deliver.",
    "de": "Links, deren neueste ausgehende Nachricht nicht zugestellt wurde."
  },
  {
    "en": "Revoked or expired",
    "de": "Widerrufen oder abgelaufen"
  },
  {
    "en": "Links that can no longer accept submissions — disabled by you, or past their expiry.",
    "de": "Links, die keine Einreichungen mehr annehmen – von Ihnen deaktiviert oder abgelaufen."
  },
  {
    "en": "WhatsApp",
    "de": "WhatsApp"
  },
  {
    "en": "One-time link",
    "de": "Einmaliger Link"
  },
  {
    "en": "One-time",
    "de": "Einmalig"
  },
  {
    "en": "Reusable link",
    "de": "Wiederverwendbarer Link"
  },
  {
    "en": "Reusable",
    "de": "Wiederverwendbar"
  },
  {
    "en": "Several people can submit through the same link. Each may add a name or email.",
    "de": "Mehrere Personen können über denselben Link einreichen. Jede Person kann einen Namen oder eine E-Mail-Adresse angeben."
  },
  {
    "en": "Anonymous link",
    "de": "Anonymer Link"
  },
  {
    "en": "One submission, and no contributor identity is requested or stored.",
    "de": "Eine Einreichung; es wird keine Identität der beitragenden Person angefragt oder gespeichert."
  },
  {
    "en": "Display-name link",
    "de": "Anzeigenamen-Link"
  },
  {
    "en": "Alias",
    "de": "Alias"
  },
  {
    "en": "One submission. The contributor chooses a display name shown with it.",
    "de": "Eine Einreichung. Die beitragende Person wählt einen dabei angezeigten Namen."
  },
  {
    "en": "WhatsApp template required or not approved.",
    "de": "Eine WhatsApp-Vorlage ist erforderlich oder nicht genehmigt."
  },
  {
    "en": "WhatsApp recipient is not opted in / sandbox not joined.",
    "de": "Der WhatsApp-Empfänger hat nicht zugestimmt oder ist der Sandbox nicht beigetreten."
  },
  {
    "en": "WhatsApp recipient blocked the sender.",
    "de": "Der WhatsApp-Empfänger hat den Absender blockiert."
  },
  {
    "en": "WhatsApp number is not a valid recipient.",
    "de": "Die WhatsApp-Nummer ist kein gültiger Empfänger."
  },
  {
    "en": "Carrier filtered the message as spam.",
    "de": "Der Mobilfunkanbieter hat die Nachricht als Spam gefiltert."
  },
  {
    "en": "Carrier reported the message as undeliverable.",
    "de": "Der Mobilfunkanbieter hat die Nachricht als unzustellbar gemeldet."
  },
  {
    "en": "code {0}",
    "de": "Code {0}"
  },
  {
    "en": "Latest activity",
    "de": "Neueste Aktivität"
  },
  {
    "en": "Newest created",
    "de": "Neueste zuerst"
  },
  {
    "en": "Expiring soonest",
    "de": "Nächster Ablauf zuerst"
  },
  {
    "en": "General evidence request",
    "de": "Allgemeine Beweismittelanfrage"
  },
  {
    "en": "Photos & videos",
    "de": "Fotos und Videos"
  },
  {
    "en": "Insurance claim evidence",
    "de": "Beweismittel zum Versicherungsfall"
  },
  {
    "en": "Damage photos, repair quotes, receipts, and supporting paperwork.",
    "de": "Schadensfotos, Reparaturangebote, Belege und ergänzende Unterlagen."
  },
  {
    "en": "Legal document collection",
    "de": "Sammlung rechtlicher Dokumente"
  },
  {
    "en": "Contracts, signed forms, sworn statements, and other case documents.",
    "de": "Verträge, unterschriebene Formulare, eidesstattliche Erklärungen und weitere Falldokumente."
  },
  {
    "en": "Property damage",
    "de": "Sachschaden"
  },
  {
    "en": "Scene overview, close-up damage shots, and any repair estimates.",
    "de": "Übersichtsaufnahmen, Schadensdetails und mögliche Reparaturkostenvoranschläge."
  },
  {
    "en": "Incident investigation",
    "de": "Vorfallsuntersuchung"
  },
  {
    "en": "Compliance / audit submission",
    "de": "Compliance- und Prüfungseinreichung"
  },
  {
    "en": "Policies, procedures, training records, and audit-trail documents.",
    "de": "Richtlinien, Verfahren, Schulungsnachweise und Prüfprotokolldokumente."
  },
  {
    "en": "Source / witness submission",
    "de": "Einreichung durch Quellen oder Zeugen"
  },
  {
    "en": "Anonymous or display-name submissions from sources or witnesses.",
    "de": "Anonyme Einreichungen oder Einreichungen mit Anzeigenamen von Quellen oder Zeugen."
  },
  {
    "en": "PROOVRA texts the secure upload link to a mobile number.",
    "de": "PROOVRA sendet den sicheren Upload-Link per SMS an eine Mobiltelefonnummer."
  },
  {
    "en": "PROOVRA sends a secure request email.",
    "de": "PROOVRA sendet eine sichere Anfrage per E-Mail."
  },
  {
    "en": "Create the link and share it yourself. Nothing is sent.",
    "de": "Link erstellen und selbst teilen. Es wird nichts gesendet."
  },
  {
    "en": "JPEG, PNG, HEIC",
    "de": "JPEG, PNG, HEIC"
  },
  {
    "en": "Videos",
    "de": "Videos"
  },
  {
    "en": "MP4, MOV",
    "de": "MP4, MOV"
  },
  {
    "en": "Voice notes, recordings",
    "de": "Sprachnachrichten, Aufzeichnungen"
  },
  {
    "en": "PDF, Office, scans",
    "de": "PDF, Office, Scans"
  },
  {
    "en": "View submissions ({0})",
    "de": "Einreichungen anzeigen ({0})"
  },
  {
    "en": "In progress ({0})",
    "de": "In Bearbeitung ({0})"
  },
  {
    "en": "None yet",
    "de": "Noch keine"
  },
  {
    "en": "{0} (claimed by the token; not validated)",
    "de": "{0} (vom Token angegeben; nicht validiert)"
  },
  {
    "en": "Your device couldn't determine its location.",
    "de": "Ihr Gerät konnte seinen Standort nicht bestimmen."
  },
  {
    "en": "This request needs your location. Use Share location above.",
    "de": "Für diese Anfrage ist Ihr Standort erforderlich. Verwenden Sie oben „Standort freigeben“."
  },
  {
    "en": "Your device took too long to find its location. Move somewhere with a clearer signal and try again — or contact the sender.",
    "de": "Ihr Gerät hat für die Standortermittlung zu lange gebraucht. Suchen Sie einen Ort mit besserem Signal und versuchen Sie es erneut oder wenden Sie sich an den Absender."
  },
  {
    "en": "Your device took too long to find its location. Try again, or continue without location.",
    "de": "Ihr Gerät hat für die Standortermittlung zu lange gebraucht. Versuchen Sie es erneut oder fahren Sie ohne Standort fort."
  },
  {
    "en": "{0} This request needs your location: try again, or contact the sender.",
    "de": "{0} Für diese Anfrage ist Ihr Standort erforderlich: Versuchen Sie es erneut oder wenden Sie sich an den Absender."
  },
  {
    "en": "{0} Try again, or continue without location.",
    "de": "{0} Versuchen Sie es erneut oder fahren Sie ohne Standort fort."
  },
  {
    "en": "Location not included. You can still submit.",
    "de": "Standort nicht einbezogen. Sie können trotzdem einreichen."
  },
  {
    "en": "Record signature",
    "de": "Datensatzsignatur"
  },
  {
    "en": "PROOVRA custody chain",
    "de": "PROOVRA-Beweismittelkette"
  },
  {
    "en": "Package signature",
    "de": "Paketsignatur"
  },
  {
    "en": "OpenTimestamps",
    "de": "OpenTimestamps"
  },
  {
    "en": "Storage protection",
    "de": "Speicherschutz"
  },
  {
    "en": "Account identity",
    "de": "Kontoidentität"
  },
  {
    "en": "Organization verification",
    "de": "Organisationsverifizierung"
  },
  {
    "en": "Capture method",
    "de": "Erfassungsmethode"
  },
  {
    "en": "Pre-PROOVRA provenance",
    "de": "Herkunft vor PROOVRA"
  },
  {
    "en": "Verification page disclosure",
    "de": "Offenlegung auf der Verifizierungsseite"
  },
  {
    "en": "This record does not by itself establish authorship, factual truth, pre-PROOVRA history or legal admissibility.",
    "de": "Dieser Datensatz allein belegt weder Urheberschaft noch Tatsachenwahrheit, Vorgeschichte vor PROOVRA oder rechtliche Zulässigkeit."
  },
  {
    "en": "Sealed — seal not checked against a published PROOVRA key.",
    "de": "Versiegelt – das Siegel wurde nicht gegen einen veröffentlichten PROOVRA-Schlüssel geprüft."
  },
  {
    "en": "RFC 3161 timestamp validated from the token retained at intake. {0}",
    "de": "RFC-3161-Zeitstempel anhand des beim Eingang aufbewahrten Tokens validiert. {0}"
  },
  {
    "en": "RFC 3161 timestamp validated. {0}",
    "de": "RFC-3161-Zeitstempel validiert. {0}"
  },
  {
    "en": "Verified — validated from the timestamp token retained at intake",
    "de": "Verifiziert – anhand des beim Eingang aufbewahrten Zeitstempeltokens validiert"
  },
  {
    "en": "Historical identity snapshot unavailable.",
    "de": "Historische Identitätsaufnahme nicht verfügbar."
  },
  {
    "en": "Not recorded.",
    "de": "Nicht aufgezeichnet."
  },
  {
    "en": "(not bound to the capture time)",
    "de": "(nicht an den Erfassungszeitpunkt gebunden)"
  },
  {
    "en": "{0}. The contributor's identity was not verified{1}.",
    "de": "{0}. Die Identität der beitragenden Person wurde nicht verifiziert{1}."
  },
  {
    "en": "Guest session; no verified account{0}.",
    "de": "Gastsitzung; kein verifiziertes Konto{0}."
  },
  {
    "en": "{0}: the account's email address was verified when the record was created{1}. This identifies the account, not the person.",
    "de": "{0}: Die E-Mail-Adresse des Kontos war bei der Erstellung des Datensatzes verifiziert{1}. Dies identifiziert das Konto, nicht die Person."
  },
  {
    "en": "{0}: signed in through {1} when the record was created{2}. This identifies the account, not the person.",
    "de": "{0}: Bei der Erstellung des Datensatzes über {1} angemeldet{2}. Dies identifiziert das Konto, nicht die Person."
  },
  {
    "en": "Google",
    "de": "Google"
  },
  {
    "en": "Apple",
    "de": "Apple"
  },
  {
    "en": "Account type not recorded{0}.",
    "de": "Kontotyp nicht aufgezeichnet{0}."
  },
  {
    "en": "Established when the record was created{0}.",
    "de": "Bei Erstellung des Datensatzes festgestellt{0}."
  },
  {
    "en": "Not established. The record was created in a personal workspace.",
    "de": "Nicht festgestellt. Der Datensatz wurde in einem persönlichen Arbeitsbereich erstellt."
  },
  {
    "en": "Not established.",
    "de": "Nicht festgestellt."
  },
  {
    "en": "How this record entered PROOVRA was not recorded.",
    "de": "Wie dieser Datensatz zu PROOVRA gelangte, wurde nicht aufgezeichnet."
  },
  {
    "en": "The session was opened with the PROOVRA extension's scoped credential; the capture itself is reported by the client and PROOVRA's server did not observe it.",
    "de": "Die Sitzung wurde mit dem eingeschränkten Berechtigungsnachweis der PROOVRA-Erweiterung geöffnet. Die Erfassung selbst wird vom Client gemeldet; der PROOVRA-Server hat sie nicht beobachtet."
  },
  {
    "en": "The channel and the capture are reported by the client; PROOVRA did not verify the client and its server did not observe the capture.",
    "de": "Kanal und Erfassung werden vom Client gemeldet. PROOVRA hat den Client nicht verifiziert und sein Server hat die Erfassung nicht beobachtet."
  },
  {
    "en": "{0}, not captured by PROOVRA.",
    "de": "{0}, nicht von PROOVRA erfasst."
  },
  {
    "en": "PROOVRA did not observe creation or editing before submission. Not established: {0}{1}.",
    "de": "PROOVRA hat die Erstellung oder Bearbeitung vor der Einreichung nicht beobachtet. Nicht festgestellt: {0}{1}."
  },
  {
    "en": "Not established: {0}{1}.",
    "de": "Nicht festgestellt: {0}{1}."
  },
  {
    "en": "A document cannot attest to its own seal. Check the verification package's seal with the commands in its README, or against PROOVRA's public package record.",
    "de": "Ein Dokument kann sein eigenes Siegel nicht bestätigen. Prüfen Sie das Siegel des Verifizierungspakets mit den Befehlen in seiner README-Datei oder anhand des öffentlichen PROOVRA-Paketdatensatzes."
  },
  {
    "en": "Check the package's files against its sealed manifest with the commands in its README.",
    "de": "Prüfen Sie die Paketdateien anhand des versiegelten Manifests mit den Befehlen in der README-Datei."
  },
  {
    "en": "Sealed with PROOVRA package-seal key {0} version {1}; PROOVRA verified the stored package's seal against that registered key.",
    "de": "Mit PROOVRA-Paketsiegelschlüssel {0}, Version {1}, versiegelt. PROOVRA hat das Siegel des gespeicherten Pakets gegen diesen registrierten Schlüssel verifiziert."
  },
  {
    "en": "The verified seal covers the package's checksum index; not every stored file was re-read here. Check the files with the package's README.",
    "de": "Das verifizierte Siegel deckt das Prüfsummenverzeichnis des Pakets ab. Nicht jede gespeicherte Datei wurde hier erneut gelesen. Prüfen Sie die Dateien anhand der README-Datei des Pakets."
  },
  {
    "en": "PROOVRA verified that the stored package's files match its sealed manifest.",
    "de": "PROOVRA hat verifiziert, dass die Dateien des gespeicherten Pakets mit dessen versiegeltem Manifest übereinstimmen."
  },
  {
    "en": "PROOVRA could not check this package's seal right now; it is checked again on the next visit. Check the seal with the commands in the package's README.",
    "de": "PROOVRA konnte das Paketsiegel derzeit nicht prüfen. Es wird beim nächsten Aufruf erneut geprüft. Prüfen Sie das Siegel mit den Befehlen in der README-Datei des Pakets."
  },
  {
    "en": "Check the package's files against its sealed manifest with the package's README.",
    "de": "Prüfen Sie die Paketdateien anhand des versiegelten Manifests mit der README-Datei des Pakets."
  },
  {
    "en": "Sealed before seals were bound to a key id; the seal verifies against published PROOVRA package-seal key {0} version {1}, whose fingerprint the package record carries.",
    "de": "Versiegelt, bevor Siegel an eine Schlüssel-ID gebunden wurden. Das Siegel lässt sich gegen den veröffentlichten PROOVRA-Paketsiegelschlüssel {0}, Version {1}, verifizieren; dessen Fingerabdruck steht im Paketdatensatz."
  },
  {
    "en": "The verified seal covers the package's checksum index, and every file in the stored package matches it.",
    "de": "Das verifizierte Siegel deckt das Prüfsummenverzeichnis ab, und jede Datei im gespeicherten Paket stimmt damit überein."
  },
  {
    "en": "The package seal did not verify against the PROOVRA key its record names. Do not rely on the package until this is reviewed.",
    "de": "Das Paketsiegel ließ sich nicht gegen den im Datensatz genannten PROOVRA-Schlüssel verifizieren. Verlassen Sie sich bis zur Prüfung nicht auf dieses Paket."
  },
  {
    "en": "Issued before package seals were bound to a published PROOVRA key. Check the seal with the package's README.",
    "de": "Ausgestellt, bevor Paketsiegel an einen veröffentlichten PROOVRA-Schlüssel gebunden wurden. Prüfen Sie das Siegel anhand der README-Datei des Pakets."
  },
  {
    "en": "Check the package's files against its manifest with the package's README.",
    "de": "Prüfen Sie die Paketdateien anhand des Manifests mit der README-Datei des Pakets."
  },
  {
    "en": "The record's permanent PROOVRA verification page. Disclosure: {0} — the title, item names and safe previews are shown; original files are never offered here.",
    "de": "Die dauerhafte PROOVRA-Verifizierungsseite des Datensatzes. Offenlegung: {0} – Titel, Elementnamen und sichere Vorschauen werden angezeigt; Originaldateien werden hier niemals angeboten."
  },
  {
    "en": "The record's permanent PROOVRA verification page. Disclosure: {0} — the complete verification result is shown and the record's content is withheld.",
    "de": "Die dauerhafte PROOVRA-Verifizierungsseite des Datensatzes. Offenlegung: {0} – das vollständige Verifizierungsergebnis wird angezeigt und der Datensatzinhalt zurückgehalten."
  },
  {
    "en": "Opened through a reviewer share link; what it discloses is set by that link, which can be revoked or expire.",
    "de": "Über einen Freigabelink für Prüfende geöffnet. Die Offenlegung wird durch diesen widerrufbaren oder ablaufenden Link bestimmt."
  },
  {
    "en": "Publication on PROOVRA Public Verify is controlled by the record owner and can change after this document was generated.",
    "de": "Die Veröffentlichung auf PROOVRA Public Verify wird von der datensatzverantwortlichen Person gesteuert und kann sich nach der Erstellung dieses Dokuments ändern."
  },
  {
    "en": "Not applicable",
    "de": "Nicht anwendbar"
  },
  {
    "en": "was verified",
    "de": "wurde verifiziert"
  },
  {
    "en": "was not checked",
    "de": "wurde nicht geprüft"
  },
  {
    "en": "does not apply",
    "de": "ist nicht anwendbar"
  },
  {
    "en": "could not be determined",
    "de": "konnte nicht bestimmt werden"
  },
  {
    "en": "this check is",
    "de": "diese Prüfung"
  },
  {
    "en": "these checks are",
    "de": "diese Prüfungen"
  },
  {
    "en": "Any signal marked “{0}” was not independently verified.",
    "de": "Jedes mit „{0}“ markierte Signal wurde nicht unabhängig verifiziert."
  },
  {
    "en": "Not disclosed on this verification page.",
    "de": "Auf dieser Verifizierungsseite nicht offengelegt."
  },
  {
    "en": "trust score",
    "de": "Vertrauenswert"
  },
  {
    "en": "weighted points",
    "de": "gewichtete Punkte"
  },
  {
    "en": "Passed signals",
    "de": "Erfolgreiche Signale"
  },
  {
    "en": "No degraded signals",
    "de": "Keine eingeschränkt verfügbaren Signale"
  },
  {
    "en": "reliance level",
    "de": "Verlässlichkeitsstufe"
  },
  {
    "en": "unqualified PROOVRA capture channel",
    "de": "Nicht qualifizierter PROOVRA-Erfassungskanal"
  },
  {
    "en": "Device-declared capture time (reported by the capture client, not proven): {0}",
    "de": "Vom Gerät angegebene Erfassungszeit (vom Erfassungsclient gemeldet, nicht bewiesen): {0}"
  },
  {
    "en": "Recorded integrity verified; stored file re-verified",
    "de": "Aufgezeichnete Integrität verifiziert; gespeicherte Datei erneut verifiziert"
  },
  {
    "en": "Recorded integrity verified; stored file last verified {0}",
    "de": "Aufgezeichnete Integrität verifiziert; gespeicherte Datei zuletzt verifiziert am {0}"
  },
  {
    "en": "Recorded integrity verified; the current stored file is not stated as verified",
    "de": "Aufgezeichnete Integrität verifiziert; die aktuelle gespeicherte Datei wird nicht als verifiziert ausgewiesen"
  },
  {
    "en": "Integrity review required: the stored file does not match its signed digest",
    "de": "Integritätsprüfung erforderlich: Die gespeicherte Datei stimmt nicht mit ihrem signierten Digest überein"
  },
  {
    "en": "Integrity review required: recorded digests disagree with the signed fingerprint",
    "de": "Integritätsprüfung erforderlich: Aufgezeichnete Digests weichen vom signierten Fingerabdruck ab"
  },
  {
    "en": "Integrity review required",
    "de": "Integritätsprüfung erforderlich"
  },
  {
    "en": "Stale",
    "de": "Veraltet"
  },
  {
    "en": "Mismatch",
    "de": "Abweichung"
  },
  {
    "en": "Not yet rechecked",
    "de": "Noch nicht erneut geprüft"
  },
  {
    "en": "Where the submitting browser reported being when this record was submitted. It is not the original file's capture location.",
    "de": "Der Ort, den der einreichende Browser bei der Einreichung dieses Datensatzes gemeldet hat. Dies ist nicht der Aufnahmeort der Originaldatei."
  },
  {
    "en": "Where the recording device reported being when the screen capture started. It does not show where the on-screen content originated.",
    "de": "Der Ort, den das Aufzeichnungsgerät zu Beginn der Bildschirmaufnahme gemeldet hat. Dies zeigt nicht den Ursprung der Bildschirminhalte."
  },
  {
    "en": "Where the capturing browser reported being when the page was captured. It does not show where the page's content originated.",
    "de": "Der Ort, den der erfassende Browser bei der Seitenerfassung gemeldet hat. Dies zeigt nicht den Ursprung der Seiteninhalte."
  },
  {
    "en": "Where the submitting device reported being when this record was finalized. It is not necessarily where each item was captured.",
    "de": "Der Ort, den das einreichende Gerät bei der Finalisierung dieses Datensatzes gemeldet hat. Nicht jedes Element wurde zwangsläufig dort erfasst."
  },
  {
    "en": "Where the contributor's device reported being at submission, after the contributor explicitly agreed to share it.",
    "de": "Der Ort, den das Gerät der beitragenden Person bei der Einreichung nach ausdrücklicher Zustimmung zur Freigabe gemeldet hat."
  },
  {
    "en": "Device-reported location preserved with this evidence record.",
    "de": "Mit diesem Beweisdatensatz gesicherter, vom Gerät gemeldeter Standort."
  },
  {
    "en": "Location metadata is device-reported and permission-based.",
    "de": "Standortmetadaten werden vom Gerät gemeldet und beruhen auf einer Berechtigung."
  },
  {
    "en": "Location metadata is device/browser-reported and user-permission-based. It may support context, but it does not independently prove physical presence, authorship, truth, or admissibility.",
    "de": "Standortmetadaten werden vom Gerät bzw. Browser und mit Benutzerberechtigung gemeldet. Sie können Kontext liefern, beweisen aber weder körperliche Anwesenheit noch Urheberschaft, Wahrheit oder rechtliche Zulässigkeit unabhängig."
  },
  {
    "en": "Map data © OpenStreetMap contributors",
    "de": "Kartendaten © OpenStreetMap-Mitwirkende"
  },
  {
    "en": "Map imagery unavailable · rendered locally from recorded coordinates",
    "de": "Kartenbild nicht verfügbar · lokal aus aufgezeichneten Koordinaten dargestellt"
  },
  {
    "en": "Map preview unavailable",
    "de": "Kartenvorschau nicht verfügbar"
  },
  {
    "en": "Map imagery could not be retrieved when this report was generated, so no map is drawn. The recorded coordinates and accuracy are stated here.",
    "de": "Beim Erstellen dieses Berichts konnten keine Kartenbilder abgerufen werden. Deshalb wird keine Karte gezeichnet. Aufgezeichnete Koordinaten und Genauigkeit werden hier angegeben."
  },
  {
    "en": "Lat {0}° • Lng {1}°",
    "de": "Breite {0}° • Länge {1}°"
  },
  {
    "en": "Location not recorded",
    "de": "Standort nicht erfasst"
  },
  {
    "en": "Location not shared",
    "de": "Standort nicht geteilt"
  },
  {
    "en": "Location was requested; it was declined or the device permission was denied.",
    "de": "Der Standort wurde angefragt; die Anfrage wurde abgelehnt oder die Geräteberechtigung verweigert."
  },
  {
    "en": "Location was requested, but the device did not provide it.",
    "de": "Der Standort wurde angefragt, aber das Gerät hat ihn nicht bereitgestellt."
  },
  {
    "en": "Location metadata invalid",
    "de": "Standortmetadaten ungültig"
  },
  {
    "en": "The stored coordinates failed validation and are not shown.",
    "de": "Die gespeicherten Koordinaten haben die Prüfung nicht bestanden und werden nicht angezeigt."
  },
  {
    "en": "Location timed out",
    "de": "Standortabfrage abgelaufen"
  },
  {
    "en": "Location was requested, but the device did not provide it in time.",
    "de": "Der Standort wurde angefragt, aber das Gerät hat ihn nicht rechtzeitig bereitgestellt."
  },
  {
    "en": "Location not included",
    "de": "Standort nicht einbezogen"
  },
  {
    "en": "Location withheld",
    "de": "Standort zurückgehalten"
  },
  {
    "en": "A location was recorded; it is withheld from this view by the record's disclosure settings.",
    "de": "Ein Standort wurde erfasst; er wird in dieser Ansicht gemäß den Offenlegungseinstellungen des Datensatzes nicht angezeigt."
  },
  {
    "en": "Required by the collection plan",
    "de": "Vom Erfassungsplan verlangt"
  },
  {
    "en": "Recommended by the collection plan",
    "de": "Vom Erfassungsplan empfohlen"
  },
  {
    "en": "Optional in the collection plan",
    "de": "Im Erfassungsplan optional"
  },
  {
    "en": "Capture location",
    "de": "Aufnahmeort"
  },
  {
    "en": "What the record holds about location.",
    "de": "Was der Datensatz zum Standort enthält."
  },
  {
    "en": "Location requirement",
    "de": "Standortanforderung"
  },
  {
    "en": "Not specified by the plan",
    "de": "Vom Plan nicht festgelegt"
  },
  {
    "en": "Do not ask",
    "de": "Nicht fragen"
  },
  {
    "en": "No location prompt is shown.",
    "de": "Es wird keine Standortabfrage angezeigt."
  },
  {
    "en": "Ask contributor",
    "de": "Beitragende Person fragen"
  },
  {
    "en": "Contributor can share location to add context.",
    "de": "Die beitragende Person kann ihren Standort als Kontext freigeben."
  },
  {
    "en": "Require before submission",
    "de": "Vor der Einreichung verlangen"
  },
  {
    "en": "Contributor must share location before submitting, unless location is unavailable on the device.",
    "de": "Die beitragende Person muss vor der Einreichung ihren Standort freigeben, sofern dieser auf dem Gerät verfügbar ist."
  },
  {
    "en": "Reported by the submitting browser",
    "de": "Vom einreichenden Browser gemeldet"
  },
  {
    "en": "Contributor browser permission",
    "de": "Browserberechtigung der beitragenden Person"
  },
  {
    "en": "EXIF metadata in the source file",
    "de": "EXIF-Metadaten der Quelldatei"
  },
  {
    "en": "Manually entered by operator",
    "de": "Vom Bedienpersonal manuell eingegeben"
  },
  {
    "en": "Reported by the submitting app from its device",
    "de": "Von der einreichenden App über ihr Gerät gemeldet"
  },
  {
    "en": "Reported by the contributor's app from its device",
    "de": "Von der App der beitragenden Person über ihr Gerät gemeldet"
  },
  {
    "en": "Location was reported by the contributor's app from its device during upload.",
    "de": "Der Standort wurde beim Upload von der App der beitragenden Person über ihr Gerät gemeldet."
  },
  {
    "en": "Location was provided by the contributor's browser during upload.",
    "de": "Der Standort wurde beim Upload vom Browser der beitragenden Person bereitgestellt."
  },
  {
    "en": "Location source not recorded",
    "de": "Standortquelle nicht aufgezeichnet"
  },
  {
    "en": "The record could not be read.",
    "de": "Der Datensatz konnte nicht gelesen werden."
  },
  {
    "en": "The owner withdrew this record's verification page.",
    "de": "Die datensatzverantwortliche Person hat die Verifizierungsseite zurückgezogen."
  },
  {
    "en": "This record's verification page is suspended.",
    "de": "Die Verifizierungsseite dieses Datensatzes ist ausgesetzt."
  },
  {
    "en": "The verification page opens when the record is sealed.",
    "de": "Die Verifizierungsseite wird nach der Versiegelung des Datensatzes geöffnet."
  },
  {
    "en": "Open to anyone with its reference, with a content preview.",
    "de": "Für alle mit der Referenz zugänglich, mit Inhaltsvorschau."
  },
  {
    "en": "Open to anyone with its reference, verification only.",
    "de": "Für alle mit der Referenz zugänglich, nur Verifizierung."
  },
  {
    "en": "Cryptographic integrity and PROOVRA custody checks passed for the preserved bytes.",
    "de": "Die Prüfungen der kryptografischen Integrität und der PROOVRA-Beweismittelkette waren für die gesicherten Bytes erfolgreich."
  },
  {
    "en": "Cryptographic integrity checks passed for the preserved bytes; the PROOVRA custody chain {0}.",
    "de": "Die kryptografische Integrität der gesicherten Bytes wurde erfolgreich geprüft; die PROOVRA-Beweismittelkette {0}.",
    "grammar": {
      "0": {
        "was verified": "wurde verifiziert",
        "failed": "ist fehlgeschlagen",
        "was not checked": "wurde nicht geprüft",
        "does not apply": "ist nicht anwendbar",
        "could not be determined": "konnte nicht bestimmt werden"
      }
    }
  },
  {
    "en": "Cryptographic integrity of the preserved bytes {0}.",
    "de": "Die kryptografische Integrität der gesicherten Bytes {0}.",
    "grammar": {
      "0": {
        "was verified": "wurde verifiziert",
        "failed": "ist fehlgeschlagen",
        "was not checked": "wurde nicht geprüft",
        "does not apply": "ist nicht anwendbar",
        "could not be determined": "konnte nicht bestimmt werden"
      }
    }
  },
  {
    "en": "Failed: {0}. Do not rely on the preserved bytes until {1} reviewed.",
    "de": "Fehlgeschlagen: {0}. Verlassen Sie sich bis zur Überprüfung dieser Ergebnisse nicht auf die gesicherten Bytes.",
    "grammar": {
      "1": {
        "this check is": "",
        "these checks are": ""
      }
    },
    "ownedListSlots": [
      0
    ]
  },
  {
    "en": "The following is the original consent text for this request. Your acceptance is recorded against this unchanged text.",
    "de": "Nachfolgend steht der Original-Einwilligungstext dieser Anfrage. Ihre Zustimmung wird diesem unveränderten Text zugeordnet."
  },
  {
    "en": "Public verification",
    "de": "Öffentliche Verifizierung"
  },
  {
    "en": "Bitcoin anchoring",
    "de": "Bitcoin-Verankerung"
  },
  {
    "en": "Not requested",
    "de": "Nicht angefordert"
  },
  {
    "en": "Pending",
    "de": "Ausstehend"
  },
  {
    "en": "Attestation recorded",
    "de": "Attestierung erfasst"
  },
  {
    "en": "Failed",
    "de": "Fehlgeschlagen"
  },
  {
    "en": "Unavailable",
    "de": "Nicht verfügbar"
  },
  {
    "en": "OpenTimestamps proof pending",
    "de": "OpenTimestamps-Nachweis ausstehend"
  },
  {
    "en": "Bitcoin attestation recorded",
    "de": "Bitcoin-Attestierung erfasst"
  },
  {
    "en": "Bitcoin anchoring failed",
    "de": "Bitcoin-Verankerung fehlgeschlagen"
  },
  {
    "en": "Bitcoin anchoring unavailable",
    "de": "Bitcoin-Verankerung nicht verfügbar"
  },
  {
    "en": "No OpenTimestamps anchoring was requested for this record.",
    "de": "Für diesen Datensatz wurde keine OpenTimestamps-Verankerung angefordert."
  },
  {
    "en": "Submitted to OpenTimestamps calendars; no Bitcoin attestation yet.",
    "de": "An OpenTimestamps-Kalender übermittelt; noch keine Bitcoin-Attestierung."
  },
  {
    "en": "The proof names a Bitcoin block; PROOVRA has not checked it against the Bitcoin main chain.",
    "de": "Der Nachweis nennt einen Bitcoin-Block; PROOVRA hat ihn nicht gegen die Bitcoin-Hauptkette geprüft."
  },
  {
    "en": "Bitcoin anchoring did not complete for this record.",
    "de": "Die Bitcoin-Verankerung wurde für diesen Datensatz nicht abgeschlossen."
  },
  {
    "en": "The OpenTimestamps proof material cannot currently be read.",
    "de": "Das OpenTimestamps-Nachweismaterial kann derzeit nicht gelesen werden."
  },
  {
    "en": "Verification pending",
    "de": "Prüfung ausstehend"
  },
  {
    "en": "Verified by PROOVRA against Bitcoin",
    "de": "Von PROOVRA gegen Bitcoin geprüft"
  },
  {
    "en": "Bitcoin verification pending",
    "de": "Bitcoin-Prüfung ausstehend"
  },
  {
    "en": "Bitcoin verification temporarily unavailable",
    "de": "Bitcoin-Prüfung vorübergehend nicht verfügbar"
  },
  {
    "en": "Bitcoin verification failed",
    "de": "Bitcoin-Prüfung fehlgeschlagen"
  },
  {
    "en": "Verified against the Bitcoin main chain by PROOVRA",
    "de": "Von PROOVRA gegen die Bitcoin-Hauptkette geprüft"
  },
  {
    "en": "The proof names Bitcoin block {0}; PROOVRA has not checked it against the Bitcoin main chain.",
    "de": "Der Nachweis nennt Bitcoin-Block {0}; PROOVRA hat ihn nicht gegen die Bitcoin-Hauptkette geprüft."
  },
  {
    "en": "The proof matches Bitcoin block {0}; {1} of {2} confirmations recorded.",
    "de": "Der Nachweis stimmt mit Bitcoin-Block {0} überein; {1} von {2} Bestätigungen erfasst."
  },
  {
    "en": "The Bitcoin attestation remains recorded but could not be independently checked.",
    "de": "Die Bitcoin-Attestierung bleibt erfasst, konnte aber nicht unabhängig geprüft werden."
  },
  {
    "en": "The OpenTimestamps proof does not match the referenced block in the active Bitcoin main chain.",
    "de": "Der OpenTimestamps-Nachweis stimmt nicht mit dem genannten Block der aktiven Bitcoin-Hauptkette überein."
  },
  {
    "en": "Merkle root matches Bitcoin block {0}; {1} confirmations at {2}.",
    "de": "Merkle-Wurzel stimmt mit Bitcoin-Block {0} überein; {1} Bestätigungen am {2}."
  },
  {
    "en": "The proof matches a Bitcoin block that does not yet have the required confirmations.",
    "de": "Der Nachweis stimmt mit einem Bitcoin-Block überein, der die erforderlichen Bestätigungen noch nicht hat."
  },
  {
    "en": "Merkle root matches the named block in the active Bitcoin main chain.",
    "de": "Merkle-Wurzel stimmt mit dem genannten Block der aktiven Bitcoin-Hauptkette überein."
  },
  {
    "en": "Not independently checked against Bitcoin",
    "de": "Nicht unabhängig gegen Bitcoin geprüft"
  },
  {
    "en": "The stored OpenTimestamps proof names a Bitcoin block for the recorded evidence digest. It is not independently checked against the Bitcoin main chain until PROOVRA's verifier confirms the block's merkle root.",
    "de": "Der gespeicherte OpenTimestamps-Nachweis nennt einen Bitcoin-Block für den erfassten Beweis-Digest. Er gilt erst als unabhängig gegen die Bitcoin-Hauptkette geprüft, wenn PROOVRAs Prüfdienst die Merkle-Wurzel des Blocks bestätigt."
  },
  {
    "en": "PROOVRA compared the proof's replayed commitment with the merkle root of the named block in the active Bitcoin main chain of a Bitcoin Core node. A reviewer can repeat the check against a node of their own.",
    "de": "PROOVRA hat die nachgerechnete Bindung des Nachweises mit der Merkle-Wurzel des genannten Blocks in der aktiven Bitcoin-Hauptkette eines Bitcoin-Core-Knotens verglichen. Prüfende können dies mit einem eigenen Knoten wiederholen."
  },
  {
    "en": "Record fingerprint (SHA-256)",
    "de": "Datensatz-Fingerabdruck (SHA-256)"
  },
  {
    "en": "Proof SHA-256",
    "de": "Nachweis-SHA-256"
  },
  {
    "en": "Attestation type",
    "de": "Attestierungstyp"
  },
  {
    "en": "Bitcoin block height",
    "de": "Bitcoin-Blockhöhe"
  },
  {
    "en": "Bitcoin transaction",
    "de": "Bitcoin-Transaktion"
  },
  {
    "en": "Submitted (UTC)",
    "de": "Eingereicht (UTC)"
  },
  {
    "en": "Attestation recorded by PROOVRA (UTC)",
    "de": "Attestierung von PROOVRA erfasst (UTC)"
  },
  {
    "en": "Proof validator",
    "de": "Nachweis-Validator"
  },
  {
    "en": "Bitcoin main-chain check",
    "de": "Prüfung gegen die Bitcoin-Hauptkette"
  },
  {
    "en": "Bitcoin block hash",
    "de": "Bitcoin-Block-Hash"
  },
  {
    "en": "Bitcoin block time (UTC)",
    "de": "Bitcoin-Blockzeit (UTC)"
  },
  {
    "en": "Confirmations",
    "de": "Bestätigungen"
  },
  {
    "en": "Checked (UTC)",
    "de": "Geprüft (UTC)"
  },
  {
    "en": "Verified (UTC)",
    "de": "Bestätigt (UTC)"
  },
  {
    "en": "Chain verifier",
    "de": "Ketten-Prüfdienst"
  },
  {
    "en": "Bitcoin block header",
    "de": "Bitcoin-Blockheader"
  },
  {
    "en": "Pending calendar",
    "de": "Bestätigung durch OpenTimestamps ausstehend"
  },
  {
    "en": "The OpenTimestamps proof could not be read.",
    "de": "Der OpenTimestamps-Nachweis konnte nicht gelesen werden."
  },
  {
    "en": "The OpenTimestamps proof does not commit to this record's evidence digest.",
    "de": "Der OpenTimestamps-Nachweis bindet nicht den Beweis-Digest dieses Datensatzes."
  },
  {
    "en": "The OpenTimestamps proof uses an operation PROOVRA does not execute.",
    "de": "Der OpenTimestamps-Nachweis verwendet eine Operation, die PROOVRA nicht ausführt."
  },
  {
    "en": "The OpenTimestamps proof carries a malformed Bitcoin attestation.",
    "de": "Der OpenTimestamps-Nachweis enthält eine fehlerhafte Bitcoin-Attestierung."
  },
  {
    "en": "The proof did not anchor in Bitcoin within the upgrade budget.",
    "de": "Der Nachweis wurde innerhalb des Aktualisierungsbudgets nicht in Bitcoin verankert."
  },
  {
    "en": "OpenTimestamps processing did not complete for this record.",
    "de": "Die OpenTimestamps-Verarbeitung wurde für diesen Datensatz nicht abgeschlossen."
  },
  {
    "en": "The stored OpenTimestamps proof is missing.",
    "de": "Der gespeicherte OpenTimestamps-Nachweis fehlt."
  },
  {
    "en": "The record has no evidence digest to bind the proof to.",
    "de": "Der Datensatz hat keinen Beweis-Digest, an den der Nachweis gebunden werden kann."
  },
  {
    "en": "Location",
    "de": "Standort"
  },
  {
    "en": "Location recorded",
    "de": "Standort erfasst"
  },
  {
    "en": "Location unavailable",
    "de": "Standort nicht verfügbar"
  },
  {
    "en": "Location was not requested for this submission, or the submitter chose not to include it.",
    "de": "Für diese Einreichung wurde kein Standort angefragt, oder die einreichende Person hat ihn nicht einbezogen."
  },
  {
    "en": "Required",
    "de": "Erforderlich"
  },
  {
    "en": "Recommended",
    "de": "Empfohlen"
  },
  {
    "en": "The device marked these coordinates as coming from a mock (simulated) location provider. They are not an independent observation of where the capture happened.",
    "de": "Das Gerät hat diese Koordinaten als von einem simulierten (Mock-)Standortanbieter stammend gekennzeichnet. Sie sind keine unabhängige Beobachtung des Aufnahmeorts."
  },
  {
    "en": "Package record · PROOVRA",
    "de": "Paketdatensatz · PROOVRA"
  },
  {
    "en": "Verify a PROOVRA record",
    "de": "Einen PROOVRA-Datensatz verifizieren"
  },
  {
    "en": "Public verification · PROOVRA",
    "de": "Öffentliche Verifizierung · PROOVRA"
  },
  {
    "en": "Review recorded integrity, custody and verification materials.",
    "de": "Aufgezeichnete Integrität, Beweismittelkette und Verifizierungsmaterialien prüfen."
  },
  {
    "en": "Secure intake · PROOVRA",
    "de": "Sichere Einreichung · PROOVRA"
  },
  {
    "en": "Each signal is stated in exactly one status: Verified, Failed, Not checked, Not applicable or Unavailable. A signal marked “Not checked” was not independently verified. Bitcoin anchoring is Verified only when PROOVRA independently checked the OpenTimestamps proof against the Bitcoin main chain; a Bitcoin attestation that was recorded but not checked reads “Attestation recorded” and is Not checked. A failed or unchecked timestamp or Bitcoin attestation does not by itself invalidate core hashes, signatures, custody records, or preserved originals.",
    "de": "Für jedes Signal wird genau ein Status angegeben: Verifiziert, Fehlgeschlagen, Nicht geprüft, Nicht anwendbar oder Nicht verfügbar. Ein als „Nicht geprüft“ markiertes Signal wurde nicht unabhängig verifiziert. Die Bitcoin-Verankerung gilt nur dann als verifiziert, wenn PROOVRA den OpenTimestamps-Nachweis unabhängig gegen die Bitcoin-Hauptkette geprüft hat. Eine Bitcoin-Attestierung, die aufgezeichnet, aber nicht geprüft wurde, wird als „Attestierung aufgezeichnet“ mit dem Status „Nicht geprüft“ angezeigt. Ein fehlgeschlagener oder ungeprüfter Zeitstempel bzw. eine ungeprüfte Bitcoin-Attestierung macht die grundlegenden Hashwerte, Signaturen, Verwahrungsaufzeichnungen oder gesicherten Originale nicht für sich allein ungültig."
  }
] as const;
