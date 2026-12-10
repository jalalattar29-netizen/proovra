/** Presentation-only: these helpers never replace custody payloads or hashes. */
export function uploadAuthorizationSummary(uploadUrlIssued: unknown, uploadMode: string | null): string {
  const fact = uploadUrlIssued === false
    ? "Upload authorization recorded (storage location reserved; no upload URL issued; bytes not yet confirmed)"
    : uploadUrlIssued === true
      ? "Upload authorization recorded (presigned URL issued; bytes not yet confirmed)"
      : "Upload authorization recorded (URL issuance not specified; bytes not yet confirmed)";
  return [fact, uploadMode ? `Mode: ${uploadMode}` : null].filter(Boolean).join(" • ");
}

function timestampDetail(label: string, value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? `${label}: ${date.toISOString()}` : null;
}

export function timestampEventTimeDetails(payload: { tsaGenTimeUtc?: unknown; tsaValidatedAtUtc?: unknown }): string[] {
  const generated = timestampDetail("TSA generated (UTC)", payload.tsaGenTimeUtc);
  const validated = timestampDetail("TSA validated (UTC)", payload.tsaValidatedAtUtc);
  return generated || validated
    ? ["Custody reference time; TSA generation and validation times are stated separately", generated, validated].filter((v): v is string => v !== null)
    : [];
}
