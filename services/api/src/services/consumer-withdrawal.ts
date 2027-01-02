import { prisma } from "../db.js";
import { deterministicEmailKey, escapeEmailHtml, getEmailFromHeader, sendCustomEmailViaResend } from "./email.service.js";

type TerminationFields = {
  terminationKind?: string | null;
  requestedEnd?: string | null;
  terminationReason?: string | null;
  submittedAt?: string | null;
};
export type Declaration = TerminationFields & { id: string; name: string; email: string; contract: string; locale: "de" | "en" };

export function receipt(row: Omit<Declaration, "locale"> & { locale: string; receivedAt: Date }) {
  const de = row.locale === "de";
  if (row.terminationKind) {
    const special = row.terminationKind === "extraordinary";
    const end = row.requestedEnd === "earliest" ? (de ? "zum nächstmöglichen Zeitpunkt" : "at the earliest possible date") : row.requestedEnd;
    return [
      de ? "Eingangsbestätigung Ihrer Kündigung" : "Notice of cancellation received",
      "PROOVRA · " + row.id,
      (de ? "Abgabe laut Gerät (UTC) · " : "Submitted per device (UTC) · ") + row.submittedAt,
      (de ? "Eingang (UTC) · " : "Received (UTC) · ") + row.receivedAt.toISOString(),
      row.name, row.email,
      de ? "Hiermit kündige ich den folgenden Vertrag " + (special ? "außerordentlich." : "ordentlich.") :
        (special ? "I give extraordinary notice of cancellation." : "I give ordinary notice of cancellation."),
      row.contract,
      (de ? "Gewünschtes Vertragsende · " : "Requested end · ") + end,
      ...(special ? [(de ? "Grund · " : "Reason · ") + row.terminationReason] : []),
      de ? "Wir prüfen die Zuordnung und bestätigen den tatsächlichen Beendigungstermin gesondert." :
        "We will check the contract details and confirm the actual end date separately.",
      "billing@proovra.com",
    ].join("\n");
  }
  return [
    de ? "Eingangsbestätigung Ihres Widerrufs" : "Receipt of your withdrawal",
    "PROOVRA · " + row.id,
    (de ? "Eingegangen am " : "Received on ") + row.receivedAt.toISOString(),
    "",
    de ? "Hiermit widerrufe ich den folgenden Vertrag oder Vertragsteil." :
      "I hereby withdraw from the following contract or part of it.",
    row.contract, row.name, row.email, "",
    de ? "Wir bestätigen den Eingang Ihrer Erklärung. Dies ist keine Bestätigung einer Erstattung." :
      "We have received your declaration. This receipt does not confirm a refund.",
  ].join("\n");
}

export async function registerDeclaration(input: Declaration) {
  // A replay cannot edit the original declaration, recipient or received time.
  await prisma.consumerWithdrawal.createMany({ data: [input], skipDuplicates: true });
  const row = await prisma.consumerWithdrawal.findUniqueOrThrow({ where: { id: input.id } });
  if (row.email !== input.email || row.name !== input.name ||
      row.contract !== input.contract || row.locale !== input.locale ||
      (["terminationKind","requestedEnd","terminationReason","submittedAt"] as const)
        .some(key => (row[key] ?? null) !== (input[key] ?? null))) return null;
  return row;
}

export async function deliverWithdrawal(id: string) {
  const now = new Date();
  const claimed = await prisma.consumerWithdrawal.updateMany({
    where: { id, nextTry: { lte: now } },
    data: { nextTry: new Date(now.getTime() + 180000), attempts: { increment: 1 } },
  });
  if (!claimed.count) return;
  const row = await prisma.consumerWithdrawal.findUniqueOrThrow({ where: { id } });
  for (const kind of ["receipt", "operator"] as const) {
    const customer = kind === "receipt";
    if (customer ? row.receiptAt : row.notifiedAt) continue;
    const text = customer ? receipt(row) : "PROOVRA · " + (row.terminationKind ? "Cancellation " : "Withdrawal ") + id +
      "\nReview the original declaration in Admin → Billing. Verify the payer and contract before taking action.";
    const subject = row.terminationKind
      ? (customer ? (row.locale === "de" ? "Eingang Ihrer Kündigung" : "Cancellation notice received") : "New cancellation for review")
      : customer ? (row.locale === "de" ? "Eingang Ihres Widerrufs" : "Withdrawal received") :
      "New withdrawal for review";
    const result = await sendCustomEmailViaResend({
      to: customer ? row.email : "billing@proovra.com", from: getEmailFromHeader(),
      subject: "PROOVRA · " + subject, text,
      html: '<div style="font:16px/1.6 sans-serif;white-space:pre-wrap">' + escapeEmailHtml(text) + '</div>',
      idempotencyKey: deterministicEmailKey("consumer_withdrawal_" + kind, id),
    }).catch(() => null);
    if (result?.ok) {
      await prisma.consumerWithdrawal.update({ where: { id }, data: customer ? { receiptAt: new Date() } : { notifiedAt: new Date() } });
    }
  }
  const fresh = await prisma.consumerWithdrawal.findUniqueOrThrow({ where: { id } });
  const done = fresh.receiptAt && fresh.notifiedAt;
  const delay = Math.min(3600, 30 * Math.pow(2, Math.min(row.attempts - 1, 7)));
  await prisma.consumerWithdrawal.updateMany({ where: { id, attempts: row.attempts }, data: {
    nextTry: done || row.attempts >= 18 ? null : new Date(Date.now() + delay * 1000),
  } });
}

export async function retryWithdrawals() {
  const due = await prisma.consumerWithdrawal.findMany({
    where: { nextTry: { lte: new Date() } }, orderBy: { nextTry: "asc" }, take: 10, select: { id: true },
  });
  await Promise.all(due.map(({ id }) => deliverWithdrawal(id)));
}
