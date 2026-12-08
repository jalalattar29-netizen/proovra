import type { PrismaClient } from "@prisma/client";

/** Report-version context, read once during preparation, never a verified identity. */
export type ReportIntakeReceipt = {
  linkId: string;
  sessionId: string;
  intakeMode: string;
  customerReference: string | null;
  recipientLabel: string | null;
  recipientEmail: string | null;
  recipientPhone: string | null;
  submitterName: string | null;
  submitterEmail: string | null;
  submitterPhone: string | null;
  submittedAtUtc: string | null;
  consentAcceptedAtUtc: string | null;
  contextReadAtUtc: string;
  anonymous: boolean;
};

type ReceiptSession = {
  id: string;
  submitterDisplayName: string | null;
  submitterEmail: string | null;
  submitterPhone: string | null;
  submittedAtUtc: Date | null;
  consentAcceptedAtUtc: Date | null;
  intakeLink: {
    id: string;
    teamId: string;
    intakeMode: string;
    recipientLabel: string | null;
    recipientEmail: string | null;
    recipientPhone: string | null;
  };
};

export function projectReportIntakeReceipt(
  session: ReceiptSession,
  customerReference: string | null,
  readAt: Date,
): ReportIntakeReceipt {
  const link = session.intakeLink;
  const anonymous = ["EXTERNAL_ANONYMOUS", "EXTERNAL_PSEUDONYMOUS"].includes(link.intakeMode);
  return {
    linkId: link.id,
    sessionId: session.id,
    intakeMode: link.intakeMode,
    customerReference,
    // Anonymous/pseudonymous reports must not identify an intended recipient
    // or a submitter, even if an old row contains stray contact values.
    recipientLabel: anonymous ? null : link.recipientLabel,
    recipientEmail: anonymous ? null : link.recipientEmail,
    recipientPhone: anonymous ? null : link.recipientPhone,
    submitterName: anonymous ? null : session.submitterDisplayName,
    submitterEmail: anonymous ? null : session.submitterEmail,
    submitterPhone: anonymous ? null : session.submitterPhone,
    submittedAtUtc: session.submittedAtUtc?.toISOString() ?? null,
    consentAcceptedAtUtc: session.consentAcceptedAtUtc?.toISOString() ?? null,
    contextReadAtUtc: readAt.toISOString(),
    anonymous,
  };
}

/**
 * Separate from PublicAcquisition: contacts belong to the issued PDF, not the
 * public verification JSON or the acquisition payload in package manifests.
 * Existing issued bytes are never overwritten by this read. Contact values
 * are labelled as read at report preparation, not as a capture-time snapshot.
 */
export async function loadReportIntakeReceipt(
  client: Pick<PrismaClient, "workflowIntakeSession">,
  evidence: { id: string; teamId: string | null; acquisitionMode: string | null; intakeCustomerId: string | null },
  readAt: Date,
): Promise<ReportIntakeReceipt | null> {
  if (evidence.acquisitionMode !== "SECURE_INTAKE_LINK") return null;
  const session = await client.workflowIntakeSession.findUnique({
    where: { evidenceId: evidence.id },
    select: {
      id: true,
      submitterDisplayName: true,
      submitterEmail: true,
      submitterPhone: true,
      submittedAtUtc: true,
      consentAcceptedAtUtc: true,
      intakeLink: { select: {
        id: true, teamId: true, intakeMode: true,
        recipientLabel: true, recipientEmail: true, recipientPhone: true,
      } },
    },
  });
  if (!session) return null;
  if (!evidence.teamId || session.intakeLink.teamId !== evidence.teamId) {
    throw Object.assign(new Error("REPORT_INTAKE_ACQUISITION_UNREADABLE"), {
      code: "REPORT_INTAKE_ACQUISITION_UNREADABLE", retriable: true,
    });
  }
  return projectReportIntakeReceipt(session, evidence.intakeCustomerId, readAt);
}
