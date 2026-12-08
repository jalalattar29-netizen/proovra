import { formatTimestampForReportUtc } from "@proovra/shared";
import type { ReportIntakeReceipt } from "../intake-receipt.js";
import { renderCallout, renderFieldGrid, renderPageSection } from "../ui.js";

/** One report section, using the existing flowing, two-column field grid. */
export function renderIntakeReceiptSection(receipt: ReportIntakeReceipt | null | undefined): string {
  if (!receipt) return "";
  const time = (value: string | null) => value ? formatTimestampForReportUtc(value) : null;
  const fields = [
    { label: "Customer reference (organization-supplied)", value: receipt.customerReference },
    { label: "Intake mode", value: receipt.intakeMode.replace(/^EXTERNAL_/, "").replace(/_/g, " ") },
    ...(receipt.anonymous ? [] : [
      { label: "Recipient label (requester-supplied)", value: receipt.recipientLabel },
      { label: "Link delivery phone", value: receipt.recipientPhone },
      { label: "Link delivery email", value: receipt.recipientEmail },
      { label: "Name provided by submitter", value: receipt.submitterName },
      { label: "Phone provided by submitter", value: receipt.submitterPhone },
      { label: "Email provided by submitter", value: receipt.submitterEmail },
    ]),
    { label: "Submitted at (UTC)", value: time(receipt.submittedAtUtc) },
    { label: "Upload agreement accepted at (UTC)", value: time(receipt.consentAcceptedAtUtc) },
    { label: "Intake link reference", value: receipt.linkId },
    { label: "Intake session reference", value: receipt.sessionId },
    { label: "Context read for this report (UTC)", value: time(receipt.contextReadAtUtc) },
  ];
  return renderPageSection("Intake Submission Context", `
    ${renderFieldGrid(fields, { className: "intake-receipt-grid" })}
    ${renderCallout({
      title: "How to read this context",
      body: receipt.anonymous
        ? "This submission used an anonymous or pseudonymous intake mode. Recipient and submitter contact details are withheld. The references and timestamps connect this report to the recorded intake session."
        : "Link delivery contact is the destination recorded on the intake link, not proof of who opened it or uploaded the files. Submitter details are self-reported, not independently verified identity. Contact values were read from the intake records when this report was prepared; they are not asserted as a capture-time snapshot. This report contains contact information and retains it when shared.",
      tone: "neutral",
    })}
  `, { className: "intake-receipt-section" });
}
