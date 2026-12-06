/**
 * PRA-D-03 — THE "UNREACHABLE STORAGE" COHORT (evidence-ops).
 *
 * Every bucket a row records is resolved through the storage-location registry
 * (src/storage-locations.ts). A location this process cannot read — the legacy
 * R2 store with no LEGACY_R2_* credentials, or a bucket no registry entry names
 * — keeps its objects VISIBLY unavailable, and this projection says how many
 * rows and records that is, in the same classes the read-only legacy inventory
 * uses (A_SOFT_DELETED / B_LIVE_TEAM / C_LIVE_TEAMLESS), plus the capture
 * reaper's skip state.
 *
 * READ-ONLY. Counts come from the database (one `SET TRANSACTION READ ONLY` per
 * read). A configured legacy location is reported as CONFIGURED_NOT_PROBED:
 * object presence and digests are proven per object by
 * `legacy-bucket-object-locator`, never assumed here. The one storage call is a
 * bounded, read-only LISTING of a configured legacy location, to count objects
 * that are preserved there but referenced by no row (production, 2026-12-06:
 * 26 `verification/<id>/package.zip`). Those are never served — every read
 * path takes its key from a recorded row — and are reported by prefix only.
 *
 * Production facts this projection names (2026-12-06, read-only locator run):
 *   - never-uploaded drafts: unsealed records with no size and no digest whose
 *     object was never written. "Never uploaded", not "missing".
 *   - legacy reports carry no `pdf_sha256`: present and size-verified, digest
 *     not recorded — never shown as proven.
 *
 * No storage key, digest, title or other record content leaves this module:
 * bucket names, key prefixes and counts.
 */
import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import {
  collectExpectedObjects,
  collectLegacyRecords,
  readOnly,
  type LegacyRecordClass,
} from "../ops/legacy-bucket-inventory.js";
import {
  STORAGE_DIAGNOSTIC_ACTIONS,
  legacyR2ReadOnlyClient,
  resolveStorageLocation,
  type StorageDiagnostic,
  type StorageLocationKind,
} from "../../storage-locations.js";

const TABLES = ["evidence", "evidence_parts", "reports", "verification_packages", "evidence_part_derived_assets"] as const;
type Table = (typeof TABLES)[number];

/** At most this many non-primary locations are broken down per record (production has one). */
const MAX_DETAILED_LOCATIONS = 10;
/** The unreferenced-object listing: at most this many pages of 1,000 keys, each bounded in time. */
const MAX_LIST_PAGES = 10;
const LIST_PAGE_TIMEOUT_MS = 5_000;

export type UnreferencedObjects = {
  status: "LISTED" | "TRUNCATED" | "LIST_FAILED";
  listedObjects: number;
  /** Objects no row references, by top-level key prefix (e.g. "verification/"). */
  unreferencedByPrefix: Record<string, number>;
  unreferenced: number;
};

export type StorageLocationReadability = "YES" | "CONFIGURED_NOT_PROBED" | "NO";

export type StorageLocationCohort = {
  bucket: string;
  kind: StorageLocationKind;
  configured: boolean;
  writable: boolean;
  readable: StorageLocationReadability;
  diagnostic: StorageDiagnostic | null;
  action: string | null;
  rows: Record<Table, number>;
  /** Non-primary locations only: the records that reference it, by inventory class. */
  records: null | {
    total: number;
    byClass: Record<LegacyRecordClass, number>;
    liveSealed: number;
    unsealed: number;
    /** Unsealed drafts with no size and no digest: the object was never uploaded (not "missing"). */
    neverUploadedDrafts: number;
    reaperSkipped: number;
    /** Reports at the location with no recorded pdf_sha256: "present, size-verified, digest not recorded" at best. */
    reportsWithoutRecordedDigest: number;
  };
  /** A configured legacy location only; null when it was not listed. */
  unreferencedObjects: UnreferencedObjects | null;
};

export type UnreachableStorageCohort = {
  locations: StorageLocationCohort[];
  /** Totals over the locations whose `readable` is NO. */
  unreachable: {
    locations: number;
    rows: number;
    records: number;
    liveSealedRecords: number;
    reports: number;
    parts: number;
  };
  /** Released drafts the capture reaper stamped skipped (any location), by reason. */
  reaperSkipped: { total: number; byReason: Record<string, number> };
  note: string;
};

async function listUnreferenced(
  client: PrismaClient,
  bucket: string,
  env: Record<string, string | undefined>,
): Promise<UnreferencedObjects | null> {
  const legacy = legacyR2ReadOnlyClient(env);
  if (!legacy) return null;
  const recorded = new Set((await collectExpectedObjects(client, bucket)).map((o) => o.key));
  const byPrefix: Record<string, number> = {};
  let listed = 0;
  let token: string | undefined;
  let status: UnreferencedObjects["status"] = "LISTED";
  try {
    for (let page = 0; ; page++) {
      if (page >= MAX_LIST_PAGES) {
        status = "TRUNCATED";
        break;
      }
      const res = await legacy.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token, MaxKeys: 1000 }), {
        abortSignal: AbortSignal.timeout(LIST_PAGE_TIMEOUT_MS),
      });
      for (const o of res.Contents ?? []) {
        if (typeof o.Key !== "string") continue;
        listed++;
        if (recorded.has(o.Key)) continue;
        const prefix = o.Key.includes("/") ? `${o.Key.split("/")[0]}/` : "(root)";
        byPrefix[prefix] = (byPrefix[prefix] ?? 0) + 1;
      }
      if (!res.IsTruncated || !res.NextContinuationToken) break;
      token = res.NextContinuationToken;
    }
  } catch {
    return { status: "LIST_FAILED", listedObjects: listed, unreferencedByPrefix: {}, unreferenced: 0 };
  }
  return {
    status,
    listedObjects: listed,
    unreferencedByPrefix: byPrefix,
    unreferenced: Object.values(byPrefix).reduce((a, n) => a + n, 0),
  };
}

function emptyRows(): Record<Table, number> {
  return { evidence: 0, evidence_parts: 0, reports: 0, verification_packages: 0, evidence_part_derived_assets: 0 };
}

export async function buildUnreachableStorageCohort(
  client: PrismaClient = defaultPrisma,
  env: Record<string, string | undefined> = process.env,
): Promise<UnreachableStorageCohort> {
  const counts = await readOnly(client, (tx) =>
    tx.$queryRaw<Array<{ t: Table; bucket: string; n: bigint }>>`
      SELECT 'evidence' AS t, storage_bucket AS bucket, count(*) AS n
        FROM evidence WHERE storage_bucket IS NOT NULL AND storage_key IS NOT NULL GROUP BY storage_bucket
      UNION ALL
      SELECT 'evidence_parts', storage_bucket, count(*) FROM evidence_parts GROUP BY storage_bucket
      UNION ALL
      SELECT 'reports', storage_bucket, count(*) FROM reports GROUP BY storage_bucket
      UNION ALL
      SELECT 'verification_packages', storage_bucket, count(*)
        FROM verification_packages WHERE storage_bucket IS NOT NULL GROUP BY storage_bucket
      UNION ALL
      SELECT 'evidence_part_derived_assets', storage_bucket, count(*)
        FROM evidence_part_derived_assets WHERE storage_bucket IS NOT NULL AND storage_key IS NOT NULL GROUP BY storage_bucket`,
  );
  const skipped = await readOnly(client, (tx) =>
    tx.$queryRaw<Array<{ reason: string; n: bigint }>>`
      SELECT released_objects_skip_reason AS reason, count(*) AS n
        FROM evidence WHERE released_objects_skip_reason IS NOT NULL GROUP BY released_objects_skip_reason`,
  );

  const byBucket = new Map<string, Record<Table, number>>();
  for (const c of counts) {
    if (!c.bucket) continue;
    const rows = byBucket.get(c.bucket) ?? emptyRows();
    rows[c.t] += Number(c.n);
    byBucket.set(c.bucket, rows);
  }

  const locations: StorageLocationCohort[] = [];
  let detailed = 0;
  for (const [bucket, rows] of [...byBucket.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const loc = resolveStorageLocation(bucket, env);
    const readable: StorageLocationReadability =
      loc.kind === "PRIMARY" ? "YES" : loc.kind === "LEGACY_R2_READ_ONLY" && loc.configured ? "CONFIGURED_NOT_PROBED" : "NO";
    const diagnostic: StorageDiagnostic | null =
      readable !== "NO" ? null : loc.kind === "UNKNOWN" ? "UNKNOWN_LOCATION" : "LOCATION_NOT_CONFIGURED";
    let records: StorageLocationCohort["records"] = null;
    let unreferencedObjects: UnreferencedObjects | null = null;
    if (loc.kind !== "PRIMARY" && detailed < MAX_DETAILED_LOCATIONS) {
      detailed++;
      const recs = await collectLegacyRecords(client, bucket);
      const byClass: Record<LegacyRecordClass, number> = { A_SOFT_DELETED: 0, B_LIVE_TEAM: 0, C_LIVE_TEAMLESS: 0 };
      for (const r of recs) byClass[r.class]++;
      const ids = recs.filter((r) => !r.sealed).map((r) => r.evidenceId);
      const reaperSkipped =
        ids.length === 0
          ? 0
          : await client.evidence.count({ where: { id: { in: ids }, releasedObjectsSkipReason: { not: null } } });
      const reportsWithoutRecordedDigest = await client.report.count({ where: { storageBucket: bucket, pdfSha256: null } });
      records = {
        total: recs.length,
        byClass,
        liveSealed: recs.filter((r) => r.sealed && !r.softDeleted).length,
        unsealed: ids.length,
        neverUploadedDrafts: recs.filter((r) => !r.sealed && r.sizeBytes === null && !r.hasFileSha256).length,
        reaperSkipped,
        reportsWithoutRecordedDigest,
      };
      if (loc.kind === "LEGACY_R2_READ_ONLY" && loc.configured) {
        unreferencedObjects = await listUnreferenced(client, bucket, env);
      }
    }
    locations.push({
      bucket,
      kind: loc.kind,
      configured: loc.configured,
      writable: loc.writable,
      readable,
      diagnostic,
      action: diagnostic ? STORAGE_DIAGNOSTIC_ACTIONS[diagnostic] : null,
      rows,
      records,
      unreferencedObjects,
    });
  }

  const down = locations.filter((l) => l.readable === "NO");
  const sum = (f: (l: StorageLocationCohort) => number) => down.reduce((a, l) => a + f(l), 0);
  const byReason: Record<string, number> = {};
  for (const s of skipped) byReason[s.reason] = Number(s.n);

  return {
    locations,
    unreachable: {
      locations: down.length,
      rows: sum((l) => Object.values(l.rows).reduce((a, n) => a + n, 0)),
      records: sum((l) => l.records?.total ?? 0),
      liveSealedRecords: sum((l) => l.records?.liveSealed ?? 0),
      reports: sum((l) => l.rows.reports),
      parts: sum((l) => l.rows.evidence_parts),
    },
    reaperSkipped: { total: Object.values(byReason).reduce((a, n) => a + n, 0), byReason },
    note:
      "Counts come from the database, plus a read-only listing of a configured legacy location to count objects no row references (preserved, never served). Object presence and SHA-256 are not probed here: run legacy-bucket-object-locator. Legacy reports without a recorded digest are at most size-verified.",
  };
}
