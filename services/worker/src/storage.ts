import {
  S3Client,
  GetObjectCommand,
  GetObjectLockConfigurationCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  PutObjectRetentionCommand,
  type ObjectLockMode,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import {
  createVersionAwareDestructionPort,
  newObjectLock,
  removeObjectVersions,
  type VersionedObjectRemoval,
} from "@proovra/shared-runtime";
import { env } from "./config.js";
// PRA-D-03 — each bucket is read through the provider that holds it.
import {
  StorageLocationError,
  installPrimaryLocationGuard,
  isStorageLocationError,
  readClientFor,
  resolveStorageLocation,
  type StorageLocation,
} from "./storage-locations.js";

export { StorageLocationError, isStorageLocationError, resolveStorageLocation, type StorageLocation };
// Phase O1.4 — instrument S3 calls with bounded PROOVRA spans so the
// API → S3 latency / failure surface is visible in Grafana alongside
// the parent business span. Attributes are bounded: bucket name +
// object-key prefix (first 32 chars) + size. NEVER the body bytes,
// NEVER the full signed URL, NEVER the AWS credentials.
import { PROOVRA_SPAN_NAMES, withProovraSpan, withProovraSpanSync } from "./otel.js";

function boundedKeyAttr(key: string): string {
  return key.length > 64 ? key.slice(0, 64) + "…" : key;
}

function clean(value: string | null | undefined): string | null {
  if (typeof value !== "string") return value ?? null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function mustClean(value: string | null | undefined, fieldName: string): string {
  const trimmed = clean(value);
  if (!trimmed) {
    throw new Error(`${fieldName} is required`);
  }
  return trimmed;
}

function requireTls(endpoint: string | null) {
  if (!endpoint) return;

  const allowInsecure = process.env.S3_ALLOW_INSECURE === "true";
  if (
    process.env.NODE_ENV === "production" &&
    endpoint.startsWith("http://") &&
    !allowInsecure
  ) {
    throw new Error("S3_ENDPOINT must use https in production");
  }
}

function readForcePathStyle(endpoint: string | null): boolean {
  const raw = clean(process.env.S3_FORCE_PATH_STYLE)?.toLowerCase();

  if (raw === "true") return true;
  if (raw === "false") return false;

  // default:
  // - custom endpoint (MinIO/R2/etc) => true
  // - native AWS S3 => false
  return Boolean(endpoint);
}

export function normalizeContentType(contentType: string): string {
  const trimmed = contentType.trim().toLowerCase();

  if (!trimmed) return "application/octet-stream";
  if (trimmed.length > 128) return "application/octet-stream";
  if (/[\r\n]/.test(trimmed)) return "application/octet-stream";
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(trimmed)) {
    return "application/octet-stream";
  }

  return trimmed;
}

export function normalizeMetadata(
  metadata?: Record<string, string | null | undefined>
): Record<string, string> | undefined {
  if (!metadata) return undefined;

  const out: Record<string, string> = {};

  for (const [key, value] of Object.entries(metadata)) {
    const normalizedKey = key.trim().toLowerCase();
    const normalizedValue = clean(value);

    if (!normalizedKey || !normalizedValue) continue;
    if (normalizedKey.length > 128) continue;
    if (normalizedValue.length > 1024) continue;
    if (/[\r\n]/.test(normalizedKey) || /[\r\n]/.test(normalizedValue)) continue;

    out[normalizedKey] = normalizedValue;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function isObjectTaggingEnabled(): boolean {
  return clean(process.env.S3_ENABLE_OBJECT_TAGGING)?.toLowerCase() === "true";
}

export function normalizeTagging(
  tags?: Record<string, string | null | undefined>
): string | undefined {
  if (!tags) return undefined;
  if (!isObjectTaggingEnabled()) return undefined;

  const parts: string[] = [];

  for (const [key, value] of Object.entries(tags)) {
    const k = clean(key);
    const v = clean(value);
    if (!k || !v) continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  }

  return parts.length > 0 ? parts.join("&") : undefined;
}

export function isObjectLockEnabled(): boolean {
  return clean(process.env.S3_OBJECT_LOCK_ENABLED)?.toLowerCase() === "true";
}

/**
 * WHY THERE IS NO `legalHold` HERE ANY MORE (2026-08-24).
 *
 * Mirror of the API copy — see `services/api/src/storage.ts` for the full
 * reasoning. In short: `S3_OBJECT_LOCK_LEGAL_HOLD` is `OFF` in production and
 * `"OFF"` is truthy, so every finalized object was actively stamped with a
 * legal-hold status the application had never decided; and setting the variable
 * to `ON` would have placed NATIVE holds that this codebase cannot release,
 * because it persists no S3 VersionId and has no release path. On a
 * COMPLIANCE bucket that is permanent.
 *
 * Object Lock RETENTION is untouched and still applied to every object.
 */
export function readObjectLockDefaults(): {
  mode?: ObjectLockMode;
  retainUntilDate?: Date;
} {
  // THE EIGHT-YEAR CONTRACT (2026-10-15): one resolver owns mode and
  // duration for every writer (`@proovra/shared-runtime` object-retention).
  const lock = newObjectLock();
  if (!lock) return {};
  return { mode: lock.mode as ObjectLockMode, retainUntilDate: lock.retainUntil };
}

/** A record-resolved lock (`resolveEvidenceObjectRetention`), passed through to S3. */
export type ResolvedObjectLock = { mode: "GOVERNANCE" | "COMPLIANCE"; retainUntil: Date };

function sha256Base64(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("base64");
}

function md5Base64(buffer: Buffer): string {
  return createHash("md5").update(buffer).digest("base64");
}

function buildS3ClientConfig(): S3ClientConfig {
  const endpoint = clean(env.S3_ENDPOINT);
  requireTls(endpoint);

  const config: S3ClientConfig = {
    region: mustClean(env.S3_REGION, "S3_REGION"),
    credentials: {
      accessKeyId: mustClean(env.S3_ACCESS_KEY, "S3_ACCESS_KEY"),
      secretAccessKey: mustClean(env.S3_SECRET_KEY, "S3_SECRET_KEY"),
    },
    forcePathStyle: readForcePathStyle(endpoint),
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    /*
     * AUD-0023 — BOUNDED. With no timeouts, a storage call that stalled (the
     * endpoint paused, a half-open socket) never failed: the worker waited 5
     * minutes 12 seconds without claiming work, and a job could wait past its
     * own retry budget. A connection must open within S3_CONNECTION_TIMEOUT_MS
     * and a socket may sit idle for at most S3_SOCKET_TIMEOUT_MS; the call then
     * fails and the job retries under its policy. The socket timeout is IDLE
     * time, not total time, so a large transfer that keeps moving is unaffected.
     */
    requestHandler: {
      connectionTimeout: storageTimeoutMs(process.env.S3_CONNECTION_TIMEOUT_MS, 5_000),
      requestTimeout: storageTimeoutMs(process.env.S3_SOCKET_TIMEOUT_MS, 60_000),
      // Without it the SDK only WARNS when the socket timeout passes and keeps waiting.
      throwOnRequestTimeout: true,
    },
  };

  if (endpoint) {
    config.endpoint = endpoint;
  }

  return config;
}

/** A positive millisecond setting, or the default. */
export function storageTimeoutMs(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export const s3 = new S3Client(buildS3ClientConfig());

/*
 * PRA-D-03 — the primary client serves the primary location only: a command
 * naming a legacy (read-only) or unregistered bucket is refused before it is
 * sent. Removals, listings and writes therefore never reach a legacy object.
 */
installPrimaryLocationGuard(s3);

/** The client a READ of this bucket goes through (primary, or the read-only legacy one). */
function readClient(bucket: string, operation: string): S3Client {
  return readClientFor(bucket, s3, operation);
}

/** The shared version-aware port over this process's client (removals). */
const versionPort = createVersionAwareDestructionPort({
  client: s3,
  ListObjectVersionsCommand: ListObjectVersionsCommand as never,
  HeadObjectCommand: HeadObjectCommand as never,
  DeleteObjectCommand: DeleteObjectCommand as never,
});

export async function getObjectStream(params: {
  bucket: string;
  key: string;
  /** (2026-09-29, D14) Read exactly this recorded version when there is one. */
  versionId?: string | null;
}) {
  const bucket = mustClean(params.bucket, "bucket");
  const key = mustClean(params.key, "key");
  const versionId = params.versionId?.trim() || null;

  // Phase O1.4 — bounded S3 span. Attributes carry the bucket +
  // bounded key prefix only; never body bytes or signed URLs.
  return withProovraSpan(
    PROOVRA_SPAN_NAMES.S3_GET_OBJECT,
    {
      "proovra.bucket": bucket,
      "proovra.s3.key_prefix": boundedKeyAttr(key),
      "proovra.operation": "get_object",
    },
    async () => {
      const res = await readClient(bucket, "GetObjectCommand").send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ...(versionId ? { VersionId: versionId } : {}),
        })
      );

      if (!res.Body) throw new Error("S3 returned empty body");
      return res.Body;
    },
  );
}

/**
 * Phase 31.8 — bounded byte range fetch. Used by the EXIF extractor
 * job to pull only the first few KB of an image (EXIF data lives at
 * the start of JPEG/TIFF). Range is an HTTP byte range string like
 * "bytes=0-65535". Returns the bytes as a Buffer.
 *
 * NEVER mutates the object. NEVER touches retention. Read-only.
 */
export async function getObjectRange(params: {
  bucket: string;
  key: string;
  range: string;
  /** (2026-10-20, AUD-38) read this version (the sealed one), not the latest. */
  versionId?: string | null;
}): Promise<Buffer> {
  const bucket = mustClean(params.bucket, "bucket");
  const key = mustClean(params.key, "key");
  if (!params.range) {
    throw new Error("getObjectRange: range is required");
  }
  const res = await readClient(bucket, "GetObjectCommand").send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      Range: params.range,
      ...(params.versionId ? { VersionId: params.versionId } : {}),
    })
  );
  if (!res.Body) throw new Error("S3 returned empty body");
  const stream = res.Body as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(
      typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer),
    );
  }
  return Buffer.concat(chunks);
}

export async function putObjectBuffer(params: {
  bucket: string;
  key: string;
  body: Buffer;
  contentType: string;
  metadata?: Record<string, string | null | undefined>;
  tags?: Record<string, string | null | undefined>;
  immutable?: boolean;
  /**
   * The record's ARTIFACT lock. A file written for an evidence record (a
   * preview, a derivative, an exchange package) is locked to the record's
   * fixed horizon explicitly, never left to the bucket default — which would
   * lock it to "now + eight years" on every regeneration.
   */
  lock?: ResolvedObjectLock | null;
  /**
   * M676 follow-up — aborts the PUT in flight (a derived producer's write
   * deadline, which ends before its storage reservation stops counting).
   */
  abortSignal?: AbortSignal;
}) {
  const bucket = mustClean(params.bucket, "bucket");
  const key = mustClean(params.key, "key");

  if (!Buffer.isBuffer(params.body) || params.body.length <= 0) {
    throw new Error("putObjectBuffer: body must be a non-empty Buffer");
  }

  const metadata = normalizeMetadata(params.metadata);
  const tagging = normalizeTagging(params.tags);
  const objectLock = !isObjectLockEnabled()
    ? {}
    : params.lock
      ? { mode: params.lock.mode as ObjectLockMode, retainUntilDate: params.lock.retainUntil }
      : params.immutable
        ? readObjectLockDefaults()
        : {};
  // Phase O1.5B — bounded integrity.hash.compute span. Wraps the
  // sha256 + md5 compute over the upload body. NEVER the bytes.
  const { checksumSha256Base64, contentMd5Base64 } = withProovraSpanSync(
    PROOVRA_SPAN_NAMES.INTEGRITY_HASH_COMPUTE,
    {
      "proovra.operation": "integrity_hash_compute",
      "proovra.size_bytes": params.body.length,
    },
    () => ({
      checksumSha256Base64: sha256Base64(params.body),
      contentMd5Base64: md5Base64(params.body),
    }),
  );

  // Phase O1.4 — bounded S3 PUT span. Carries bucket + key prefix +
  // size. NEVER the body bytes / signed URL / AWS credentials.
  return withProovraSpan(
    PROOVRA_SPAN_NAMES.S3_PUT_OBJECT,
    {
      "proovra.bucket": bucket,
      "proovra.s3.key_prefix": boundedKeyAttr(key),
      "proovra.operation": "put_object",
      "proovra.size_bytes": params.body.length,
      "proovra.immutable": Boolean(params.immutable),
    },
    async (): Promise<{ versionId: string | null }> => {
      // UC-DER-006 — the object VERSION written is returned, so a producer can
      // record it next to the key and digest (a versioned bucket keeps older
      // versions at the same key; the key alone does not identify the bytes).
      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: params.body,
        ContentType: normalizeContentType(params.contentType),
        ContentLength: params.body.length,
        Metadata: metadata,
        ChecksumSHA256: checksumSha256Base64,
        ContentMD5: contentMd5Base64,
        ...(tagging ? { Tagging: tagging } : {}),
        ...(objectLock.mode ? { ObjectLockMode: objectLock.mode } : {}),
        ...(objectLock.retainUntilDate
          ? { ObjectLockRetainUntilDate: objectLock.retainUntilDate }
          : {}),
        // No ObjectLockLegalHoldStatus. See readObjectLockDefaults.
      });
      const res = params.abortSignal
        ? await s3.send(command, { abortSignal: params.abortSignal })
        : await s3.send(command);
      return { versionId: (res as { VersionId?: string } | undefined)?.VersionId ?? null };
    },
  );
}

/*
 * RETIRED (2026-09-29): `putObjectFromFile` and `copyObject`.
 *
 * They were the UC-3 package staging PUT (no checksum header) and the promote
 * CopyObject (Object Lock headers, no checksum) — the two candidate calls for
 * the 2026-09-28 Object Lock refusal. Every report and package write now goes
 * through `publishImmutableArtifact` (immutable-publication.ts), which sends
 * the SHA-256 and the retention in one request and verifies by VersionId.
 * Leaving an unchecked write primitive exported would be a second path
 * waiting to be reused.
 */

/**
 * Bounded listing of objects under a key prefix (a single ListObjectsV2 page, capped
 * by `maxKeys`). Used by stale-staging reconciliation to find orphaned private
 * package-staging objects; never lists an unbounded number of keys in one call.
 */
export async function listObjects(params: {
  bucket: string;
  prefix: string;
  maxKeys?: number;
}): Promise<Array<{ key: string; lastModified: Date | null; sizeBytes: number }>> {
  const bucket = mustClean(params.bucket, "bucket");
  const res = await s3.send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: params.prefix,
      MaxKeys: Math.max(1, Math.min(params.maxKeys ?? 1000, 1000)),
    }),
  );
  return (res.Contents ?? [])
    .filter((o) => typeof o.Key === "string")
    .map((o) => ({
      key: o.Key as string,
      lastModified: o.LastModified ?? null,
      sizeBytes: Number(o.Size ?? 0),
    }));
}

export async function applyObjectRetention(params: {
  bucket: string;
  key: string;
  mode?: ObjectLockMode;
  retainUntilDate?: Date;
  bypassGovernance?: boolean;
}) {
  const bucket = mustClean(params.bucket, "bucket");
  const key = mustClean(params.key, "key");

  if (!isObjectLockEnabled()) {
    return {
      applied: false,
      reason: "object_lock_disabled",
    };
  }

  if (params.mode && params.retainUntilDate) {
    await s3.send(
      new PutObjectRetentionCommand({
        Bucket: bucket,
        Key: key,
        Retention: {
          Mode: params.mode,
          RetainUntilDate: params.retainUntilDate,
        },
        ...(params.bypassGovernance ? { BypassGovernanceRetention: true } : {}),
      })
    );
  }

  return {
    applied: true,
  };
}

export async function applyDefaultObjectRetention(params: {
  bucket: string;
  key: string;
  bypassGovernance?: boolean;
}) {
  const defaults = readObjectLockDefaults();

  return applyObjectRetention({
    bucket: params.bucket,
    key: params.key,
    mode: defaults.mode,
    retainUntilDate: defaults.retainUntilDate,
    bypassGovernance: params.bypassGovernance,
  });
}

export async function headObject(params: {
  bucket: string;
  key: string;
  /** (2026-09-29, D14) Describe exactly this recorded version when there is one. */
  versionId?: string | null;
}) {
  const bucket = mustClean(params.bucket, "bucket");
  const key = mustClean(params.key, "key");
  const versionId = params.versionId?.trim() || null;

  // Phase O1.4 — bounded S3 HEAD span.
  return withProovraSpan(
    PROOVRA_SPAN_NAMES.S3_HEAD_OBJECT,
    {
      "proovra.bucket": bucket,
      "proovra.s3.key_prefix": boundedKeyAttr(key),
      "proovra.operation": "head_object",
    },
    async () => {
      const res = await readClient(bucket, "HeadObjectCommand").send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key,
          ...(versionId ? { VersionId: versionId } : {}),
          // Returns the SHA-256 the store validated and kept when the object
          // was PUT with `ChecksumSHA256` (every report PDF is). Package-only
          // recovery verifies legacy report bytes against it.
          ChecksumMode: "ENABLED",
        })
      );

      return {
        sizeBytes: res.ContentLength ?? null,
        /** Base64 SHA-256 recorded by the store at upload, when it kept one. */
        checksumSha256: res.ChecksumSHA256 ?? null,
        contentType: res.ContentType ?? null,
        etag: res.ETag ?? null,
        metadata: res.Metadata ?? null,
        objectLockMode: res.ObjectLockMode ?? null,
        objectLockRetainUntilDate: res.ObjectLockRetainUntilDate ?? null,
        objectLockLegalHoldStatus: res.ObjectLockLegalHoldStatus ?? null,
      };
    },
  );
}

/**
 * VERSION-AWARE REMOVAL (2026-10-15, AUD-028). The key-only `deleteObject`
 * this replaces answered `{ deleted: true }` for a delete marker written over
 * a COMPLIANCE-locked version. Every removal now names a VersionId through the
 * shared destruction port, never attempts a version under retention or legal
 * hold, and reports what a post-delete listing proves (removeObjectVersions).
 */
export async function deleteObjectVersions(params: {
  bucket: string;
  key: string;
  /** Remove only the version this caller wrote; otherwise every version of the key. */
  versionId?: string | null;
}): Promise<VersionedObjectRemoval> {
  const bucket = mustClean(params.bucket, "bucket");
  const key = mustClean(params.key, "key");
  return removeObjectVersions(versionPort, { bucket, key, versionId: params.versionId ?? null });
}

/**
 * Phase C #1 — worker side of Object Lock startup verification. Mirrors the
 * API verification function so both surfaces apply the same policy.
 */
export type ObjectLockVerificationResult =
  | {
      mode: "verified";
      configured: {
        objectLockEnabled: boolean;
        defaultMode: string | null;
        defaultRetainDays: number | null;
        bucket: string;
      };
    }
  | { mode: "claimed-but-unsupported"; bucket: string; reason: string }
  | { mode: "disabled" }
  | { mode: "skipped"; reason: string };

export async function verifyObjectLockConfiguration(): Promise<ObjectLockVerificationResult> {
  if (!isObjectLockEnabled()) {
    return { mode: "disabled" };
  }

  const bucket = clean(process.env.S3_BUCKET);
  if (!bucket) {
    return { mode: "skipped", reason: "S3_BUCKET not configured" };
  }

  try {
    const res = await s3.send(
      new GetObjectLockConfigurationCommand({ Bucket: bucket })
    );
    const cfg = res.ObjectLockConfiguration;
    const objectLockEnabled =
      String(cfg?.ObjectLockEnabled ?? "").toLowerCase() === "enabled";

    if (!objectLockEnabled) {
      return {
        mode: "claimed-but-unsupported",
        bucket,
        reason:
          "GetObjectLockConfiguration returned a configuration but ObjectLockEnabled is not 'Enabled'",
      };
    }

    return {
      mode: "verified",
      configured: {
        objectLockEnabled,
        defaultMode: cfg?.Rule?.DefaultRetention?.Mode ?? null,
        defaultRetainDays:
          cfg?.Rule?.DefaultRetention?.Days ??
          (typeof cfg?.Rule?.DefaultRetention?.Years === "number"
            ? cfg.Rule.DefaultRetention.Years * 365
            : null),
        bucket,
      },
    };
  } catch (err) {
    const errObj = err as {
      name?: unknown;
      Code?: unknown;
      code?: unknown;
      message?: unknown;
    };
    const code = String(errObj?.Code ?? errObj?.code ?? errObj?.name ?? "");
    const msg = String(errObj?.message ?? "");
    if (
      code.includes("ObjectLockConfigurationNotFoundError") ||
      msg.includes("Object Lock configuration does not exist") ||
      msg.includes("ObjectLockConfigurationNotFound")
    ) {
      return {
        mode: "claimed-but-unsupported",
        bucket,
        reason:
          "Bucket has no Object Lock configuration. Object Lock can only be enabled at bucket creation time on AWS S3.",
      };
    }
    return {
      mode: "skipped",
      reason: `GetObjectLockConfiguration probe failed: ${code || msg || "unknown"}`,
    };
  }
}

// -----------------------------------------------------------------------------
// AUD-023 — readiness: is the evidence bucket reachable with these credentials?
// -----------------------------------------------------------------------------

export type EvidenceBucketProbe =
  | { ok: true; latencyMs: number }
  | { ok: false; reason: "bucket_not_configured" | "storage_unreachable"; detail: string };

/**
 * A bounded `HeadBucket` against the configured evidence bucket. Never throws:
 * a timeout, a refused connection, missing credentials or a missing bucket are
 * all `storage_unreachable` with a bounded, credential-free detail (the error
 * class or S3 code only). The request is aborted at the deadline so a hung
 * endpoint cannot hold a readiness probe open.
 */
export async function probeEvidenceBucket(timeoutMs = 2_000): Promise<EvidenceBucketProbe> {
  const bucket = clean(process.env.S3_BUCKET);
  if (!bucket) return { ok: false, reason: "bucket_not_configured", detail: "S3_BUCKET is not set" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }), { abortSignal: controller.signal });
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (err) {
    const e = err as { name?: unknown; Code?: unknown; code?: unknown; $metadata?: { httpStatusCode?: unknown } };
    const code = String(e?.Code ?? e?.code ?? e?.name ?? "unknown").slice(0, 64);
    const status = e?.$metadata?.httpStatusCode;
    return {
      ok: false,
      reason: "storage_unreachable",
      detail: controller.signal.aborted
        ? `HeadBucket timed out after ${timeoutMs}ms`
        : `HeadBucket failed: ${code}${typeof status === "number" ? ` (HTTP ${status})` : ""}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
