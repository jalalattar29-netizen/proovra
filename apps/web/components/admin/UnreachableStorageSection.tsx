/**
 * PRA-D-03 — the "unreachable storage" cohort on /admin/evidence-ops.
 *
 * Renders `unreachableStorage` from GET /v1/admin/evidence-health: each storage
 * location rows reference, whether this deployment can read it, the operator
 * action when it cannot, and how many records (by inventory class) and reaper
 * skips sit there. Counts and bucket names only — never keys, digests or
 * record content. `null` from the API means "not measured", never "clear".
 */
import { PageSection } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { Badge } from "../ui/Badge";

export type UnreachableStorageLocation = {
  bucket: string;
  kind: "PRIMARY" | "LEGACY_R2_READ_ONLY" | "UNKNOWN";
  configured: boolean;
  writable: boolean;
  readable: "YES" | "CONFIGURED_NOT_PROBED" | "NO";
  diagnostic: string | null;
  action: string | null;
  rows: Record<string, number>;
  records: null | {
    total: number;
    byClass: Record<string, number>;
    liveSealed: number;
    unsealed: number;
    neverUploadedDrafts?: number;
    reaperSkipped: number;
    reportsWithoutRecordedDigest?: number;
  };
  unreferencedObjects?: null | {
    status: "LISTED" | "TRUNCATED" | "LIST_FAILED";
    listedObjects: number;
    unreferencedByPrefix: Record<string, number>;
    unreferenced: number;
  };
};

export type UnreachableStorageCohortView = {
  locations: UnreachableStorageLocation[];
  unreachable: {
    locations: number;
    rows: number;
    records: number;
    liveSealedRecords: number;
    reports: number;
    parts: number;
  };
  reaperSkipped: { total: number; byReason: Record<string, number> };
  note: string;
};

const KIND_LABEL: Record<UnreachableStorageLocation["kind"], string> = {
  PRIMARY: "Primary",
  LEGACY_R2_READ_ONLY: "Legacy R2 (read-only)",
  UNKNOWN: "Unregistered",
};

const READABLE_LABEL: Record<UnreachableStorageLocation["readable"], string> = {
  YES: "Readable",
  CONFIGURED_NOT_PROBED: "Configured — presence not probed",
  NO: "Unreachable",
};

export function UnreachableStorageSection({ cohort }: { cohort: UnreachableStorageCohortView | null | undefined }) {
  if (cohort === undefined) return null;
  return (
    <PageSection
      title="Storage locations"
      description="Where stored objects live, and whether this deployment can read them. An unreachable location keeps its records visibly unavailable; nothing is moved or rewritten."
      data-testid="unreachable-storage-cohort"
    >
      {cohort === null ? (
        <Card variant="summary" padding="comfortable">
          <Badge tone="neutral" subtle>
            Not measured
          </Badge>
        </Card>
      ) : (
        <Card variant="summary" padding="comfortable">
          <p style={{ margin: "0 0 8px" }} data-testid="unreachable-storage-summary">
            {cohort.unreachable.locations === 0
              ? "Every storage location rows reference is readable by this deployment."
              : `${cohort.unreachable.records} record(s) — ${cohort.unreachable.liveSealedRecords} live sealed — and ${cohort.unreachable.rows} stored-object row(s) (${cohort.unreachable.reports} report(s), ${cohort.unreachable.parts} part(s)) are in ${cohort.unreachable.locations} unreachable location(s).`}
          </p>
          <p style={{ margin: "0 0 12px" }}>
            Capture reaper skipped (read-only or unregistered location): {cohort.reaperSkipped.total}
            {Object.keys(cohort.reaperSkipped.byReason).length > 0
              ? ` (${Object.entries(cohort.reaperSkipped.byReason)
                  .map(([reason, n]) => `${reason} ${n}`)
                  .join(", ")})`
              : ""}
          </p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {cohort.locations.map((l) => (
              <li key={l.bucket} data-storage-location={l.bucket} data-readable={l.readable} style={{ marginBottom: 8 }}>
                <strong>{l.bucket}</strong> — {KIND_LABEL[l.kind]}{" "}
                <Badge tone={l.readable === "NO" ? "risk" : l.readable === "YES" ? "verified" : "info"} subtle>
                  {READABLE_LABEL[l.readable]}
                </Badge>
                <div>
                  Rows: {Object.entries(l.rows)
                    .filter(([, n]) => n > 0)
                    .map(([t, n]) => `${t} ${n}`)
                    .join(", ") || "none"}
                </div>
                {l.records ? (
                  <div>
                    Records: {l.records.total} (soft-deleted {l.records.byClass.A_SOFT_DELETED ?? 0}, live workspace{" "}
                    {l.records.byClass.B_LIVE_TEAM ?? 0}, live personal {l.records.byClass.C_LIVE_TEAMLESS ?? 0}); live sealed{" "}
                    {l.records.liveSealed}; unsealed {l.records.unsealed}
                    {l.records.neverUploadedDrafts ? ` (never uploaded ${l.records.neverUploadedDrafts})` : ""}; reaper skipped{" "}
                    {l.records.reaperSkipped}
                    {l.records.reportsWithoutRecordedDigest
                      ? `; reports with no recorded digest ${l.records.reportsWithoutRecordedDigest} (at most size-verified, never proven)`
                      : ""}
                  </div>
                ) : null}
                {l.unreferencedObjects ? (
                  <div data-testid="unreferenced-objects">
                    {l.unreferencedObjects.status === "LIST_FAILED"
                      ? "Listing failed: unreferenced objects not measured."
                      : `Preserved but referenced by no row: ${l.unreferencedObjects.unreferenced} of ${l.unreferencedObjects.listedObjects} listed${
                          l.unreferencedObjects.status === "TRUNCATED" ? " (listing truncated)" : ""
                        }${
                          l.unreferencedObjects.unreferenced > 0
                            ? ` — ${Object.entries(l.unreferencedObjects.unreferencedByPrefix)
                                .map(([prefix, n]) => `${prefix} ${n}`)
                                .join(", ")}`
                            : ""
                        }. Never served.`}
                  </div>
                ) : null}
                {l.diagnostic ? (
                  <div>
                    <code>{l.diagnostic}</code> — {l.action}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <p style={{ margin: "12px 0 0", opacity: 0.8 }}>{cohort.note}</p>
        </Card>
      )}
    </PageSection>
  );
}
