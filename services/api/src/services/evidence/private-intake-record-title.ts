/**
 * Private workspace display only. Intake creates the root from the first
 * uploaded file; that file's name must not become the package's title.
 * Use the customer-reference snapshot already saved on Evidence, not the
 * mutable link or a submitter's identity. This is a label, not verified identity.
 * Never persist this fallback into Evidence.title or feed it to a report,
 * verification package or public Verify: those have their own disclosure policy.
 */
export type PrivateIntakeTitleInput = {
  id: string;
  title?: string | null;
  acquisitionMode?: string | null;
  intakeCustomerId?: string | null;
};

const GENERATED_TITLE = /^(?:digital evidence record|evidence record|untitled evidence(?: record)?)$/i;

/** Null leaves every non-intake title cascade unchanged. No writes or lookups. */
export function privateIntakeRecordTitle(record: PrivateIntakeTitleInput): string | null {
  if (record.acquisitionMode !== "SECURE_INTAKE_LINK") return null;
  const title = record.title?.trim();
  if (title && !GENERATED_TITLE.test(title)) return title;

  const reference = record.intakeCustomerId?.trim();
  if (reference) return `Intake · ${reference}`;

  const shortId = record.id.trim().slice(0, 8);
  return shortId ? `Intake submission · ${shortId}` : "Intake submission";
}
