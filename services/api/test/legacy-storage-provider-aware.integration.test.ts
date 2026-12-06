/**
 * PRA-D-03 — provider-aware, READ-ONLY access to the legacy R2 bucket, on live
 * PostgreSQL 16 and local MinIO. A second bucket on the same MinIO stands in
 * for Cloudflare R2 (same S3 API, path-style), registered as the legacy
 * location through LEGACY_R2_BUCKETS / LEGACY_S3_ENDPOINT / LEGACY_R2_* — the
 * same variables production will be given.
 *
 * Proves:
 *   - not configured: a legacy original is ACCESS_DENIED / LOCATION_NOT_CONFIGURED
 *     (an operator alert, never "missing"); a listing gets no link instead of a
 *     failed page; integrity verification answers UNAVAILABLE, not MISSING;
 *   - configured: originals, parts and reports read through the legacy client;
 *     the presigned URL names the legacy endpoint and the recorded version; the
 *     worker's integrity check verifies the recorded SHA-256 (single file and
 *     multipart) and classifies DIGEST_MISMATCH and OBJECT_VERSION_MISSING;
 *     a missing object / version is NOT_FOUND, wrong credentials ACCESS_DENIED;
 *   - nothing can be written, deleted or presigned for upload there, through
 *     either client, and the object is unchanged afterwards;
 *   - the capture reaper stamps an unsealed released draft in that bucket as
 *     skipped (no listing, no delete), does not reselect it on the next run,
 *     re-evaluates it after the interval, and still sweeps a primary-bucket draft;
 *   - the admin cohort counts the location and its records;
 *   - the primary (AWS-side) path is unchanged.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";

import {
  CreateBucketCommand,
  GetObjectCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function readAll(stream: NodeJS.ReadableStream | Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream as AsyncIterable<Buffer | string>) chunks.push(typeof c === "string" ? Buffer.from(c) : Buffer.from(c));
  return Buffer.concat(chunks);
}

describe("PRA-D-03 legacy storage: provider-aware, read-only (live PostgreSQL 16, local MinIO)", () => {
  let harness: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let api: typeof import("../src/storage.js");
  let worker: typeof import("../../worker/src/storage.js");
  let integrity: typeof import("../../worker/src/integrity-recheck.js");
  let reaper: typeof import("../../worker/src/capture-reaper.js");
  let cohortSvc: typeof import("../src/services/admin/unreachable-storage-cohort.service.js");
  let locations: typeof import("../src/storage-locations.js");
  let admin: S3Client;

  const tag = randomUUID().slice(0, 8);
  const legacyBucket = `w7-legacy-${tag}`;
  const original = randomBytes(5_000);
  const originalV2 = randomBytes(5_000);
  const part0 = randomBytes(3_000);
  const part1 = randomBytes(2_000);
  const report = Buffer.from(`%PDF-1.4 legacy report ${tag}\n`);
  const K = {
    original: `evidence/o-${tag}/original`,
    part0: `evidence/m-${tag}/parts/0`,
    part1: `evidence/m-${tag}/parts/1`,
    report: `reports/o-${tag}/v1.pdf`,
    missing: `evidence/x-${tag}/original`,
    draft: `evidence/d-${tag}/original`,
  };
  let originalV1Id = "";
  const ids = { sealed: "", multipart: "", draft: "", primaryDraft: "" };
  const saved: Record<string, string | undefined> = {};
  const LEGACY_VARS = ["LEGACY_R2_BUCKETS", "LEGACY_S3_ENDPOINT", "LEGACY_R2_ACCESS_KEY_ID", "LEGACY_R2_SECRET_ACCESS_KEY", "LEGACY_R2_ACCOUNT_ID"];

  const configureLegacy = (secret = process.env.S3_SECRET_KEY!) => {
    process.env.LEGACY_S3_ENDPOINT = process.env.S3_ENDPOINT;
    process.env.LEGACY_R2_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY;
    process.env.LEGACY_R2_SECRET_ACCESS_KEY = secret;
  };
  const unconfigureLegacy = () => {
    delete process.env.LEGACY_S3_ENDPOINT;
    delete process.env.LEGACY_R2_ACCESS_KEY_ID;
    delete process.env.LEGACY_R2_SECRET_ACCESS_KEY;
    delete process.env.LEGACY_R2_ACCOUNT_ID;
  };

  async function evidence(over: Record<string, unknown>): Promise<string> {
    const A = harness.fixtures.teamA;
    const team = await prisma.team.findUniqueOrThrow({ where: { id: A.teamId }, select: { organizationId: true } });
    const row = await prisma.evidence.create({
      data: {
        title: `w7 ${tag}`,
        type: "PHOTO",
        status: "REPORTED" as never,
        lifecycleState: "ACTIVE" as never,
        teamId: A.teamId,
        organizationId: team.organizationId,
        ownerUserId: A.ownerUserId,
        storageBucket: legacyBucket,
        createdAt: new Date("2026-03-01T00:00:00Z"),
        ...over,
      } as never,
      select: { id: true },
    });
    return row.id;
  }

  beforeAll(async () => {
    for (const k of LEGACY_VARS) saved[k] = process.env[k];
    unconfigureLegacy();
    process.env.LEGACY_R2_BUCKETS = legacyBucket;

    const { bootIntegrationHarness } = await import("./integration-harness.js");
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    api = await import("../src/storage.js");
    worker = await import("../../worker/src/storage.js");
    integrity = await import("../../worker/src/integrity-recheck.js");
    reaper = await import("../../worker/src/capture-reaper.js");
    cohortSvc = await import("../src/services/admin/unreachable-storage-cohort.service.js");
    locations = await import("../src/storage-locations.js");

    // Seeding goes through a separate administrative client: the code under
    // test can never write to the legacy location.
    admin = new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY!, secretAccessKey: process.env.S3_SECRET_KEY! },
    });
    await admin.send(new CreateBucketCommand({ Bucket: legacyBucket }));
    await admin.send(new PutBucketVersioningCommand({ Bucket: legacyBucket, VersioningConfiguration: { Status: "Enabled" } }));
    await admin.send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET! })).catch(() => undefined);
    const put = async (Key: string, Body: Buffer) =>
      (await admin.send(new PutObjectCommand({ Bucket: legacyBucket, Key, Body }))).VersionId ?? null;
    originalV1Id = (await put(K.original, original))!;
    await put(K.original, originalV2); // a later version at the same key: the pinned one must still be served
    await put(K.part0, part0);
    await put(K.part1, part1);
    await put(K.report, report);
    await put(K.draft, randomBytes(100));
    // Preserved in the legacy store but referenced by no row (production: 26 package ZIPs).
    await put(`verification/u-${tag}/package.zip`, randomBytes(64));

    ids.sealed = await evidence({
      status: "REPORTED",
      storageKey: K.original,
      storageVersionId: originalV1Id,
      fileSha256: sha(original),
      hashSemantics: "single_file",
      sizeBytes: BigInt(original.length),
    });
    await prisma.report.create({
      data: { evidenceId: ids.sealed, version: 1, storageBucket: legacyBucket, storageKey: K.report, generatedAtUtc: new Date("2026-03-02T00:00:00Z"), sizeBytes: BigInt(report.length), pdfSha256: sha(report) } as never,
    });
    ids.multipart = await evidence({ status: "SIGNED", storageKey: null, hashSemantics: "multipart_composite", fileSha256: null });
    // A legacy report with no recorded digest (production: all 49).
    await prisma.report.create({
      data: { evidenceId: ids.multipart, version: 1, storageBucket: legacyBucket, storageKey: K.report, generatedAtUtc: new Date("2026-03-02T00:00:00Z"), sizeBytes: BigInt(report.length), pdfSha256: null } as never,
    });
    for (const [i, b, key] of [[0, part0, K.part0], [1, part1, K.part1]] as const) {
      await prisma.evidencePart.create({
        data: { evidenceId: ids.multipart, partIndex: i, storageBucket: legacyBucket, storageKey: key, sizeBytes: BigInt(b.length), sha256: sha(b) },
      });
    }
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    ids.draft = await evidence({ status: "UPLOADING", storageKey: K.draft, deletedAt: old, createdAt: old });
    ids.primaryDraft = await evidence({
      status: "UPLOADING",
      storageBucket: process.env.S3_BUCKET!,
      storageKey: `evidence/p-${tag}/original`,
      deletedAt: old,
      createdAt: old,
    });
  }, 180_000);

  afterAll(async () => {
    for (const k of LEGACY_VARS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    if (prisma) {
      const all = Object.values(ids).filter(Boolean);
      await prisma.report.deleteMany({ where: { evidenceId: { in: all } } }).catch(() => undefined);
      await prisma.evidencePart.deleteMany({ where: { evidenceId: { in: all } } }).catch(() => undefined);
      await prisma.evidence.deleteMany({ where: { id: { in: all } } }).catch(() => undefined);
    }
    await harness?.cleanup();
  });

  it("not configured: the legacy object is visibly unavailable with LOCATION_NOT_CONFIGURED — never 'missing'", async () => {
    unconfigureLegacy();
    const probe = await api.probeStoredObject({ bucket: legacyBucket, key: K.original, versionId: originalV1Id });
    expect(probe).toEqual({ state: "ACCESS_DENIED", diagnostic: "LOCATION_NOT_CONFIGURED" });
    const err = await api.getObjectStream({ bucket: legacyBucket, key: K.original }).catch((e: unknown) => e);
    expect(api.diagnoseStorageFailure(err)).toBe("LOCATION_NOT_CONFIGURED");
    expect(api.classifyStorageFailure(err)).toBe("ACCESS_DENIED");
    // A listing loses the link, not the page.
    await expect(api.presignGetObject({ bucket: legacyBucket, key: K.original })).rejects.toThrow(/LOCATION_NOT_CONFIGURED/);
    expect(await api.presignGetObject({ bucket: legacyBucket, key: K.original }).catch(api.nullWhenLocationUnreadable)).toBeNull();
    // Integrity verification: unavailable, never a missing-object verdict.
    const obs = await integrity.observeOriginalDigest(
      { id: ids.sealed, fileSha256: sha(original), storageBucket: legacyBucket, storageKey: K.original, storageVersionId: originalV1Id },
      [],
    );
    expect(obs).toMatchObject({ outcome: "UNAVAILABLE", failureCode: "STORAGE_UNAVAILABLE" });
  });

  it("configured: original (pinned version), parts and report are read through the legacy client with the recorded SHA-256 verified", async () => {
    configureLegacy();
    // Original — the pinned version, not the later one at the same key.
    const bytes = await readAll(await api.getObjectStream({ bucket: legacyBucket, key: K.original, versionId: originalV1Id }));
    expect(sha(bytes)).toBe(sha(original));
    const latest = await readAll(await api.getObjectStream({ bucket: legacyBucket, key: K.original }));
    expect(sha(latest)).toBe(sha(originalV2));
    expect(await api.probeStoredObject({ bucket: legacyBucket, key: K.original, versionId: originalV1Id })).toEqual({
      state: "PRESENT",
      sizeBytes: original.length,
    });
    // Download link: signed for the legacy endpoint, pinned to the recorded version, serves those bytes.
    const url = await api.presignGetObject({ bucket: legacyBucket, key: K.original, versionId: originalV1Id });
    expect(url.startsWith(process.env.LEGACY_S3_ENDPOINT!)).toBe(true);
    expect(url).toContain(`versionId=${encodeURIComponent(originalV1Id)}`);
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(sha(Buffer.from(await res.arrayBuffer()))).toBe(sha(original));
    // Report — the stored PDF matches reports.pdf_sha256.
    const rep = await prisma.report.findFirstOrThrow({ where: { evidenceId: ids.sealed }, select: { storageBucket: true, storageKey: true, pdfSha256: true } });
    const pdf = await readAll(await api.getObjectStream({ bucket: rep.storageBucket, key: rep.storageKey }));
    expect(sha(pdf)).toBe(rep.pdfSha256);
    const head = await worker.headObject({ bucket: rep.storageBucket, key: rep.storageKey });
    expect(head.sizeBytes).toBe(report.length);
    // Verification (worker integrity check): single file and multipart, against the recorded digests.
    const single = await integrity.observeOriginalDigest(
      { id: ids.sealed, fileSha256: sha(original), storageBucket: legacyBucket, storageKey: K.original, storageVersionId: originalV1Id },
      [],
    );
    expect(single).toMatchObject({ outcome: "VERIFIED", failureCode: null, checkedDigest: sha(original) });
    const parts = await prisma.evidencePart.findMany({ where: { evidenceId: ids.multipart }, orderBy: { partIndex: "asc" } });
    const composite = integrity.compositeSha256(parts.map((p) => p.sha256!));
    const multi = await integrity.observeOriginalDigest(
      { id: ids.multipart, fileSha256: composite, storageBucket: legacyBucket, storageKey: null, storageVersionId: null },
      parts.map((p) => ({ partIndex: p.partIndex, sha256: p.sha256, storageBucket: p.storageBucket, storageKey: p.storageKey, storageVersionId: p.storageVersionId })),
    );
    expect(multi).toMatchObject({ outcome: "VERIFIED", checkedDigest: composite });
    // Legacy single-part records recorded the pipe composite over their one part
    // (sha256(partSha)), not the bare part digest: verified per part, then the composite.
    const onePart = await integrity.observeOriginalDigest(
      { id: ids.multipart, fileSha256: integrity.compositeSha256([sha(part0)]), storageBucket: legacyBucket, storageKey: `evidence/m-${tag}/original`, storageVersionId: null },
      [{ partIndex: 0, sha256: sha(part0), storageBucket: legacyBucket, storageKey: K.part0, storageVersionId: null }],
    );
    expect(onePart).toMatchObject({ outcome: "VERIFIED" });
    // The record's own /original key does not exist for a multipart record: never read.
    expect(onePart.checkedObjects.map((o) => o.partIndex)).toEqual([0]);
  });

  it("configured: digest mismatch, missing object, missing version and access denied are each classified", async () => {
    configureLegacy();
    // The recorded digest disagrees with the stored bytes.
    const mismatch = await integrity.observeOriginalDigest(
      { id: ids.sealed, fileSha256: sha(randomBytes(8)), storageBucket: legacyBucket, storageKey: K.original, storageVersionId: originalV1Id },
      [],
    );
    expect(mismatch).toMatchObject({ outcome: "FAILED", failureCode: "DIGEST_MISMATCH" });
    // Missing object.
    expect(await api.probeStoredObject({ bucket: legacyBucket, key: K.missing })).toEqual({ state: "NOT_FOUND", diagnostic: "OBJECT_OR_VERSION_MISSING" });
    const gone = await integrity.observeOriginalDigest(
      { id: ids.sealed, fileSha256: sha(original), storageBucket: legacyBucket, storageKey: K.missing, storageVersionId: null },
      [],
    );
    expect(gone).toMatchObject({ outcome: "FAILED", failureCode: "OBJECT_VERSION_MISSING" });
    // Missing recorded version (a well-formed id the store never issued).
    const missingVersion = await api.probeStoredObject({ bucket: legacyBucket, key: K.original, versionId: randomUUID() });
    expect(missingVersion.state).toBe("NOT_FOUND");
    // Wrong credentials: the provider refuses — ACCESS_DENIED, never "missing".
    configureLegacy("not-the-secret");
    expect(await api.probeStoredObject({ bucket: legacyBucket, key: K.original, versionId: originalV1Id })).toEqual({
      state: "ACCESS_DENIED",
      diagnostic: "ACCESS_DENIED",
    });
    configureLegacy();
  });

  it("nothing can be written, deleted or presigned for upload at the legacy location; the object is unchanged", async () => {
    configureLegacy();
    const refusedWith = async (p: Promise<unknown>) => {
      const e = await p.then(() => null, (x: unknown) => x);
      expect(locations.isStorageLocationError(e)).toBe(true);
      return (e as InstanceType<typeof locations.StorageLocationError>).diagnostic;
    };
    expect(await refusedWith(api.putObjectBuffer({ bucket: legacyBucket, key: K.original, body: Buffer.from("x"), contentType: "text/plain" }))).toBe("READ_ONLY_LOCATION");
    expect(await refusedWith(api.presignPutObject({ bucket: legacyBucket, key: K.original, contentType: "text/plain" }))).toBe("READ_ONLY_LOCATION");
    expect(await refusedWith(api.copyObjectStorageClass({ bucket: legacyBucket, key: K.original, storageClass: "GLACIER" }))).toBe("READ_ONLY_LOCATION");
    expect(await refusedWith(worker.putObjectBuffer({ bucket: legacyBucket, key: K.original, body: Buffer.from("x"), contentType: "text/plain" }))).toBe("READ_ONLY_LOCATION");
    // The worker lists through the primary client only: a legacy listing is refused there.
    expect(await refusedWith(worker.listObjects({ bucket: legacyBucket, prefix: "evidence/" }))).toBe("ROUTING_REQUIRED");
    const removal = await worker.deleteObjectVersions({ bucket: legacyBucket, key: K.original }).then(
      (r) => r,
      (e: unknown) => e,
    );
    // Either refused outright or reported as not removed: never a deletion.
    if (!locations.isStorageLocationError(removal)) expect((removal as { deletedVersions: number }).deletedVersions).toBe(0);
    // The legacy client itself refuses writes.
    const legacy = locations.legacyR2ReadOnlyClient()!;
    expect(await refusedWith(legacy.send(new PutObjectCommand({ Bucket: legacyBucket, Key: K.original, Body: "x" }) as never))).toBe("READ_ONLY_LOCATION");
    // Unchanged: both versions still there, the pinned one byte-identical.
    const pinned = await admin.send(new GetObjectCommand({ Bucket: legacyBucket, Key: K.original, VersionId: originalV1Id }));
    expect(sha(await readAll(pinned.Body as Readable))).toBe(sha(original));
    const now = await admin.send(new GetObjectCommand({ Bucket: legacyBucket, Key: K.original }));
    expect(sha(await readAll(now.Body as Readable))).toBe(sha(originalV2));
  });

  it("the capture reaper skips (and stamps) a released draft at the read-only location — no listing, no delete, no retry storm", async () => {
    configureLegacy();
    const deleted: Array<{ bucket: string; key: string }> = [];
    const listed: string[] = [];
    const deleteObject = async (o: { bucket: string; key: string; versionId?: string | null }) => {
      deleted.push({ bucket: o.bucket, key: o.key });
      return { deletedVersions: 1, retainedVersions: 0, failed: 0 } as never;
    };
    const listKeys = async ({ bucket, prefix }: { bucket: string; prefix: string }) => {
      listed.push(`${bucket}/${prefix}`);
      return [];
    };
    const run = () => reaper.removeReleasedReservationObjects({ deleteObject, listKeys, bucket: process.env.S3_BUCKET!, batchSize: 1000 });

    const first = await run();
    expect(first.skippedUnwritableLocation).toBeGreaterThanOrEqual(1);
    expect(deleted.filter((d) => d.bucket === legacyBucket)).toEqual([]);
    expect(listed.filter((l) => l.startsWith(`${legacyBucket}/`))).toEqual([]);
    const stamped = await prisma.evidence.findUniqueOrThrow({
      where: { id: ids.draft },
      select: { releasedObjectsSkippedAtUtc: true, releasedObjectsSkipReason: true, releasedObjectsRemovedAtUtc: true, deletedAt: true },
    });
    expect(stamped.releasedObjectsSkipReason).toBe("READ_ONLY_LOCATION");
    expect(stamped.releasedObjectsSkippedAtUtc).not.toBeNull();
    expect(stamped.releasedObjectsRemovedAtUtc).toBeNull(); // never claimed removed
    // The primary-bucket draft in the same run is swept as before.
    expect(deleted).toContainEqual({ bucket: process.env.S3_BUCKET!, key: `evidence/p-${tag}/original` });
    expect((await prisma.evidence.findUniqueOrThrow({ where: { id: ids.primaryDraft }, select: { releasedObjectsRemovedAtUtc: true } })).releasedObjectsRemovedAtUtc).not.toBeNull();

    // The next run does not reselect it.
    const firstSkippedAt = stamped.releasedObjectsSkippedAtUtc!;
    await run();
    expect(
      (await prisma.evidence.findUniqueOrThrow({ where: { id: ids.draft }, select: { releasedObjectsSkippedAtUtc: true } })).releasedObjectsSkippedAtUtc,
    ).toEqual(firstSkippedAt);

    // After the re-check interval it is re-evaluated (registry only) and stamped again — still never deleted.
    const stale = new Date(Date.now() - reaper.RELEASED_OBJECTS_SKIP_RECHECK_MS - 60_000);
    await prisma.evidence.update({ where: { id: ids.draft }, data: { releasedObjectsSkippedAtUtc: stale } });
    await run();
    const again = await prisma.evidence.findUniqueOrThrow({ where: { id: ids.draft }, select: { releasedObjectsSkippedAtUtc: true, releasedObjectsRemovedAtUtc: true } });
    expect(again.releasedObjectsSkippedAtUtc!.getTime()).toBeGreaterThan(stale.getTime());
    expect(again.releasedObjectsRemovedAtUtc).toBeNull();
    expect(deleted.filter((d) => d.bucket === legacyBucket)).toEqual([]);
    // Its object is still at the legacy location.
    await expect(admin.send(new GetObjectCommand({ Bucket: legacyBucket, Key: K.draft }))).resolves.toBeTruthy();
  });

  it("the admin cohort names the location, whether it is readable, and its records", async () => {
    const base = { ...process.env };
    delete base.LEGACY_S3_ENDPOINT;
    delete base.LEGACY_R2_ACCESS_KEY_ID;
    delete base.LEGACY_R2_SECRET_ACCESS_KEY;
    const down = await cohortSvc.buildUnreachableStorageCohort(prisma, base);
    const loc = down.locations.find((l) => l.bucket === legacyBucket)!;
    expect(loc).toMatchObject({ kind: "LEGACY_R2_READ_ONLY", readable: "NO", diagnostic: "LOCATION_NOT_CONFIGURED", writable: false });
    expect(loc.action).toContain("LEGACY_R2_ACCESS_KEY_ID");
    // The multipart record names the bucket but keeps no object of its own.
    expect(loc.rows).toMatchObject({ evidence: 2, evidence_parts: 2, reports: 2 });
    expect(loc.records).toMatchObject({
      total: 3,
      liveSealed: 2,
      unsealed: 1,
      neverUploadedDrafts: 1,
      reaperSkipped: 1,
      reportsWithoutRecordedDigest: 1,
      byClass: { A_SOFT_DELETED: 1, B_LIVE_TEAM: 2, C_LIVE_TEAMLESS: 0 },
    });
    expect(loc.unreferencedObjects).toBeNull(); // not configured: not listed
    expect(down.unreachable.locations).toBeGreaterThanOrEqual(1);
    expect(down.reaperSkipped.byReason.READ_ONLY_LOCATION).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(down)).not.toContain(K.original); // no keys
    const up = await cohortSvc.buildUnreachableStorageCohort(prisma, {
      ...base,
      LEGACY_S3_ENDPOINT: process.env.S3_ENDPOINT,
      LEGACY_R2_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY,
      LEGACY_R2_SECRET_ACCESS_KEY: process.env.S3_SECRET_KEY,
    });
    const upLoc = up.locations.find((l) => l.bucket === legacyBucket)!;
    expect(upLoc).toMatchObject({ readable: "CONFIGURED_NOT_PROBED", diagnostic: null });
    // Only the object no row references is counted, by prefix; never its key.
    expect(upLoc.unreferencedObjects).toEqual({ status: "LISTED", listedObjects: 6, unreferencedByPrefix: { "verification/": 1 }, unreferenced: 1 });
    expect(JSON.stringify(up)).not.toContain(`u-${tag}`);
  });


  it("redaction reads the pinned legacy version and keeps the workspace boundary", async () => {
    configureLegacy();
    const { fetchEvidenceBytes } = await import(
      "../src/services/redaction/evidence-bytes.service.js"
    );
    const result = await fetchEvidenceBytes({
      prisma,
      teamId: harness.fixtures.teamA.teamId,
      evidenceId: ids.sealed,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error(result.reason);
    expect(sha(Buffer.from(result.bytes))).toBe(sha(original));
    expect(sha(Buffer.from(result.bytes))).not.toBe(sha(originalV2));

    const denied = await fetchEvidenceBytes({
      prisma,
      teamId: harness.fixtures.teamB.teamId,
      evidenceId: ids.sealed,
    });
    expect(denied).toMatchObject({
      ok: false,
      reason: "evidence_not_found_for_team",
    });
  });

  it("redaction does not fall back to primary when legacy credentials are absent", async () => {
    const { fetchEvidenceBytes } = await import(
      "../src/services/redaction/evidence-bytes.service.js"
    );
    unconfigureLegacy();
    try {
      expect(await fetchEvidenceBytes({
        prisma,
        teamId: harness.fixtures.teamA.teamId,
        evidenceId: ids.sealed,
      })).toMatchObject({ ok: false, denial: "ARTIFACT_NOT_REDACTABLE" });
    } finally {
      configureLegacy();
    }
  });

  it("redaction refuses legacy bytes that differ from the sealed digest", async () => {
    configureLegacy();
    const { fetchEvidenceBytes } = await import(
      "../src/services/redaction/evidence-bytes.service.js"
    );
    // A separate fixture starts with a mismatching recorded digest.
    // Never rewrite the identity of an already sealed record.
    const mismatchId = await evidence({
      status: "SIGNED",
      storageKey: K.original,
      storageVersionId: originalV1Id,
      fileSha256: "0".repeat(64),
      hashSemantics: "single_file",
      sizeBytes: BigInt(original.length),
    });
    try {
      expect(await fetchEvidenceBytes({
        prisma,
        teamId: harness.fixtures.teamA.teamId,
        evidenceId: mismatchId,
      })).toMatchObject({
        ok: false,
        reason: "stored_bytes_differ_from_sealed_digest",
      });
    } finally {
      await prisma.evidence.delete({ where: { id: mismatchId } });
    }
  });

  it("the primary path is unchanged: write, read, probe and presign on the primary bucket", async () => {
    const key = `evidence/primary-${tag}/original`;
    const body = randomBytes(1_000);
    await api.putObjectBuffer({ bucket: process.env.S3_BUCKET!, key, body, contentType: "application/octet-stream" });
    expect(sha(await readAll(await api.getObjectStream({ bucket: process.env.S3_BUCKET!, key })))).toBe(sha(body));
    expect(await api.probeStoredObject({ bucket: process.env.S3_BUCKET!, key })).toEqual({ state: "PRESENT", sizeBytes: body.length });
    const url = await api.presignGetObject({ bucket: process.env.S3_BUCKET!, key });
    expect(url.startsWith(process.env.S3_ENDPOINT!)).toBe(true);
    expect(sha(await readAll(await worker.getObjectStream({ bucket: process.env.S3_BUCKET!, key }) as unknown as Readable))).toBe(sha(body));
  });
});
