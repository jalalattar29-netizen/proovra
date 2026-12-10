import { classifyCustodyEventType } from "@proovra/shared";

/** The report records its own pre-issuance cut-off. Never substitute live counts. */
export function resolveReportSnapshotForensicCount(custody: unknown, reportVersion?: number): number | null {
  if (!Array.isArray(custody) || reportVersion == null) return null;
  const events = custody as Array<{ sequence?: number; eventType?: string; payload?: unknown }>;
  const issuance = events.find((e) => {
    const p = e.payload as Record<string, unknown> | null;
    return e.eventType === "REPORT_GENERATED" && p?.reportVersion === reportVersion;
  });
  const payload = issuance?.payload as Record<string, unknown> | null;
  const cut = payload?.custodyThroughSequence;
  if (typeof cut !== "number" || !Number.isSafeInteger(cut) || cut < 0 || !issuance || cut >= (issuance.sequence ?? 0)) return null;
  const prefix = events.filter((e) => typeof e.sequence === "number" && e.sequence <= cut);
  if (prefix.length !== cut || prefix.some((e, i) => e.sequence !== i + 1)) return null;
  return prefix.filter((e) => classifyCustodyEventType(String(e.eventType ?? "")) === "forensic").length;
}

/** Package manifest is already the authority for these two derived values. */
export function withPackageFingerprintSemantics<T extends { fingerprint: { hashSemantics: string | null; multipartManifestSha256: string | null } }>(
  materials: T,
  manifest: { hashSemantics?: string | null; multipartManifestSha256?: string | null },
): T {
  return { ...materials, fingerprint: { ...materials.fingerprint,
    hashSemantics: manifest.hashSemantics ?? null,
    multipartManifestSha256: manifest.multipartManifestSha256 ?? null,
  } };
}
