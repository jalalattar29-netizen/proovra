// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import { formatTimestampForReportUtc } from "@proovra/shared";
import type { ReportIntakeReceipt } from "../../intake-receipt.js";
import { renderCallout, renderFieldGrid, renderPageSection } from "../ui.js";
/** One report section, using the existing flowing, two-column field grid. */
export function renderIntakeReceiptSection(receipt: ReportIntakeReceipt | null | undefined): string {
    if (!receipt)
        return "";
    const time = (value: string | null) => value ? formatTimestampForReportUtc(value) : null;
    const fields = [
        { label: "Kundenreferenz (von der Organisation angegeben)", value: receipt.customerReference },
        { label: "Intake-Modus", value: receipt.intakeMode.replace(/^EXTERNAL_/, "").replace(/_/g, " ") },
        ...(receipt.anonymous ? [] : [
            { label: "Empf\u00E4ngerbezeichnung (von der anfragenden Person angegeben)", value: receipt.recipientLabel },
            { label: "Telefonnummer f\u00FCr die Link-Zustellung", value: receipt.recipientPhone },
            { label: "E-Mail f\u00FCr die Link-Zustellung", value: receipt.recipientEmail },
            { label: "Von der einreichenden Person angegebener Name", value: receipt.submitterName },
            { label: "Von der einreichenden Person angegebene Telefonnummer", value: receipt.submitterPhone },
            { label: "Von der einreichenden Person angegebene E-Mail", value: receipt.submitterEmail },
        ]),
        { label: "Eingereicht am (UTC)", value: time(receipt.submittedAtUtc) },
        { label: "Upload-Vereinbarung akzeptiert am (UTC)", value: time(receipt.consentAcceptedAtUtc) },
        { label: "Intake-Link-Referenz", value: receipt.linkId },
        { label: "Intake-Sitzungsreferenz", value: receipt.sessionId },
        { label: "Kontext f\u00FCr diesen Bericht gelesen am (UTC)", value: time(receipt.contextReadAtUtc) },
    ];
    return renderPageSection("Kontext der Intake-Einreichung", `
    ${renderFieldGrid(fields, { className: "intake-receipt-grid" })}
    ${renderCallout({
        title: "Einordnung dieses Kontexts",
        body: receipt.anonymous
            ? "F\u00FCr diese Einreichung wurde ein anonymer oder pseudonymer Intake-Modus verwendet. Kontaktangaben zu Empf\u00E4nger und einreichender Person werden zur\u00FCckgehalten. Referenzen und Zeitstempel verbinden diesen Bericht mit der erfassten Intake-Sitzung." : "Der Kontakt f\u00FCr die Link-Zustellung ist das am Einreichungslink erfasste Ziel und kein Beweis daf\u00FCr, wer ihn ge\u00F6ffnet oder die Dateien hochgeladen hat. Angaben zur einreichenden Person sind Selbstausk\u00FCnfte und keine unabh\u00E4ngig verifizierte Identit\u00E4t. Die Kontaktwerte wurden bei Vorbereitung dieses Berichts aus den Einreichungsdatens\u00E4tzen gelesen; sie werden nicht als Momentaufnahme zum Erfassungszeitpunkt behauptet. Dieser Bericht enth\u00E4lt Kontaktinformationen und beh\u00E4lt sie bei Weitergabe bei.",
        tone: "neutral",
    })}
  `, { className: "intake-receipt-section" });
}
